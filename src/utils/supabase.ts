/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { createClient, SupabaseClient } from '@supabase/supabase-js';

/**
 * Normalizes environment values in case a `.env` line (`KEY=VALUE`) or surrounding quotes
 * were accidentally pasted into a Secret field.
 */
function sanitizeEnvValue(raw: string | undefined, expectedKeys: string[]): string {
  let value = (raw || '').trim();
  for (const key of expectedKeys) {
    const prefix = `${key}=`;
    if (value.startsWith(prefix)) {
      value = value.slice(prefix.length).trim();
    }
  }
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    value = value.slice(1, -1).trim();
  }
  return value;
}

/**
 * Supabase configuration using Vite environment variables:
 * - VITE_SUPABASE_URL
 * - VITE_SUPABASE_PUBLISHABLE_KEY (with fallback to VITE_SUPABASE_ANON_KEY)
 */
const rawSupabaseUrl: string =
  typeof import.meta !== 'undefined' && import.meta.env
    ? import.meta.env.VITE_SUPABASE_URL || ''
    : '';

const rawSupabasePublishableKey: string =
  typeof import.meta !== 'undefined' && import.meta.env
    ? import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || ''
    : '';

const rawSupabaseAnonKey: string =
  typeof import.meta !== 'undefined' && import.meta.env
    ? import.meta.env.VITE_SUPABASE_ANON_KEY || ''
    : '';

const supabaseUrl: string = sanitizeEnvValue(rawSupabaseUrl, [
  'VITE_SUPABASE_URL',
  'SUPABASE_URL'
]);

const supabasePublishableKey: string =
  sanitizeEnvValue(rawSupabasePublishableKey, [
    'VITE_SUPABASE_PUBLISHABLE_KEY',
    'SUPABASE_PUBLISHABLE_KEY'
  ]) ||
  sanitizeEnvValue(rawSupabaseAnonKey, [
    'VITE_SUPABASE_ANON_KEY',
    'SUPABASE_ANON_KEY'
  ]);

/**
 * Defensive check to ensure a Supabase secret/service_role key is NEVER used in frontend code.
 */
function isForbiddenSecretKey(key: string): boolean {
  if (!key) return false;
  if (key.startsWith('sb_secret_')) return true;
  const parts = key.split('.');
  if (parts.length === 3) {
    try {
      const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
      const decoded =
        typeof atob === 'function'
          ? atob(base64)
          : Buffer.from(base64, 'base64').toString('utf-8');
      const payload = JSON.parse(decoded) as { role?: string };
      if (payload?.role === 'service_role') {
        return true;
      }
    } catch {
      // Non-JWT publishable key (e.g. sb_publishable_...) is valid
    }
  }
  return false;
}

const hasUnsafeSecretKey = isForbiddenSecretKey(supabasePublishableKey);
if (hasUnsafeSecretKey) {
  console.error(
    '[Supabase Security] Secret / service_role key terdeteksi pada variabel frontend dan ditolak otomatis. Gunakan hanya VITE_SUPABASE_PUBLISHABLE_KEY atau VITE_SUPABASE_ANON_KEY.'
  );
}

/**
 * Checks whether Supabase environment variables have been safely set with a public/publishable key.
 */
export const isSupabaseConfigured = (): boolean => {
  return Boolean(
    !hasUnsafeSecretKey &&
    supabaseUrl &&
    /^https?:\/\//i.test(supabaseUrl) &&
    supabasePublishableKey &&
    supabasePublishableKey.length > 10
  );
};

/**
 * Fallback dummy configuration to prevent runtime crashes if env vars are not yet configured.
 */
const fallbackUrl = 'https://placeholder-project.supabase.co';
const fallbackKey = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.e30.placeholder';

/**
 * The initialized Supabase client singleton for use throughout the application.
 * Note: Never pass or store service_role or admin secret keys on the frontend.
 */
export const supabase: SupabaseClient = createClient(
  isSupabaseConfigured() ? supabaseUrl : fallbackUrl,
  isSupabaseConfigured() ? supabasePublishableKey : fallbackKey,
  {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true
    },
    realtime: {
      params: {
        eventsPerSecond: 10
      }
    }
  }
);

/**
 * Translates PostgreSQL / PostgREST / RLS / Supabase Auth errors into clear, user-friendly messages.
 */
export function formatSupabaseError(error: unknown, fallback = 'Terjadi kendala saat berkomunikasi dengan Supabase.'): string {
  if (!error) return fallback;
  const errObj = typeof error === 'object' ? (error as Record<string, unknown>) : null;
  const code = errObj && typeof errObj.code === 'string' ? errObj.code : '';
  const rawMessage =
    errObj && typeof errObj.message === 'string'
      ? errObj.message
      : error instanceof Error
        ? error.message
        : String(error);

  if (rawMessage.includes('PENOLAKAN KEAMANAN')) {
    return rawMessage;
  }
  if (
    code === '42501' ||
    code === 'PGRST301' ||
    /row-level security|permission denied|insufficient_privilege/i.test(rawMessage)
  ) {
    return 'Akses ditolak oleh kebijakan keamanan database (RLS). Pastikan sesi login Supabase aktif dan peran akun Anda memiliki kewenangan untuk aksi ini.';
  }
  if (code === '23505' || /duplicate key/i.test(rawMessage)) {
    return 'Data dengan identitas yang sama sudah terdaftar di database.';
  }
  if (code === '23503' || /foreign key/i.test(rawMessage)) {
    return 'Referensi data terkait tidak ditemukan atau masih digunakan oleh entitas lain.';
  }
  if (/JWT expired|invalid jwt|AuthSessionMissingError/i.test(rawMessage)) {
    return 'Sesi autentikasi Supabase telah berakhir. Silakan masuk kembali.';
  }
  if (/Failed to fetch|NetworkError|fetch failed/i.test(rawMessage)) {
    return 'Gagal menjangkau server Supabase. Perubahan diamankan secara lokal dan dapat disinkronkan saat koneksi pulih.';
  }
  return rawMessage || fallback;
}

/**
 * Returns the current configuration status without exposing sensitive key contents.
 */
export const getSupabaseConfig = () => {
  return {
    isConfigured: isSupabaseConfigured(),
    url: supabaseUrl || null,
    hasPublishableKey: Boolean(supabasePublishableKey && !hasUnsafeSecretKey)
  };
};
