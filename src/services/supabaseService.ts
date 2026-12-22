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
  realtimeReady: boolean;
  realtimeMessage: string;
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

export interface GlobalSyncSignal {
  scope: string;
  ts: number;
  senderId: string;
}

export const EPML_STORAGE_BUCKET = 'epml-evidence';
const GLOBAL_SYNC_CHANNEL_NAME = 'epml-global-sync-v1';
const GLOBAL_SYNC_EVENT_NAME = 'epml-data-changed';
const CLIENT_TAB_ID = `tab-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

let sharedBroadcastChannel: RealtimeChannel | null = null;
let sharedBroadcastJoined = false;
const globalSyncListeners = new Set<(signal: GlobalSyncSignal) => void>();

function ensureSharedBroadcastChannel(): RealtimeChannel | null {
  if (!isSupabaseConfigured()) return null;
  if (sharedBroadcastChannel) return sharedBroadcastChannel;

  const ch = supabase.channel(GLOBAL_SYNC_CHANNEL_NAME, {
    config: {
      broadcast: { self: false, ack: false }
    }
  });

  ch.on(
    'broadcast' as never,
    { event: GLOBAL_SYNC_EVENT_NAME } as never,
    (msg: { payload?: GlobalSyncSignal }) => {
      const payload = msg?.payload;
      if (!payload || payload.senderId === CLIENT_TAB_ID) return;
      globalSyncListeners.forEach(listener => {
        try {
          listener(payload);
        } catch {
          // isolate listener errors
        }
      });
    }
  ).subscribe((status, err) => {
    sharedBroadcastJoined = status === 'SUBSCRIBED';
    if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || err) {
      sharedBroadcastJoined = false;
      console.warn('[Supabase Realtime] Global sync channel status:', status, err || '');
    }
  });

  sharedBroadcastChannel = ch;
  return ch;
}

/**
 * Service providing database operations, Supabase Storage health checks,
 * and resilient Supabase Realtime (postgres_changes + cross-device broadcast) sync.
 */
export class SupabaseService {
  static get client() {
    return supabase;
  }

  /**
   * Probes whether Supabase Realtime WebSocket can connect and subscribe cleanly.
   */
  static async checkRealtimeHealth(
    timeoutMs: number = 3500
  ): Promise<{ ready: boolean; message: string }> {
    if (!isSupabaseConfigured()) {
      return {
        ready: false,
        message: 'Mode lokal aktif (Realtime Supabase nonaktif).'
      };
    }

    return new Promise(resolve => {
      let settled = false;
      const probeName = `epml-health-probe-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const channel = supabase.channel(probeName);

      const finish = (ready: boolean, message: string) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        supabase.removeChannel(channel);
        resolve({ ready, message });
      };

      const timer = setTimeout(() => {
        finish(
          false,
          'Koneksi WebSocket Realtime timeout (>3,5 dtk). Sinkronisasi otomatis tetap berjalan via polling & focus refresh.'
        );
      }, timeoutMs);

      channel.subscribe((status, err) => {
        if (status === 'SUBSCRIBED') {
          finish(
            true,
            'WebSocket Realtime aktif (Broadcast antar-browser & Postgres Changes siap sinkron instan).'
          );
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          finish(
            false,
            `Realtime terkendala (${err?.message || status}). Sinkronisasi tetap terjaga via auto-refresh berkala.`
          );
        }
      });
    });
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
   * Check whether environment variables are set and Supabase DB, Storage, and Realtime are reachable.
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
        realtimeReady: false,
        realtimeMessage: 'Mode Lokal Aktif.',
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
          realtimeReady: false,
          realtimeMessage: 'Realtime tidak dapat diperiksa karena koneksi Supabase gagal.',
          message: `Koneksi Supabase gagal dihubungi: ${error.message}`,
          timestamp
        };
      }

      const authUser = sessionData.session?.user || null;
      const [storageHealth, realtimeHealth, publicViewProbe] = await Promise.all([
        this.checkStorageBucketHealth(EPML_STORAGE_BUCKET),
        this.checkRealtimeHealth(),
        supabase.from('v_public_bantuan').select('id', { count: 'exact', head: true })
      ]);

      const publicViewNote = publicViewProbe.error
        ? ` • Tampilan Publik (v_public_bantuan): Belum aktif (${publicViewProbe.error.message}).`
        : ` • Tampilan Publik (v_public_bantuan): Aktif (${publicViewProbe.count ?? 0} data bantuan terbaca lintas website/browser).`;

      return {
        isConfigured: true,
        isConnected: true,
        hasAuthSession: Boolean(authUser),
        authEmail: authUser?.email || undefined,
        storageBucketReady: storageHealth.ready,
        storageMessage: storageHealth.message,
        realtimeReady: realtimeHealth.ready,
        realtimeMessage: `${realtimeHealth.message}${publicViewNote}`,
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
        realtimeReady: false,
        realtimeMessage: 'Realtime gagal dijangkau.',
        message: `Terjadi kendala saat menghubungkan ke Supabase: ${message}`,
        timestamp
      };
    }
  }

  /**
   * Subscribes to the shared cross-browser/cross-device Supabase Realtime Broadcast channel.
   * Works immediately across Chrome, Edge, and all devices even if Postgres publication is not yet altered.
   */
  static subscribeGlobalSync(onSignal: (signal: GlobalSyncSignal) => void): () => void {
    if (!isSupabaseConfigured()) return () => {};
    globalSyncListeners.add(onSignal);
    ensureSharedBroadcastChannel();
    return () => {
      globalSyncListeners.delete(onSignal);
      if (globalSyncListeners.size === 0 && sharedBroadcastChannel) {
        supabase.removeChannel(sharedBroadcastChannel);
        sharedBroadcastChannel = null;
        sharedBroadcastJoined = false;
      }
    };
  }

  /**
   * Broadcasts a lightweight sync ping to all other connected browsers & devices over Supabase Realtime.
   */
  static async broadcastGlobalSync(scope: string = 'all'): Promise<void> {
    if (!isSupabaseConfigured()) return;
    try {
      const ch = ensureSharedBroadcastChannel();
      if (!ch) return;
      const payload: GlobalSyncSignal = {
        scope,
        ts: Date.now(),
        senderId: CLIENT_TAB_ID
      };
      if (sharedBroadcastJoined) {
        await ch.send({
          type: 'broadcast',
          event: GLOBAL_SYNC_EVENT_NAME,
          payload
        });
      } else {
        // Fallback short-lived send after subscribe completes
        setTimeout(() => {
          if (sharedBroadcastChannel) {
            void sharedBroadcastChannel.send({
              type: 'broadcast',
              event: GLOBAL_SYNC_EVENT_NAME,
              payload
            });
          }
        }, 450);
      }
    } catch (err) {
      console.warn('[Supabase Realtime] Broadcast ping skipped:', err);
    }
  }

  static subscribeToTable<T = Record<string, unknown>>(
    table: string,
    onEvent: (payload: RealtimeChangePayload<T>) => void,
    options?: {
      event?: 'INSERT' | 'UPDATE' | 'DELETE' | '*';
      schema?: string;
      filter?: string;
      onStatusChange?: (status: string) => void;
    }
  ): () => void {
    if (!isSupabaseConfigured()) {
      return () => {};
    }

    const event = options?.event || '*';
    const schema = options?.schema || 'public';
    const channelName = `realtime:${schema}:${table}:${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 6)}`;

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
      .subscribe((status, err) => {
        if (options?.onStatusChange) {
          options.onStatusChange(status);
        }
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
