/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { createClient, SupabaseClient } from '@supabase/supabase-js';

/**
 * Supabase configuration using Vite environment variables:
 * - VITE_SUPABASE_URL
 * - VITE_SUPABASE_PUBLISHABLE_KEY (with fallback to VITE_SUPABASE_ANON_KEY)
 */
const supabaseUrl: string = (
  import.meta.env?.VITE_SUPABASE_URL || ''
).trim();

const supabasePublishableKey: string = (
  import.meta.env?.VITE_SUPABASE_PUBLISHABLE_KEY ||
  import.meta.env?.VITE_SUPABASE_ANON_KEY ||
  ''
).trim();

/**
 * Checks whether Supabase environment variables have been set.
 */
export const isSupabaseConfigured = (): boolean => {
  return Boolean(
    supabaseUrl &&
    supabaseUrl.startsWith('http') &&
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
 * Returns the current configuration status without exposing sensitive key contents.
 */
export const getSupabaseConfig = () => {
  return {
    isConfigured: isSupabaseConfigured(),
    url: supabaseUrl || null,
    hasPublishableKey: Boolean(supabasePublishableKey)
  };
};
