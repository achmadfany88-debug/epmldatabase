/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { supabase, isSupabaseConfigured } from '../utils/supabase';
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
   * Signs in with email/username and password via Supabase Auth when configured,
   * with safe fallback to local storage during transition before user migration.
   */
  static async signIn(
    identifier: string,
    password: string
  ): Promise<{ success: boolean; user?: UserAccount; require2FA?: boolean; error?: string }> {
    const cleanId = identifier.trim();
    const cleanPass = password.trim();

    if (isSupabaseConfigured()) {
      try {
        // Resolve email if user typed username
        let emailToUse = cleanId;
        if (!cleanId.includes('@')) {
          const { data: resolvedProfile } = await supabase
            .from('user_profiles')
            .select('email, is_active')
            .ilike('username', cleanId)
            .maybeSingle();

          if (resolvedProfile) {
            if (!resolvedProfile.is_active) {
              return {
                success: false,
                error: 'Akun Anda sedang dinonaktifkan oleh Administrator.'
              };
            }
            emailToUse = resolvedProfile.email;
          }
        }

        if (emailToUse.includes('@')) {
          const { data, error } = await supabase.auth.signInWithPassword({
            email: emailToUse,
            password: cleanPass
          });

          if (!error && data.user) {
            const profileUser = await this.getCurrentUser();
            if (!profileUser) {
              await supabase.auth.signOut();
              return {
                success: false,
                error: 'Profil pengguna tidak ditemukan atau telah dinonaktifkan.'
              };
            }
            return { success: true, user: profileUser };
          }
        }
      } catch {
        // Fallback to local session verification if Supabase tables are not yet provisioned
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
}
