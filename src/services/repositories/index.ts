/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { supabase, isSupabaseConfigured, formatSupabaseError } from '../../utils/supabase';
import { compressImageFile, compressDataUrl } from '../../utils/imageCompression';
import { StorageService } from '../storageService';
import { EPML_STORAGE_BUCKET, SupabaseService } from '../supabaseService';
import { deterministicUuidFromLegacyKey } from '../migrationService';
import {
  BantuanItem,
  KondisiItemBarang,
  KondisiUnitSatuan,
  StatusKondisiFisik,
  VendorItem,
  RiwayatTransaksiVendor,
  JadwalSurveiMonitoringItem,
  ArtikelItem,
  LandingPageConfig,
  SystemAuditLog,
  UserAccount,
  UserRole,
  AdminMenuTab
} from '../../types';

// =============================================================================
// SHARED TYPES, VALIDATORS & PAGINATION CONTRACTS
// =============================================================================

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function canMutateMap(actorRole?: UserRole, actorAllowedMenus?: string[]): boolean {
  if (actorRole === 'Super Admin') return true;
  if (!actorRole || actorRole === 'Auditor' || actorRole === 'Viewer') return false;
  return Array.isArray(actorAllowedMenus) && actorAllowedMenus.includes('MAP');
}

export interface RepositoryResult<T> {
  success: boolean;
  data?: T;
  error?: string;
  source: 'supabase' | 'local_fallback';
}

export interface PaginatedResult<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface ResolvedQrResult {
  bantuan: BantuanItem;
  catalogItems: KondisiItemBarang[];
  globalUnitIndex: number;
  totalRecipientUnits: number;
  matchedItem: KondisiItemBarang;
  matchedUnit: KondisiUnitSatuan;
}

export type QrRpcUpdateMode =
  | 'UPDATE_SATUAN_UNIT'
  | 'SAME_ITEM_ALL_UNITS'
  | 'EDIT_SEKALIGUS_ALL';

export interface QrOfflineQueueEntry {
  idempotencyKey: string;
  qrCode: string;
  bantuanId: string;
  nomorUrut: number;
  updateMode: QrRpcUpdateMode;
  kondisiFisik: StatusKondisiFisik;
  catatan: string;
  photoUrls: string[];
  latitude?: number;
  longitude?: number;
  actorName: string;
  queuedAt: string;
  syncStatus: 'PENDING' | 'SYNCED' | 'FAILED';
  lastError?: string;
}

export type EpmlKategoriMedia =
  | 'FOTO_PENERIMA'
  | 'BUKTI_PENYALURAN_VENDOR'
  | 'BUKTI_SERAH_TERIMA_BAST'
  | 'FOTO_MONITORING';

export interface MediaAssetRecord {
  id: string;
  storageBucket: string;
  storagePath: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  checksumSha256?: string;
  archiveStatus: 'LOCAL_ONLY' | 'PENDING_DRIVE_SYNC' | 'ARCHIVED_TO_DRIVE' | 'SYNC_FAILED';
  driveFileId?: string;
  driveWebViewLink?: string;
  signedUrl?: string;
  createdAt: string;
}

const QR_OFFLINE_QUEUE_STORAGE_KEY = 'bi_epml_qr_offline_sync_queue_v1';

// Deterministic FNV-1a hash helper for QR update idempotency keys
export function generateQrUpdateIdempotencyKey(params: {
  qrCode: string;
  kondisiFisik: StatusKondisiFisik;
  catatan: string;
  timestampMinuteIso: string;
}): string {
  const raw = `${params.qrCode.trim().toUpperCase()}|${params.kondisiFisik}|${params.catatan.trim()}|${params.timestampMinuteIso}`;
  let hash = 0x811c9dc5;
  for (let i = 0; i < raw.length; i++) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `qr-idem-${(hash >>> 0).toString(16).padStart(8, '0')}-${params.qrCode.replace(/[^A-Za-z0-9_-]/g, '')}`;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Gagal membaca file sebagai DataURL.'));
      }
    };
    reader.onerror = () => reject(new Error('FileReader gagal memproses file.'));
    reader.readAsDataURL(file);
  });
}

// =============================================================================
// 1. BANTUAN REPOSITORY (Aligned 100% with 202611090001_epml_core_schema.sql)
// =============================================================================

const BANTUAN_SELECT_COLUMNS = `
  id, legacy_id, nama_penerima, pic_asesmen, kategori_inisiatif, status_asesmen,
  alamat, kabupaten_kota, latitude, longitude, no_hp, kategori_lembaga,
  kategori_bantuan, bentuk_bantuan, jenis_barang, daftar_jenis_barang,
  spesifikasi_barang_json, detail_bantuan, qty, satuan, vendor_penyedia,
  daftar_vendor_json, daftar_barang_vendor_json, harga_satuan, nominal_bantuan,
  status_tahap, status_kondisi_fisik, catatan_kondisi_fisik,
  tanggal_penyaluran, tanggal_jadwal_monitoring, triwulan, tahun,
  drive_metadata, is_deleted, deleted_at, created_at, updated_at
`;

const BANTUAN_PUBLIC_SELECT_COLUMNS = `
  id, legacy_id, nama_penerima, pic_asesmen, kategori_inisiatif, status_asesmen,
  alamat, kabupaten_kota, latitude, longitude, kategori_lembaga,
  kategori_bantuan, bentuk_bantuan, jenis_barang, daftar_jenis_barang,
  spesifikasi_barang_json, detail_bantuan, qty, satuan, vendor_penyedia,
  daftar_vendor_json, daftar_barang_vendor_json, harga_satuan, nominal_bantuan,
  status_tahap, status_kondisi_fisik, catatan_kondisi_fisik,
  tanggal_penyaluran, tanggal_jadwal_monitoring, triwulan, tahun,
  drive_metadata, created_at, updated_at
`;

const NO_LIVE_SESSION_ERROR =
  'Sesi login Supabase tidak aktif (mode lokal). Silakan Logout lalu masuk kembali menggunakan Email akun Supabase Anda agar data tersimpan di server & terlihat di semua browser/website.';

async function hasLiveSupabaseWriteSession(): Promise<boolean> {
  if (!isSupabaseConfigured()) return false;
  try {
    const { data, error } = await supabase.auth.getSession();
    return !error && Boolean(data.session?.user?.id);
  } catch {
    return false;
  }
}

function mapDbRowToBantuanItem(
  row: Record<string, any>,
  existingLocal?: BantuanItem
): BantuanItem {
  const legacyKey = row.legacy_id || row.id;
  const driveMeta = (row.drive_metadata && typeof row.drive_metadata === 'object'
    ? row.drive_metadata
    : {}) as Record<string, any>;

  const resolvedStatusAsesmen =
    row.status_asesmen || existingLocal?.statusAsesmen || 'Disetujui';
  const isPrognosaStatus = resolvedStatusAsesmen !== 'Disetujui';

  return {
    ...(existingLocal || ({} as BantuanItem)),
    id: legacyKey,
    namaPenerima: row.nama_penerima,
    picAsesmen: row.pic_asesmen || existingLocal?.picAsesmen || 'Tim EPML BI Jatim',
    kategoriInisiatif: row.kategori_inisiatif || existingLocal?.kategoriInisiatif || 'BI Driven',
    statusAsesmen: resolvedStatusAsesmen,
    alamat: row.alamat || existingLocal?.alamat || '',
    kabupatenKota: row.kabupaten_kota || existingLocal?.kabupatenKota || 'Kota Surabaya',
    latitude: Number(row.latitude ?? existingLocal?.latitude ?? -7.2575),
    longitude: Number(row.longitude ?? existingLocal?.longitude ?? 112.7521),
    noHp: row.no_hp || existingLocal?.noHp || '',
    kategoriLembaga: row.kategori_lembaga || existingLocal?.kategoriLembaga || 'UMKM / Koperasi',
    kategoriBantuan: row.kategori_bantuan || existingLocal?.kategoriBantuan || 'Pemberdayaan Masyarakat',
    bentukBantuan: row.bentuk_bantuan || existingLocal?.bentukBantuan || 'Barang',
    jenisBarang: row.jenis_barang || existingLocal?.jenisBarang,
    daftarJenisBarang: Array.isArray(row.daftar_jenis_barang)
      ? row.daftar_jenis_barang
      : existingLocal?.daftarJenisBarang,
    spesifikasiBarangList: Array.isArray(row.spesifikasi_barang_json) && row.spesifikasi_barang_json.length > 0
      ? row.spesifikasi_barang_json
      : existingLocal?.spesifikasiBarangList,
    detailBantuan: row.detail_bantuan || existingLocal?.detailBantuan || '',
    qty: Number(row.qty || existingLocal?.qty || 1),
    satuan: row.satuan || existingLocal?.satuan || 'Unit',
    vendorPenyedia: isPrognosaStatus
      ? ''
      : (row.vendor_penyedia || existingLocal?.vendorPenyedia || 'Vendor Rekanan EPML'),
    daftarVendor: isPrognosaStatus
      ? []
      : (Array.isArray(row.daftar_vendor_json) && row.daftar_vendor_json.length > 0
          ? row.daftar_vendor_json
          : existingLocal?.daftarVendor),
    daftarBarangVendor:
      Array.isArray(row.daftar_barang_vendor_json) && row.daftar_barang_vendor_json.length > 0
        ? row.daftar_barang_vendor_json
        : existingLocal?.daftarBarangVendor,
    hargaSatuan: Number(row.harga_satuan ?? existingLocal?.hargaSatuan ?? 0),
    nominalBantuan: Number(row.nominal_bantuan ?? existingLocal?.nominalBantuan ?? 0),
    statusTahap: row.status_tahap || existingLocal?.statusTahap || 'Pengadaan',
    statusPembayaranVendor:
      driveMeta.statusPembayaranVendor === 'Sudah Dibayar' ||
      driveMeta.statusPembayaranVendor === 'Belum Dibayar'
        ? driveMeta.statusPembayaranVendor
        : existingLocal?.statusPembayaranVendor || 'Belum Dibayar',
    statusKondisiFisik:
      row.status_kondisi_fisik || existingLocal?.statusKondisiFisik || 'Belum Diterima / Tahap Asesmen',
    catatanKondisiFisik: row.catatan_kondisi_fisik || existingLocal?.catatanKondisiFisik || '',
    tanggalPencatatan:
      driveMeta.tanggalPencatatan ||
      existingLocal?.tanggalPencatatan ||
      (row.created_at ? String(row.created_at).slice(0, 10) : ''),
    tanggalSurvei:
      driveMeta.tanggalSurvei ||
      existingLocal?.tanggalSurvei ||
      '',
    tanggalPenyaluran: driveMeta.tanggalPenyaluranUnset
      ? ''
      : (row.tanggal_penyaluran || existingLocal?.tanggalPenyaluran || ''),
    tanggalJadwalMonitoring:
      row.tanggal_jadwal_monitoring || existingLocal?.tanggalJadwalMonitoring,
    triwulan: driveMeta.triwulanUnset
      ? ''
      : (row.triwulan || existingLocal?.triwulan || ''),
    tahun: Number(row.tahun || existingLocal?.tahun || new Date().getFullYear()),
    driveYearFolderId: driveMeta.driveYearFolderId || existingLocal?.driveYearFolderId,
    driveYearFolderName: driveMeta.driveYearFolderName || existingLocal?.driveYearFolderName,
    driveRecipientFolderId: driveMeta.driveRecipientFolderId || existingLocal?.driveRecipientFolderId,
    driveRecipientFolderName:
      driveMeta.driveRecipientFolderName || existingLocal?.driveRecipientFolderName,
    driveRecipientFolderUrl:
      driveMeta.driveRecipientFolderUrl || existingLocal?.driveRecipientFolderUrl,
    driveUploadedPhotoMap:
      driveMeta.driveUploadedPhotoMap || existingLocal?.driveUploadedPhotoMap,
    driveLastSyncedAt: driveMeta.driveLastSyncedAt || existingLocal?.driveLastSyncedAt,
    riwayatAktivitas: existingLocal?.riwayatAktivitas || [],
    createdAt: row.created_at || existingLocal?.createdAt || new Date().toISOString(),
    updatedAt: row.updated_at || existingLocal?.updatedAt || new Date().toISOString()
  };
}

export const bantuanRepository = {
  async list(params?: {
    page?: number;
    pageSize?: number;
    tahun?: number;
    kabupatenKota?: string;
    statusTahap?: string;
    search?: string;
  }): Promise<RepositoryResult<PaginatedResult<BantuanItem>>> {
    const page = Math.max(1, params?.page || 1);
    const pageSize = Math.min(1000, Math.max(1, params?.pageSize || 500));

    if (isSupabaseConfigured()) {
      try {
        let query = supabase
          .from('bantuan')
          .select(BANTUAN_SELECT_COLUMNS, { count: 'exact' })
          .eq('is_deleted', false)
          .is('deleted_at', null)
          .order('created_at', { ascending: true })
          .order('id', { ascending: true });

        if (params?.tahun) query = query.eq('tahun', params.tahun);
        if (params?.kabupatenKota) query = query.eq('kabupaten_kota', params.kabupatenKota);
        if (params?.statusTahap) query = query.eq('status_tahap', params.statusTahap);
        if (params?.search?.trim()) {
          const q = params.search.trim().replace(/[(),%]/g, ' ').trim();
          if (q) {
            query = query.or(
              `nama_penerima.ilike.%${q}%,legacy_id.ilike.%${q}%,kabupaten_kota.ilike.%${q}%`
            );
          }
        }

        const from = (page - 1) * pageSize;
        const to = from + pageSize - 1;
        const { data, error, count } = await query.range(from, to);

        if (!error && Array.isArray(data)) {
          if (data.length === 0) {
            return {
              success: true,
              source: 'supabase',
              data: {
                items: [],
                total: 0,
                page,
                pageSize
              }
            };
          }
          const localAll = StorageService.getBantuanList();
          const localMap = new Map(localAll.map(item => [item.id, item]));
          const bantuanUuids = data.map((r: Record<string, any>) => r.id).filter(Boolean);

          // Batch-hydrate child items, physical units, and private Storage signed URLs from Supabase
          const itemsByBantuanId = new Map<string, Record<string, any>[]>();
          const unitsByItemId = new Map<string, Record<string, any>[]>();
          const mediaByBantuanId = new Map<
            string,
            Record<EpmlKategoriMedia, string[]>
          >();

          if (bantuanUuids.length > 0) {
            const [itemsRes, unitsRes, mediaRes] = await Promise.all([
              supabase
                .from('bantuan_items')
                .select(
                  'id, legacy_id, bantuan_id, unit_index, nama_barang, jenis_barang, spesifikasi, qty, satuan, vendor_penyedia, kondisi, catatan, kode_qr_range, updated_by_name, updated_at'
                )
                .in('bantuan_id', bantuanUuids)
                .order('unit_index', { ascending: true }),
              supabase
                .from('bantuan_unit_satuan')
                .select(
                  'id, legacy_unit_id, bantuan_id, item_id, unit_number, global_unit_index, kode_qr_unit, nama_unit, kondisi, catatan, updated_by_name, tanggal_verifikasi_lapangan, updated_at'
                )
                .in('bantuan_id', bantuanUuids)
                .order('global_unit_index', { ascending: true }),
              supabase
                .from('bantuan_media')
                .select('bantuan_id, kategori_media, urutan, media_assets(storage_path)')
                .in('bantuan_id', bantuanUuids)
                .order('urutan', { ascending: true })
            ]);

            if (!unitsRes.error && unitsRes.data) {
              for (const u of unitsRes.data as Record<string, any>[]) {
                const list = unitsByItemId.get(u.item_id) || [];
                list.push(u);
                unitsByItemId.set(u.item_id, list);
              }
            }

            if (!itemsRes.error && itemsRes.data) {
              for (const it of itemsRes.data as Record<string, any>[]) {
                const list = itemsByBantuanId.get(it.bantuan_id) || [];
                list.push(it);
                itemsByBantuanId.set(it.bantuan_id, list);
              }
            }

            if (!mediaRes.error && mediaRes.data && mediaRes.data.length > 0) {
              const rawPaths: string[] = [];
              for (const m of mediaRes.data as Record<string, any>[]) {
                const asset = Array.isArray(m.media_assets) ? m.media_assets[0] : m.media_assets;
                if (asset?.storage_path) rawPaths.push(asset.storage_path);
              }

              const signedMap = new Map<string, string>();
              if (rawPaths.length > 0) {
                const uniquePaths = Array.from(new Set(rawPaths));
                const { data: signedBatch } = await supabase.storage
                  .from(EPML_STORAGE_BUCKET)
                  .createSignedUrls(uniquePaths, 60 * 60 * 24); // 24h signed URL
                if (signedBatch) {
                  for (const entry of signedBatch) {
                    if (entry.path && entry.signedUrl) {
                      signedMap.set(entry.path, entry.signedUrl);
                    }
                  }
                }
              }

              for (const m of mediaRes.data as Record<string, any>[]) {
                const asset = Array.isArray(m.media_assets) ? m.media_assets[0] : m.media_assets;
                const signedUrl = asset?.storage_path ? signedMap.get(asset.storage_path) : undefined;
                if (!signedUrl) continue;
                const cat = m.kategori_media as EpmlKategoriMedia;
                const bucket = mediaByBantuanId.get(m.bantuan_id) || {
                  FOTO_PENERIMA: [],
                  BUKTI_PENYALURAN_VENDOR: [],
                  BUKTI_SERAH_TERIMA_BAST: [],
                  FOTO_MONITORING: []
                };
                if (bucket[cat] && !bucket[cat].includes(signedUrl)) {
                  bucket[cat].push(signedUrl);
                }
                mediaByBantuanId.set(m.bantuan_id, bucket);
              }
            }
          }

          const mapped = data.map((row: Record<string, any>) => {
            const legacyKey = row.legacy_id || row.id;
            const baseItem = mapDbRowToBantuanItem(row, localMap.get(legacyKey));
            const dbItems = itemsByBantuanId.get(row.id);

            if (dbItems && dbItems.length > 0) {
              baseItem.kondisiPerItem = dbItems.map((it, idx) => {
                const dbUnits = unitsByItemId.get(it.id) || [];
                return {
                  itemId: it.legacy_id || `${legacyKey}-ITM-${String(idx + 1).padStart(2, '0')}`,
                  unitIndex: Number(it.unit_index || idx + 1),
                  namaBarang: it.nama_barang,
                  jenisBarang: it.jenis_barang || undefined,
                  spesifikasi: it.spesifikasi || undefined,
                  qty: Number(it.qty || 1),
                  satuan: it.satuan || 'Unit',
                  vendorPenyedia: it.vendor_penyedia || baseItem.vendorPenyedia,
                  kondisi: (it.kondisi || baseItem.statusKondisiFisik) as StatusKondisiFisik,
                  catatan: it.catatan || undefined,
                  kodeQrUnit: it.kode_qr_range || undefined,
                  updatedBy: it.updated_by_name || undefined,
                  updatedAt: it.updated_at || undefined,
                  rincianUnit: dbUnits.map(u => ({
                    unitId: u.legacy_unit_id || u.id,
                    unitNumber: Number(u.unit_number),
                    globalUnitIndex: Number(u.global_unit_index),
                    kodeQrUnit: u.kode_qr_unit,
                    namaUnit: u.nama_unit || `${it.nama_barang} — Unit #${u.unit_number}`,
                    kondisi: (u.kondisi || baseItem.statusKondisiFisik) as StatusKondisiFisik,
                    catatan: u.catatan || '',
                    updatedBy: u.updated_by_name || undefined,
                    updatedAt: u.tanggal_verifikasi_lapangan || u.updated_at || undefined
                  }))
                };
              });
            }

            const dbMedia = mediaByBantuanId.get(row.id);
            if (dbMedia) {
              if (dbMedia.FOTO_PENERIMA.length > 0) {
                baseItem.fotoPenerimaList = dbMedia.FOTO_PENERIMA;
                baseItem.fotoPenerimaUrl = dbMedia.FOTO_PENERIMA[0];
              }
              if (dbMedia.BUKTI_PENYALURAN_VENDOR.length > 0) {
                baseItem.buktiPenyaluranVendorList = dbMedia.BUKTI_PENYALURAN_VENDOR;
                baseItem.buktiPenyaluranVendorUrl = dbMedia.BUKTI_PENYALURAN_VENDOR[0];
              }
              if (dbMedia.BUKTI_SERAH_TERIMA_BAST.length > 0) {
                baseItem.buktiSerahTerimaBastList = dbMedia.BUKTI_SERAH_TERIMA_BAST;
                baseItem.buktiSerahTerimaBastUrl = dbMedia.BUKTI_SERAH_TERIMA_BAST[0];
              }
              if (dbMedia.FOTO_MONITORING.length > 0) {
                baseItem.fotoMonitoringList = dbMedia.FOTO_MONITORING;
                baseItem.fotoMonitoringUrl = dbMedia.FOTO_MONITORING[0];
              }
            }

            return baseItem;
          });

          return {
            success: true,
            source: 'supabase',
            data: {
              items: mapped,
              total: count ?? mapped.length,
              page,
              pageSize
            }
          };
        }
      } catch (err) {
        console.warn('[bantuanRepository.list] Falling back to local storage:', err);
      }
    }

    let all = StorageService.getBantuanList();
    if (params?.tahun) all = all.filter(b => b.tahun === params.tahun);
    if (params?.kabupatenKota) all = all.filter(b => b.kabupatenKota === params.kabupatenKota);
    if (params?.statusTahap) all = all.filter(b => b.statusTahap === params.statusTahap);
    if (params?.search?.trim()) {
      const q = params.search.trim().toLowerCase();
      all = all.filter(
        b =>
          b.namaPenerima.toLowerCase().includes(q) ||
          b.id.toLowerCase().includes(q) ||
          b.kabupatenKota.toLowerCase().includes(q)
      );
    }
    const start = (page - 1) * pageSize;
    return {
      success: true,
      source: 'local_fallback',
      data: {
        items: all.slice(start, start + pageSize),
        total: all.length,
        page,
        pageSize
      }
    };
  },

  /**
   * Fetches all active bantuan rows from Supabase across pages (chunk size 500)
   * so dashboards and totals never silently truncate past 500 records.
   */
  async listAll(maxRows: number = 5000): Promise<RepositoryResult<BantuanItem[]>> {
    const chunkSize = 500;
    const hardLimit = Math.min(10000, Math.max(chunkSize, maxRows));
    const collected: BantuanItem[] = [];
    let page = 1;
    let total = 0;

    while (collected.length < hardLimit) {
      const res = await this.list({ page, pageSize: chunkSize });
      if (res.source !== 'supabase' || !res.data) {
        if (page === 1) {
          return {
            success: res.success,
            source: res.source,
            error: res.error,
            data: res.data?.items || StorageService.getBantuanList()
          };
        }
        break;
      }
      total = res.data.total;
      collected.push(...res.data.items);
      if (res.data.items.length < chunkSize || collected.length >= total) {
        break;
      }
      page++;
    }

    return {
      success: true,
      source: 'supabase',
      data: collected.slice(0, hardLimit)
    };
  },

  /**
   * Public/anon-safe read for unauthenticated visitors (Landing Page, Map, Tracking, Kalender)
   * on any browser/device/website. Queries `v_public_bantuan` (no PII `no_hp`) first,
   * paginating in chunks of 500 so public stats stay accurate beyond 500 records.
   */
  async listPublic(limit: number = 5000): Promise<RepositoryResult<BantuanItem[]>> {
    const safeLimit = Math.min(10000, Math.max(1, limit));
    const chunkSize = Math.min(500, safeLimit);

    if (isSupabaseConfigured()) {
      const localAll = StorageService.getBantuanList();
      const localMap = new Map(localAll.map(item => [item.id, item]));

      let viewFailureMsg: string | undefined;
      try {
        const collected: Record<string, any>[] = [];
        let offset = 0;
        let viewErrOut: { code?: string; message?: string } | null = null;

        while (offset < safeLimit) {
          const { data: viewData, error: viewErr } = await supabase
            .from('v_public_bantuan')
            .select(BANTUAN_PUBLIC_SELECT_COLUMNS)
            .order('created_at', { ascending: true })
            .order('id', { ascending: true })
            .range(offset, Math.min(offset + chunkSize - 1, safeLimit - 1));

          if (viewErr) {
            viewErrOut = viewErr;
            break;
          }
          if (!Array.isArray(viewData) || viewData.length === 0) {
            break;
          }
          collected.push(...viewData);
          if (viewData.length < chunkSize) break;
          offset += chunkSize;
        }

        if (!viewErrOut) {
          return {
            success: true,
            source: 'supabase',
            data: collected.map((row: Record<string, any>) => {
              const legacyKey = row.legacy_id || row.id;
              return mapDbRowToBantuanItem(row, localMap.get(legacyKey));
            })
          };
        }
        const viewErr = viewErrOut;
        if (viewErr) {
          viewFailureMsg = formatSupabaseError(viewErr);
          console.warn(
            '[bantuanRepository.listPublic] v_public_bantuan error:',
            viewErr.code,
            viewErr.message
          );
        }
      } catch (err) {
        viewFailureMsg = formatSupabaseError(err);
        console.warn('[bantuanRepository.listPublic] v_public_bantuan unavailable, trying fallback:', err);
      }

      try {
        const { data: directData, error: directErr } = await supabase
          .from('bantuan')
          .select(BANTUAN_PUBLIC_SELECT_COLUMNS)
          .eq('is_deleted', false)
          .is('deleted_at', null)
          .order('created_at', { ascending: true })
          .order('id', { ascending: true })
          .limit(safeLimit);

        if (!directErr && Array.isArray(directData) && (!viewFailureMsg || directData.length > 0)) {
          return {
            success: true,
            source: 'supabase',
            data: directData.map((row: Record<string, any>) => {
              const legacyKey = row.legacy_id || row.id;
              return mapDbRowToBantuanItem(row, localMap.get(legacyKey));
            })
          };
        }
      } catch (err) {
        console.warn('[bantuanRepository.listPublic] Fallback to local storage:', err);
      }

      if (viewFailureMsg) {
        return {
          success: false,
          source: 'local_fallback',
          error: viewFailureMsg,
          data: StorageService.getBantuanList().slice(0, safeLimit)
        };
      }
    }

    return {
      success: true,
      source: 'local_fallback',
      data: StorageService.getBantuanList().slice(0, safeLimit)
    };
  },

  async findByIdOrLegacyId(idOrLegacyId: string): Promise<RepositoryResult<BantuanItem | null>> {
    const cleanId = idOrLegacyId.trim();
    if (!cleanId) return { success: false, error: 'ID bantuan kosong.', source: 'local_fallback' };

    const localMatch = StorageService.getBantuanList().find(b => b.id === cleanId) || null;

    if (isSupabaseConfigured()) {
      try {
        const isUuid = UUID_REGEX.test(cleanId);
        const query = supabase
          .from('bantuan')
          .select(BANTUAN_SELECT_COLUMNS)
          .eq('is_deleted', false);

        const { data, error } = isUuid
          ? await query.or(`id.eq.${cleanId},legacy_id.eq.${cleanId}`).maybeSingle()
          : await query.eq('legacy_id', cleanId).maybeSingle();

        if (!error && data) {
          return {
            success: true,
            source: 'supabase',
            data: mapDbRowToBantuanItem(data, localMatch || undefined)
          };
        }
      } catch (err) {
        console.warn('[bantuanRepository.findByIdOrLegacyId] Fallback to local:', err);
      }
    }

    return {
      success: true,
      source: 'local_fallback',
      data: localMatch
    };
  },

  async save(
    item: BantuanItem,
    actorName: string = 'Admin',
    actorRole?: UserRole,
    actorAllowedMenus?: string[]
  ): Promise<RepositoryResult<BantuanItem>> {
    await StorageService.saveBantuan(item, actorName);

    if (isSupabaseConfigured()) {
      const hasSession = await hasLiveSupabaseWriteSession();
      if (!hasSession) {
        return {
          success: false,
          data: item,
          error: NO_LIVE_SESSION_ERROR,
          source: 'local_fallback'
        };
      }
      try {
        const driveMetadataPayload = {
          driveYearFolderId: item.driveYearFolderId,
          driveYearFolderName: item.driveYearFolderName,
          driveRecipientFolderId: item.driveRecipientFolderId,
          driveRecipientFolderName: item.driveRecipientFolderName,
          driveRecipientFolderUrl: item.driveRecipientFolderUrl,
          driveUploadedPhotoMap: item.driveUploadedPhotoMap,
          driveLastSyncedAt: item.driveLastSyncedAt,
          statusPembayaranVendor: item.statusPembayaranVendor || 'Belum Dibayar',
          tanggalPencatatan: item.tanggalPencatatan || '',
          tanggalSurvei: item.tanggalSurvei || '',
          tanggalPenyaluranUnset: !item.tanggalPenyaluran,
          triwulanUnset: !item.triwulan
        };

        // Check existing row first so UPDATE does not trigger INSERT RLS policy (critical for PIC role)
        const { data: existingRow } = await supabase
          .from('bantuan')
          .select('id')
          .eq('legacy_id', item.id)
          .maybeSingle();

        const hasFullRekapAccess =
          actorRole === 'Super Admin' ||
          actorRole === 'Admin Operasional' ||
          (Array.isArray(actorAllowedMenus) && actorAllowedMenus.includes('REKAP'));
        const isPicRole = actorRole === 'PIC Asesmen & Lapangan' && !hasFullRekapAccess;
        let savedRowId: string | null = existingRow?.id || null;
        let writeError: unknown = null;

        if (existingRow?.id) {
          const updatePayload = isPicRole
            ? {
                // Strictly PIC-allowlisted columns per trg_guard_bantuan_pic_update
                status_asesmen: item.statusAsesmen || 'Disetujui',
                status_tahap: item.statusTahap || 'Pengadaan',
                status_kondisi_fisik: item.statusKondisiFisik || 'Belum Diterima / Tahap Asesmen',
                catatan_kondisi_fisik: item.catatanKondisiFisik || null,
                latitude: Number(item.latitude ?? -7.2575),
                longitude: Number(item.longitude ?? 112.7521),
                tanggal_jadwal_monitoring: item.tanggalJadwalMonitoring || null,
                drive_metadata: driveMetadataPayload
              }
            : {
                nama_penerima: item.namaPenerima,
                pic_asesmen: item.picAsesmen || actorName,
                kategori_inisiatif: item.kategoriInisiatif || 'BI Driven',
                status_asesmen: item.statusAsesmen || 'Disetujui',
                alamat: item.alamat || '-',
                kabupaten_kota: item.kabupatenKota || 'Kota Surabaya',
                latitude: Number(item.latitude ?? -7.2575),
                longitude: Number(item.longitude ?? 112.7521),
                no_hp: item.noHp || null,
                kategori_lembaga: item.kategoriLembaga || 'UMKM / Koperasi',
                kategori_bantuan: item.kategoriBantuan || 'Pemberdayaan Masyarakat',
                bentuk_bantuan: item.bentukBantuan || 'Barang',
                jenis_barang: item.jenisBarang || null,
                daftar_jenis_barang: item.daftarJenisBarang || null,
                spesifikasi_barang_json: item.spesifikasiBarangList || [],
                detail_bantuan: item.detailBantuan || '-',
                qty: Math.max(1, Number(item.qty) || 1),
                satuan: item.satuan || 'Unit',
                vendor_penyedia: item.vendorPenyedia || null,
                daftar_vendor_json: item.daftarVendor || [],
                daftar_barang_vendor_json: item.daftarBarangVendor || [],
                harga_satuan: Number(item.hargaSatuan || 0),
                nominal_bantuan: Number(item.nominalBantuan || 0),
                status_tahap: item.statusTahap || 'Pengadaan',
                status_kondisi_fisik: item.statusKondisiFisik || 'Belum Diterima / Tahap Asesmen',
                catatan_kondisi_fisik: item.catatanKondisiFisik || null,
                tanggal_penyaluran: item.tanggalPenyaluran || item.tanggalPencatatan || new Date().toISOString().slice(0, 10),
                tanggal_jadwal_monitoring: item.tanggalJadwalMonitoring || null,
                triwulan: item.triwulan || 'Q1',
                tahun: Number(item.tahun) || new Date().getFullYear(),
                drive_metadata: driveMetadataPayload,
                is_deleted: false,
                deleted_at: null
              };

          const { error } = await supabase
            .from('bantuan')
            .update(updatePayload)
            .eq('id', existingRow.id);
          writeError = error;
        } else {
          const insertPayload = {
            legacy_id: item.id,
            nama_penerima: item.namaPenerima,
            pic_asesmen: item.picAsesmen || actorName,
            kategori_inisiatif: item.kategoriInisiatif || 'BI Driven',
            status_asesmen: item.statusAsesmen || 'Disetujui',
            alamat: item.alamat || '-',
            kabupaten_kota: item.kabupatenKota || 'Kota Surabaya',
            latitude: Number(item.latitude ?? -7.2575),
            longitude: Number(item.longitude ?? 112.7521),
            no_hp: item.noHp || null,
            kategori_lembaga: item.kategoriLembaga || 'UMKM / Koperasi',
            kategori_bantuan: item.kategoriBantuan || 'Pemberdayaan Masyarakat',
            bentuk_bantuan: item.bentukBantuan || 'Barang',
            jenis_barang: item.jenisBarang || null,
            daftar_jenis_barang: item.daftarJenisBarang || null,
            spesifikasi_barang_json: item.spesifikasiBarangList || [],
            detail_bantuan: item.detailBantuan || '-',
            qty: Math.max(1, Number(item.qty) || 1),
            satuan: item.satuan || 'Unit',
            vendor_penyedia: item.vendorPenyedia || null,
            daftar_vendor_json: item.daftarVendor || [],
            daftar_barang_vendor_json: item.daftarBarangVendor || [],
            harga_satuan: Number(item.hargaSatuan || 0),
            nominal_bantuan: Number(item.nominalBantuan || 0),
            status_tahap: item.statusTahap || 'Pengadaan',
            status_kondisi_fisik: item.statusKondisiFisik || 'Belum Diterima / Tahap Asesmen',
            catatan_kondisi_fisik: item.catatanKondisiFisik || null,
            tanggal_penyaluran: item.tanggalPenyaluran || item.tanggalPencatatan || new Date().toISOString().slice(0, 10),
            tanggal_jadwal_monitoring: item.tanggalJadwalMonitoring || null,
            triwulan: item.triwulan || 'Q1',
            tahun: Number(item.tahun) || new Date().getFullYear(),
            drive_metadata: driveMetadataPayload,
            is_deleted: false,
            deleted_at: null
          };

          const { data: insertedRow, error } = await supabase
            .from('bantuan')
            .insert(insertPayload)
            .select('id')
            .single();
          savedRowId = insertedRow?.id || null;
          writeError = error;
        }

        if (!writeError && savedRowId) {
          const bantuanUuid = savedRowId;
          const catalogItems = StorageService.extractItemCatalogForBantuan(item);

          if (isPicRole) {
            // PIC updates only allowed condition/note columns on existing units (respects pol_unit_satuan_update)
            for (const catItem of catalogItems) {
              for (const unit of catItem.rincianUnit || []) {
                const kodeUnit = (
                  unit.kodeQrUnit ||
                  `${item.id}-U${String(unit.globalUnitIndex).padStart(2, '0')}`
                )
                  .trim()
                  .toUpperCase();
                await supabase
                  .from('bantuan_unit_satuan')
                  .update({
                    kondisi: unit.kondisi || item.statusKondisiFisik || 'Baik & Lengkap',
                    catatan: unit.catatan || null,
                    updated_by_name: unit.updatedBy || actorName
                  })
                  .eq('kode_qr_unit', kodeUnit);
              }
            }
          } else {
            // Preserve existing child DB UUIDs so updating an existing bantuan never causes FK violations
            const [{ data: existingItems }, { data: existingUnits }, { data: existingAliases }] =
              await Promise.all([
                supabase
                  .from('bantuan_items')
                  .select('id, legacy_id, unit_index')
                  .eq('bantuan_id', bantuanUuid),
                supabase
                  .from('bantuan_unit_satuan')
                  .select('id, kode_qr_unit, global_unit_index')
                  .eq('bantuan_id', bantuanUuid),
                supabase
                  .from('unit_qr_aliases')
                  .select('id, qr_code')
                  .eq('bantuan_id', bantuanUuid)
              ]);

            const existingItemByLegacy = new Map<string, string>();
            const existingItemByIdx = new Map<number, string>();
            for (const row of (existingItems || []) as Array<{
              id: string;
              legacy_id?: string | null;
              unit_index: number;
            }>) {
              if (row.legacy_id) existingItemByLegacy.set(row.legacy_id, row.id);
              existingItemByIdx.set(Number(row.unit_index), row.id);
            }

            const existingUnitByQr = new Map<string, string>();
            const existingUnitByGlobalIdx = new Map<number, string>();
            for (const row of (existingUnits || []) as Array<{
              id: string;
              kode_qr_unit: string;
              global_unit_index: number;
            }>) {
              existingUnitByQr.set(row.kode_qr_unit, row.id);
              existingUnitByGlobalIdx.set(Number(row.global_unit_index), row.id);
            }

            const existingAliasByCode = new Map<string, string>(
              ((existingAliases || []) as Array<{ id: string; qr_code: string }>).map(row => [
                row.qr_code,
                row.id
              ])
            );

            const itemRows: Record<string, unknown>[] = [];
            const unitRows: Record<string, unknown>[] = [];
            const aliasRows: Record<string, unknown>[] = [];

            catalogItems.forEach((catItem, itemIdx) => {
              const legacyItemId =
                catItem.itemId || `${item.id}-ITM-${String(itemIdx + 1).padStart(2, '0')}`;
              const unitIndex = itemIdx + 1;
              const itemUuid =
                existingItemByLegacy.get(legacyItemId) ||
                existingItemByIdx.get(unitIndex) ||
                deterministicUuidFromLegacyKey('bantuan_item', `${item.id}::${legacyItemId}`);

              itemRows.push({
                id: itemUuid,
                legacy_id: legacyItemId,
                bantuan_id: bantuanUuid,
                unit_index: unitIndex,
                nama_barang: catItem.namaBarang,
                jenis_barang: catItem.jenisBarang || null,
                spesifikasi: catItem.spesifikasi || null,
                qty: Math.max(1, catItem.qty || 1),
                satuan: catItem.satuan || 'Unit',
                harga_satuan: Number(item.hargaSatuan || 0),
                vendor_penyedia: catItem.vendorPenyedia || item.vendorPenyedia || null,
                kondisi: catItem.kondisi || item.statusKondisiFisik || 'Baik & Lengkap',
                catatan: catItem.catatan || null,
                kode_qr_range: catItem.kodeQrUnit || null,
                updated_by_name: catItem.updatedBy || actorName
              });

              for (const unit of catItem.rincianUnit || []) {
                const globalUnitIdx = Math.max(1, unit.globalUnitIndex || 1);
                const kodeUnit = (
                  unit.kodeQrUnit || `${item.id}-U${String(globalUnitIdx).padStart(2, '0')}`
                )
                  .trim()
                  .toUpperCase();
                const unitUuid =
                  existingUnitByQr.get(kodeUnit) ||
                  existingUnitByGlobalIdx.get(globalUnitIdx) ||
                  deterministicUuidFromLegacyKey('unit_satuan', kodeUnit);

                unitRows.push({
                  id: unitUuid,
                  legacy_unit_id: unit.unitId || `${legacyItemId}-U${unit.unitNumber}`,
                  bantuan_id: bantuanUuid,
                  item_id: itemUuid,
                  unit_number: Math.max(1, unit.unitNumber || 1),
                  global_unit_index: globalUnitIdx,
                  kode_qr_unit: kodeUnit,
                  nama_unit: unit.namaUnit || catItem.namaBarang,
                  kondisi: unit.kondisi || item.statusKondisiFisik || 'Baik & Lengkap',
                  catatan: unit.catatan || null,
                  updated_by_name: unit.updatedBy || actorName
                });

                aliasRows.push({
                  id:
                    existingAliasByCode.get(kodeUnit) ||
                    deterministicUuidFromLegacyKey('qr_alias', kodeUnit),
                  qr_code: kodeUnit,
                  unit_id: unitUuid,
                  bantuan_id: bantuanUuid,
                  item_id: itemUuid,
                  is_primary: true,
                  status: 'ACTIVE'
                });
              }
            });

            const childSyncErrors: string[] = [];
            if (itemRows.length > 0) {
              const { error: itemErr } = await supabase
                .from('bantuan_items')
                .upsert(itemRows, { onConflict: 'id' });
              if (itemErr) {
                console.warn('[bantuanRepository.save] bantuan_items sync warning:', itemErr.message);
                childSyncErrors.push(`Rincian barang (bantuan_items): ${formatSupabaseError(itemErr)}`);
              }
            }
            if (unitRows.length > 0) {
              const { error: unitErr } = await supabase
                .from('bantuan_unit_satuan')
                .upsert(unitRows, { onConflict: 'id' });
              if (unitErr) {
                console.warn('[bantuanRepository.save] bantuan_unit_satuan sync warning:', unitErr.message);
                childSyncErrors.push(`Unit satuan (bantuan_unit_satuan): ${formatSupabaseError(unitErr)}`);
              }
            }
            if (aliasRows.length > 0) {
              const { error: aliasErr } = await supabase
                .from('unit_qr_aliases')
                .upsert(aliasRows, { onConflict: 'qr_code' });
              if (aliasErr) {
                console.warn('[bantuanRepository.save] unit_qr_aliases sync warning:', aliasErr.message);
                childSyncErrors.push(`Alias QR (unit_qr_aliases): ${formatSupabaseError(aliasErr)}`);
              }
            }
            if (childSyncErrors.length > 0) {
              void SupabaseService.broadcastGlobalSync('bantuan');
              return {
                success: false,
                data: item,
                error: `Data induk tersimpan, namun sebagian rincian gagal sinkron ke Supabase: ${childSyncErrors.join(' | ')}`,
                source: 'supabase'
              };
            }
          }

          // Sync any local Base64 data-URL photos to Supabase Storage `epml-evidence` so other browsers see them
          try {
            const safeLegacyId = item.id.replace(/[^a-zA-Z0-9_-]/g, '_');
            const photoBuckets: Array<{ kategori: EpmlKategoriMedia; urls: string[] }> = [
              {
                kategori: 'FOTO_PENERIMA',
                urls: item.fotoPenerimaList?.length
                  ? item.fotoPenerimaList
                  : item.fotoPenerimaUrl
                    ? [item.fotoPenerimaUrl]
                    : []
              },
              {
                kategori: 'BUKTI_PENYALURAN_VENDOR',
                urls: item.buktiPenyaluranVendorList?.length
                  ? item.buktiPenyaluranVendorList
                  : item.buktiPenyaluranVendorUrl
                    ? [item.buktiPenyaluranVendorUrl]
                    : []
              },
              {
                kategori: 'BUKTI_SERAH_TERIMA_BAST',
                urls: item.buktiSerahTerimaBastList?.length
                  ? item.buktiSerahTerimaBastList
                  : item.buktiSerahTerimaBastUrl
                    ? [item.buktiSerahTerimaBastUrl]
                    : []
              },
              {
                kategori: 'FOTO_MONITORING',
                urls: item.fotoMonitoringList?.length
                  ? item.fotoMonitoringList
                  : item.fotoMonitoringUrl
                    ? [item.fotoMonitoringUrl]
                    : []
              }
            ];

            for (const bucket of photoBuckets) {
              const limited = bucket.urls.slice(0, 7);
              for (let i = 0; i < limited.length; i++) {
                const rawUrl = limited[i];
                if (!rawUrl) continue;
                const urutan = i + 1;

                // Case A: Already uploaded to Supabase Storage `epml-evidence` (e.g. via MultiPhotoUploader before saving a new bantuan)
                const storageUrlMatch = rawUrl.match(
                  /\/storage\/v1\/object\/(?:sign|public|authenticated)\/epml-evidence\/([^?]+)/i
                );
                if (storageUrlMatch && storageUrlMatch[1]) {
                  const existingPath = decodeURIComponent(storageUrlMatch[1]);
                  let resolvedMediaId: string | null = null;
                  const { data: existingAsset } = await supabase
                    .from('media_assets')
                    .select('id')
                    .eq('storage_path', existingPath)
                    .maybeSingle();

                  if (existingAsset?.id) {
                    resolvedMediaId = existingAsset.id;
                  } else {
                    const fallbackMediaUuid = deterministicUuidFromLegacyKey('media_asset', existingPath);
                    const { data: insertedAsset } = await supabase
                      .from('media_assets')
                      .upsert(
                        {
                          id: fallbackMediaUuid,
                          storage_bucket: EPML_STORAGE_BUCKET,
                          storage_path: existingPath,
                          mime_type: existingPath.toLowerCase().endsWith('.webp')
                            ? 'image/webp'
                            : existingPath.toLowerCase().endsWith('.png')
                              ? 'image/png'
                              : 'image/jpeg',
                          archive_status: item.driveRecipientFolderId
                            ? 'ARCHIVED_TO_DRIVE'
                            : 'PENDING_DRIVE_SYNC'
                        },
                        { onConflict: 'id' }
                      )
                      .select('id')
                      .maybeSingle();
                    resolvedMediaId = insertedAsset?.id || fallbackMediaUuid;
                  }

                  if (resolvedMediaId) {
                    const linkUuid = deterministicUuidFromLegacyKey(
                      'bantuan_media',
                      `${bantuanUuid}::${existingPath}`
                    );
                    await supabase.from('bantuan_media').upsert(
                      {
                        id: linkUuid,
                        bantuan_id: bantuanUuid,
                        media_id: resolvedMediaId,
                        kategori_media: bucket.kategori,
                        urutan
                      },
                      { onConflict: 'id' }
                    );
                  }
                  continue;
                }

                // Case B: Base64 data URL -> compress cleanly & upload to Supabase Storage `epml-evidence`
                if (!rawUrl.startsWith('data:')) continue;
                const compressed = await compressDataUrl(rawUrl, `${bucket.kategori}_${urutan}`, {
                  maxDimension: 1600,
                  maxTargetBytes: 420 * 1024,
                  initialQuality: 0.85,
                  minQuality: 0.72
                });
                if (!compressed) continue;
                const mimeType = compressed.mimeType || 'image/jpeg';
                const ext = compressed.ext || 'jpg';
                const blob = compressed.blob;
                const storagePath = `live/${safeLegacyId}/${bucket.kategori}_${urutan}.${ext}`;
                const mediaUuid = deterministicUuidFromLegacyKey('media_asset', storagePath);
                const linkUuid = deterministicUuidFromLegacyKey(
                  'bantuan_media',
                  `${bantuanUuid}::${storagePath}`
                );

                const { error: upErr } = await supabase.storage
                  .from(EPML_STORAGE_BUCKET)
                  .upload(storagePath, blob, { contentType: mimeType, upsert: true });
                if (upErr) continue;

                const { error: assetErr } = await supabase.from('media_assets').upsert(
                  {
                    id: mediaUuid,
                    storage_bucket: EPML_STORAGE_BUCKET,
                    storage_path: storagePath,
                    mime_type: mimeType,
                    file_size_bytes: blob.size,
                    archive_status: item.driveRecipientFolderId
                      ? 'ARCHIVED_TO_DRIVE'
                      : 'PENDING_DRIVE_SYNC'
                  },
                  { onConflict: 'id' }
                );
                if (!assetErr) {
                  await supabase.from('bantuan_media').upsert(
                    {
                      id: linkUuid,
                      bantuan_id: bantuanUuid,
                      media_id: mediaUuid,
                      kategori_media: bucket.kategori,
                      urutan
                    },
                    { onConflict: 'id' }
                  );
                }
              }
            }
          } catch (mediaSyncErr) {
            console.warn('[bantuanRepository.save] Photo storage sync warning:', mediaSyncErr);
          }

          void SupabaseService.broadcastGlobalSync('bantuan');
          return { success: true, data: item, source: 'supabase' };
        }
        return {
          success: false,
          data: item,
          error: formatSupabaseError(writeError, 'Gagal menyimpan data bantuan ke Supabase.'),
          source: 'local_fallback'
        };
      } catch (err: unknown) {
        return {
          success: false,
          data: item,
          error: formatSupabaseError(err, 'Gagal menyimpan data bantuan ke Supabase.'),
          source: 'local_fallback'
        };
      }
    }

    return { success: true, data: item, source: 'local_fallback' };
  },

  /**
   * Soft-deletes a bantuan record while preserving Google Drive archived photos permanently.
   */
  async softDelete(legacyId: string, actorName: string = 'Admin'): Promise<RepositoryResult<boolean>> {
    StorageService.deleteBantuan(legacyId, actorName);

    if (isSupabaseConfigured()) {
      const hasSession = await hasLiveSupabaseWriteSession();
      if (!hasSession) {
        return {
          success: false,
          data: true,
          error: NO_LIVE_SESSION_ERROR,
          source: 'local_fallback'
        };
      }
      try {
        const { error } = await supabase
          .from('bantuan')
          .update({ is_deleted: true, deleted_at: new Date().toISOString() })
          .eq('legacy_id', legacyId);

        if (!error) {
          void SupabaseService.broadcastGlobalSync('bantuan');
          return { success: true, data: true, source: 'supabase' };
        }
        return {
          success: false,
          data: true,
          error: formatSupabaseError(error, 'Gagal menghapus bantuan di Supabase.'),
          source: 'local_fallback'
        };
      } catch (err: unknown) {
        return {
          success: false,
          data: true,
          error: formatSupabaseError(err, 'Gagal menghapus bantuan di Supabase.'),
          source: 'local_fallback'
        };
      }
    }

    return { success: true, data: true, source: 'local_fallback' };
  }
};

// =============================================================================
// 2. BANTUAN ITEM REPOSITORY (Aligned with 0001 `bantuan_items`)
// =============================================================================

export const bantuanItemRepository = {
  async listByBantuanId(bantuanLegacyId: string): Promise<RepositoryResult<KondisiItemBarang[]>> {
    const localBantuan = StorageService.getBantuanList().find(b => b.id === bantuanLegacyId);
    const localCatalog = localBantuan ? StorageService.extractItemCatalogForBantuan(localBantuan) : [];

    if (isSupabaseConfigured()) {
      try {
        const { data: parentRow } = await supabase
          .from('bantuan')
          .select('id')
          .eq('legacy_id', bantuanLegacyId)
          .maybeSingle();

        if (parentRow?.id) {
          const { data, error } = await supabase
            .from('bantuan_items')
            .select(
              'id, legacy_id, unit_index, nama_barang, jenis_barang, spesifikasi, qty, satuan, vendor_penyedia, kondisi, catatan, kode_qr_range, updated_by_name, updated_at'
            )
            .eq('bantuan_id', parentRow.id)
            .order('unit_index', { ascending: true });

          if (!error && data && data.length > 0) {
            return {
              success: true,
              source: 'supabase',
              data: data.map((row: Record<string, any>, idx: number) => ({
                itemId: row.legacy_id || `${bantuanLegacyId}-ITM-${String(idx + 1).padStart(2, '0')}`,
                unitIndex: Number(row.unit_index || idx + 1),
                namaBarang: row.nama_barang,
                jenisBarang: row.jenis_barang || undefined,
                spesifikasi: row.spesifikasi || undefined,
                qty: Number(row.qty || 1),
                satuan: row.satuan || 'Unit',
                vendorPenyedia:
                  row.vendor_penyedia || localBantuan?.vendorPenyedia || 'Vendor Rekanan EPML',
                kondisi: (row.kondisi || localBantuan?.statusKondisiFisik || 'Baik & Lengkap') as StatusKondisiFisik,
                catatan: row.catatan || undefined,
                kodeQrUnit: row.kode_qr_range || undefined,
                updatedBy: row.updated_by_name || undefined,
                updatedAt: row.updated_at || undefined
              }))
            };
          }
        }
      } catch (err) {
        console.warn('[bantuanItemRepository.listByBantuanId] Fallback to local:', err);
      }
    }

    return { success: true, data: localCatalog, source: 'local_fallback' };
  }
};

// =============================================================================
// 3. UNIT REPOSITORY (Aligned with 0001 `bantuan_unit_satuan`)
// =============================================================================

export const unitRepository = {
  async listUnitsByBantuanId(bantuanLegacyId: string): Promise<RepositoryResult<KondisiUnitSatuan[]>> {
    const localBantuan = StorageService.getBantuanList().find(b => b.id === bantuanLegacyId);
    const localCatalog = localBantuan ? StorageService.extractItemCatalogForBantuan(localBantuan) : [];
    const localUnits: KondisiUnitSatuan[] = localCatalog.flatMap(c => c.rincianUnit || []);

    if (isSupabaseConfigured()) {
      try {
        const { data: parentRow } = await supabase
          .from('bantuan')
          .select('id')
          .eq('legacy_id', bantuanLegacyId)
          .maybeSingle();

        if (parentRow?.id) {
          const { data, error } = await supabase
            .from('bantuan_unit_satuan')
            .select(
              'id, legacy_unit_id, unit_number, global_unit_index, kode_qr_unit, nama_unit, kondisi, catatan, updated_by_name, tanggal_verifikasi_lapangan, updated_at'
            )
            .eq('bantuan_id', parentRow.id)
            .order('global_unit_index', { ascending: true });

          if (!error && data && data.length > 0) {
            return {
              success: true,
              source: 'supabase',
              data: data.map((row: Record<string, any>) => ({
                unitId: row.legacy_unit_id || row.id,
                unitNumber: Number(row.unit_number),
                globalUnitIndex: Number(row.global_unit_index),
                kodeQrUnit: row.kode_qr_unit,
                namaUnit: row.nama_unit || `${bantuanLegacyId} Unit #${row.global_unit_index}`,
                kondisi: row.kondisi as StatusKondisiFisik,
                catatan: row.catatan || '',
                updatedBy: row.updated_by_name || undefined,
                updatedAt: row.tanggal_verifikasi_lapangan || row.updated_at || undefined
              }))
            };
          }
        }
      } catch (err) {
        console.warn('[unitRepository.listUnitsByBantuanId] Fallback to local:', err);
      }
    }

    return { success: true, data: localUnits, source: 'local_fallback' };
  }
};

// =============================================================================
// 4. QR REPOSITORY (Strict Exact Match, Aligned RPC Params, Offline Queue Sync)
// =============================================================================

export const qrRepository = {
  async resolveQrCode(
    rawInput: string,
    customBantuanList?: BantuanItem[]
  ): Promise<RepositoryResult<ResolvedQrResult | null>> {
    const trimmed = (rawInput || '').trim();
    if (!trimmed) {
      return {
        success: false,
        data: null,
        error: 'Kode QR kosong.',
        source: 'local_fallback'
      };
    }

    const listToSearch = customBantuanList || StorageService.getBantuanList();

    if (isSupabaseConfigured()) {
      try {
        const qrUnitLineMatch = trimmed.match(/Kode QR Unit:\s*(EPML-[A-Z0-9-]+-U\d+)/i);
        const candidateCode = qrUnitLineMatch
          ? qrUnitLineMatch[1].toUpperCase()
          : trimmed.split(/\r?\n/)[0].trim().toUpperCase();

        const { data: aliasRow, error: aliasError } = await supabase
          .from('unit_qr_aliases')
          .select('qr_code, status, unit_id, bantuan_id')
          .eq('qr_code', candidateCode)
          .eq('status', 'ACTIVE')
          .maybeSingle();

        if (!aliasError && aliasRow) {
          const localResolved = StorageService.resolveScannedQrCode(trimmed, listToSearch);
          if (localResolved) {
            return {
              success: true,
              data: localResolved,
              source: 'supabase'
            };
          }
        }
      } catch (err) {
        console.warn('[qrRepository.resolveQrCode] Supabase lookup error, using strict local resolver:', err);
      }
    }

    const resolved = StorageService.resolveScannedQrCode(trimmed, listToSearch);
    if (!resolved) {
      return {
        success: false,
        data: null,
        error: 'Kode QR tidak terdaftar atau nomor unit di luar jangkauan.',
        source: 'local_fallback'
      };
    }

    return {
      success: true,
      data: resolved,
      source: 'local_fallback'
    };
  },

  /**
   * Calls `rpc_update_unit_condition_via_qr` with exact signature from 202611090001_epml_core_schema.sql.
   */
  async updateUnitConditionViaQr(params: {
    qrCode: string;
    bantuanId: string;
    nomorUrut?: number;
    updateMode?: QrRpcUpdateMode;
    kondisiFisik: StatusKondisiFisik;
    catatan: string;
    photoUrls?: string[];
    latitude?: number;
    longitude?: number;
    actorName: string;
    explicitIdempotencyKey?: string;
  }): Promise<RepositoryResult<{ queuedOffline: boolean; idempotencyKey: string }>> {
    const minuteIso = new Date().toISOString().slice(0, 16);
    const updateMode: QrRpcUpdateMode = params.updateMode || 'UPDATE_SATUAN_UNIT';
    const idempotencyKey =
      params.explicitIdempotencyKey ||
      generateQrUpdateIdempotencyKey({
        qrCode: params.qrCode,
        kondisiFisik: params.kondisiFisik,
        catatan: params.catatan,
        timestampMinuteIso: minuteIso
      });

    const isOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;

    if (!isOnline || !isSupabaseConfigured()) {
      this.enqueueOfflineQrUpdate({
        idempotencyKey,
        qrCode: params.qrCode,
        bantuanId: params.bantuanId,
        nomorUrut: params.nomorUrut || 1,
        updateMode,
        kondisiFisik: params.kondisiFisik,
        catatan: params.catatan,
        photoUrls: params.photoUrls || [],
        latitude: params.latitude,
        longitude: params.longitude,
        actorName: params.actorName,
        queuedAt: new Date().toISOString(),
        syncStatus: 'PENDING'
      });

      return {
        success: true,
        source: 'local_fallback',
        data: { queuedOffline: true, idempotencyKey }
      };
    }

    try {
      const primaryPhoto = params.photoUrls && params.photoUrls.length > 0 ? params.photoUrls[0] : null;
      const { error } = await supabase.rpc('rpc_update_unit_condition_via_qr', {
        p_idempotency_key: idempotencyKey,
        p_qr_code: params.qrCode.trim().toUpperCase(),
        p_update_mode: updateMode,
        p_new_kondisi: params.kondisiFisik,
        p_catatan: params.catatan,
        p_actor_name: params.actorName || 'PIC Lapangan',
        p_foto_eviden_url: primaryPhoto
      });

      if (error) {
        this.enqueueOfflineQrUpdate({
          idempotencyKey,
          qrCode: params.qrCode,
          bantuanId: params.bantuanId,
          nomorUrut: params.nomorUrut || 1,
          updateMode,
          kondisiFisik: params.kondisiFisik,
          catatan: params.catatan,
          photoUrls: params.photoUrls || [],
          latitude: params.latitude,
          longitude: params.longitude,
          actorName: params.actorName,
          queuedAt: new Date().toISOString(),
          syncStatus: 'PENDING',
          lastError: error.message
        });
        return {
          success: true,
          source: 'local_fallback',
          data: { queuedOffline: true, idempotencyKey },
          error: error.message
        };
      }

      return {
        success: true,
        source: 'supabase',
        data: { queuedOffline: false, idempotencyKey }
      };
    } catch (err: any) {
      this.enqueueOfflineQrUpdate({
        idempotencyKey,
        qrCode: params.qrCode,
        bantuanId: params.bantuanId,
        nomorUrut: params.nomorUrut || 1,
        updateMode,
        kondisiFisik: params.kondisiFisik,
        catatan: params.catatan,
        photoUrls: params.photoUrls || [],
        latitude: params.latitude,
        longitude: params.longitude,
        actorName: params.actorName,
        queuedAt: new Date().toISOString(),
        syncStatus: 'PENDING',
        lastError: err?.message
      });
      return {
        success: true,
        source: 'local_fallback',
        data: { queuedOffline: true, idempotencyKey }
      };
    }
  },

  getOfflineQueue(): QrOfflineQueueEntry[] {
    try {
      const raw = localStorage.getItem(QR_OFFLINE_QUEUE_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  },

  enqueueOfflineQrUpdate(entry: QrOfflineQueueEntry): void {
    const queue = this.getOfflineQueue();
    const existingIdx = queue.findIndex(q => q.idempotencyKey === entry.idempotencyKey);
    if (existingIdx >= 0) {
      queue[existingIdx] = entry;
    } else {
      queue.push(entry);
    }
    localStorage.setItem(QR_OFFLINE_QUEUE_STORAGE_KEY, JSON.stringify(queue));
  },

  async flushOfflineQueue(): Promise<{ synced: number; failed: number; remaining: number }> {
    const queue = this.getOfflineQueue();
    const pending = queue.filter(q => q.syncStatus !== 'SYNCED');
    if (pending.length === 0 || !isSupabaseConfigured()) {
      return { synced: 0, failed: 0, remaining: pending.length };
    }

    let synced = 0;
    let failed = 0;

    for (const item of queue) {
      if (item.syncStatus === 'SYNCED') continue;
      try {
        const primaryPhoto = item.photoUrls && item.photoUrls.length > 0 ? item.photoUrls[0] : null;
        const { error } = await supabase.rpc('rpc_update_unit_condition_via_qr', {
          p_idempotency_key: item.idempotencyKey,
          p_qr_code: item.qrCode.trim().toUpperCase(),
          p_update_mode: item.updateMode || 'UPDATE_SATUAN_UNIT',
          p_new_kondisi: item.kondisiFisik,
          p_catatan: item.catatan,
          p_actor_name: item.actorName || 'PIC Lapangan',
          p_foto_eviden_url: primaryPhoto
        });
        if (!error) {
          item.syncStatus = 'SYNCED';
          item.lastError = undefined;
          synced++;
        } else {
          item.syncStatus = 'FAILED';
          item.lastError = error.message;
          failed++;
        }
      } catch (err: any) {
        item.syncStatus = 'FAILED';
        item.lastError = err?.message || 'Network error';
        failed++;
      }
    }

    const remainingQueue = queue.filter(q => q.syncStatus !== 'SYNCED');
    localStorage.setItem(QR_OFFLINE_QUEUE_STORAGE_KEY, JSON.stringify(remainingQueue));
    return { synced, failed, remaining: remainingQueue.length };
  }
};

// =============================================================================
// 5. VENDOR REPOSITORY (Aligned with 0001 `vendors`)
// =============================================================================

export const vendorRepository = {
  async listVendors(): Promise<RepositoryResult<VendorItem[]>> {
    const localVendors = StorageService.getVendors();
    if (isSupabaseConfigured()) {
      try {
        const { data, error } = await supabase
          .from('vendors')
          .select(
            'id, legacy_id, nama_vendor, kategori_vendor, barang_jasa, lokasi, nama_pic, no_kontak, email, npwp, catatan, is_active, created_at, updated_at'
          )
          .eq('is_active', true)
          .order('nama_vendor', { ascending: true });

        if (!error && Array.isArray(data)) {
          const localMap = new Map(localVendors.map(v => [v.id, v]));
          return {
            success: true,
            source: 'supabase',
            data: data.map((v: Record<string, any>) => {
              const legacyKey = v.legacy_id || v.id;
              const existing = localMap.get(legacyKey);
              return {
                id: legacyKey,
                namaVendor: v.nama_vendor,
                kategoriVendor: (v.kategori_vendor || 'PKP') as 'PKP' | 'Non-PKP',
                barangJasa: v.barang_jasa || '',
                lokasi: v.lokasi || '',
                namaPic: v.nama_pic || '',
                noKontak: v.no_kontak || '',
                email: v.email || '',
                npwp: v.npwp || '',
                riwayatTransaksi: existing?.riwayatTransaksi || ([] as RiwayatTransaksiVendor[]),
                catatan: v.catatan || '',
                createdAt: v.created_at || new Date().toISOString(),
                updatedAt: v.updated_at || new Date().toISOString()
              };
            })
          };
        }
      } catch (err) {
        console.warn('[vendorRepository.listVendors] Fallback to local:', err);
      }
    }
    return { success: true, data: localVendors, source: 'local_fallback' };
  },

  async saveVendor(vendor: VendorItem, actorName: string = 'Admin'): Promise<RepositoryResult<VendorItem>> {
    const saved = StorageService.saveVendor(vendor, actorName);

    if (isSupabaseConfigured()) {
      const hasSession = await hasLiveSupabaseWriteSession();
      if (!hasSession) {
        return {
          success: false,
          data: saved,
          error: NO_LIVE_SESSION_ERROR,
          source: 'local_fallback'
        };
      }
      try {
        const { error } = await supabase.from('vendors').upsert(
          {
            legacy_id: saved.id,
            nama_vendor: saved.namaVendor,
            kategori_vendor: saved.kategoriVendor || 'PKP',
            barang_jasa: saved.barangJasa || '-',
            lokasi: saved.lokasi || '-',
            nama_pic: saved.namaPic || '-',
            no_kontak: saved.noKontak || '-',
            email: saved.email || null,
            npwp: saved.npwp || null,
            catatan: saved.catatan || null,
            is_active: true
          },
          { onConflict: 'legacy_id' }
        );
        if (!error) {
          void SupabaseService.broadcastGlobalSync('vendor');
          return { success: true, data: saved, source: 'supabase' };
        }
        return {
          success: false,
          data: saved,
          error: formatSupabaseError(error, 'Gagal menyimpan vendor ke Supabase.'),
          source: 'local_fallback'
        };
      } catch (err: unknown) {
        return {
          success: false,
          data: saved,
          error: formatSupabaseError(err, 'Gagal menyimpan vendor ke Supabase.'),
          source: 'local_fallback'
        };
      }
    }

    return { success: true, data: saved, source: 'local_fallback' };
  },

  async deleteVendor(vendorId: string, actorName: string = 'Admin'): Promise<RepositoryResult<boolean>> {
    StorageService.deleteVendor(vendorId, actorName);
    if (isSupabaseConfigured()) {
      const hasSession = await hasLiveSupabaseWriteSession();
      if (!hasSession) {
        return {
          success: false,
          data: true,
          error: NO_LIVE_SESSION_ERROR,
          source: 'local_fallback'
        };
      }
      try {
        const { error } = await supabase
          .from('vendors')
          .update({ is_active: false })
          .eq('legacy_id', vendorId);
        if (!error) {
          void SupabaseService.broadcastGlobalSync('vendor');
          return { success: true, data: true, source: 'supabase' };
        }
        return {
          success: false,
          data: true,
          error: formatSupabaseError(error, 'Gagal menonaktifkan vendor di Supabase.'),
          source: 'local_fallback'
        };
      } catch (err: unknown) {
        return {
          success: false,
          data: true,
          error: formatSupabaseError(err, 'Gagal menonaktifkan vendor di Supabase.'),
          source: 'local_fallback'
        };
      }
    }
    return { success: true, data: true, source: 'local_fallback' };
  }
};

// =============================================================================
// 6. CALENDAR REPOSITORY (Aligned with 0001 `jadwal_survei_monitoring`)
// =============================================================================

export const calendarRepository = {
  async listSchedules(): Promise<RepositoryResult<JadwalSurveiMonitoringItem[]>> {
    const localSchedules = StorageService.getJadwalKalender();
    if (isSupabaseConfigured()) {
      try {
        const { data, error } = await supabase
          .from('jadwal_survei_monitoring')
          .select(
            'id, legacy_id, legacy_bantuan_id, nama_penerima, kabupaten_kota, alamat, jenis_kegiatan, kategori_inisiatif, kategori_bantuan, tanggal, waktu_mulai, waktu_selesai, pic_pelaksana, tim_pendamping, status_jadwal, catatan_agenda, hasil_temuan, tampilkan_di_dashboard_atas, created_at, updated_at'
          )
          .order('tanggal', { ascending: true });

        if (!error && Array.isArray(data)) {
          return {
            success: true,
            source: 'supabase',
            data: data.map((row: Record<string, any>) => ({
              id: row.legacy_id || row.id,
              bantuanId: row.legacy_bantuan_id || undefined,
              namaPenerima: row.nama_penerima,
              kabupatenKota: row.kabupaten_kota || 'Jawa Timur',
              alamat: row.alamat || undefined,
              jenisKegiatan: row.jenis_kegiatan || 'Monitoring Lapangan',
              kategoriInisiatif: row.kategori_inisiatif || 'BI Driven',
              kategoriBantuan: row.kategori_bantuan || undefined,
              tanggal: row.tanggal,
              waktuMulai: row.waktu_mulai || '09:00',
              waktuSelesai: row.waktu_selesai || '12:00',
              picPelaksana: row.pic_pelaksana || '',
              timPendamping: row.tim_pendamping || undefined,
              statusJadwal: row.status_jadwal || 'Terjadwal',
              catatanAgenda: row.catatan_agenda || '',
              hasilTemuan: row.hasil_temuan || undefined,
              tampilkanDiDashboardAtas: row.tampilkan_di_dashboard_atas !== false,
              createdAt: row.created_at || new Date().toISOString(),
              updatedAt: row.updated_at || new Date().toISOString()
            }))
          };
        }
      } catch (err) {
        console.warn('[calendarRepository.listSchedules] Fallback to local:', err);
      }
    }
    return { success: true, data: localSchedules, source: 'local_fallback' };
  },

  /**
   * Public/anon-safe schedule read for Landing Page & Kalender Monitoring across all browsers/websites.
   */
  async listPublicSchedules(): Promise<RepositoryResult<JadwalSurveiMonitoringItem[]>> {
    const localSchedules = StorageService.getJadwalKalender();
    const mapRow = (row: Record<string, any>): JadwalSurveiMonitoringItem => ({
      id: row.legacy_id || row.id,
      bantuanId: row.legacy_bantuan_id || undefined,
      namaPenerima: row.nama_penerima,
      kabupatenKota: row.kabupaten_kota || 'Jawa Timur',
      alamat: row.alamat || undefined,
      jenisKegiatan: row.jenis_kegiatan || 'Monitoring Lapangan',
      kategoriInisiatif: row.kategori_inisiatif || 'BI Driven',
      kategoriBantuan: row.kategori_bantuan || undefined,
      tanggal: row.tanggal,
      waktuMulai: row.waktu_mulai || '09:00',
      waktuSelesai: row.waktu_selesai || '12:00',
      picPelaksana: row.pic_pelaksana || '',
      timPendamping: row.tim_pendamping || undefined,
      statusJadwal: row.status_jadwal || 'Terjadwal',
      catatanAgenda: row.catatan_agenda || '',
      hasilTemuan: row.hasil_temuan || undefined,
      tampilkanDiDashboardAtas: row.tampilkan_di_dashboard_atas !== false,
      createdAt: row.created_at || new Date().toISOString(),
      updatedAt: row.updated_at || new Date().toISOString()
    });

    if (isSupabaseConfigured()) {
      const cols =
        'id, legacy_id, legacy_bantuan_id, nama_penerima, kabupaten_kota, alamat, jenis_kegiatan, kategori_inisiatif, kategori_bantuan, tanggal, waktu_mulai, waktu_selesai, pic_pelaksana, tim_pendamping, status_jadwal, catatan_agenda, hasil_temuan, tampilkan_di_dashboard_atas, created_at, updated_at';
      let viewFailureMsg: string | undefined;
      try {
        const { data: viewData, error: viewErr } = await supabase
          .from('v_public_jadwal_monitoring')
          .select(cols)
          .order('tanggal', { ascending: true });

        if (!viewErr && Array.isArray(viewData)) {
          return {
            success: true,
            source: 'supabase',
            data: viewData.map(mapRow)
          };
        }
        if (viewErr) {
          viewFailureMsg = formatSupabaseError(viewErr);
          console.warn(
            '[calendarRepository.listPublicSchedules] v_public_jadwal_monitoring error:',
            viewErr.code,
            viewErr.message
          );
        }
      } catch (err) {
        viewFailureMsg = formatSupabaseError(err);
        console.warn('[calendarRepository.listPublicSchedules] v_public_jadwal_monitoring unavailable:', err);
      }

      try {
        const { data, error } = await supabase
          .from('jadwal_survei_monitoring')
          .select(cols)
          .order('tanggal', { ascending: true });

        if (!error && Array.isArray(data) && (!viewFailureMsg || data.length > 0)) {
          return {
            success: true,
            source: 'supabase',
            data: data.map(mapRow)
          };
        }
      } catch (err) {
        console.warn('[calendarRepository.listPublicSchedules] Fallback to local:', err);
      }
    }

    return { success: true, data: localSchedules, source: 'local_fallback' };
  },

  async saveSchedule(
    item: JadwalSurveiMonitoringItem,
    actorName: string = 'Admin',
    actorRole?: UserRole,
    actorAllowedMenus?: string[]
  ): Promise<RepositoryResult<JadwalSurveiMonitoringItem>> {
    const saved = StorageService.saveJadwalKalender(item, actorName);
    if (isSupabaseConfigured()) {
      const hasSession = await hasLiveSupabaseWriteSession();
      if (!hasSession) {
        return {
          success: false,
          data: saved,
          error: NO_LIVE_SESSION_ERROR,
          source: 'local_fallback'
        };
      }
      try {
        const { data: existingSchedule } = await supabase
          .from('jadwal_survei_monitoring')
          .select('id')
          .eq('legacy_id', saved.id)
          .maybeSingle();

        const hasFullKalenderAccess =
          actorRole === 'Super Admin' ||
          actorRole === 'Admin Operasional' ||
          (Array.isArray(actorAllowedMenus) && actorAllowedMenus.includes('KALENDER'));
        const isPicRole = actorRole === 'PIC Asesmen & Lapangan' && !hasFullKalenderAccess;

        if (existingSchedule?.id) {
          const updatePayload = isPicRole
            ? {
                // PIC-allowlisted fields per trg_guard_jadwal_pic_update
                tanggal: saved.tanggal,
                waktu_mulai: saved.waktuMulai || '09:00',
                waktu_selesai: saved.waktuSelesai || '12:00',
                status_jadwal: saved.statusJadwal || 'Terjadwal',
                catatan_agenda: saved.catatanAgenda || null,
                hasil_temuan: saved.hasilTemuan || null
              }
            : {
                nama_penerima: saved.namaPenerima,
                kabupaten_kota: saved.kabupatenKota || 'Jawa Timur',
                alamat: saved.alamat || null,
                jenis_kegiatan: saved.jenisKegiatan || 'Monitoring Lapangan',
                kategori_inisiatif: saved.kategoriInisiatif || 'BI Driven',
                kategori_bantuan: saved.kategoriBantuan || null,
                tanggal: saved.tanggal,
                waktu_mulai: saved.waktuMulai || '09:00',
                waktu_selesai: saved.waktuSelesai || '12:00',
                pic_pelaksana: saved.picPelaksana || actorName,
                tim_pendamping: saved.timPendamping || null,
                status_jadwal: saved.statusJadwal || 'Terjadwal',
                catatan_agenda: saved.catatanAgenda || null,
                hasil_temuan: saved.hasilTemuan || null,
                tampilkan_di_dashboard_atas: saved.tampilkanDiDashboardAtas !== false
              };

          const { error } = await supabase
            .from('jadwal_survei_monitoring')
            .update(updatePayload)
            .eq('id', existingSchedule.id);
          if (!error) {
            void SupabaseService.broadcastGlobalSync('jadwal');
            return { success: true, data: saved, source: 'supabase' };
          }
          return {
            success: false,
            data: saved,
            error: formatSupabaseError(error, 'Gagal memperbarui jadwal di Supabase.'),
            source: 'local_fallback'
          };
        }

        let bantuanUuid: string | null = null;
        if (saved.bantuanId) {
          const { data: parent } = await supabase
            .from('bantuan')
            .select('id')
            .eq('legacy_id', saved.bantuanId)
            .maybeSingle();
          bantuanUuid = parent?.id || null;
        }

        const { error } = await supabase.from('jadwal_survei_monitoring').insert({
          legacy_id: saved.id,
          bantuan_id: bantuanUuid,
          legacy_bantuan_id: saved.bantuanId || null,
          nama_penerima: saved.namaPenerima,
          kabupaten_kota: saved.kabupatenKota || 'Jawa Timur',
          alamat: saved.alamat || null,
          jenis_kegiatan: saved.jenisKegiatan || 'Monitoring Lapangan',
          kategori_inisiatif: saved.kategoriInisiatif || 'BI Driven',
          kategori_bantuan: saved.kategoriBantuan || null,
          tanggal: saved.tanggal,
          waktu_mulai: saved.waktuMulai || '09:00',
          waktu_selesai: saved.waktuSelesai || '12:00',
          pic_pelaksana: saved.picPelaksana || actorName,
          tim_pendamping: saved.timPendamping || null,
          status_jadwal: saved.statusJadwal || 'Terjadwal',
          catatan_agenda: saved.catatanAgenda || null,
          hasil_temuan: saved.hasilTemuan || null,
          tampilkan_di_dashboard_atas: saved.tampilkanDiDashboardAtas !== false
        });
        if (!error) {
          void SupabaseService.broadcastGlobalSync('jadwal');
          return { success: true, data: saved, source: 'supabase' };
        }
        return {
          success: false,
          data: saved,
          error: formatSupabaseError(error, 'Gagal menyimpan jadwal ke Supabase.'),
          source: 'local_fallback'
        };
      } catch (err: unknown) {
        return {
          success: false,
          data: saved,
          error: formatSupabaseError(err, 'Gagal menyimpan jadwal ke Supabase.'),
          source: 'local_fallback'
        };
      }
    }
    return { success: true, data: saved, source: 'local_fallback' };
  },

  async deleteScheduleById(
    scheduleId: string,
    actorName: string = 'Admin'
  ): Promise<RepositoryResult<boolean>> {
    StorageService.deleteJadwalKalender(scheduleId, actorName);

    if (isSupabaseConfigured()) {
      const hasSession = await hasLiveSupabaseWriteSession();
      if (!hasSession) {
        return {
          success: false,
          data: true,
          error: NO_LIVE_SESSION_ERROR,
          source: 'local_fallback'
        };
      }
      try {
        const isUuid = UUID_REGEX.test(scheduleId);
        const query = supabase.from('jadwal_survei_monitoring').delete();
        const { error } = isUuid
          ? await query.eq('id', scheduleId)
          : await query.eq('legacy_id', scheduleId);

        if (!error) {
          void SupabaseService.broadcastGlobalSync('jadwal');
          return { success: true, data: true, source: 'supabase' };
        }
        return {
          success: false,
          data: true,
          error: formatSupabaseError(error, 'Gagal menghapus jadwal di Supabase.'),
          source: 'local_fallback'
        };
      } catch (err: unknown) {
        return {
          success: false,
          data: true,
          error: formatSupabaseError(err, 'Gagal menghapus jadwal di Supabase.'),
          source: 'local_fallback'
        };
      }
    }

    return { success: true, data: true, source: 'local_fallback' };
  }
};

// =============================================================================
// 7. MEDIA REPOSITORY (Supabase Storage `epml-evidence` + Local/Drive Fallback)
// =============================================================================

export const mediaRepository = {
  /**
   * Uploads evidence to private bucket `epml-evidence` and persists metadata to
   * `media_assets` & `bantuan_media` using exact column names from 0001.
   * Never deletes Google Drive files when DB records are removed.
   */
  async uploadEvidence(params: {
    file: File;
    bantuanLegacyId: string;
    unitKode?: string;
    kategoriMedia?: EpmlKategoriMedia;
    urutan?: number;
    driveFileId?: string;
    driveWebViewLink?: string;
  }): Promise<RepositoryResult<MediaAssetRecord>> {
    // Automatically compress raster images before saving to Supabase Storage while keeping sharp normal quality
    const compressed = await compressImageFile(params.file, {
      maxDimension: 1920,
      maxTargetBytes: 450 * 1024,
      initialQuality: 0.85,
      minQuality: 0.72
    });
    const uploadFile = compressed.file;

    const safeBantuanId = (params.bantuanLegacyId || 'GENERAL').replace(/[^a-zA-Z0-9_-]/g, '_');
    const safeName = uploadFile.name.replace(/[^a-zA-Z0-9._-]/g, '_');
    const storagePath = `${safeBantuanId}/${params.unitKode || 'general'}/${Date.now()}_${safeName}`;
    const kategoriMedia: EpmlKategoriMedia = params.kategoriMedia || 'FOTO_MONITORING';

    const record: MediaAssetRecord = {
      id: `media-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      storageBucket: EPML_STORAGE_BUCKET,
      storagePath,
      fileName: uploadFile.name,
      mimeType: compressed.mimeType || uploadFile.type || 'image/jpeg',
      sizeBytes: compressed.compressedSizeBytes || uploadFile.size,
      archiveStatus: params.driveFileId ? 'ARCHIVED_TO_DRIVE' : 'PENDING_DRIVE_SYNC',
      driveFileId: params.driveFileId,
      driveWebViewLink: params.driveWebViewLink,
      createdAt: new Date().toISOString()
    };

    if (isSupabaseConfigured()) {
      try {
        const { error: uploadErr } = await supabase.storage
          .from(EPML_STORAGE_BUCKET)
          .upload(storagePath, uploadFile, {
            cacheControl: '3600',
            contentType: record.mimeType,
            upsert: false
          });

        if (!uploadErr) {
          const { data: signedData } = await supabase.storage
            .from(EPML_STORAGE_BUCKET)
            .createSignedUrl(storagePath, 60 * 60 * 24 * 7); // 7-day signed URL

          if (signedData?.signedUrl) {
            record.signedUrl = signedData.signedUrl;
          }

          const { data: assetRow, error: assetErr } = await supabase
            .from('media_assets')
            .insert({
              storage_bucket: record.storageBucket,
              storage_path: record.storagePath,
              mime_type: record.mimeType,
              file_size_bytes: record.sizeBytes,
              drive_file_id: record.driveFileId || null,
              drive_web_view_link: record.driveWebViewLink || null,
              archive_status: record.archiveStatus
            })
            .select('id')
            .single();

          if (!assetErr && assetRow?.id) {
            record.id = assetRow.id;
            const { data: parentBantuan } = await supabase
              .from('bantuan')
              .select('id')
              .eq('legacy_id', params.bantuanLegacyId)
              .maybeSingle();

            if (parentBantuan?.id) {
              await supabase.from('bantuan_media').insert({
                bantuan_id: parentBantuan.id,
                media_id: assetRow.id,
                kategori_media: kategoriMedia,
                urutan: Math.min(7, Math.max(1, params.urutan || 1))
              });
            }
          }

          return { success: true, data: record, source: 'supabase' };
        }

        console.warn('[mediaRepository.uploadEvidence] Upload error, falling back to local DataURL:', uploadErr.message);
      } catch (err) {
        console.warn('[mediaRepository.uploadEvidence] Supabase storage fallback:', err);
      }
    }

    return { success: true, data: record, source: 'local_fallback' };
  },

  /**
   * High-level helper for UI components: compresses & uploads image to Supabase Storage `epml-evidence`
   * when configured and returns a ready-to-render URL (Signed URL from Supabase, or compressed DataURL fallback).
   */
  async uploadImageForUi(params: {
    file: File;
    bantuanLegacyId: string;
    kategoriMedia: EpmlKategoriMedia;
    unitKode?: string;
    urutan?: number;
  }): Promise<{
    url: string;
    source: 'supabase' | 'local_fallback';
    storagePath?: string;
    originalSizeBytes?: number;
    compressedSizeBytes?: number;
  }> {
    const compressed = await compressImageFile(params.file, {
      maxDimension: 1920,
      maxTargetBytes: 450 * 1024,
      initialQuality: 0.85,
      minQuality: 0.72
    });

    if (isSupabaseConfigured()) {
      const uploaded = await this.uploadEvidence({
        ...params,
        file: compressed.file
      });
      if (uploaded.source === 'supabase' && uploaded.data?.signedUrl) {
        return {
          url: uploaded.data.signedUrl,
          source: 'supabase',
          storagePath: uploaded.data.storagePath,
          originalSizeBytes: compressed.originalSizeBytes,
          compressedSizeBytes: compressed.compressedSizeBytes
        };
      }
    }

    const dataUrl = compressed.dataUrl || (await readFileAsDataUrl(compressed.file));
    return {
      url: dataUrl,
      source: 'local_fallback',
      originalSizeBytes: compressed.originalSizeBytes,
      compressedSizeBytes: compressed.compressedSizeBytes
    };
  },

  async createSignedViewUrl(
    storagePath: string,
    expiresInSeconds: number = 3600
  ): Promise<string | null> {
    if (!isSupabaseConfigured() || !storagePath) return null;
    try {
      const { data, error } = await supabase.storage
        .from(EPML_STORAGE_BUCKET)
        .createSignedUrl(storagePath, expiresInSeconds);
      if (error || !data?.signedUrl) return null;
      return data.signedUrl;
    } catch {
      return null;
    }
  }
};

// =============================================================================
// 8. ARTICLE REPOSITORY (Aligned with 0001 `artikel_berita`)
// =============================================================================

export const articleRepository = {
  async listPublicPublished(): Promise<RepositoryResult<ArtikelItem[]>> {
    const localArticles = StorageService.getArtikelList().filter(
      a => !a.statusPublikasi || a.statusPublikasi === 'Published'
    );
    if (isSupabaseConfigured()) {
      try {
        const { data, error } = await supabase
          .from('artikel_berita')
          .select(
            'id, legacy_id, judul, kategori, tanggal, kabupaten, ringkasan, isi_lengkap, gambar, penulis, status_publikasi, tampilkan_di_beranda, created_at, updated_at'
          )
          .eq('status_publikasi', 'Published')
          .order('created_at', { ascending: false });

        if (!error && Array.isArray(data)) {
          return {
            success: true,
            source: 'supabase',
            data: data.map((row: Record<string, any>) => ({
              id: row.legacy_id || row.id,
              judul: row.judul,
              kategori: row.kategori || 'Informasi Umum',
              tanggal: row.tanggal || row.created_at,
              kabupaten: row.kabupaten || 'Jawa Timur',
              ringkasan: row.ringkasan || '',
              isiLengkap: row.isi_lengkap || '',
              gambar: row.gambar || '',
              penulis: row.penulis || 'Tim Humas BI Jatim',
              statusPublikasi: (row.status_publikasi || 'Published') as 'Published' | 'Draft',
              tampilkanDiBeranda: row.tampilkan_di_beranda !== false,
              createdAt: row.created_at,
              updatedAt: row.updated_at
            }))
          };
        }
      } catch (err) {
        console.warn('[articleRepository.listPublicPublished] Fallback to local:', err);
      }
    }
    return { success: true, data: localArticles, source: 'local_fallback' };
  },

  async listAllArticles(): Promise<RepositoryResult<ArtikelItem[]>> {
    const localArticles = StorageService.getArtikelList();
    if (isSupabaseConfigured()) {
      try {
        const { data, error } = await supabase
          .from('artikel_berita')
          .select(
            'id, legacy_id, judul, kategori, tanggal, kabupaten, ringkasan, isi_lengkap, gambar, penulis, status_publikasi, tampilkan_di_beranda, created_at, updated_at'
          )
          .order('created_at', { ascending: false });

        if (!error && Array.isArray(data)) {
          return {
            success: true,
            source: 'supabase',
            data: data.map((row: Record<string, any>) => ({
              id: row.legacy_id || row.id,
              judul: row.judul,
              kategori: row.kategori || 'Informasi Umum',
              tanggal: row.tanggal || row.created_at,
              kabupaten: row.kabupaten || 'Jawa Timur',
              ringkasan: row.ringkasan || '',
              isiLengkap: row.isi_lengkap || '',
              gambar: row.gambar || '',
              penulis: row.penulis || 'Tim Humas BI Jatim',
              statusPublikasi: (row.status_publikasi || 'Published') as 'Published' | 'Draft',
              tampilkanDiBeranda: row.tampilkan_di_beranda !== false,
              createdAt: row.created_at,
              updatedAt: row.updated_at
            }))
          };
        }
      } catch (err) {
        console.warn('[articleRepository.listAllArticles] Fallback to local:', err);
      }
    }
    return { success: true, data: localArticles, source: 'local_fallback' };
  },

  async saveArticle(item: ArtikelItem, actorName: string = 'Admin'): Promise<RepositoryResult<ArtikelItem>> {
    const saved = StorageService.saveArtikel(item, actorName);
    if (isSupabaseConfigured()) {
      const hasSession = await hasLiveSupabaseWriteSession();
      if (!hasSession) {
        return {
          success: false,
          data: saved,
          error: NO_LIVE_SESSION_ERROR,
          source: 'local_fallback'
        };
      }
      try {
        const { error } = await supabase.from('artikel_berita').upsert(
          {
            legacy_id: saved.id,
            judul: saved.judul,
            kategori: saved.kategori || 'Pemberdayaan Masyarakat',
            tanggal: saved.tanggal || new Date().toISOString().slice(0, 10),
            kabupaten: saved.kabupaten || 'Jawa Timur',
            ringkasan: saved.ringkasan || '-',
            isi_lengkap: saved.isiLengkap || null,
            gambar: saved.gambar || '',
            penulis: saved.penulis || actorName,
            status_publikasi: saved.statusPublikasi || 'Published',
            tampilkan_di_beranda: saved.tampilkanDiBeranda !== false
          },
          { onConflict: 'legacy_id' }
        );
        if (!error) {
          void SupabaseService.broadcastGlobalSync('artikel');
          return { success: true, data: saved, source: 'supabase' };
        }
        return {
          success: false,
          data: saved,
          error: formatSupabaseError(error, 'Gagal menyimpan artikel ke Supabase.'),
          source: 'local_fallback'
        };
      } catch (err: unknown) {
        return {
          success: false,
          data: saved,
          error: formatSupabaseError(err, 'Gagal menyimpan artikel ke Supabase.'),
          source: 'local_fallback'
        };
      }
    }
    return { success: true, data: saved, source: 'local_fallback' };
  },

  async deleteArticle(articleId: string, actorName: string = 'Admin'): Promise<RepositoryResult<boolean>> {
    StorageService.deleteArtikel(articleId, actorName);
    if (isSupabaseConfigured()) {
      const hasSession = await hasLiveSupabaseWriteSession();
      if (!hasSession) {
        return {
          success: false,
          data: true,
          error: NO_LIVE_SESSION_ERROR,
          source: 'local_fallback'
        };
      }
      try {
        const { error } = await supabase
          .from('artikel_berita')
          .delete()
          .eq('legacy_id', articleId);
        if (!error) {
          void SupabaseService.broadcastGlobalSync('artikel');
          return { success: true, data: true, source: 'supabase' };
        }
        return {
          success: false,
          data: true,
          error: formatSupabaseError(error, 'Gagal menghapus artikel di Supabase.'),
          source: 'local_fallback'
        };
      } catch (err: unknown) {
        return {
          success: false,
          data: true,
          error: formatSupabaseError(err, 'Gagal menghapus artikel di Supabase.'),
          source: 'local_fallback'
        };
      }
    }
    return { success: true, data: true, source: 'local_fallback' };
  }
};

// =============================================================================
// 9. CONFIG REPOSITORY (Safe Public View `v_public_landing_config`)
// =============================================================================

export const configRepository = {
  async getPublicLandingConfig(): Promise<RepositoryResult<Partial<LandingPageConfig>>> {
    const localConfig = StorageService.getLandingConfig();
    if (isSupabaseConfigured()) {
      try {
        const baseCols =
          'id, hero_title, hero_subtitle, hero_media_mode, hero_slideshow_images, hero_video_url, navy_overlay_opacity, contact_email, contact_phone, office_address, google_maps_embed_url, tampilkan_kalender_di_dashboard_atas';
        const extendedCols = `${baseCols}, total_pagu_tahunan, drive_config_json`;

        let { data, error } = await supabase
          .from('v_public_landing_config')
          .select(extendedCols)
          .maybeSingle();

        // Backwards-compatible fallback if v_public_landing_config hasn't been extended with pagu columns yet
        if (error) {
          const fallbackRes = await supabase
            .from('v_public_landing_config')
            .select(baseCols)
            .maybeSingle();
          data = fallbackRes.data as typeof data;
          error = fallbackRes.error;
        }

        if (!error && data) {
          const row = data as Record<string, any>;
          const driveCfg = (row.drive_config_json && typeof row.drive_config_json === 'object'
            ? row.drive_config_json
            : {}) as Record<string, any>;
          return {
            success: true,
            source: 'supabase',
            data: {
              heroTitle:
                typeof row.hero_title === 'string' && row.hero_title.trim().length > 0
                  ? row.hero_title
                  : localConfig.heroTitle,
              heroSubtitle:
                typeof row.hero_subtitle === 'string'
                  ? row.hero_subtitle
                  : localConfig.heroSubtitle,
              heroMediaMode: (row.hero_media_mode || localConfig.heroMediaMode) as 'slideshow' | 'video',
              heroSlideshowImages:
                Array.isArray(row.hero_slideshow_images) && row.hero_slideshow_images.length > 0
                  ? row.hero_slideshow_images
                  : localConfig.heroSlideshowImages,
              heroVideoUrl: row.hero_video_url || localConfig.heroVideoUrl,
              navyOverlayOpacity:
                typeof row.navy_overlay_opacity === 'number'
                  ? row.navy_overlay_opacity
                  : localConfig.navyOverlayOpacity,
              totalPaguTahunan:
                Number(row.total_pagu_tahunan) > 0
                  ? Number(row.total_pagu_tahunan)
                  : localConfig.totalPaguTahunan,
              contactEmail: row.contact_email || localConfig.contactEmail,
              contactPhone: row.contact_phone || localConfig.contactPhone,
              officeAddress: row.office_address || localConfig.officeAddress,
              googleMapsEmbedUrl: row.google_maps_embed_url || localConfig.googleMapsEmbedUrl,
              tampilkanKalenderDiDashboardAtas:
                typeof row.tampilkan_kalender_di_dashboard_atas === 'boolean'
                  ? row.tampilkan_kalender_di_dashboard_atas
                  : localConfig.tampilkanKalenderDiDashboardAtas,
              paguPerPilar: driveCfg.paguPerPilar || localConfig.paguPerPilar,
              paguPerKategori: driveCfg.paguPerKategori || localConfig.paguPerKategori
            }
          };
        }
      } catch (err) {
        console.warn('[configRepository.getPublicLandingConfig] Fallback to local:', err);
      }
    }

    return {
      success: true,
      source: 'local_fallback',
      data: {
        heroTitle: localConfig.heroTitle,
        heroSubtitle: localConfig.heroSubtitle,
        heroSlideshowImages: localConfig.heroSlideshowImages
      }
    };
  },

  async getFullSystemConfig(): Promise<RepositoryResult<Partial<LandingPageConfig>>> {
    const localConfig = StorageService.getLandingConfig();
    if (isSupabaseConfigured()) {
      try {
        const { data, error } = await supabase
          .from('system_configs')
          .select(
            'id, hero_title, hero_subtitle, hero_media_mode, hero_slideshow_images, hero_video_url, navy_overlay_opacity, total_pagu_tahunan, background_type, background_url, contact_email, contact_phone, office_address, google_maps_embed_url, third_party_logistics_enabled, logistics_api_endpoint, auto_whatsapp_notify, tampilkan_kalender_di_dashboard_atas, drive_config_json'
          )
          .eq('id', 'MAIN_CONFIG')
          .maybeSingle();

        if (!error && data) {
          const driveCfg = (data.drive_config_json && typeof data.drive_config_json === 'object'
            ? data.drive_config_json
            : {}) as Record<string, any>;
          return {
            success: true,
            source: 'supabase',
            data: {
              heroTitle:
                typeof data.hero_title === 'string' && data.hero_title.trim().length > 0
                  ? data.hero_title
                  : localConfig.heroTitle,
              heroSubtitle:
                typeof data.hero_subtitle === 'string'
                  ? data.hero_subtitle
                  : localConfig.heroSubtitle,
              heroMediaMode: (data.hero_media_mode || localConfig.heroMediaMode) as 'slideshow' | 'video',
              heroSlideshowImages:
                Array.isArray(data.hero_slideshow_images) && data.hero_slideshow_images.length > 0
                  ? data.hero_slideshow_images
                  : localConfig.heroSlideshowImages,
              heroVideoUrl: data.hero_video_url || localConfig.heroVideoUrl,
              navyOverlayOpacity:
                typeof data.navy_overlay_opacity === 'number'
                  ? data.navy_overlay_opacity
                  : localConfig.navyOverlayOpacity,
              totalPaguTahunan:
                Number(data.total_pagu_tahunan) > 0
                  ? Number(data.total_pagu_tahunan)
                  : localConfig.totalPaguTahunan,
              backgroundType: (data.background_type || localConfig.backgroundType) as 'image' | 'video',
              backgroundUrl: data.background_url || localConfig.backgroundUrl,
              contactEmail: data.contact_email || localConfig.contactEmail,
              contactPhone: data.contact_phone || localConfig.contactPhone,
              officeAddress: data.office_address || localConfig.officeAddress,
              googleMapsEmbedUrl: data.google_maps_embed_url || localConfig.googleMapsEmbedUrl,
              thirdPartyLogisticsEnabled:
                typeof data.third_party_logistics_enabled === 'boolean'
                  ? data.third_party_logistics_enabled
                  : localConfig.thirdPartyLogisticsEnabled,
              logisticsApiEndpoint: data.logistics_api_endpoint || localConfig.logisticsApiEndpoint,
              autoWhatsAppNotify:
                typeof data.auto_whatsapp_notify === 'boolean'
                  ? data.auto_whatsapp_notify
                  : localConfig.autoWhatsAppNotify,
              tampilkanKalenderDiDashboardAtas:
                typeof data.tampilkan_kalender_di_dashboard_atas === 'boolean'
                  ? data.tampilkan_kalender_di_dashboard_atas
                  : localConfig.tampilkanKalenderDiDashboardAtas,
              driveVideoFolderUrl: driveCfg.driveVideoFolderUrl || localConfig.driveVideoFolderUrl,
              driveBackupFolderUrl: driveCfg.driveBackupFolderUrl || localConfig.driveBackupFolderUrl,
              driveLastBackupFileId: driveCfg.driveLastBackupFileId || localConfig.driveLastBackupFileId,
              driveLastBackupWebViewLink:
                driveCfg.driveLastBackupWebViewLink || localConfig.driveLastBackupWebViewLink,
              driveLastBackupAt: driveCfg.driveLastBackupAt || localConfig.driveLastBackupAt,
              paguPerPilar: driveCfg.paguPerPilar || localConfig.paguPerPilar,
              paguPerKategori: driveCfg.paguPerKategori || localConfig.paguPerKategori
            }
          };
        }
      } catch (err) {
        console.warn('[configRepository.getFullSystemConfig] Fallback to public view/local:', err);
      }
    }

    return this.getPublicLandingConfig();
  },

  async saveSystemConfig(
    config: LandingPageConfig,
    actorName: string = 'Admin'
  ): Promise<RepositoryResult<LandingPageConfig>> {
    StorageService.saveLandingConfig(config, actorName);
    if (isSupabaseConfigured()) {
      const hasSession = await hasLiveSupabaseWriteSession();
      if (!hasSession) {
        return {
          success: false,
          data: config,
          error: NO_LIVE_SESSION_ERROR,
          source: 'local_fallback'
        };
      }
      try {
        const { error } = await supabase.from('system_configs').upsert(
          {
            id: 'MAIN_CONFIG',
            hero_title: config.heroTitle,
            hero_subtitle: config.heroSubtitle,
            hero_media_mode: config.heroMediaMode || 'slideshow',
            hero_slideshow_images: config.heroSlideshowImages || [],
            hero_video_url: config.heroVideoUrl || null,
            navy_overlay_opacity: config.navyOverlayOpacity ?? 65,
            total_pagu_tahunan: Number(config.totalPaguTahunan || 0),
            background_type: config.backgroundType || 'image',
            background_url: config.backgroundUrl || null,
            contact_email: config.contactEmail,
            contact_phone: config.contactPhone,
            office_address: config.officeAddress,
            google_maps_embed_url: config.googleMapsEmbedUrl || null,
            third_party_logistics_enabled: config.thirdPartyLogisticsEnabled !== false,
            logistics_api_endpoint: config.logisticsApiEndpoint || null,
            auto_whatsapp_notify: config.autoWhatsAppNotify !== false,
            tampilkan_kalender_di_dashboard_atas: Boolean(config.tampilkanKalenderDiDashboardAtas),
            drive_config_json: {
              driveVideoFolderUrl: config.driveVideoFolderUrl,
              driveBackupFolderUrl: config.driveBackupFolderUrl,
              driveLastBackupFileId: config.driveLastBackupFileId,
              driveLastBackupWebViewLink: config.driveLastBackupWebViewLink,
              driveLastBackupAt: config.driveLastBackupAt,
              paguPerPilar: config.paguPerPilar,
              paguPerKategori: config.paguPerKategori
            }
          },
          { onConflict: 'id' }
        );
        if (!error) {
          void SupabaseService.broadcastGlobalSync('config');
          return { success: true, data: config, source: 'supabase' };
        }
        return {
          success: false,
          data: config,
          error: formatSupabaseError(error, 'Gagal menyimpan konfigurasi sistem ke Supabase.'),
          source: 'local_fallback'
        };
      } catch (err: unknown) {
        return {
          success: false,
          data: config,
          error: formatSupabaseError(err, 'Gagal menyimpan konfigurasi sistem ke Supabase.'),
          source: 'local_fallback'
        };
      }
    }
    return { success: true, data: config, source: 'local_fallback' };
  }
};

// =============================================================================
// 10. AUDIT REPOSITORY (Aligned with 0001 `system_audit_logs`)
// =============================================================================

export const auditRepository = {
  async listSystemAuditLogs(limit: number = 100): Promise<RepositoryResult<SystemAuditLog[]>> {
    if (isSupabaseConfigured()) {
      try {
        const { data, error } = await supabase
          .from('system_audit_logs')
          .select('id, username, role, ip_address, aksi, target, detail, status, created_at')
          .order('created_at', { ascending: false })
          .limit(Math.min(500, Math.max(1, limit)));

        if (!error && Array.isArray(data)) {
          return {
            success: true,
            source: 'supabase',
            data: data.map((row: Record<string, any>) => ({
              id: row.id,
              timestamp: row.created_at
                ? new Date(row.created_at).toLocaleString('id-ID') + ' WIB'
                : '',
              username: row.username || 'System',
              role: row.role || 'Authenticated',
              ipAddress: row.ip_address || 'Supabase RLS',
              aksi: row.aksi,
              target: row.target,
              detail: row.detail,
              status: (row.status || 'SUCCESS') as 'SUCCESS' | 'WARNING' | 'FAILED'
            }))
          };
        }
      } catch (err) {
        console.warn('[auditRepository.listSystemAuditLogs] Fallback to local audit logs:', err);
      }
    }

    const localLogs = StorageService.getAuditLogs().slice(0, limit);
    return {
      success: true,
      source: 'local_fallback',
      data: localLogs
    };
  }
};

// =============================================================================
// 11. USER PROFILE REPOSITORY (Aligned with 0001 `user_profiles`, RLS-Protected)
// =============================================================================

const MANAGED_USER_TOKEN_PREFIX = 'MANAGED_USER::';
const DELETED_USERS_STORAGE_KEY = 'bi_epml_deleted_user_ids_v1';
const inMemoryManagedUsersMap = new Map<string, UserAccount>();
const VALID_EPML_ROLES: UserRole[] = [
  'Super Admin',
  'Admin Operasional',
  'PIC Asesmen & Lapangan',
  'Auditor',
  'Viewer'
];

function getDeletedUserIds(): Set<string> {
  try {
    const raw = localStorage.getItem(DELETED_USERS_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(parsed) ? parsed.map(String) : []);
  } catch {
    return new Set();
  }
}

function markUserIdDeleted(userId: string): void {
  try {
    const set = getDeletedUserIds();
    set.add(userId);
    localStorage.setItem(DELETED_USERS_STORAGE_KEY, JSON.stringify(Array.from(set).slice(-500)));
  } catch {
    // ignore storage errors
  }
}

function unmarkUserIdDeleted(userId: string): void {
  try {
    const set = getDeletedUserIds();
    if (set.delete(userId)) {
      localStorage.setItem(DELETED_USERS_STORAGE_KEY, JSON.stringify(Array.from(set)));
    }
  } catch {
    // ignore storage errors
  }
}

function normalizeUserRoleForDb(role: string): UserRole {
  return VALID_EPML_ROLES.includes(role as UserRole)
    ? (role as UserRole)
    : 'PIC Asesmen & Lapangan';
}

function serializeManagedUserMeta(user: UserAccount): string {
  // Never store plaintext passwords or secrets in Supabase columns
  return JSON.stringify({
    managedAccount: true,
    id: user.id,
    username: user.username,
    namaLengkap: user.namaLengkap,
    isEmailVerified: Boolean(user.isEmailVerified),
    lastLogin: user.lastLogin || '-',
    createdAt: user.createdAt || new Date().toISOString().slice(0, 10)
  });
}

function parseManagedUserInvitationRow(
  row: Record<string, any>,
  localByKey: Map<string, UserAccount>
): UserAccount | null {
  const tokenHash = String(row.token_hash || '');
  if (!tokenHash.startsWith(MANAGED_USER_TOKEN_PREFIX)) return null;

  let meta: Record<string, any> = {};
  if (typeof row.catatan === 'string' && row.catatan.trim().startsWith('{')) {
    try {
      meta = JSON.parse(row.catatan);
    } catch {
      meta = {};
    }
  }

  const id = String(meta.id || tokenHash.slice(MANAGED_USER_TOKEN_PREFIX.length) || row.id);
  const email = String(row.email || '').trim().toLowerCase();
  const username =
    String(meta.username || '').trim() ||
    (email.includes('@') ? email.split('@')[0] : id.toLowerCase());
  const namaLengkap = String(meta.namaLengkap || username).trim();
  const localMatch =
    localByKey.get(`id:${id}`) ||
    localByKey.get(`user:${username.toLowerCase()}`) ||
    (email ? localByKey.get(`email:${email}`) : undefined);

  const isActive = row.status !== 'REVOKED' && row.status !== 'EXPIRED';

  return {
    id,
    username,
    password: localMatch?.password,
    namaLengkap,
    email,
    role: normalizeUserRoleForDb(String(row.invited_role || 'PIC Asesmen & Lapangan')),
    allowedMenus: (Array.isArray(row.allowed_menus) ? row.allowed_menus : []) as AdminMenuTab[],
    isEmailVerified: typeof meta.isEmailVerified === 'boolean' ? meta.isEmailVerified && isActive : isActive,
    twoFactorEnabled: false,
    lastLogin: localMatch?.lastLogin || meta.lastLogin || '-',
    createdAt:
      meta.createdAt ||
      (row.created_at ? String(row.created_at).slice(0, 10) : new Date().toISOString().slice(0, 10))
  };
}

export const userRepository = {
  /**
   * Lists ALL user accounts: canonical Supabase `user_profiles` + Super-Admin-managed
   * accounts persisted in `user_invitations`, safely merged with local accounts so
   * adding multiple accounts never loses or wipes existing accounts on background sync.
   */
  async listUsers(): Promise<RepositoryResult<UserAccount[]>> {
    const localUsers = StorageService.getUsers();
    const deletedIds = getDeletedUserIds();

    if (isSupabaseConfigured()) {
      try {
        const [profilesRes, managedRes] = await Promise.all([
          supabase
            .from('user_profiles')
            .select(
              'id, legacy_id, username, email, full_name, role, allowed_menus, is_email_verified, is_active, last_login, created_at'
            )
            .order('created_at', { ascending: false }),
          supabase
            .from('user_invitations')
            .select('id, email, invited_role, allowed_menus, token_hash, status, catatan, created_at')
            .like('token_hash', `${MANAGED_USER_TOKEN_PREFIX}%`)
            .order('created_at', { ascending: false })
        ]);

        if (!profilesRes.error && Array.isArray(profilesRes.data)) {
          const localByKey = new Map<string, UserAccount>();
          localUsers.forEach(u => {
            localByKey.set(`id:${u.id}`, u);
            if (u.username) localByKey.set(`user:${u.username.toLowerCase()}`, u);
            if (u.email) localByKey.set(`email:${u.email.toLowerCase()}`, u);
          });

          const merged: UserAccount[] = [];
          const seenIds = new Set<string>();
          const seenUsernames = new Set<string>();
          const seenEmails = new Set<string>();

          const addUnique = (acc: UserAccount) => {
            const normId = acc.id;
            const normUser = (acc.username || '').trim().toLowerCase();
            const normEmail = (acc.email || '').trim().toLowerCase();
            if (deletedIds.has(normId)) return;
            if (seenIds.has(normId)) return;
            if (normUser && seenUsernames.has(normUser)) return;
            if (normEmail && seenEmails.has(normEmail)) return;
            seenIds.add(normId);
            if (normUser) seenUsernames.add(normUser);
            if (normEmail) seenEmails.add(normEmail);
            merged.push(acc);
          };

          // 1. Canonical Supabase Auth user_profiles (always prefer real auth.users UUID `row.id`)
          profilesRes.data.forEach((row: Record<string, any>) => {
            const canonicalId = String(row.id || row.legacy_id || '');
            const normUser = String(row.username || '').toLowerCase();
            const normEmail = String(row.email || '').toLowerCase();
            const localMatch =
              localByKey.get(`id:${canonicalId}`) ||
              (row.legacy_id ? localByKey.get(`id:${row.legacy_id}`) : undefined) ||
              (normUser ? localByKey.get(`user:${normUser}`) : undefined) ||
              (normEmail ? localByKey.get(`email:${normEmail}`) : undefined);

            addUnique({
              id: canonicalId,
              username: row.username,
              password: undefined,
              namaLengkap: row.full_name,
              email: row.email,
              role: row.role as UserRole,
              allowedMenus: (row.allowed_menus || []) as AdminMenuTab[],
              isEmailVerified: Boolean(row.is_active && row.is_email_verified),
              twoFactorEnabled: false,
              lastLogin: row.last_login
                ? new Date(row.last_login).toLocaleString('id-ID') + ' WIB'
                : localMatch?.lastLogin || '-',
              createdAt: row.created_at ? String(row.created_at).slice(0, 10) : ''
            });
          });

          // 2. Super-Admin-managed accounts persisted in Supabase user_invitations
          if (!managedRes.error && Array.isArray(managedRes.data)) {
            managedRes.data.forEach((row: Record<string, any>) => {
              const parsed = parseManagedUserInvitationRow(row, localByKey);
              if (parsed) {
                addUnique(parsed);
              }
            });
          }

          // 3. Preserve any in-memory or locally-created non-deleted accounts not yet present remotely
          // (prevents background sync or storage quota limits from ever wiping newly added accounts)
          inMemoryManagedUsersMap.forEach(memAcc => {
            addUnique(memAcc);
          });

          localUsers.forEach(localAcc => {
            const isDefaultSeedAdmin =
              localAcc.id === 'USR-001' && localAcc.username === 'Admin' && merged.some(m => m.role === 'Super Admin');
            if (!isDefaultSeedAdmin) {
              addUnique(localAcc);
            }
          });

          return {
            success: true,
            source: 'supabase',
            data: merged
          };
        }

        if (profilesRes.error) {
          console.warn('[userRepository.listUsers] Supabase read error:', profilesRes.error);
          return {
            success: false,
            source: 'local_fallback',
            error: formatSupabaseError(profilesRes.error, 'Gagal memuat daftar akun dari Supabase.'),
            data: localUsers
          };
        }
      } catch (err) {
        console.warn('[userRepository.listUsers] Fallback to local:', err);
      }
    }
    const combinedLocal = new Map<string, UserAccount>();
    localUsers.forEach(u => {
      if (!deletedIds.has(u.id)) combinedLocal.set(u.id, u);
    });
    inMemoryManagedUsersMap.forEach(u => {
      if (!deletedIds.has(u.id)) combinedLocal.set(u.id, u);
    });
    return {
      success: true,
      data: Array.from(combinedLocal.values()),
      source: 'local_fallback'
    };
  },

  /**
   * Saves a user account: updates `user_profiles` if linked to Supabase Auth,
   * or persists unlimited newly created accounts in `user_invitations` (Super Admin RLS)
   * without storing plaintext passwords in the database.
   */
  async saveUserProfile(
    user: UserAccount,
    actorName: string = 'Admin'
  ): Promise<RepositoryResult<UserAccount>> {
    unmarkUserIdDeleted(user.id);
    inMemoryManagedUsersMap.set(user.id, { ...user });
    try {
      StorageService.saveUser(user, actorName);
    } catch (storageErr) {
      console.warn('[userRepository.saveUserProfile] Local cache warning:', storageErr);
    }

    if (isSupabaseConfigured()) {
      try {
        const isUuid = UUID_REGEX.test(user.id);
        let existingProfileId: string | null = null;
        if (isUuid) {
          const { data } = await supabase
            .from('user_profiles')
            .select('id')
            .eq('id', user.id)
            .maybeSingle();
          existingProfileId = data?.id || null;
        } else {
          const { data: byLegacy } = await supabase
            .from('user_profiles')
            .select('id')
            .eq('legacy_id', user.id)
            .maybeSingle();
          if (byLegacy?.id) {
            existingProfileId = byLegacy.id;
          } else if (user.email) {
            const { data: byEmail } = await supabase
              .from('user_profiles')
              .select('id')
              .eq('email', user.email.toLowerCase())
              .maybeSingle();
            existingProfileId = byEmail?.id || null;
          }
        }

        if (existingProfileId) {
          const { error } = await supabase
            .from('user_profiles')
            .update({
              full_name: user.namaLengkap,
              role: normalizeUserRoleForDb(user.role),
              allowed_menus: user.allowedMenus || [],
              is_active: Boolean(user.isEmailVerified),
              is_email_verified: Boolean(user.isEmailVerified)
            })
            .eq('id', existingProfileId);

          if (!error) {
            void SupabaseService.broadcastGlobalSync('users');
            return { success: true, data: user, source: 'supabase' };
          }
          return {
            success: false,
            data: user,
            error: formatSupabaseError(error, 'Gagal memperbarui profil pengguna di Supabase.'),
            source: 'local_fallback'
          };
        }

        // Newly created managed account (not yet in auth.users): persist to Supabase `user_invitations`
        const tokenHash = `${MANAGED_USER_TOKEN_PREFIX}${user.id}`;
        const cleanEmail = (user.email || `${user.username.toLowerCase()}@gmail.com`).trim().toLowerCase();
        const { data: sessionData } = await supabase.auth.getSession();
        const invitedBy = sessionData?.session?.user?.id || null;

        const { error: upsertErr } = await supabase.from('user_invitations').upsert(
          {
            email: cleanEmail,
            invited_role: normalizeUserRoleForDb(user.role),
            allowed_menus:
              Array.isArray(user.allowedMenus) && user.allowedMenus.length > 0
                ? user.allowedMenus
                : ['ANALYTICS', 'MAP', 'REKAP'],
            token_hash: tokenHash,
            invited_by: invitedBy,
            expires_at: '2099-12-31T23:59:59.000Z',
            status: user.isEmailVerified ? 'ACCEPTED' : 'REVOKED',
            catatan: serializeManagedUserMeta(user)
          },
          { onConflict: 'token_hash' }
        );

        if (!upsertErr) {
          void SupabaseService.broadcastGlobalSync('users');
          return { success: true, data: user, source: 'supabase' };
        }

        console.warn('[userRepository.saveUserProfile] Managed account upsert fallback:', upsertErr);
        return {
          success: true,
          data: user,
          source: 'local_fallback'
        };
      } catch (err: unknown) {
        console.warn('[userRepository.saveUserProfile] Fallback to local:', err);
        return {
          success: true,
          data: user,
          source: 'local_fallback'
        };
      }
    }

    return { success: true, data: user, source: 'local_fallback' };
  },

  /**
   * Mirrors a verified Supabase Auth user returned by the `admin-manage-user` Edge Function
   * into local memory/cache (without storing plaintext passwords) and broadcasts realtime sync.
   */
  syncCreatedAuthUser(user: UserAccount, oldLegacyId?: string, actorName: string = 'Admin'): void {
    if (oldLegacyId && oldLegacyId !== user.id) {
      inMemoryManagedUsersMap.delete(oldLegacyId);
      markUserIdDeleted(oldLegacyId);
      try {
        StorageService.deleteUser(oldLegacyId, actorName);
      } catch {
        // non-blocking
      }
    }
    unmarkUserIdDeleted(user.id);
    const sanitized: UserAccount = { ...user };
    delete sanitized.password;
    inMemoryManagedUsersMap.set(user.id, sanitized);
    try {
      StorageService.saveUser(sanitized, actorName);
    } catch {
      // non-blocking
    }
    if (isSupabaseConfigured()) {
      void SupabaseService.broadcastGlobalSync('users');
    }
  },

  /**
   * Toggles active/verification status on a user profile or managed account in Supabase.
   */
  async toggleUserActive(
    userId: string,
    actorName: string = 'Admin'
  ): Promise<RepositoryResult<boolean>> {
    let nextActive: boolean | undefined;
    try {
      nextActive = StorageService.toggleEmailVerification(userId, actorName);
    } catch {
      // fallback to in-memory toggle
    }
    const existingMem = inMemoryManagedUsersMap.get(userId);
    if (existingMem) {
      const toggled = {
        ...existingMem,
        isEmailVerified: typeof nextActive === 'boolean' ? nextActive : !existingMem.isEmailVerified
      };
      inMemoryManagedUsersMap.set(userId, toggled);
    }
    const updatedLocal =
      StorageService.getUsers().find(u => u.id === userId) || inMemoryManagedUsersMap.get(userId);

    if (isSupabaseConfigured() && updatedLocal) {
      try {
        const isUuid = UUID_REGEX.test(userId);

        const { data: profileRow } = isUuid
          ? await supabase.from('user_profiles').select('id').eq('id', userId).maybeSingle()
          : await supabase.from('user_profiles').select('id').eq('legacy_id', userId).maybeSingle();

        if (profileRow?.id) {
          const { error } = await supabase
            .from('user_profiles')
            .update({
              is_active: Boolean(updatedLocal.isEmailVerified),
              is_email_verified: Boolean(updatedLocal.isEmailVerified)
            })
            .eq('id', profileRow.id);

          if (!error) {
            void SupabaseService.broadcastGlobalSync('users');
            return { success: true, data: true, source: 'supabase' };
          }
          return {
            success: false,
            data: true,
            error: formatSupabaseError(error, 'Gagal mengubah status aktif pengguna di Supabase.'),
            source: 'local_fallback'
          };
        }

        const tokenHash = `${MANAGED_USER_TOKEN_PREFIX}${userId}`;
        const { error: invErr } = await supabase
          .from('user_invitations')
          .update({
            status: updatedLocal.isEmailVerified ? 'ACCEPTED' : 'REVOKED',
            catatan: serializeManagedUserMeta(updatedLocal)
          })
          .eq('token_hash', tokenHash);

        if (!invErr) {
          void SupabaseService.broadcastGlobalSync('users');
          return { success: true, data: true, source: 'supabase' };
        }
      } catch (err: unknown) {
        return {
          success: false,
          data: true,
          error: formatSupabaseError(err, 'Gagal mengubah status aktif pengguna di Supabase.'),
          source: 'local_fallback'
        };
      }
    }

    return { success: true, data: true, source: 'local_fallback' };
  },

  /**
   * Deletes a user profile or managed account in Supabase (Super Admin only; self-delete blocked by RLS).
   */
  async deleteUser(userId: string, actorName: string = 'Admin'): Promise<RepositoryResult<boolean>> {
    markUserIdDeleted(userId);
    inMemoryManagedUsersMap.delete(userId);
    try {
      StorageService.deleteUser(userId, actorName);
    } catch {
      // ignore local cache failure
    }

    if (isSupabaseConfigured()) {
      try {
        const isUuid = UUID_REGEX.test(userId);

        // Delete managed account row if present
        const tokenHash = `${MANAGED_USER_TOKEN_PREFIX}${userId}`;
        const { error: invErr } = await supabase
          .from('user_invitations')
          .delete()
          .eq('token_hash', tokenHash);

        // Delete user_profiles row if present
        const deleteQuery = supabase.from('user_profiles').delete();
        const { error: profErr } = isUuid
          ? await deleteQuery.eq('id', userId)
          : await deleteQuery.eq('legacy_id', userId);

        if (!invErr && !profErr) {
          void SupabaseService.broadcastGlobalSync('users');
          return { success: true, data: true, source: 'supabase' };
        }
        return {
          success: true,
          data: true,
          source: 'local_fallback'
        };
      } catch (err: unknown) {
        return {
          success: false,
          data: true,
          error: formatSupabaseError(err, 'Gagal menghapus akun pengguna di Supabase.'),
          source: 'local_fallback'
        };
      }
    }

    return { success: true, data: true, source: 'local_fallback' };
  }
};

// =============================================================================
// 12. THEMATIC MAP REPOSITORY (Aligned with 0001 `map_custom_regions`)
// =============================================================================
// Persists Super Admin thematic map region boundaries & custom base map to Supabase
// so boundaries stay 100% locked and identical across all tabs, browsers, and devices.

export const MAP_LEGACY_ID_REGIONS = 'EPML_JATIM_CUSTOM_REGIONS_V2';
export const MAP_LEGACY_ID_BASEMAP = 'EPML_JATIM_CUSTOM_BASEMAP_V1';
export const MAP_STORAGE_KEY_REGIONS = 'epml_jatim_custom_map_regions_v2';
export const MAP_STORAGE_KEY_BASEMAP = 'epml_jatim_custom_basemap_v1';

export interface PersistedMapState<TRegion = any, TBaseMap = any> {
  regions: TRegion[] | null;
  baseMap: (TBaseMap & { storagePath?: string }) | null;
  isLocked: boolean;
  updatedBy?: string;
  updatedAt?: string;
}

export const mapRepository = {
  /**
   * Fetches locked custom thematic map boundaries and base map configuration from Supabase
   * `public.map_custom_regions` (read-accessible to authenticated users and anon when granted).
   */
  async getCustomMapData<TRegion = any, TBaseMap = any>(): Promise<
    RepositoryResult<PersistedMapState<TRegion, TBaseMap>>
  > {
    let localRegions: TRegion[] | null = null;
    let localBaseMap: (TBaseMap & { storagePath?: string }) | null = null;

    try {
      const rawR = localStorage.getItem(MAP_STORAGE_KEY_REGIONS);
      if (rawR) {
        const parsed = JSON.parse(rawR);
        if (Array.isArray(parsed) && parsed.length > 0) localRegions = parsed;
      }
    } catch {
      // ignore localStorage read errors
    }

    try {
      const rawB = localStorage.getItem(MAP_STORAGE_KEY_BASEMAP);
      if (rawB) {
        const parsed = JSON.parse(rawB);
        if (parsed && typeof parsed.imageUrl === 'string' && parsed.imageUrl.trim() !== '') {
          localBaseMap = parsed;
        }
      }
    } catch {
      // ignore localStorage read errors
    }

    if (isSupabaseConfigured()) {
      try {
        const { data, error } = await supabase
          .from('map_custom_regions')
          .select('id, legacy_id, nama_region, feature_payload, updated_at')
          .in('legacy_id', [MAP_LEGACY_ID_REGIONS, MAP_LEGACY_ID_BASEMAP]);

        if (!error && Array.isArray(data)) {
          const regionRow = data.find((r: any) => r.legacy_id === MAP_LEGACY_ID_REGIONS);
          const baseMapRow = data.find((r: any) => r.legacy_id === MAP_LEGACY_ID_BASEMAP);

          let remoteRegions: TRegion[] | null = null;
          let remoteBaseMap: (TBaseMap & { storagePath?: string }) | null = null;
          let isLocked = true;
          let updatedBy: string | undefined;
          let updatedAt: string | undefined;

          if (regionRow?.feature_payload) {
            const payload = regionRow.feature_payload as Record<string, any>;
            if (Array.isArray(payload.regions) && payload.regions.length > 0) {
              remoteRegions = payload.regions as TRegion[];
            }
            if (typeof payload.isLocked === 'boolean') isLocked = payload.isLocked;
            if (payload.updatedBy) updatedBy = String(payload.updatedBy);
            updatedAt = String(payload.updatedAt || regionRow.updated_at || '');
          }

          if (baseMapRow?.feature_payload) {
            const payload = baseMapRow.feature_payload as Record<string, any>;
            if (payload.baseMap && typeof payload.baseMap === 'object') {
              const bm = { ...payload.baseMap } as Record<string, any>;
              // Refresh signed URL from Storage if base map image was uploaded to `epml-evidence`
              if (bm.storagePath) {
                const freshUrl = await mediaRepository.createSignedViewUrl(
                  String(bm.storagePath),
                  60 * 60 * 24 * 7
                );
                if (freshUrl) {
                  bm.imageUrl = freshUrl;
                }
              }
              if (typeof bm.imageUrl === 'string' && bm.imageUrl.trim() !== '') {
                remoteBaseMap = bm as TBaseMap & { storagePath?: string };
              }
            }
            if (!updatedBy && payload.updatedBy) updatedBy = String(payload.updatedBy);
            if (!updatedAt && (payload.updatedAt || baseMapRow.updated_at)) {
              updatedAt = String(payload.updatedAt || baseMapRow.updated_at || '');
            }
          }

          // Mirror authoritative Supabase data into localStorage so new tabs/reloads render instantly
          try {
            if (remoteRegions) {
              localStorage.setItem(MAP_STORAGE_KEY_REGIONS, JSON.stringify(remoteRegions));
            }
            if (remoteBaseMap) {
              localStorage.setItem(MAP_STORAGE_KEY_BASEMAP, JSON.stringify(remoteBaseMap));
            }
          } catch {
            // ignore storage quota errors
          }

          return {
            success: true,
            source: 'supabase',
            data: {
              regions: remoteRegions,
              baseMap: remoteBaseMap,
              isLocked,
              updatedBy,
              updatedAt
            }
          };
        }
      } catch (err) {
        console.warn('[mapRepository.getCustomMapData] Fallback to local:', err);
      }
    }

    return {
      success: true,
      source: 'local_fallback',
      data: {
        regions: localRegions,
        baseMap: localBaseMap,
        isLocked: Boolean(localRegions || localBaseMap)
      }
    };
  },

  /**
   * Saves & immediately locks thematic map region boundaries to Supabase `map_custom_regions`.
   * STRICTLY restricted to Super Admin accounts.
   */
  async saveCustomRegions<TRegion = any>(
    regions: TRegion[],
    actorName: string,
    actorRole?: UserRole,
    actorAllowedMenus?: string[]
  ): Promise<RepositoryResult<{ regions: TRegion[]; isLocked: boolean; updatedAt: string }>> {
    if (!canMutateMap(actorRole, actorAllowedMenus)) {
      return {
        success: false,
        error: 'Akses ditolak: Hanya Super Admin atau akun dengan hak akses menu MAP yang dapat mengubah atau mengunci batas wilayah Peta Tematik.',
        source: 'local_fallback'
      };
    }

    const updatedAt = new Date().toISOString();
    try {
      localStorage.setItem(MAP_STORAGE_KEY_REGIONS, JSON.stringify(regions));
    } catch {
      // ignore storage quota errors
    }

    if (isSupabaseConfigured()) {
      try {
        const { data: existing } = await supabase
          .from('map_custom_regions')
          .select('id')
          .eq('legacy_id', MAP_LEGACY_ID_REGIONS)
          .maybeSingle();

        const rowId =
          existing?.id || deterministicUuidFromLegacyKey('map_region', MAP_LEGACY_ID_REGIONS);

        const { error } = await supabase.from('map_custom_regions').upsert(
          {
            id: rowId,
            legacy_id: MAP_LEGACY_ID_REGIONS,
            nama_region: 'Batas Wilayah Kerja KPwBI Provinsi Jawa Timur (Terkunci)',
            feature_payload: {
              version: 2,
              isLocked: true,
              lockedByRole: 'Super Admin',
              updatedBy: actorName || 'Super Admin',
              updatedAt,
              regions
            }
          },
          { onConflict: 'legacy_id' }
        );

        if (!error) {
          return {
            success: true,
            source: 'supabase',
            data: { regions, isLocked: true, updatedAt }
          };
        }
        return {
          success: false,
          source: 'local_fallback',
          error: formatSupabaseError(error, 'Gagal menyimpan batas wilayah peta ke Supabase.')
        };
      } catch (err) {
        return {
          success: false,
          source: 'local_fallback',
          error: formatSupabaseError(err, 'Gagal menyimpan batas wilayah peta ke Supabase.')
        };
      }
    }

    return {
      success: true,
      source: 'local_fallback',
      data: { regions, isLocked: true, updatedAt }
    };
  },

  /**
   * Compresses & saves custom base map image/calibration to Supabase (`epml-evidence` + `map_custom_regions`)
   * and immediately locks it. STRICTLY restricted to Super Admin accounts.
   */
  async saveCustomBaseMap<TBaseMap extends { imageUrl: string; fileName?: string; storagePath?: string }>(
    baseMap: TBaseMap,
    actorName: string,
    actorRole?: UserRole,
    actorAllowedMenus?: string[]
  ): Promise<RepositoryResult<{ baseMap: TBaseMap; isLocked: boolean; updatedAt: string }>> {
    if (!canMutateMap(actorRole, actorAllowedMenus)) {
      return {
        success: false,
        error: 'Akses ditolak: Hanya Super Admin atau akun dengan hak akses menu MAP yang dapat memperbarui peta dasar tematik.',
        source: 'local_fallback'
      };
    }

    const updatedAt = new Date().toISOString();
    let finalBaseMap: TBaseMap & { storagePath?: string } = { ...baseMap };

    // Compress base map raster image if it's a Base64 data URL (keeps sharp quality at compact file size)
    if (
      finalBaseMap.imageUrl &&
      finalBaseMap.imageUrl.startsWith('data:image/') &&
      !finalBaseMap.imageUrl.startsWith('data:image/svg')
    ) {
      const compressed = await compressDataUrl(
        finalBaseMap.imageUrl,
        finalBaseMap.fileName || 'custom_basemap.webp',
        {
          maxDimension: 1920,
          maxTargetBytes: 600 * 1024,
          initialQuality: 0.86,
          minQuality: 0.74
        }
      );

      if (compressed) {
        finalBaseMap.imageUrl = compressed.dataUrl;

        // Also upload to Supabase Storage `epml-evidence` so feature_payload stays lightweight
        if (isSupabaseConfigured()) {
          try {
            const storagePath = `map/basemap_jatim_custom.${compressed.ext}`;
            const { error: upErr } = await supabase.storage
              .from(EPML_STORAGE_BUCKET)
              .upload(storagePath, compressed.blob, {
                contentType: compressed.mimeType,
                upsert: true
              });
            if (!upErr) {
              const freshSignedUrl = await mediaRepository.createSignedViewUrl(
                storagePath,
                60 * 60 * 24 * 7
              );
              finalBaseMap.storagePath = storagePath;
              if (freshSignedUrl) {
                finalBaseMap.imageUrl = freshSignedUrl;
              }
            }
          } catch (storageErr) {
            console.warn('[mapRepository.saveCustomBaseMap] Storage upload fallback:', storageErr);
          }
        }
      }
    }

    try {
      localStorage.setItem(MAP_STORAGE_KEY_BASEMAP, JSON.stringify(finalBaseMap));
    } catch {
      // ignore storage quota errors
    }

    if (isSupabaseConfigured()) {
      try {
        const { data: existing } = await supabase
          .from('map_custom_regions')
          .select('id')
          .eq('legacy_id', MAP_LEGACY_ID_BASEMAP)
          .maybeSingle();

        const rowId =
          existing?.id || deterministicUuidFromLegacyKey('map_region', MAP_LEGACY_ID_BASEMAP);

        const { error } = await supabase.from('map_custom_regions').upsert(
          {
            id: rowId,
            legacy_id: MAP_LEGACY_ID_BASEMAP,
            nama_region: 'Peta Dasar Tematik KPwBI Provinsi Jawa Timur (Terkunci)',
            feature_payload: {
              version: 1,
              isLocked: true,
              lockedByRole: 'Super Admin',
              updatedBy: actorName || 'Super Admin',
              updatedAt,
              baseMap: finalBaseMap
            }
          },
          { onConflict: 'legacy_id' }
        );

        if (!error) {
          return {
            success: true,
            source: 'supabase',
            data: { baseMap: finalBaseMap, isLocked: true, updatedAt }
          };
        }
        return {
          success: false,
          source: 'local_fallback',
          error: formatSupabaseError(error, 'Gagal menyimpan peta dasar ke Supabase.')
        };
      } catch (err) {
        return {
          success: false,
          source: 'local_fallback',
          error: formatSupabaseError(err, 'Gagal menyimpan peta dasar ke Supabase.')
        };
      }
    }

    return {
      success: true,
      source: 'local_fallback',
      data: { baseMap: finalBaseMap, isLocked: true, updatedAt }
    };
  },

  /**
   * Resets custom region boundaries back to default (STRICTLY Super Admin only).
   */
  async resetCustomRegions(
    actorRole?: UserRole,
    actorAllowedMenus?: string[]
  ): Promise<RepositoryResult<boolean>> {
    if (!canMutateMap(actorRole, actorAllowedMenus)) {
      return {
        success: false,
        error: 'Hanya Super Admin atau akun dengan hak akses menu MAP yang dapat mereset batas wilayah peta.',
        source: 'local_fallback'
      };
    }

    try {
      localStorage.removeItem(MAP_STORAGE_KEY_REGIONS);
    } catch {
      // ignore
    }

    if (isSupabaseConfigured()) {
      try {
        const { error } = await supabase
          .from('map_custom_regions')
          .delete()
          .eq('legacy_id', MAP_LEGACY_ID_REGIONS);
        if (!error) return { success: true, data: true, source: 'supabase' };
        return {
          success: false,
          data: false,
          error: formatSupabaseError(error, 'Gagal mereset batas wilayah di Supabase.'),
          source: 'local_fallback'
        };
      } catch (err) {
        return {
          success: false,
          data: false,
          error: formatSupabaseError(err, 'Gagal mereset batas wilayah di Supabase.'),
          source: 'local_fallback'
        };
      }
    }

    return { success: true, data: true, source: 'local_fallback' };
  },

  /**
   * Resets custom base map back to default (STRICTLY Super Admin only).
   */
  async resetCustomBaseMap(
    actorRole?: UserRole,
    actorAllowedMenus?: string[]
  ): Promise<RepositoryResult<boolean>> {
    if (!canMutateMap(actorRole, actorAllowedMenus)) {
      return {
        success: false,
        error: 'Hanya Super Admin atau akun dengan hak akses menu MAP yang dapat mereset peta dasar.',
        source: 'local_fallback'
      };
    }

    try {
      localStorage.removeItem(MAP_STORAGE_KEY_BASEMAP);
    } catch {
      // ignore
    }

    if (isSupabaseConfigured()) {
      try {
        const { error } = await supabase
          .from('map_custom_regions')
          .delete()
          .eq('legacy_id', MAP_LEGACY_ID_BASEMAP);
        if (!error) return { success: true, data: true, source: 'supabase' };
        return {
          success: false,
          data: false,
          error: formatSupabaseError(error, 'Gagal mereset peta dasar di Supabase.'),
          source: 'local_fallback'
        };
      } catch (err) {
        return {
          success: false,
          data: false,
          error: formatSupabaseError(err, 'Gagal mereset peta dasar di Supabase.'),
          source: 'local_fallback'
        };
      }
    }

    return { success: true, data: true, source: 'local_fallback' };
  }
};

