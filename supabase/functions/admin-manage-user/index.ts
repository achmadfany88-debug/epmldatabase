/**
 * SUPABASE EDGE FUNCTION: admin-manage-user
 * Path: supabase/functions/admin-manage-user/index.ts
 *
 * Allows an active Super Admin (verified via Bearer JWT + public.user_profiles)
 * to CREATE, UPDATE, TOGGLE_ACTIVE, or DELETE real Supabase Auth users and
 * their authoritative public.user_profiles rows directly from the EPML dashboard.
 *
 * Deploy command:
 *   supabase functions deploy admin-manage-user
 *
 * Built-in Supabase Edge Function Environment Secrets:
 * - SUPABASE_URL
 * - SUPABASE_ANON_KEY
 * - SUPABASE_SERVICE_ROLE_KEY
 * Optional:
 * - APP_PUBLIC_ORIGIN (comma-separated allowed origins)
 */

import { createClient } from 'npm:@supabase/supabase-js@2';

const VALID_ROLES = [
  'Super Admin',
  'Admin Operasional',
  'PIC Asesmen & Lapangan',
  'Auditor',
  'Viewer'
] as const;

const VALID_MENU_IDS = [
  'ANALYTICS',
  'KALENDER',
  'MAP',
  'REKAP',
  'QR',
  'MONITORING',
  'VENDOR',
  'EDIT_DASHBOARD',
  'ARTIKEL',
  'USERS',
  'AUDIT',
  'CONFIG'
] as const;

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function isAllowedOrigin(origin: string | null): boolean {
  if (!origin) return false;
  const configured = (Deno.env.get('APP_PUBLIC_ORIGIN') ?? '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
  if (configured.includes(origin)) return true;

  try {
    const parsed = new URL(origin);
    const host = parsed.hostname.toLowerCase();
    if (host === 'localhost' || host === '127.0.0.1') return true;
    if (host.endsWith('.run.app')) return true;
    if (host.endsWith('.bi.go.id')) return true;
    if (host.endsWith('.vercel.app') || host.endsWith('.netlify.app')) return true;
  } catch {
    return false;
  }
  return false;
}

function buildCorsHeaders(origin: string | null, reqHeaders?: Headers): Record<string, string> {
  const requestedHeaders = reqHeaders?.get('Access-Control-Request-Headers');
  const allowHeaders = requestedHeaders
    ? requestedHeaders
    : 'authorization, x-client-info, apikey, content-type, x-supabase-api-version, x-supabase-client-platform';

  const headers: Record<string, string> = {
    'Access-Control-Allow-Headers': allowHeaders,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin, Access-Control-Request-Headers',
    'Content-Type': 'application/json'
  };
  if (origin && isAllowedOrigin(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
  }
  return headers;
}

function jsonResponse(
  body: Record<string, unknown>,
  status: number,
  origin: string | null
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: buildCorsHeaders(origin)
  });
}

function sanitizeAllowedMenus(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const validSet = new Set<string>(VALID_MENU_IDS);
  return Array.from(new Set(raw.map(item => String(item).trim()).filter(id => validSet.has(id))));
}

function formatProfileToUser(profile: Record<string, unknown>) {
  return {
    id: String(profile.id || ''),
    username: String(profile.username || ''),
    namaLengkap: String(profile.full_name || ''),
    email: String(profile.email || ''),
    role: String(profile.role || 'Viewer'),
    allowedMenus: Array.isArray(profile.allowed_menus) ? profile.allowed_menus : [],
    isEmailVerified: Boolean(profile.is_active && profile.is_email_verified),
    twoFactorEnabled: false,
    lastLogin: profile.last_login
      ? new Date(String(profile.last_login)).toLocaleString('id-ID') + ' WIB'
      : '-',
    createdAt: profile.created_at ? String(profile.created_at).slice(0, 10) : new Date().toISOString().slice(0, 10)
  };
}

async function resolveTargetProfile(
  adminClient: ReturnType<typeof createClient>,
  userId?: string,
  email?: string
) {
  if (userId && UUID_REGEX.test(userId)) {
    const { data } = await adminClient
      .from('user_profiles')
      .select('id, username, email, full_name, role, allowed_menus, is_email_verified, is_active, last_login, created_at')
      .eq('id', userId)
      .maybeSingle();
    if (data) return data;
  }

  if (userId) {
    const { data } = await adminClient
      .from('user_profiles')
      .select('id, username, email, full_name, role, allowed_menus, is_email_verified, is_active, last_login, created_at')
      .eq('legacy_id', userId)
      .maybeSingle();
    if (data) return data;
  }

  if (email && EMAIL_REGEX.test(email)) {
    const { data } = await adminClient
      .from('user_profiles')
      .select('id, username, email, full_name, role, allowed_menus, is_email_verified, is_active, last_login, created_at')
      .ilike('email', email)
      .maybeSingle();
    if (data) return data;
  }

  return null;
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get('Origin');

  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: buildCorsHeaders(origin, req.headers) });
  }

  if (req.method !== 'POST') {
    return jsonResponse({ success: false, error: 'Method Not Allowed' }, 405, origin);
  }

  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return jsonResponse(
        { success: false, error: 'Sesi autentikasi Supabase diperlukan. Silakan login kembali sebagai Super Admin.' },
        401,
        origin
      );
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
    const supabaseAnonKey =
      Deno.env.get('SUPABASE_ANON_KEY') ??
      Deno.env.get('SUPABASE_PUBLISHABLE_KEY') ??
      '';
    const supabaseServiceRoleKey =
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ??
      Deno.env.get('SUPABASE_SECRET_KEY') ??
      '';

    if (!supabaseUrl || !supabaseAnonKey || !supabaseServiceRoleKey) {
      return jsonResponse(
        { success: false, error: 'Konfigurasi environment Supabase Edge Function belum lengkap.' },
        500,
        origin
      );
    }

    // 1. Verify caller JWT using anon client
    const callerClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
      auth: { persistSession: false, autoRefreshToken: false }
    });

    const { data: callerAuth, error: callerErr } = await callerClient.auth.getUser();
    if (callerErr || !callerAuth.user) {
      return jsonResponse(
        { success: false, error: 'Token sesi login tidak valid atau telah berakhir. Silakan login kembali.' },
        401,
        origin
      );
    }

    // 2. Verify caller is active Super Admin from authoritative public.user_profiles
    // Query via callerClient (RLS allows id = auth.uid()) so it works identically across legacy & sb_secret_ keys
    const { data: callerProfile, error: callerProfileErr } = await callerClient
      .from('user_profiles')
      .select('id, role, is_active, full_name, email')
      .eq('id', callerAuth.user.id)
      .single();

    const adminClient = createClient(supabaseUrl, supabaseServiceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false }
    });

    if (callerProfileErr || !callerProfile) {
      return jsonResponse(
        {
          success: false,
          error: callerProfileErr
            ? `Gagal memverifikasi profil "${callerAuth.user.email || callerAuth.user.id}" di user_profiles: ${callerProfileErr.message} (${callerProfileErr.code || 'ERR'}).`
            : `Profil akun "${callerAuth.user.email || callerAuth.user.id}" belum ada di tabel public.user_profiles Supabase.`
        },
        403,
        origin
      );
    }

    if (!callerProfile.is_active) {
      return jsonResponse(
        {
          success: false,
          error: `Akun "${callerProfile.email}" berstatus non-aktif (is_active = false) di public.user_profiles Supabase.`
        },
        403,
        origin
      );
    }

    if (callerProfile.role !== 'Super Admin') {
      return jsonResponse(
        {
          success: false,
          error: `Akses ditolak: role "${callerProfile.email}" di public.user_profiles saat ini adalah "${callerProfile.role}", bukan "Super Admin".`
        },
        403,
        origin
      );
    }

    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object') {
      return jsonResponse({ success: false, error: 'Payload permintaan tidak valid.' }, 400, origin);
    }

    const action = String(body.action || '').trim().toUpperCase();

    // -------------------------------------------------------------------------
    // ACTION: CREATE
    // -------------------------------------------------------------------------
    if (action === 'CREATE') {
      const username = String(body.username || '').trim();
      const fullName = String(body.namaLengkap || body.fullName || '').trim();
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');
      const role = String(body.role || 'Viewer').trim();
      const allowedMenus = sanitizeAllowedMenus(body.allowedMenus);
      const isActive = body.isActive !== false;
      const legacyId = body.legacyId ? String(body.legacyId).trim() : null;

      if (!username || /\s/.test(username) || username.length < 3 || username.length > 64) {
        return jsonResponse(
          { success: false, error: 'Username wajib 3–64 karakter tanpa spasi.' },
          400,
          origin
        );
      }

      if (!fullName || fullName.length < 2) {
        return jsonResponse({ success: false, error: 'Nama Lengkap wajib diisi.' }, 400, origin);
      }

      if (!email || !EMAIL_REGEX.test(email)) {
        return jsonResponse({ success: false, error: 'Format alamat email tidak valid.' }, 400, origin);
      }

      if (password.length < 8) {
        return jsonResponse(
          { success: false, error: 'Password minimal 8 karakter untuk akun Supabase Auth.' },
          400,
          origin
        );
      }

      if (!VALID_ROLES.includes(role as (typeof VALID_ROLES)[number])) {
        return jsonResponse({ success: false, error: 'Role pengguna tidak valid.' }, 400, origin);
      }

      if (allowedMenus.length === 0) {
        return jsonResponse(
          { success: false, error: 'Pilih minimal 1 menu navigasi pada Hak Akses Sistem.' },
          400,
          origin
        );
      }

      // Check duplicate username/email in user_profiles before creating auth user
      const { data: existingUsername } = await adminClient
        .from('user_profiles')
        .select('id, username')
        .ilike('username', username)
        .maybeSingle();
      if (existingUsername) {
        return jsonResponse(
          { success: false, error: `Username "${username}" sudah digunakan di Supabase.` },
          409,
          origin
        );
      }

      const { data: existingEmail } = await adminClient
        .from('user_profiles')
        .select('id, email')
        .ilike('email', email)
        .maybeSingle();
      if (existingEmail) {
        return jsonResponse(
          { success: false, error: `Email "${email}" sudah terdaftar di Supabase.` },
          409,
          origin
        );
      }

      // Create user in Supabase Auth (email_confirm: true so user can log in immediately)
      let newAuthId: string | null = null;
      let createdFreshAuthUser = false;

      const { data: createdAuth, error: createAuthErr } = await adminClient.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        ban_duration: isActive ? 'none' : '876600h',
        user_metadata: {
          full_name: fullName,
          username
        }
      });

      if (!createAuthErr && createdAuth?.user) {
        newAuthId = createdAuth.user.id;
        createdFreshAuthUser = true;
      } else {
        const msg = createAuthErr?.message || 'Gagal mendaftarkan akun di Supabase Auth.';
        if (/already been registered|already exists/i.test(msg)) {
          // Recover orphaned auth.users row (exists in Auth without a user_profiles row)
          const { data: listData } = await adminClient.auth.admin.listUsers({ page: 1, perPage: 1000 });
          const matchedAuth = listData?.users?.find(
            u => String(u.email || '').toLowerCase() === email
          );
          if (matchedAuth?.id) {
            await adminClient.auth.admin.updateUserById(matchedAuth.id, {
              password,
              email_confirm: true,
              ban_duration: isActive ? 'none' : '876600h',
              user_metadata: { full_name: fullName, username }
            });
            newAuthId = matchedAuth.id;
          } else {
            return jsonResponse(
              { success: false, error: `Email "${email}" sudah terdaftar di Supabase Auth.` },
              400,
              origin
            );
          }
        } else {
          return jsonResponse({ success: false, error: msg }, 400, origin);
        }
      }

      if (!newAuthId) {
        return jsonResponse(
          { success: false, error: 'Gagal memperoleh ID akun dari Supabase Auth.' },
          400,
          origin
        );
      }

      const profilePayload = {
        id: newAuthId,
        username,
        email,
        full_name: fullName,
        role,
        allowed_menus: allowedMenus,
        is_email_verified: isActive,
        is_active: isActive
      };

      // Upsert authoritative user_profiles row (handles auth triggers / existing rows cleanly)
      let { data: insertedProfile, error: profileInsertErr } = await adminClient
        .from('user_profiles')
        .upsert(profilePayload, { onConflict: 'id' })
        .select('id, username, email, full_name, role, allowed_menus, is_email_verified, is_active, last_login, created_at')
        .single();

      // Fallback to callerClient (active Super Admin JWT permitted by RLS pol_user_profiles_insert)
      if (profileInsertErr || !insertedProfile) {
        const retryRes = await callerClient
          .from('user_profiles')
          .upsert(profilePayload, { onConflict: 'id' })
          .select('id, username, email, full_name, role, allowed_menus, is_email_verified, is_active, last_login, created_at')
          .single();
        if (!retryRes.error && retryRes.data) {
          insertedProfile = retryRes.data;
          profileInsertErr = null;
        } else if (retryRes.error) {
          profileInsertErr = retryRes.error;
        }
      }

      if (profileInsertErr || !insertedProfile) {
        // Rollback newly created auth user only if we just created it in this call
        if (createdFreshAuthUser) {
          await adminClient.auth.admin.deleteUser(newAuthId);
        }
        const detailParts = [
          profileInsertErr?.code ? `[${profileInsertErr.code}]` : '',
          profileInsertErr?.message || '',
          profileInsertErr?.details ? `(${profileInsertErr.details})` : ''
        ].filter(Boolean);
        return jsonResponse(
          {
            success: false,
            error: detailParts.length > 0
              ? `Gagal menyimpan profil di user_profiles: ${detailParts.join(' ')}`
              : 'Gagal menyimpan profil pengguna di database Supabase.'
          },
          400,
          origin
        );
      }

      // Clean up legacy managed invitation metadata row if upgrading an existing local/metadata account
      if (legacyId) {
        await adminClient
          .from('user_invitations')
          .delete()
          .eq('token_hash', `MANAGED_USER::${legacyId}`);
      }

      await adminClient.from('system_audit_logs').insert({
        username: callerProfile.full_name,
        role: callerProfile.role,
        performed_by: callerProfile.id,
        aksi: 'CREATE_USER_ACCOUNT',
        target: email,
        detail: `Membuat akun Supabase Auth "${username}" (${fullName}) dengan role ${role} (${allowedMenus.length} menu).`,
        status: 'SUCCESS'
      });

      return jsonResponse(
        {
          success: true,
          user: formatProfileToUser(insertedProfile)
        },
        200,
        origin
      );
    }

    // -------------------------------------------------------------------------
    // ACTION: UPDATE
    // -------------------------------------------------------------------------
    if (action === 'UPDATE') {
      const targetUserId = String(body.userId || '').trim();
      const username = String(body.username || '').trim();
      const fullName = String(body.namaLengkap || body.fullName || '').trim();
      const email = String(body.email || '').trim().toLowerCase();
      const password = body.password !== undefined ? String(body.password) : '';
      const role = String(body.role || '').trim();
      const allowedMenus = sanitizeAllowedMenus(body.allowedMenus);
      const isActive = body.isActive !== undefined ? Boolean(body.isActive) : true;

      const targetProfile = await resolveTargetProfile(adminClient, targetUserId, email);
      if (!targetProfile) {
        return jsonResponse(
          { success: false, error: 'Akun pengguna tidak ditemukan di Supabase.' },
          404,
          origin
        );
      }

      if (!username || /\s/.test(username)) {
        return jsonResponse({ success: false, error: 'Username tidak boleh kosong atau mengandung spasi.' }, 400, origin);
      }

      if (!fullName || !email || !EMAIL_REGEX.test(email)) {
        return jsonResponse({ success: false, error: 'Nama Lengkap dan Email valid wajib diisi.' }, 400, origin);
      }

      if (!VALID_ROLES.includes(role as (typeof VALID_ROLES)[number])) {
        return jsonResponse({ success: false, error: 'Role pengguna tidak valid.' }, 400, origin);
      }

      if (allowedMenus.length === 0) {
        return jsonResponse(
          { success: false, error: 'Pilih minimal 1 menu navigasi pada Hak Akses Sistem.' },
          400,
          origin
        );
      }

      if (password && password.length < 8) {
        return jsonResponse(
          { success: false, error: 'Password baru minimal 8 karakter untuk akun Supabase Auth.' },
          400,
          origin
        );
      }

      // Guard against self-demotion or self-deactivation
      if (targetProfile.id === callerProfile.id && (role !== targetProfile.role || !isActive)) {
        return jsonResponse(
          { success: false, error: 'Super Admin tidak dapat menurunkan role atau menonaktifkan akunnya sendiri.' },
          400,
          origin
        );
      }

      // Check duplicate username / email against OTHER users
      const { data: dupUser } = await adminClient
        .from('user_profiles')
        .select('id')
        .ilike('username', username)
        .neq('id', targetProfile.id)
        .maybeSingle();
      if (dupUser) {
        return jsonResponse(
          { success: false, error: `Username "${username}" sudah digunakan akun lain.` },
          409,
          origin
        );
      }

      const { data: dupEmail } = await adminClient
        .from('user_profiles')
        .select('id')
        .ilike('email', email)
        .neq('id', targetProfile.id)
        .maybeSingle();
      if (dupEmail) {
        return jsonResponse(
          { success: false, error: `Email "${email}" sudah digunakan akun lain.` },
          409,
          origin
        );
      }

      // Update Supabase Auth credentials if password, email, or active status changed
      const authUpdates: Record<string, unknown> = {
        user_metadata: { full_name: fullName, username }
      };
      if (email !== String(targetProfile.email).toLowerCase()) {
        authUpdates.email = email;
        authUpdates.email_confirm = true;
      }
      if (password) {
        authUpdates.password = password;
      }
      if (targetProfile.id !== callerProfile.id) {
        authUpdates.ban_duration = isActive ? 'none' : '876600h';
      }

      const { error: authUpdateErr } = await adminClient.auth.admin.updateUserById(
        targetProfile.id,
        authUpdates
      );

      if (authUpdateErr) {
        return jsonResponse(
          { success: false, error: authUpdateErr.message || 'Gagal memperbarui akun di Supabase Auth.' },
          400,
          origin
        );
      }

      const updatePayload = {
        username,
        email,
        full_name: fullName,
        role,
        allowed_menus: allowedMenus,
        is_active: isActive,
        is_email_verified: isActive
      };

      let { data: updatedProfile, error: profileUpdateErr } = await adminClient
        .from('user_profiles')
        .update(updatePayload)
        .eq('id', targetProfile.id)
        .select('id, username, email, full_name, role, allowed_menus, is_email_verified, is_active, last_login, created_at')
        .single();

      if (profileUpdateErr || !updatedProfile) {
        const retryRes = await callerClient
          .from('user_profiles')
          .update(updatePayload)
          .eq('id', targetProfile.id)
          .select('id, username, email, full_name, role, allowed_menus, is_email_verified, is_active, last_login, created_at')
          .single();
        if (!retryRes.error && retryRes.data) {
          updatedProfile = retryRes.data;
          profileUpdateErr = null;
        } else if (retryRes.error) {
          profileUpdateErr = retryRes.error;
        }
      }

      if (profileUpdateErr || !updatedProfile) {
        const detailParts = [
          profileUpdateErr?.code ? `[${profileUpdateErr.code}]` : '',
          profileUpdateErr?.message || '',
          profileUpdateErr?.details ? `(${profileUpdateErr.details})` : ''
        ].filter(Boolean);
        return jsonResponse(
          {
            success: false,
            error: detailParts.length > 0
              ? `Gagal memperbarui profil di user_profiles: ${detailParts.join(' ')}`
              : 'Gagal memperbarui profil pengguna di database Supabase.'
          },
          400,
          origin
        );
      }

      await adminClient.from('system_audit_logs').insert({
        username: callerProfile.full_name,
        role: callerProfile.role,
        performed_by: callerProfile.id,
        aksi: 'UPDATE_USER_ACCESS',
        target: email,
        detail: `Memperbarui akun "${username}" (${role}, aktif: ${isActive}${password ? ', password diperbarui' : ''}).`,
        status: 'SUCCESS'
      });

      return jsonResponse(
        {
          success: true,
          user: formatProfileToUser(updatedProfile)
        },
        200,
        origin
      );
    }

    // -------------------------------------------------------------------------
    // ACTION: TOGGLE_ACTIVE
    // -------------------------------------------------------------------------
    if (action === 'TOGGLE_ACTIVE') {
      const targetUserId = String(body.userId || '').trim();
      const targetEmail = body.email ? String(body.email).trim().toLowerCase() : undefined;
      const targetProfile = await resolveTargetProfile(adminClient, targetUserId, targetEmail);

      if (!targetProfile) {
        return jsonResponse(
          { success: false, error: 'Akun pengguna tidak ditemukan di Supabase.' },
          404,
          origin
        );
      }

      if (targetProfile.id === callerProfile.id) {
        return jsonResponse(
          { success: false, error: 'Tidak dapat menonaktifkan akun Super Admin yang sedang aktif digunakan.' },
          400,
          origin
        );
      }

      const nextActive = !Boolean(targetProfile.is_active);

      const { error: authErr } = await adminClient.auth.admin.updateUserById(targetProfile.id, {
        ban_duration: nextActive ? 'none' : '876600h'
      });

      if (authErr) {
        return jsonResponse(
          { success: false, error: authErr.message || 'Gagal memperbarui status akun di Supabase Auth.' },
          400,
          origin
        );
      }

      let { data: updatedProfile, error: updateErr } = await adminClient
        .from('user_profiles')
        .update({
          is_active: nextActive,
          is_email_verified: nextActive
        })
        .eq('id', targetProfile.id)
        .select('id, username, email, full_name, role, allowed_menus, is_email_verified, is_active, last_login, created_at')
        .single();

      if (updateErr || !updatedProfile) {
        const retryRes = await callerClient
          .from('user_profiles')
          .update({
            is_active: nextActive,
            is_email_verified: nextActive
          })
          .eq('id', targetProfile.id)
          .select('id, username, email, full_name, role, allowed_menus, is_email_verified, is_active, last_login, created_at')
          .single();
        if (!retryRes.error && retryRes.data) {
          updatedProfile = retryRes.data;
          updateErr = null;
        } else if (retryRes.error) {
          updateErr = retryRes.error;
        }
      }

      if (updateErr || !updatedProfile) {
        const detailParts = [
          updateErr?.code ? `[${updateErr.code}]` : '',
          updateErr?.message || '',
          updateErr?.details ? `(${updateErr.details})` : ''
        ].filter(Boolean);
        return jsonResponse(
          {
            success: false,
            error: detailParts.length > 0
              ? `Gagal memperbarui status aktif pada user_profiles: ${detailParts.join(' ')}`
              : 'Gagal memperbarui status aktif pada user_profiles.'
          },
          400,
          origin
        );
      }

      await adminClient.from('system_audit_logs').insert({
        username: callerProfile.full_name,
        role: callerProfile.role,
        performed_by: callerProfile.id,
        aksi: 'VERIFY_USER_EMAIL',
        target: String(targetProfile.email),
        detail: `Status akun "${targetProfile.username}" diubah menjadi: ${nextActive ? 'Aktif' : 'Nonaktif'}.`,
        status: 'SUCCESS'
      });

      return jsonResponse(
        {
          success: true,
          isActive: nextActive,
          user: formatProfileToUser(updatedProfile)
        },
        200,
        origin
      );
    }

    // -------------------------------------------------------------------------
    // ACTION: DELETE
    // -------------------------------------------------------------------------
    if (action === 'DELETE') {
      const targetUserId = String(body.userId || '').trim();
      const targetEmail = body.email ? String(body.email).trim().toLowerCase() : undefined;
      const targetProfile = await resolveTargetProfile(adminClient, targetUserId, targetEmail);

      if (!targetProfile) {
        return jsonResponse(
          { success: false, error: 'Akun pengguna tidak ditemukan di Supabase.' },
          404,
          origin
        );
      }

      if (targetProfile.id === callerProfile.id) {
        return jsonResponse(
          { success: false, error: 'Tidak dapat menghapus akun Super Admin yang sedang aktif digunakan.' },
          400,
          origin
        );
      }

      const targetUsername = String(targetProfile.username || '').toLowerCase();
      if (targetUsername === 'admin' || targetUsername === 'superadmin') {
        return jsonResponse(
          { success: false, error: 'Akun Administrator utama dilindungi dan tidak dapat dihapus.' },
          400,
          origin
        );
      }

      const { error: deleteErr } = await adminClient.auth.admin.deleteUser(targetProfile.id);
      if (deleteErr) {
        return jsonResponse(
          { success: false, error: deleteErr.message || 'Gagal menghapus akun dari Supabase Auth.' },
          400,
          origin
        );
      }

      await adminClient.from('system_audit_logs').insert({
        username: callerProfile.full_name,
        role: callerProfile.role,
        performed_by: callerProfile.id,
        aksi: 'DELETE_USER_ACCOUNT',
        target: String(targetProfile.email),
        detail: `Menghapus akun Supabase Auth "${targetProfile.username}" (${targetProfile.full_name}).`,
        status: 'SUCCESS'
      });

      return jsonResponse(
        {
          success: true,
          deletedId: targetProfile.id
        },
        200,
        origin
      );
    }

    return jsonResponse(
      { success: false, error: `Aksi "${action}" tidak dikenali.` },
      400,
      origin
    );
  } catch (err) {
    console.error('[admin-manage-user] Unhandled error:', err);
    return jsonResponse(
      { success: false, error: 'Terjadi kesalahan internal saat memproses akun pengguna di server.' },
      500,
      origin
    );
  }
});
