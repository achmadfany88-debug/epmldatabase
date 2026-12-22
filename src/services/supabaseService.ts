/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { RealtimeChannel } from '@supabase/supabase-js';
import { supabase, isSupabaseConfigured } from '../utils/supabase';

export interface SupabaseConnectionStatus {
  isConfigured: boolean;
  isConnected: boolean;
  hasAuthSession: boolean;
  authEmail?: string;
  storageBucketReady: boolean;
  storageMessage: string;
  message: string;
  timestamp: string;
}

export type RealtimeChangePayload<T = Record<string, unknown>> = {
  eventType: 'INSERT' | 'UPDATE' | 'DELETE' | '*';
  new: T;
  old: T;
  schema: string;
  table: string;
  commit_timestamp: string;
};

export const EPML_STORAGE_BUCKET = 'epml-evidence';

/**
 * Service providing database operations, Supabase Storage health checks,
 * and Supabase Realtime event listeners.
 */
export class SupabaseService {
  static get client() {
    return supabase;
  }

  /**
   * Checks whether the `epml-evidence` Supabase Storage bucket is reachable.
   */
  static async checkStorageBucketHealth(
    bucketName: string = EPML_STORAGE_BUCKET
  ): Promise<{ ready: boolean; message: string }> {
    if (!isSupabaseConfigured()) {
      return {
        ready: false,
        message: 'Supabase belum dikonfigurasi. Unggah media menggunakan penyimpanan lokal (Base64/IndexedDB) + Google Drive.'
      };
    }

    try {
      const { error } = await supabase.storage.from(bucketName).list('', { limit: 1 });
      if (error) {
        return {
          ready: false,
          message: `Bucket "${bucketName}" belum dapat diakses (${error.message}). Pastikan migration 0002 & login Supabase Auth aktif.`
        };
      }
      return {
        ready: true,
        message: `Bucket private "${bucketName}" terhubung dan siap menerima upload bukti lapangan.`
      };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        ready: false,
        message: `Kendala koneksi Storage "${bucketName}": ${msg}`
      };
    }
  }

  /**
   * Check whether environment variables are set and Supabase + Storage are reachable.
   */
  static async checkConnection(): Promise<SupabaseConnectionStatus> {
    const timestamp = new Date().toISOString();

    if (!isSupabaseConfigured()) {
      return {
        isConfigured: false,
        isConnected: false,
        hasAuthSession: false,
        storageBucketReady: false,
        storageMessage: 'Mode Lokal Aktif (Storage fallback ke localStorage/IndexedDB + Google Drive).',
        message:
          'Variabel lingkungan VITE_SUPABASE_URL dan VITE_SUPABASE_ANON_KEY / VITE_SUPABASE_PUBLISHABLE_KEY belum dikonfigurasi di Secrets AI Studio.',
        timestamp
      };
    }

    try {
      const { data: sessionData, error } = await supabase.auth.getSession();
      if (error) {
        return {
          isConfigured: true,
          isConnected: false,
          hasAuthSession: false,
          storageBucketReady: false,
          storageMessage: 'Storage tidak dapat diperiksa karena koneksi Supabase gagal.',
          message: `Koneksi Supabase gagal dihubungi: ${error.message}`,
          timestamp
        };
      }

      const authUser = sessionData.session?.user || null;
      const storageHealth = await this.checkStorageBucketHealth(EPML_STORAGE_BUCKET);

      return {
        isConfigured: true,
        isConnected: true,
        hasAuthSession: Boolean(authUser),
        authEmail: authUser?.email || undefined,
        storageBucketReady: storageHealth.ready,
        storageMessage: storageHealth.message,
        message: authUser
          ? `Terhubung ke Supabase sebagai ${authUser.email || authUser.id}. Siap sinkronisasi & migrasi data.`
          : 'Endpoint Supabase terjangkau, namun sesi Supabase Auth belum aktif (login dengan akun Supabase untuk akses tulis/migrasi sesuai RLS).',
        timestamp
      };
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      return {
        isConfigured: true,
        isConnected: false,
        hasAuthSession: false,
        storageBucketReady: false,
        storageMessage: 'Storage gagal dijangkau.',
        message: `Terjadi kendala saat menghubungkan ke Supabase: ${message}`,
        timestamp
      };
    }
  }

  static subscribeToTable<T = Record<string, unknown>>(
    table: string,
    onEvent: (payload: RealtimeChangePayload<T>) => void,
    options?: {
      event?: 'INSERT' | 'UPDATE' | 'DELETE' | '*';
      schema?: string;
      filter?: string;
    }
  ): () => void {
    if (!isSupabaseConfigured()) {
      return () => {};
    }

    const event = options?.event || '*';
    const schema = options?.schema || 'public';
    const channelName = `realtime:${schema}:${table}:${Math.random().toString(36).slice(2, 7)}`;

    const channel: RealtimeChannel = supabase
      .channel(channelName)
      .on(
        'postgres_changes' as never,
        {
          event,
          schema,
          table,
          ...(options?.filter ? { filter: options.filter } : {})
        },
        (payload: unknown) => {
          onEvent(payload as RealtimeChangePayload<T>);
        }
      )
      .subscribe((_status, err) => {
        if (err) {
          console.warn(`[Supabase Realtime] Channel ${channelName} error:`, err);
        }
      });

    return () => {
      supabase.removeChannel(channel);
    };
  }

  static subscribeToBroadcast<T = Record<string, unknown>>(
    channelName: string,
    eventName: string,
    onMessage: (payload: T) => void
  ): {
    send: (payload: T) => Promise<void>;
    unsubscribe: () => void;
  } {
    if (!isSupabaseConfigured()) {
      return {
        send: async () => {},
        unsubscribe: () => {}
      };
    }

    const channel: RealtimeChannel = supabase.channel(channelName);

    channel
      .on(
        'broadcast' as never,
        { event: eventName } as never,
        (eventObj: { payload: T }) => {
          onMessage(eventObj.payload);
        }
      )
      .subscribe();

    return {
      send: async (payload: T) => {
        await channel.send({
          type: 'broadcast',
          event: eventName,
          payload
        });
      },
      unsubscribe: () => {
        supabase.removeChannel(channel);
      }
    };
  }

  static async executeQuery<T>(
    queryFn: (client: typeof supabase) => Promise<{ data: T | null; error: unknown }>
  ): Promise<{ data: T | null; error: string | null }> {
    if (!isSupabaseConfigured()) {
      return {
        data: null,
        error: 'Supabase belum dikonfigurasi dengan VITE_SUPABASE_URL dan VITE_SUPABASE_ANON_KEY.'
      };
    }

    try {
      const res = await queryFn(supabase);
      if (res.error) {
        const errorMsg =
          typeof res.error === 'object' && res.error && 'message' in res.error
            ? String((res.error as { message: unknown }).message)
            : String(res.error);
        return { data: null, error: errorMsg };
      }
      return { data: res.data, error: null };
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      return { data: null, error: message };
    }
  }
}
