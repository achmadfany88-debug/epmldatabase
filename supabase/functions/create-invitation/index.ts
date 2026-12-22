/**
 * SUPABASE EDGE FUNCTION: create-invitation
 * Path: supabase/functions/create-invitation/index.ts
 *
 * Required Secrets in Supabase Edge Function Environment:
 * - SUPABASE_URL
 * - SUPABASE_ANON_KEY
 * - SUPABASE_SERVICE_ROLE_KEY
 * - RESEND_API_KEY (or SMTP_API_KEY for approved email dispatch)
 * - APP_PUBLIC_ORIGIN (e.g. https://epml-jatim.bi.go.id)
 */

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

const VALID_ROLES = [
  'Super Admin',
  'Admin Operasional',
  'PIC Asesmen & Lapangan',
  'Auditor',
  'Viewer'
] as const;

async function sha256Hex(input: string): Promise<string> {
  const encoded = new TextEncoder().encode(input);
  const hashBuffer = await crypto.subtle.digest('SHA-256', encoded);
  return Array.from(new Uint8Array(hashBuffer))
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
}

function generateSecureToken(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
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
    const authHeader = req.headers.get('Authorization');
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return new Response(JSON.stringify({ success: false, error: 'Unauthorized: Missing JWT' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
    const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
    const supabaseServiceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
    const appOrigin = Deno.env.get('APP_PUBLIC_ORIGIN') ?? 'http://localhost:3000';

    // 1. Verify caller JWT using anon client
    const callerClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } }
    });

    const { data: callerAuth, error: callerErr } = await callerClient.auth.getUser();
    if (callerErr || !callerAuth.user) {
      return new Response(JSON.stringify({ success: false, error: 'Unauthorized: Invalid JWT' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    // 2. Verify caller is active Super Admin from authoritative database table user_profiles
    const adminClient = createClient(supabaseUrl, supabaseServiceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false }
    });

    const { data: callerProfile, error: profileErr } = await adminClient
      .from('user_profiles')
      .select('id, role, is_active, email, full_name')
      .eq('id', callerAuth.user.id)
      .single();

    if (profileErr || !callerProfile || !callerProfile.is_active || callerProfile.role !== 'Super Admin') {
      return new Response(
        JSON.stringify({
          success: false,
          error: 'Forbidden: Hanya Super Admin aktif yang berwenang membuat undangan akun.'
        }),
        { status: 403, headers: { 'Content-Type': 'application/json' } }
      );
    }

    // 3. Parse & validate request payload
    const body = await req.json();
    const rawEmail = String(body.email || '').trim().toLowerCase();
    const invitedRole = String(body.invitedRole || 'Viewer').trim();
    const allowedMenus = Array.isArray(body.allowedMenus)
      ? body.allowedMenus
      : ['ANALYTICS', 'MAP', 'REKAP'];
    const catatan = body.catatan ? String(body.catatan).trim() : null;

    if (!rawEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) {
      return new Response(JSON.stringify({ success: false, error: 'Format email tidak valid.' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    const isOfficialBi = rawEmail.endsWith('@bi.go.id');
    const isInvitedGmail = rawEmail.endsWith('@gmail.com');
    if (!isOfficialBi && !isInvitedGmail) {
      return new Response(
        JSON.stringify({
          success: false,
          error: 'Kebijakan Domain: Hanya email @bi.go.id atau @gmail.com yang diundang Super Admin yang diizinkan.'
        }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (!VALID_ROLES.includes(invitedRole as any)) {
      return new Response(JSON.stringify({ success: false, error: 'Role tidak valid.' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    // 4. Revoke any previous PENDING invitations for the same email to prevent duplicate active tokens
    await adminClient
      .from('user_invitations')
      .update({ status: 'REVOKED' })
      .ilike('email', rawEmail)
      .eq('status', 'PENDING');

    // 5. Generate CSPRNG raw token & store ONLY SHA-256 hash in database
    const rawToken = generateSecureToken(32);
    const tokenHash = await sha256Hex(rawToken);
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

    const { data: insertedInvitation, error: insertErr } = await adminClient
      .from('user_invitations')
      .insert({
        email: rawEmail,
        invited_role: invitedRole,
        allowed_menus: allowedMenus,
        token_hash: tokenHash,
        invited_by: callerProfile.id,
        expires_at: expiresAt,
        status: 'PENDING',
        catatan
      })
      .select('id, expires_at')
      .single();

    if (insertErr || !insertedInvitation) {
      return new Response(
        JSON.stringify({ success: false, error: 'Gagal menyimpan undangan ke database.' }),
        { status: 500, headers: { 'Content-Type': 'application/json' } }
      );
    }

    // 6. Dispatch invitation link via approved email provider (rawToken is never logged or persisted)
    const inviteUrl = `${appOrigin}/?accept_invite=${encodeURIComponent(rawToken)}&email=${encodeURIComponent(rawEmail)}`;
    const resendApiKey = Deno.env.get('RESEND_API_KEY');

    if (resendApiKey) {
      await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendApiKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          from: 'EPML KPwBI Jawa Timur <no-reply@bi-epml-jatim.id>',
          to: [rawEmail],
          subject: 'Undangan Resmi Akses Sistem Terpadu EPML — Bank Indonesia Jawa Timur',
          html: `<p>Anda telah diundang oleh Administrator Utama EPML KPwBI Jawa Timur dengan penugasan role: <strong>${invitedRole}</strong>.</p><p>Silakan aktifkan akun Anda melalui tautan sekali pakai berikut (berlaku hingga ${new Date(expiresAt).toLocaleString('id-ID')}):</p><p><a href="${inviteUrl}">Aktifkan Akun EPML</a></p>`
        })
      });
    }

    // 7. Record server-side audit log (without logging rawToken)
    await adminClient.from('system_audit_logs').insert({
      username: callerProfile.full_name,
      role: callerProfile.role,
      performed_by: callerProfile.id,
      aksi: 'CREATE_USER_INVITATION',
      target: rawEmail,
      detail: `Mengirim undangan akun EPML untuk ${rawEmail} dengan role ${invitedRole}.`,
      status: 'SUCCESS'
    });

    return new Response(
      JSON.stringify({
        success: true,
        invitationId: insertedInvitation.id,
        expiresAt: insertedInvitation.expires_at
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  } catch {
    return new Response(
      JSON.stringify({ success: false, error: 'Internal Server Error pada create-invitation.' }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }
});
