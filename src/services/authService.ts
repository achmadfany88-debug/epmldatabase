/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { supabase, isSupabaseConfigured, formatSupabaseError } from '../utils/supabase';
import { StorageService } from './storageService';
import { AdminMenuTab, UserAccount, UserRole } from '../types';

export interface InvitationCreateRequest {
  email: string;
  invitedRole: UserRole;
  allowedMenus?: AdminMenuTab[];
  catatan?: string;
}

export interface InvitationCreateResponse {
  success: boolean;
  invitationId?: string;
  expiresAt?: string;
  error?: string;
}

export interface AcceptInvitationRequest {
  token: string;
  email: string;
  password: string;
  fullName: string;
  username?: string;
}

export interface AcceptInvitationResponse {
  success: boolean;
  user?: UserAccount;
  error?: string;
}

/**
 * AuthService manages Invitation-Only Supabase Authentication and profile resolution.
 * Never allows public sign-up or client-side role self-assignment.
 */
export class AuthService {
  /**
   * Resolves the currently authenticated user profile from Supabase Auth session,
   * or falls back to local session if Supabase is not yet connected in environment.
   */
  static async getCurrentUser(): Promise<UserAccount | null> {
    if (!isSupabaseConfigured()) {
      return StorageService.getSessionUser();
    }

    try {
      const { data: sessionData, error: sessionErr } = await supabase.auth.getSession();
      if (sessionErr || !sessionData.session?.user) {
        return StorageService.getSessionUser();
      }

      const authUser = sessionData.session.user;
      const { data: profile, error: profileErr } = await supabase
        .from('user_profiles')
        .select('id, legacy_id, username, email, full_name, role, allowed_menus, is_email_verified, is_active, last_login, created_at')
        .eq('id', authUser.id)
        .single();

      if (profileErr || !profile || !profile.is_active) {
        return null;
      }

      return {
        id: profile.legacy_id || profile.id,
        username: profile.username,
        namaLengkap: profile.full_name,
        email: profile.email,
        role: profile.role as UserRole,
        allowedMenus: (profile.allowed_menus || []) as AdminMenuTab[],
        isEmailVerified: Boolean(profile.is_email_verified),
        twoFactorEnabled: false,
        lastLogin: profile.last_login
          ? new Date(profile.last_login).toLocaleString('id-ID') + ' WIB'
          : undefined,
        createdAt: profile.created_at ? profile.created_at.slice(0, 10) : ''
      };
    } catch {
      return StorageService.getSessionUser();
    }
  }

  /**
   * Checks whether a live Supabase Auth session is currently active.
   */
  static async hasActiveSupabaseSession(): Promise<boolean> {
    if (!isSupabaseConfigured()) return false;
    try {
      const { data, error } = await supabase.auth.getSession();
      return Boolean(!error && data.session?.user);
    } catch {
      return false;
    }
  }

  /**
   * Subscribes to Supabase Auth state changes (SIGNED_IN, TOKEN_REFRESHED, SIGNED_OUT)
   * and returns an unsubscribe cleanup function.
   */
  static onAuthStateChange(
    callback: (event: string, user: UserAccount | null) => void
  ): () => void {
    if (!isSupabaseConfigured()) {
      return () => {};
    }

    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT' || !session?.user) {
        callback(event, null);
        return;
      }
      if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED') {
        void this.getCurrentUser().then(profileUser => {
          callback(event, profileUser);
        });
      }
    });

    return () => {
      data.subscription.unsubscribe();
    };
  }

  /**
   * Signs in with email/username and password via Supabase Auth when configured,
   * with safe fallback to local storage during transition before user migration.
   */
  static async signIn(
    identifier: string,
    password: string
  ): Promise<{ success: boolean; user?: UserAccount; require2FA?: boolean; error?: string }> {
    const cleanId = identifier.trim();
    const cleanPass = password.trim();

    if (!cleanId || !password) {
      return {
        success: false,
        error: 'Username/Email dan Password wajib diisi.'
      };
    }

    if (isSupabaseConfigured()) {
      // Resolve plain username to registered email if known locally, otherwise require Email for Supabase Auth
      let targetEmail = cleanId.includes('@') ? cleanId.toLowerCase() : '';
      if (!targetEmail) {
        const localUsers = StorageService.getUsers();
        const matchedLocal = localUsers.find(
          u => u.username.toLowerCase() === cleanId.toLowerCase() && u.email?.includes('@')
        );
        if (matchedLocal?.email) {
          targetEmail = matchedLocal.email.toLowerCase();
        }
      }

      if (!targetEmail) {
        return {
          success: false,
          error:
            'Koneksi Supabase aktif. Silakan masuk menggunakan alamat Email akun Supabase Anda (contoh: nama@gmail.com) agar data tersimpan ke server & terlihat di semua browser/website.'
        };
      }

      try {
        const { data, error } = await supabase.auth.signInWithPassword({
          email: targetEmail,
          password
        });

        if (error) {
          const msg = error.message || '';
          if (/email not confirmed/i.test(msg)) {
            return {
              success: false,
              error:
                'Email belum dikonfirmasi di Supabase Auth. Buka Supabase → Authentication → Users, klik menu pada akun Anda lalu pilih Confirm email.'
            };
          }
          if (/invalid login credentials/i.test(msg)) {
            return {
              success: false,
              error:
                'Email atau password tidak sesuai dengan akun di Supabase Auth. Pastikan Anda masuk menggunakan Email Supabase & password yang benar.'
            };
          }
          if (/too many requests|rate limit/i.test(msg)) {
            return {
              success: false,
              error: 'Terlalu banyak percobaan login. Tunggu sebentar lalu coba lagi.'
            };
          }
          return {
            success: false,
            error: `Login Supabase gagal: ${formatSupabaseError(error, msg)}`
          };
        }

        if (data.user) {
          const { data: profile, error: profileErr } = await supabase
            .from('user_profiles')
            .select('id, legacy_id, username, email, full_name, role, allowed_menus, is_email_verified, is_active, last_login, created_at')
            .eq('id', data.user.id)
            .single();

          if (profileErr || !profile || !profile.is_active) {
            await supabase.auth.signOut();
            const rawDetail = profileErr
              ? ` [${profileErr.code || 'ERR'}: ${profileErr.message}]`
              : '';
            return {
              success: false,
              error: profileErr
                ? `Gagal membaca profil pengguna di user_profiles: ${formatSupabaseError(profileErr)}${rawDetail}`
                : 'Profil pengguna tidak ditemukan atau telah dinonaktifkan oleh Super Admin.'
            };
          }

          const profileUser: UserAccount = {
            id: profile.legacy_id || profile.id,
            username: profile.username,
            namaLengkap: profile.full_name,
            email: profile.email,
            role: profile.role as UserRole,
            allowedMenus: (profile.allowed_menus || []) as AdminMenuTab[],
            isEmailVerified: Boolean(profile.is_email_verified),
            twoFactorEnabled: false,
            lastLogin: profile.last_login
              ? new Date(profile.last_login).toLocaleString('id-ID') + ' WIB'
              : undefined,
            createdAt: profile.created_at ? profile.created_at.slice(0, 10) : ''
          };

          // Non-blocking last_login timestamp update allowed by pol_user_profiles_update (id = auth.uid())
          void supabase
            .from('user_profiles')
            .update({ last_login: new Date().toISOString() })
            .eq('id', data.user.id);

          return { success: true, user: profileUser };
        }

        return {
          success: false,
          error: 'Sesi Supabase Auth tidak terbentuk. Silakan coba masuk kembali.'
        };
      } catch (err) {
        return {
          success: false,
          error: `Gagal menghubungi Supabase Auth: ${formatSupabaseError(err)}`
        };
      }
    } else if (cleanId.includes('@')) {
      return {
        success: false,
        error:
          'Koneksi Supabase belum aktif di sesi preview ini (variabel VITE_SUPABASE_URL / KEY belum termuat). Klik tombol Refresh pada preview (Ctrl+Shift+R) lalu coba masuk kembali.'
      };
    }

    return StorageService.login(cleanId, cleanPass);
  }

  /**
   * Signs out from both Supabase Auth and local session storage.
   */
  static async signOut(): Promise<void> {
    if (isSupabaseConfigured()) {
      try {
        await supabase.auth.signOut();
      } catch {
        // Ignore signout network errors
      }
    }
    StorageService.logout();
  }

  /**
   * Calls the `create-invitation` Supabase Edge Function.
   * Only callers with `Super Admin` role in `public.user_profiles` are authorized.
   */
  static async createInvitation(
    req: InvitationCreateRequest
  ): Promise<InvitationCreateResponse> {
    if (!isSupabaseConfigured()) {
      return {
        success: false,
        error: 'Supabase belum dikonfigurasi pada environment ini.'
      };
    }

    const cleanEmail = req.email.trim().toLowerCase();
    const isBiDomain = cleanEmail.endsWith('@bi.go.id');
    const isGmailDomain = cleanEmail.endsWith('@gmail.com');

    if (!isBiDomain && !isGmailDomain) {
      return {
        success: false,
        error: 'Hanya alamat email resmi @bi.go.id atau @gmail.com yang diundang oleh Super Admin yang diperbolehkan.'
      };
    }

    const { data, error } = await supabase.functions.invoke('create-invitation', {
      body: {
        email: cleanEmail,
        invitedRole: req.invitedRole,
        allowedMenus: req.allowedMenus,
        catatan: req.catatan
      }
    });

    if (error) {
      return {
        success: false,
        error: error.message || 'Gagal membuat undangan melalui Edge Function.'
      };
    }

    return data as InvitationCreateResponse;
  }

  /**
   * Calls the `accept-invitation` Supabase Edge Function to redeem an invitation token.
   * Note: Role is strictly determined server-side from the invitation record.
   */
  static async acceptInvitation(
    req: AcceptInvitationRequest
  ): Promise<AcceptInvitationResponse> {
    if (!isSupabaseConfigured()) {
      return {
        success: false,
        error: 'Supabase belum dikonfigurasi pada environment ini.'
      };
    }

    const { data, error } = await supabase.functions.invoke('accept-invitation', {
      body: {
        token: req.token.trim(),
        email: req.email.trim().toLowerCase(),
        password: req.password,
        fullName: req.fullName.trim(),
        username: req.username?.trim()
      }
    });

    if (error) {
      return {
        success: false,
        error: error.message || 'Gagal memproses penerimaan undangan.'
      };
    }

    return data as AcceptInvitationResponse;
  }
}
