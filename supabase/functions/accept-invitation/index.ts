/**
 * SUPABASE EDGE FUNCTION: accept-invitation
 * Path: supabase/functions/accept-invitation/index.ts
 *
 * Accepts token, email, password, fullName.
 * Enforces atomic single-use redemption, assigns role strictly from the invitation record,
 * and creates the user via Supabase Admin Auth API.
 */

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

async function sha256Hex(input: string): Promise<string> {
  const encoded = new TextEncoder().encode(input);
  const hashBuffer = await crypto.subtle.digest('SHA-256', encoded);
  return Array.from(new Uint8Array(hashBuffer))
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
}

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ success: false, error: 'Method Not Allowed' }), {
      status: 405,
      headers: { 'Content-Type': 'application/json' }
    });
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
    const supabaseServiceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

    const adminClient = createClient(supabaseUrl, supabaseServiceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false }
    });

    const body = await req.json();
    const rawToken = String(body.token || '').trim();
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    const fullName = String(body.fullName || '').trim();
    const requestedUsername = String(body.username || email.split('@')[0]).trim();

    if (!rawToken || !email || password.length < 8 || !fullName) {
      return new Response(
        JSON.stringify({
          success: false,
          error: 'Data tidak lengkap atau panjang password kurang dari 8 karakter.'
        }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const tokenHash = await sha256Hex(rawToken);

    // 1. Atomically claim the PENDING invitation matching token_hash and case-insensitive email
    const { data: invitation, error: inviteErr } = await adminClient
      .from('user_invitations')
      .select('id, email, invited_role, allowed_menus, expires_at, status')
      .eq('token_hash', tokenHash)
      .eq('status', 'PENDING')
      .maybeSingle();

    if (inviteErr || !invitation) {
      return new Response(
        JSON.stringify({
          success: false,
          error: 'Token undangan tidak valid, sudah digunakan, atau telah dicabut.'
        }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (invitation.email.toLowerCase() !== email) {
      return new Response(
        JSON.stringify({
          success: false,
          error: 'Alamat email tidak sesuai dengan catatan undangan resmi.'
        }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (new Date(invitation.expires_at).getTime() < Date.now()) {
      await adminClient
        .from('user_invitations')
        .update({ status: 'EXPIRED' })
        .eq('id', invitation.id)
        .eq('status', 'PENDING');

      return new Response(
        JSON.stringify({
          success: false,
          error: 'Masa berlaku undangan telah habis. Hubungi Super Admin untuk undangan baru.'
        }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    // 2. Lock invitation row atomically (conditional update status = 'PENDING' -> 'ACCEPTED')
    const { data: lockedInvite, error: lockErr } = await adminClient
      .from('user_invitations')
      .update({
        status: 'ACCEPTED',
        accepted_at: new Date().toISOString()
      })
      .eq('id', invitation.id)
      .eq('status', 'PENDING')
      .select('id, invited_role, allowed_menus')
      .single();

    if (lockErr || !lockedInvite) {
      return new Response(
        JSON.stringify({
          success: false,
          error: 'Undangan sedang diproses atau sudah digunakan (replay terdeteksi).'
        }),
        { status: 409, headers: { 'Content-Type': 'application/json' } }
      );
    }

    // 3. Create Supabase Auth user via Admin API (email_confirm: true because email ownership was verified via token)
    const { data: createdAuth, error: createAuthErr } = await adminClient.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: {
        full_name: fullName
      }
    });

    if (createAuthErr || !createdAuth.user) {
      // Rollback invitation lock if user creation failed
      await adminClient
        .from('user_invitations')
        .update({ status: 'PENDING', accepted_at: null })
        .eq('id', invitation.id);

      return new Response(
        JSON.stringify({
          success: false,
          error: createAuthErr?.message || 'Gagal membuat akun pengguna pada Supabase Auth.'
        }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    // 4. Insert authoritative user_profiles row using role strictly from lockedInvite.invited_role
    const { error: profileInsertErr } = await adminClient.from('user_profiles').insert({
      id: createdAuth.user.id,
      username: requestedUsername,
      email,
      full_name: fullName,
      role: lockedInvite.invited_role,
      allowed_menus: lockedInvite.allowed_menus,
      is_email_verified: true,
      is_active: true
    });

    if (profileInsertErr) {
      await adminClient.auth.admin.deleteUser(createdAuth.user.id);
      await adminClient
        .from('user_invitations')
        .update({ status: 'PENDING', accepted_at: null })
        .eq('id', invitation.id);

      return new Response(
        JSON.stringify({
          success: false,
          error: 'Gagal membuat profil pengguna (username mungkin sudah dipakai).'
        }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    // 5. Link accepted_by_user_id & write audit log
    await adminClient
      .from('user_invitations')
      .update({ accepted_by_user_id: createdAuth.user.id })
      .eq('id', invitation.id);

    await adminClient.from('system_audit_logs').insert({
      username: fullName,
      role: lockedInvite.invited_role,
      performed_by: createdAuth.user.id,
      aksi: 'ACCEPT_INVITATION',
      target: email,
      detail: `Aktivasi akun undangan berhasil untuk ${email} dengan role otoritatif ${lockedInvite.invited_role}.`,
      status: 'SUCCESS'
    });

    return new Response(
      JSON.stringify({
        success: true,
        user: {
          id: createdAuth.user.id,
          username: requestedUsername,
          namaLengkap: fullName,
          email,
          role: lockedInvite.invited_role,
          allowedMenus: lockedInvite.allowed_menus,
          isEmailVerified: true,
          twoFactorEnabled: false,
          createdAt: new Date().toISOString().slice(0, 10)
        }
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  } catch {
    return new Response(
      JSON.stringify({ success: false, error: 'Internal Server Error pada accept-invitation.' }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }
});
