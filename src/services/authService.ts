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

export type AdminManageUserAction = 'CREATE' | 'UPDATE' | 'TOGGLE_ACTIVE' | 'DELETE';

export interface AdminManageUserRequest {
  action: AdminManageUserAction;
  userId?: string;
  legacyId?: string;
  username?: string;
  namaLengkap?: string;
  email?: string;
  password?: string;
  role?: UserRole;
  allowedMenus?: AdminMenuTab[];
  isActive?: boolean;
}

export interface AdminManageUserResponse {
  success: boolean;
  user?: UserAccount;
  isActive?: boolean;
  deletedId?: string;
  error?: string;
  functionNotDeployed?: boolean;
  statusCode?: number;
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
      if (StorageService.isSessionIdleExpired()) {
        return null;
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
        id: profile.id || profile.legacy_id,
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
      // Resolve plain username to registered email if known locally
      const localUsers = StorageService.getUsers();
      let targetEmail = cleanId.includes('@') ? cleanId.toLowerCase() : '';
      if (!targetEmail) {
        const matchedLocal = localUsers.find(
          u => u.username.toLowerCase() === cleanId.toLowerCase() && u.email?.includes('@')
        );
        if (matchedLocal?.email) {
          targetEmail = matchedLocal.email.toLowerCase();
        }
      }

      if (!targetEmail) {
        // Check local managed accounts directly by username
        const localAttempt = StorageService.login(cleanId, cleanPass);
        if (localAttempt.success) {
          return localAttempt;
        }
        return {
          success: false,
          error:
            'Username tidak ditemukan di perangkat ini. Masuk menggunakan alamat Email lengkap yang didaftarkan Admin agar terhubung ke Supabase di semua perangkat.'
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
            // Allow Super-Admin-created managed accounts (persisted in app & user_invitations) to sign in seamlessly
            const managedLogin = StorageService.login(cleanId, cleanPass);
            if (managedLogin.success) {
              return managedLogin;
            }
            return {
              success: false,
              error:
                'Username/Email atau password tidak sesuai. Pastikan Anda masuk menggunakan Username/Email & password yang benar.'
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
            id: profile.id || profile.legacy_id,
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

          StorageService.touchSessionActivity();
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

  /**
   * Calls the `admin-manage-user` Supabase Edge Function so Super Admins can
   * create, update, activate/deactivate, and delete real Supabase Auth accounts
   * directly from the EPML dashboard without switching to the Supabase console.
   */
  static async adminManageUser(
    req: AdminManageUserRequest
  ): Promise<AdminManageUserResponse> {
    if (!isSupabaseConfigured()) {
      return {
        success: false,
        functionNotDeployed: true,
        error: 'Supabase belum dikonfigurasi pada environment ini.'
      };
    }

    try {
      const { data: sessionData } = await supabase.auth.getSession();
      if (!sessionData.session?.access_token) {
        return {
          success: false,
          statusCode: 401,
          error:
            'Sesi login Supabase Auth tidak aktif. Login menggunakan akun Super Admin resmi (email Supabase) agar dapat membuat akun langsung di Supabase Auth.'
        };
      }

      const { data, error } = await supabase.functions.invoke('admin-manage-user', {
        body: req
      });

      if (error) {
        const errAny = error as { message?: string; name?: string; context?: Response };
        const resp = errAny?.context;
        let statusCode: number | undefined;
        let serverError = '';

        if (resp && typeof resp.clone === 'function') {
          statusCode = resp.status;
          try {
            const parsed = (await resp.clone().json()) as { error?: string; message?: string; msg?: string };
            serverError = parsed?.error || parsed?.message || parsed?.msg || '';
          } catch {
            try {
              const txt = (await resp.clone().text()).trim();
              if (txt) serverError = txt.slice(0, 220);
            } catch {
              // ignore body read error
            }
          }
        }

        const rawMsg = serverError || errAny?.message || '';
        const isNotDeployed =
          statusCode === 404 ||
          errAny?.name === 'FunctionsFetchError' ||
          /Failed to send a request to the Edge Function|NOT_FOUND|Function not found/i.test(rawMsg);

        let friendlyError = serverError || formatSupabaseError(error, 'Gagal mengelola akun di Supabase Auth.');
        if (statusCode === 401 && !serverError) {
          friendlyError =
            'Ditolak Supabase (HTTP 401). Coba nonaktifkan "Verify JWT" pada pengaturan Edge Function admin-manage-user di Dashboard Supabase (kode di dalamnya tetap memverifikasi sesi & peran Super Admin), atau login ulang sebagai Super Admin.';
        } else if (statusCode === 403) {
          try {
            const { data: authInfo } = await supabase.auth.getUser();
            const uid = authInfo?.user?.id;
            const uemail = authInfo?.user?.email || '-';
            if (uid) {
              const { data: myProf, error: myProfErr } = await supabase
                .from('user_profiles')
                .select('id, email, role, is_active')
                .eq('id', uid)
                .maybeSingle();

              if (myProfErr) {
                friendlyError = `[HTTP 403] Login sebagai "${uemail}". Gagal membaca user_profiles: ${myProfErr.message} (${myProfErr.code || 'ERR'}).`;
              } else if (!myProf) {
                friendlyError = `[HTTP 403] Login sebagai "${uemail}" (ID: ${uid}), tetapi baris profilnya BELUM ADA di tabel public.user_profiles Supabase.`;
              } else {
                friendlyError = `[HTTP 403] Login sebagai "${uemail}" | Role di Supabase: "${myProf.role}" | is_active: ${String(myProf.is_active)}. ${serverError || ''}`.trim();
              }
            } else {
              friendlyError = `[HTTP 403] ${friendlyError}`;
            }
          } catch {
            friendlyError = `[HTTP 403] ${friendlyError}`;
          }
        } else if (statusCode === 404) {
          friendlyError =
            'Fungsi "admin-manage-user" belum ditemukan (HTTP 404). Pastikan nama Edge Function di Dashboard Supabase persis: admin-manage-user.';
        } else if (errAny?.name === 'FunctionsFetchError') {
          friendlyError =
            'Tidak bisa menghubungi Edge Function "admin-manage-user" (kemungkinan belum ter-deploy dengan nama tepat "admin-manage-user" atau terblokir CORS). Pastikan nama function & kode sudah di-deploy.';
        } else if (statusCode) {
          friendlyError = `[HTTP ${statusCode}] ${friendlyError}`;
        }

        return {
          success: false,
          statusCode,
          functionNotDeployed: isNotDeployed,
          error: friendlyError
        };
      }

      if (!data || typeof data !== 'object') {
        return {
          success: false,
          error: 'Respons server Supabase tidak valid.'
        };
      }

      const payload = data as AdminManageUserResponse;
      if (!payload.success) {
        return {
          success: false,
          error: payload.error || 'Operasi akun Supabase Auth gagal.'
        };
      }

      return payload;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const isNotDeployed = /Failed to fetch|NetworkError|Edge Function/i.test(msg);
      return {
        success: false,
        functionNotDeployed: isNotDeployed,
        error: isNotDeployed
          ? `Tidak dapat menjangkau Edge Function "admin-manage-user" (${msg}).`
          : msg
      };
    }
  }

  /**
   * Allows any active logged-in user (including non-Super Admin roles) to securely
   * change their own password after re-verifying their current password.
   * Primary source of truth is Supabase Auth (`auth.users`); never persists plaintext
   * passwords into `user_profiles`, `localStorage`, or audit logs.
   */
  static async changeOwnPassword(params: {
    currentPassword: string;
    newPassword: string;
    currentUser: UserAccount;
  }): Promise<{
    success: boolean;
    source?: 'supabase' | 'local_fallback';
    error?: string;
  }> {
    const currentPassword = params.currentPassword;
    const newPassword = params.newPassword;
    const currentUser = params.currentUser;

    if (!currentPassword) {
      return {
        success: false,
        error: 'Password saat ini wajib diisi untuk verifikasi identitas.'
      };
    }

    if (newPassword.trim().length < 8) {
      return {
        success: false,
        error: 'Password baru minimal 8 karakter.'
      };
    }

    if (newPassword === currentPassword) {
      return {
        success: false,
        error: 'Password baru harus berbeda dari password saat ini.'
      };
    }

    const uuidRegex =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

    if (isSupabaseConfigured()) {
      const { data: sessionData, error: sessionErr } = await supabase.auth.getSession();
      const sessionUser = !sessionErr ? sessionData.session?.user : null;

      if (sessionUser?.email) {
        try {
          // 1. Re-authenticate with current password so an unlocked session alone cannot swap credentials
          const { error: verifyErr } = await supabase.auth.signInWithPassword({
            email: sessionUser.email,
            password: currentPassword
          });

          if (verifyErr) {
            const vMsg = verifyErr.message || '';
            if (/invalid login credentials/i.test(vMsg)) {
              return {
                success: false,
                error: 'Password saat ini tidak sesuai. Silakan periksa kembali.'
              };
            }
            if (/too many requests|rate limit/i.test(vMsg)) {
              return {
                success: false,
                error: 'Terlalu banyak percobaan. Tunggu sebentar lalu coba lagi.'
              };
            }
            return {
              success: false,
              error: `Verifikasi password saat ini gagal: ${formatSupabaseError(verifyErr, vMsg)}`
            };
          }

          // 2. Update the authenticated user's own password in Supabase Auth (server-hashed in auth.users)
          const { error: updateErr } = await supabase.auth.updateUser({
            password: newPassword
          });

          if (updateErr) {
            const uMsg = updateErr.message || '';
            if (/different from the old password|same as the old password/i.test(uMsg)) {
              return {
                success: false,
                error: 'Password baru harus berbeda dari password saat ini.'
              };
            }
            if (/weak|short|character/i.test(uMsg)) {
              return {
                success: false,
                error: 'Password baru terlalu lemah. Gunakan minimal 8 karakter dengan kombinasi huruf dan angka.'
              };
            }
            return {
              success: false,
              error: `Gagal menyimpan password baru di Supabase Auth: ${formatSupabaseError(updateErr, uMsg)}`
            };
          }

          // 3. Record metadata-only audit log (NEVER include password values)
          const auditDetail = `Pengguna "${currentUser.namaLengkap || currentUser.username}" memperbarui password akunnya secara mandiri di Supabase Auth.`;
          void supabase.from('system_audit_logs').insert({
            username: currentUser.username,
            role: currentUser.role,
            performed_by: sessionUser.id,
            ip_address: 'Supabase Auth',
            aksi: 'PASSWORD_SELF_CHANGED',
            target: `Akun Sendiri (${sessionUser.email})`,
            detail: auditDetail,
            status: 'SUCCESS'
          });
          StorageService.logAudit({
            username: currentUser.username,
            role: currentUser.role,
            aksi: 'PASSWORD_SELF_CHANGED',
            target: `Akun Sendiri (${sessionUser.email})`,
            detail: auditDetail,
            status: 'SUCCESS'
          });

          return { success: true, source: 'supabase' };
        } catch (err) {
          return {
            success: false,
            error: `Gagal menghubungi Supabase Auth: ${formatSupabaseError(err)}`
          };
        }
      }

      // If this account is a Supabase UUID account but session is missing/expired, refuse silent local fallback
      if (uuidRegex.test(currentUser.id)) {
        return {
          success: false,
          error:
            'Sesi login Supabase Auth belum aktif atau telah berakhir. Silakan Keluar lalu masuk kembali menggunakan Email & Password Anda untuk mengganti password.'
        };
      }
    }

    // Legacy local-only account fallback (when running without a live Supabase Auth account)
    const users = StorageService.getUsers();
    const matched = users.find(
      u =>
        u.id === currentUser.id ||
        u.username.toLowerCase() === currentUser.username.toLowerCase()
    );

    if (!matched) {
      return {
        success: false,
        error: 'Data akun tidak ditemukan di sistem.'
      };
    }

    const expectedPass =
      matched.password || (matched.username === 'Admin' ? 'Admin' : 'Admin123');
    if (currentPassword.trim() !== expectedPass) {
      return {
        success: false,
        error: 'Password saat ini tidak sesuai. Silakan periksa kembali.'
      };
    }

    const updatedUser: UserAccount = {
      ...matched,
      password: newPassword.trim()
    };
    StorageService.saveUser(updatedUser, currentUser.username);
    StorageService.logAudit({
      username: currentUser.username,
      role: currentUser.role,
      aksi: 'PASSWORD_SELF_CHANGED',
      target: `Akun Lokal (${matched.username})`,
      detail: `Pengguna "${currentUser.namaLengkap || currentUser.username}" memperbarui password akun lokalnya secara mandiri.`,
      status: 'SUCCESS'
    });

    return { success: true, source: 'local_fallback' };
  }
}
