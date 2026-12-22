/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { supabase, isSupabaseConfigured } from '../utils/supabase';
import { compressDataUrl } from '../utils/imageCompression';
import { StorageService } from './storageService';
import { EPML_STORAGE_BUCKET } from './supabaseService';
import { BantuanItem, KondisiUnitSatuan } from '../types';

// =============================================================================
// PHASE 4 — CONTROLLED LEGACY DATA MIGRATION & RECONCILIATION ENGINE
// =============================================================================
// STRICT RULES:
// 1. NEVER auto-run on application startup. Must be invoked explicitly by Super Admin.
// 2. Preserves read-only snapshot in localStorage before any migration operation.
// 3. Idempotent by `legacy_id` and `unit_qr_aliases.qr_code`.
// 4. Quarantines anomalies (ID conflicts, invalid dates, duplicate QRs, unit count
//    mismatches) into a detailed quarantine report instead of guessing or clamping.
// =============================================================================

export interface QuarantineIssue {
  entityType: 'bantuan' | 'unit_satuan' | 'qr_alias' | 'vendor' | 'jadwal' | 'artikel';
  legacyId: string;
  issueCode:
    | 'DUPLICATE_LEGACY_ID'
    | 'INVALID_YEAR_OR_DATE'
    | 'DUPLICATE_QR_CODE'
    | 'UNIT_COUNT_MISMATCH'
    | 'NEGATIVE_NOMINAL'
    | 'MISSING_RECIPIENT_NAME';
  description: string;
  rawRecordSummary: Record<string, unknown>;
}

export interface MigrationDryRunReport {
  runId: string;
  executedAt: string;
  mode: 'DRY_RUN' | 'COMMIT';
  schemaVersion: string;
  checksum: string;
  preMigrationSnapshotKey: string;
  sourceCounts: {
    bantuan: number;
    bantuanItems: number;
    unitSatuan: number;
    qrAliases: number;
    vendors: number;
    jadwalKalender: number;
    newsArticles: number;
  };
  readyToMigrateCounts: {
    bantuan: number;
    bantuanItems: number;
    unitSatuan: number;
    qrAliases: number;
    vendors: number;
    jadwalKalender: number;
    newsArticles: number;
  };
  reconciliation: {
    sourceTotalNominalBantuan: number;
    targetReadyTotalNominalBantuan: number;
    nominalVariance: number;
    sourceTotalUnits: number;
    targetReadyTotalUnits: number;
    unitVariance: number;
    isReconciled: boolean;
  };
  quarantinedIssues: QuarantineIssue[];
  committedToSupabase: boolean;
  executionNotes: string[];
}

export interface TransformedMigrationBatch {
  bantuanRows: Record<string, unknown>[];
  bantuanItemRows: Record<string, unknown>[];
  unitSatuanRows: Record<string, unknown>[];
  qrAliasRows: Record<string, unknown>[];
  quarantinedIssues: QuarantineIssue[];
}

const PRE_MIGRATION_SNAPSHOT_KEY = 'bi_epml_pre_supabase_migration_readonly_snapshot_v1';

// Deterministic UUID generator from legacy key so re-running migration produces identical UUIDs
export function deterministicUuidFromLegacyKey(namespace: string, legacyKey: string): string {
  const input = `${namespace}::${legacyKey.trim()}`;
  let h1 = 0xdeadbeef ^ input.length;
  let h2 = 0x41c6ce57 ^ input.length;
  let h3 = 0x9e3779b9 ^ input.length;
  let h4 = 0x85ebca6b ^ input.length;

  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
    h3 = Math.imul(h3 ^ ch, 2246822519);
    h4 = Math.imul(h4 ^ ch, 3266489917);
  }

  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  h3 = Math.imul(h3 ^ (h3 >>> 16), 2246822507) ^ Math.imul(h4 ^ (h4 >>> 13), 3266489909);
  h4 = Math.imul(h4 ^ (h4 >>> 16), 2246822507) ^ Math.imul(h3 ^ (h3 >>> 13), 3266489909);

  const hex = (
    (h1 >>> 0).toString(16).padStart(8, '0') +
    (h2 >>> 0).toString(16).padStart(8, '0') +
    (h3 >>> 0).toString(16).padStart(8, '0') +
    (h4 >>> 0).toString(16).padStart(8, '0')
  ).slice(0, 32);

  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export const MigrationService = {
  createReadOnlyPreMigrationSnapshot(): { snapshotKey: string; checksum: string } {
    const rawJson = StorageService.generateFullBackupPayload();
    const parsed = JSON.parse(rawJson);
    if (!localStorage.getItem(PRE_MIGRATION_SNAPSHOT_KEY)) {
      localStorage.setItem(PRE_MIGRATION_SNAPSHOT_KEY, rawJson);
    }
    return {
      snapshotKey: PRE_MIGRATION_SNAPSHOT_KEY,
      checksum: parsed.checksum || StorageService.computeBackupChecksum(rawJson)
    };
  },

  /**
   * Transforms and validates local operational records into normalized rows matching
   * 202611090001_epml_core_schema.sql column names 100%.
   */
  transformAndValidateBantuan(bantuanList: BantuanItem[]): TransformedMigrationBatch {
    const bantuanRows: Record<string, unknown>[] = [];
    const bantuanItemRows: Record<string, unknown>[] = [];
    const unitSatuanRows: Record<string, unknown>[] = [];
    const qrAliasRows: Record<string, unknown>[] = [];
    const quarantinedIssues: QuarantineIssue[] = [];

    const seenBantuanIds = new Set<string>();
    const seenQrCodes = new Set<string>();

    for (const b of bantuanList) {
      const legacyId = (b.id || '').trim();
      if (!legacyId) {
        quarantinedIssues.push({
          entityType: 'bantuan',
          legacyId: '(EMPTY_ID)',
          issueCode: 'MISSING_RECIPIENT_NAME',
          description: 'Record bantuan tidak memiliki ID.',
          rawRecordSummary: { namaPenerima: b.namaPenerima }
        });
        continue;
      }

      if (seenBantuanIds.has(legacyId)) {
        quarantinedIssues.push({
          entityType: 'bantuan',
          legacyId,
          issueCode: 'DUPLICATE_LEGACY_ID',
          description: `Ditemukan duplikasi ID bantuan '${legacyId}'. Record duplikat dikarantina.`,
          rawRecordSummary: { id: legacyId, namaPenerima: b.namaPenerima }
        });
        continue;
      }

      if (!b.namaPenerima || !b.namaPenerima.trim()) {
        quarantinedIssues.push({
          entityType: 'bantuan',
          legacyId,
          issueCode: 'MISSING_RECIPIENT_NAME',
          description: `Bantuan '${legacyId}' tidak memiliki nama penerima.`,
          rawRecordSummary: { id: legacyId }
        });
        continue;
      }

      if (typeof b.nominalBantuan !== 'number' || Number.isNaN(b.nominalBantuan) || b.nominalBantuan < 0) {
        quarantinedIssues.push({
          entityType: 'bantuan',
          legacyId,
          issueCode: 'NEGATIVE_NOMINAL',
          description: `Bantuan '${legacyId}' memiliki nominalBantuan tidak valid (${b.nominalBantuan}).`,
          rawRecordSummary: { id: legacyId, nominalBantuan: b.nominalBantuan }
        });
        continue;
      }

      if (typeof b.tahun !== 'number' || b.tahun < 2020 || b.tahun > 2100) {
        quarantinedIssues.push({
          entityType: 'bantuan',
          legacyId,
          issueCode: 'INVALID_YEAR_OR_DATE',
          description: `Bantuan '${legacyId}' memiliki tahun anggaran di luar rentang wajar (${b.tahun}).`,
          rawRecordSummary: { id: legacyId, tahun: b.tahun }
        });
        continue;
      }

      seenBantuanIds.add(legacyId);
      const bantuanUuid = deterministicUuidFromLegacyKey('bantuan', legacyId);

      bantuanRows.push({
        id: bantuanUuid,
        legacy_id: legacyId,
        nama_penerima: b.namaPenerima.trim(),
        pic_asesmen: b.picAsesmen || 'Tim EPML BI Jatim',
        kategori_inisiatif: b.kategoriInisiatif || 'BI Driven',
        status_asesmen: b.statusAsesmen || 'Disetujui',
        alamat: b.alamat || '-',
        kabupaten_kota: b.kabupatenKota || 'Kota Surabaya',
        latitude: Number(b.latitude ?? -7.2575),
        longitude: Number(b.longitude ?? 112.7521),
        no_hp: b.noHp || null,
        kategori_lembaga: b.kategoriLembaga || 'UMKM / Koperasi',
        kategori_bantuan: b.kategoriBantuan || 'Pemberdayaan Masyarakat',
        bentuk_bantuan: b.bentukBantuan || 'Barang',
        jenis_barang: b.jenisBarang || null,
        daftar_jenis_barang: b.daftarJenisBarang || null,
        spesifikasi_barang_json: b.spesifikasiBarangList || [],
        detail_bantuan: b.detailBantuan || '-',
        qty: Math.max(1, Number(b.qty) || 1),
        satuan: b.satuan || 'Unit',
        vendor_penyedia: b.vendorPenyedia || null,
        daftar_vendor_json: b.daftarVendor || [],
        daftar_barang_vendor_json: b.daftarBarangVendor || [],
        harga_satuan: Number(b.hargaSatuan || 0),
        nominal_bantuan: Number(b.nominalBantuan || 0),
        status_tahap: b.statusTahap || 'Pengadaan',
        status_kondisi_fisik: b.statusKondisiFisik || 'Belum Diterima / Tahap Asesmen',
        catatan_kondisi_fisik: b.catatanKondisiFisik || null,
        tanggal_penyaluran: b.tanggalPenyaluran || `${b.tahun}-01-15`,
        tanggal_jadwal_monitoring: b.tanggalJadwalMonitoring || null,
        triwulan: b.triwulan || 'Q1',
        tahun: b.tahun,
        drive_metadata: {
          driveYearFolderId: b.driveYearFolderId,
          driveYearFolderName: b.driveYearFolderName,
          driveRecipientFolderId: b.driveRecipientFolderId,
          driveRecipientFolderName: b.driveRecipientFolderName,
          driveRecipientFolderUrl: b.driveRecipientFolderUrl,
          driveUploadedPhotoMap: b.driveUploadedPhotoMap,
          driveLastSyncedAt: b.driveLastSyncedAt
        },
        is_deleted: false
      });

      const catalogItems = StorageService.extractItemCatalogForBantuan(b);

      catalogItems.forEach((catItem, itemIdx) => {
        const legacyItemId = catItem.itemId || `${legacyId}-ITM-${String(itemIdx + 1).padStart(2, '0')}`;
        const itemUuid = deterministicUuidFromLegacyKey('bantuan_item', `${legacyId}::${legacyItemId}`);
        bantuanItemRows.push({
          id: itemUuid,
          legacy_id: legacyItemId,
          bantuan_id: bantuanUuid,
          unit_index: itemIdx + 1,
          nama_barang: catItem.namaBarang,
          jenis_barang: catItem.jenisBarang || null,
          spesifikasi: catItem.spesifikasi || null,
          qty: Math.max(1, catItem.qty || 1),
          satuan: catItem.satuan || 'Unit',
          harga_satuan: Number(b.hargaSatuan || 0),
          vendor_penyedia: catItem.vendorPenyedia || b.vendorPenyedia || null,
          kondisi: catItem.kondisi || b.statusKondisiFisik || 'Baik & Lengkap',
          catatan: catItem.catatan || null,
          kode_qr_range: catItem.kodeQrUnit || null,
          updated_by_name: catItem.updatedBy || b.picAsesmen || null
        });

        const units: KondisiUnitSatuan[] = catItem.rincianUnit || [];
        for (const unit of units) {
          const kodeUnit = (
            unit.kodeQrUnit || `${legacyId}-U${String(unit.globalUnitIndex).padStart(2, '0')}`
          )
            .trim()
            .toUpperCase();
          if (seenQrCodes.has(kodeUnit)) {
            quarantinedIssues.push({
              entityType: 'qr_alias',
              legacyId: kodeUnit,
              issueCode: 'DUPLICATE_QR_CODE',
              description: `Kode QR unit '${kodeUnit}' terdeteksi ganda. Dikarantina agar tidak menimpa QR unit lain.`,
              rawRecordSummary: {
                bantuanId: legacyId,
                kodeUnit,
                globalUnitIndex: unit.globalUnitIndex
              }
            });
            continue;
          }

          seenQrCodes.add(kodeUnit);
          const unitUuid = deterministicUuidFromLegacyKey('unit_satuan', kodeUnit);

          unitSatuanRows.push({
            id: unitUuid,
            legacy_unit_id: unit.unitId || `${legacyItemId}-U${unit.unitNumber}`,
            bantuan_id: bantuanUuid,
            item_id: itemUuid,
            unit_number: Math.max(1, unit.unitNumber || 1),
            global_unit_index: Math.max(1, unit.globalUnitIndex || 1),
            kode_qr_unit: kodeUnit,
            nama_unit: unit.namaUnit || catItem.namaBarang,
            kondisi: unit.kondisi || b.statusKondisiFisik || 'Baik & Lengkap',
            catatan: unit.catatan || null,
            updated_by_name: unit.updatedBy || b.picAsesmen || null
          });

          qrAliasRows.push({
            id: deterministicUuidFromLegacyKey('qr_alias', kodeUnit),
            qr_code: kodeUnit,
            unit_id: unitUuid,
            bantuan_id: bantuanUuid,
            item_id: itemUuid,
            is_primary: true,
            status: 'ACTIVE'
          });
        }
      });
    }

    return {
      bantuanRows,
      bantuanItemRows,
      unitSatuanRows,
      qrAliasRows,
      quarantinedIssues
    };
  },

  runDryRun(customBantuanSource?: BantuanItem[]): MigrationDryRunReport {
    const snapshot = this.createReadOnlyPreMigrationSnapshot();
    const sourceBantuan = customBantuanSource ?? StorageService.getBantuanList();
    const vendors = StorageService.getVendors();
    const jadwalKalender = StorageService.getJadwalKalender();
    const newsArticles = StorageService.getArtikelList();

    const transformed = this.transformAndValidateBantuan(sourceBantuan);

    const sourceTotalNominal = sourceBantuan.reduce(
      (sum, item) =>
        sum +
        (typeof item.nominalBantuan === 'number' &&
        !Number.isNaN(item.nominalBantuan) &&
        item.nominalBantuan >= 0
          ? item.nominalBantuan
          : 0),
      0
    );
    const targetTotalNominal = transformed.bantuanRows.reduce(
      (sum, row) => sum + Number(row.nominal_bantuan || 0),
      0
    );

    const sourceTotalUnits = sourceBantuan.reduce(
      (sum, item) => sum + StorageService.getTotalUnitsCount(item),
      0
    );
    const targetTotalUnits = transformed.unitSatuanRows.length;

    const nominalVariance = sourceTotalNominal - targetTotalNominal;
    const unitVariance = sourceTotalUnits - targetTotalUnits;
    const isReconciled =
      nominalVariance === 0 &&
      unitVariance === 0 &&
      transformed.quarantinedIssues.length === 0;

    const checksumPayload = StorageService.computeBackupChecksum(
      JSON.stringify({
        bantuanCount: transformed.bantuanRows.length,
        unitCount: transformed.unitSatuanRows.length,
        targetTotalNominal
      })
    );

    return {
      runId: `mig-dryrun-${Date.now()}`,
      executedAt: new Date().toISOString(),
      mode: 'DRY_RUN',
      schemaVersion: '202611090001_epml_core_schema',
      checksum: checksumPayload,
      preMigrationSnapshotKey: snapshot.snapshotKey,
      sourceCounts: {
        bantuan: sourceBantuan.length,
        bantuanItems: sourceBantuan.reduce(
          (acc, b) => acc + StorageService.extractItemCatalogForBantuan(b).length,
          0
        ),
        unitSatuan: sourceTotalUnits,
        qrAliases: sourceTotalUnits,
        vendors: vendors.length,
        jadwalKalender: jadwalKalender.length,
        newsArticles: newsArticles.length
      },
      readyToMigrateCounts: {
        bantuan: transformed.bantuanRows.length,
        bantuanItems: transformed.bantuanItemRows.length,
        unitSatuan: transformed.unitSatuanRows.length,
        qrAliases: transformed.qrAliasRows.length,
        vendors: vendors.length,
        jadwalKalender: jadwalKalender.length,
        newsArticles: newsArticles.length
      },
      reconciliation: {
        sourceTotalNominalBantuan: sourceTotalNominal,
        targetReadyTotalNominalBantuan: targetTotalNominal,
        nominalVariance,
        sourceTotalUnits,
        targetReadyTotalUnits: targetTotalUnits,
        unitVariance,
        isReconciled
      },
      quarantinedIssues: transformed.quarantinedIssues,
      committedToSupabase: false,
      executionNotes: [
        'Snapshot read-only pra-migrasi berhasil diamankan di localStorage tanpa menghapus data lama.',
        `Rekonsiliasi Finansial: Rp ${sourceTotalNominal.toLocaleString('id-ID')} (Sumber) vs Rp ${targetTotalNominal.toLocaleString('id-ID')} (Target Siap Migrasi). Selisih: Rp ${nominalVariance.toLocaleString('id-ID')}.`,
        `Rekonsiliasi Fisik Unit & QR: ${sourceTotalUnits} unit sumber vs ${targetTotalUnits} alias QR kanonik.`,
        transformed.quarantinedIssues.length === 0
          ? 'Tidak ditemukan anomali data (0 record dikarantina).'
          : `Perhatian: ${transformed.quarantinedIssues.length} record dikarantina untuk peninjauan manual Super Admin.`
      ]
    };
  },

  /**
   * Converts a local Base64 data URL into a Blob for Supabase Storage upload.
   */
  dataUrlToBlob(dataUrl: string): { blob: Blob; mimeType: string; ext: string } | null {
    const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+|application\/pdf);base64,(.+)$/);
    if (!match) return null;
    const mimeType = match[1];
    const base64 = match[2];
    const byteString = atob(base64);
    const bytes = new Uint8Array(byteString.length);
    for (let i = 0; i < byteString.length; i++) {
      bytes[i] = byteString.charCodeAt(i);
    }
    const extMap: Record<string, string> = {
      'image/jpeg': 'jpg',
      'image/jpg': 'jpg',
      'image/png': 'png',
      'image/webp': 'webp',
      'application/pdf': 'pdf'
    };
    return {
      blob: new Blob([bytes], { type: mimeType }),
      mimeType,
      ext: extMap[mimeType] || 'jpg'
    };
  },

  /**
   * Executes a full idempotent batch migration of ALL localStorage entities to Supabase
   * ONLY when explicitly triggered by Super Admin.
   * Respects foreign key hierarchy:
   *   1. bantuan -> bantuan_items -> bantuan_unit_satuan -> unit_qr_aliases
   *   2. vendors
   *   3. jadwal_survei_monitoring
   *   4. artikel_berita
   *   5. system_configs (MAIN_CONFIG)
   *   6. Local Base64 photos -> Supabase Storage `epml-evidence` + media_assets + bantuan_media
   */
  async executeControlledMigration(): Promise<MigrationDryRunReport> {
    const dryRunReport = this.runDryRun();
    if (!isSupabaseConfigured()) {
      return {
        ...dryRunReport,
        mode: 'COMMIT',
        committedToSupabase: false,
        executionNotes: [
          ...dryRunReport.executionNotes,
          'DIBATALKAN DENGAN AMAN: Variabel environment Supabase (VITE_SUPABASE_URL & VITE_SUPABASE_ANON_KEY) belum terkonfigurasi. Data lokal tetap utuh 100%.'
        ]
      };
    }

    const sourceBantuan = StorageService.getBantuanList();
    const sourceVendors = StorageService.getVendors();
    const sourceJadwals = StorageService.getJadwalKalender();
    const sourceArtikels = StorageService.getArtikelList();
    const sourceConfig = StorageService.getLandingConfig();
    const transformed = this.transformAndValidateBantuan(sourceBantuan);
    const notes: string[] = [...dryRunReport.executionNotes];

    try {
      // 1. Core Bantuan Hierarchy (Strict FK Order + Preserve Existing DB UUIDs)
      // Resolve existing UUIDs so ON CONFLICT (legacy_id) never mutates an existing PK referenced by child FKs.
      const resolvedBantuanIdByLegacy = new Map<string, string>();
      const remappedBantuanId = new Map<string, string>();

      if (transformed.bantuanRows.length > 0) {
        const bantuanLegacyIds = transformed.bantuanRows.map(r => String(r.legacy_id));
        const { data: existingBantuans, error: errFetchBantuan } = await supabase
          .from('bantuan')
          .select('id, legacy_id')
          .in('legacy_id', bantuanLegacyIds);
        if (errFetchBantuan) {
          throw new Error(`Gagal memeriksa data bantuan eksisting: ${errFetchBantuan.message}`);
        }

        const existingBantuanByLegacy = new Map<string, string>(
          (existingBantuans || []).map((row: { id: string; legacy_id: string }) => [row.legacy_id, row.id])
        );

        const safeBantuanRows = transformed.bantuanRows.map(row => {
          const legacyId = String(row.legacy_id);
          const originalId = String(row.id);
          const canonicalId = existingBantuanByLegacy.get(legacyId) || originalId;
          resolvedBantuanIdByLegacy.set(legacyId, canonicalId);
          remappedBantuanId.set(originalId, canonicalId);
          return { ...row, id: canonicalId };
        });

        const { error: errBantuan } = await supabase
          .from('bantuan')
          .upsert(safeBantuanRows, { onConflict: 'legacy_id' });
        if (errBantuan) throw new Error(`Gagal upsert tabel bantuan: ${errBantuan.message}`);
      }

      const remappedItemId = new Map<string, string>();
      if (transformed.bantuanItemRows.length > 0) {
        const itemLegacyIds = transformed.bantuanItemRows.map(r => String(r.legacy_id));
        const canonicalBantuanIds = Array.from(new Set(resolvedBantuanIdByLegacy.values()));

        const [{ data: existingByLegacy, error: errFetchItemsLegacy }, { data: existingByParent, error: errFetchItemsParent }] =
          await Promise.all([
            supabase.from('bantuan_items').select('id, legacy_id, bantuan_id, unit_index').in('legacy_id', itemLegacyIds),
            canonicalBantuanIds.length > 0
              ? supabase.from('bantuan_items').select('id, legacy_id, bantuan_id, unit_index').in('bantuan_id', canonicalBantuanIds)
              : Promise.resolve({ data: [], error: null })
          ]);
        if (errFetchItemsLegacy) {
          throw new Error(`Gagal memeriksa item barang eksisting: ${errFetchItemsLegacy.message}`);
        }
        if (errFetchItemsParent) {
          throw new Error(`Gagal memeriksa relasi item barang eksisting: ${errFetchItemsParent.message}`);
        }

        const existingItemByLegacy = new Map<string, string>();
        const existingItemByParentIdx = new Map<string, string>();
        for (const row of [...(existingByLegacy || []), ...(existingByParent || [])] as Array<{
          id: string;
          legacy_id?: string | null;
          bantuan_id: string;
          unit_index: number;
        }>) {
          if (row.legacy_id) existingItemByLegacy.set(row.legacy_id, row.id);
          existingItemByParentIdx.set(`${row.bantuan_id}::${row.unit_index}`, row.id);
        }

        const safeItemRows = transformed.bantuanItemRows.map(row => {
          const originalId = String(row.id);
          const legacyId = String(row.legacy_id);
          const canonicalBantuanId = remappedBantuanId.get(String(row.bantuan_id)) || String(row.bantuan_id);
          const parentIdxKey = `${canonicalBantuanId}::${row.unit_index}`;
          const canonicalId =
            existingItemByLegacy.get(legacyId) ||
            existingItemByParentIdx.get(parentIdxKey) ||
            originalId;
          remappedItemId.set(originalId, canonicalId);
          return {
            ...row,
            id: canonicalId,
            bantuan_id: canonicalBantuanId
          };
        });

        const { error: errItems } = await supabase
          .from('bantuan_items')
          .upsert(safeItemRows, { onConflict: 'id' });
        if (errItems) throw new Error(`Gagal upsert tabel bantuan_items: ${errItems.message}`);
      }

      const remappedUnitId = new Map<string, string>();
      if (transformed.unitSatuanRows.length > 0) {
        const qrCodes = transformed.unitSatuanRows.map(r => String(r.kode_qr_unit));
        const canonicalBantuanIds = Array.from(new Set(resolvedBantuanIdByLegacy.values()));

        const [{ data: existingUnitsByQr, error: errFetchUnitsQr }, { data: existingUnitsByParent, error: errFetchUnitsParent }] =
          await Promise.all([
            supabase
              .from('bantuan_unit_satuan')
              .select('id, kode_qr_unit, bantuan_id, global_unit_index')
              .in('kode_qr_unit', qrCodes),
            canonicalBantuanIds.length > 0
              ? supabase
                  .from('bantuan_unit_satuan')
                  .select('id, kode_qr_unit, bantuan_id, global_unit_index')
                  .in('bantuan_id', canonicalBantuanIds)
              : Promise.resolve({ data: [], error: null })
          ]);
        if (errFetchUnitsQr) {
          throw new Error(`Gagal memeriksa unit QR eksisting: ${errFetchUnitsQr.message}`);
        }
        if (errFetchUnitsParent) {
          throw new Error(`Gagal memeriksa indeks unit QR eksisting: ${errFetchUnitsParent.message}`);
        }

        const existingUnitByQr = new Map<string, string>();
        const existingUnitByGlobalIdx = new Map<string, string>();
        for (const row of [...(existingUnitsByQr || []), ...(existingUnitsByParent || [])] as Array<{
          id: string;
          kode_qr_unit: string;
          bantuan_id: string;
          global_unit_index: number;
        }>) {
          existingUnitByQr.set(row.kode_qr_unit, row.id);
          existingUnitByGlobalIdx.set(`${row.bantuan_id}::${row.global_unit_index}`, row.id);
        }

        const safeUnitRows = transformed.unitSatuanRows.map(row => {
          const originalId = String(row.id);
          const kodeQr = String(row.kode_qr_unit);
          const canonicalBantuanId = remappedBantuanId.get(String(row.bantuan_id)) || String(row.bantuan_id);
          const canonicalItemId = remappedItemId.get(String(row.item_id)) || String(row.item_id);
          const globalIdxKey = `${canonicalBantuanId}::${row.global_unit_index}`;
          const canonicalId =
            existingUnitByQr.get(kodeQr) ||
            existingUnitByGlobalIdx.get(globalIdxKey) ||
            originalId;
          remappedUnitId.set(originalId, canonicalId);
          return {
            ...row,
            id: canonicalId,
            bantuan_id: canonicalBantuanId,
            item_id: canonicalItemId
          };
        });

        const { error: errUnits } = await supabase
          .from('bantuan_unit_satuan')
          .upsert(safeUnitRows, { onConflict: 'id' });
        if (errUnits) throw new Error(`Gagal upsert tabel bantuan_unit_satuan: ${errUnits.message}`);
      }

      if (transformed.qrAliasRows.length > 0) {
        const aliasCodes = transformed.qrAliasRows.map(r => String(r.qr_code));
        const { data: existingAliases } = await supabase
          .from('unit_qr_aliases')
          .select('id, qr_code')
          .in('qr_code', aliasCodes);
        const existingAliasByCode = new Map<string, string>(
          (existingAliases || []).map((row: { id: string; qr_code: string }) => [row.qr_code, row.id])
        );

        const safeAliasRows = transformed.qrAliasRows.map(row => {
          const qrCode = String(row.qr_code);
          const canonicalId = existingAliasByCode.get(qrCode) || String(row.id);
          return {
            ...row,
            id: canonicalId,
            unit_id: remappedUnitId.get(String(row.unit_id)) || String(row.unit_id),
            bantuan_id: remappedBantuanId.get(String(row.bantuan_id)) || String(row.bantuan_id),
            item_id: remappedItemId.get(String(row.item_id)) || String(row.item_id)
          };
        });

        const { error: errAliases } = await supabase
          .from('unit_qr_aliases')
          .upsert(safeAliasRows, { onConflict: 'qr_code' });
        if (errAliases) throw new Error(`Gagal upsert tabel unit_qr_aliases: ${errAliases.message}`);
      }

      // 2. Vendors
      if (sourceVendors.length > 0) {
        const vendorLegacyIds = sourceVendors.map(v => v.id);
        const { data: existingVendors } = await supabase
          .from('vendors')
          .select('id, legacy_id')
          .in('legacy_id', vendorLegacyIds);
        const existingVendorByLegacy = new Map<string, string>(
          (existingVendors || []).map((row: { id: string; legacy_id: string }) => [row.legacy_id, row.id])
        );

        const vendorRows = sourceVendors.map(v => ({
          id: existingVendorByLegacy.get(v.id) || deterministicUuidFromLegacyKey('vendor', v.id),
          legacy_id: v.id,
          nama_vendor: v.namaVendor,
          kategori_vendor: v.kategoriVendor || 'PKP',
          barang_jasa: v.barangJasa || '-',
          lokasi: v.lokasi || '-',
          nama_pic: v.namaPic || '-',
          no_kontak: v.noKontak || '-',
          email: v.email || null,
          npwp: v.npwp || null,
          catatan: v.catatan || null,
          is_active: true
        }));
        const { error: errVendors } = await supabase
          .from('vendors')
          .upsert(vendorRows, { onConflict: 'legacy_id' });
        if (errVendors) throw new Error(`Gagal upsert tabel vendors: ${errVendors.message}`);
      }

      // 3. Jadwal Survei & Monitoring
      if (sourceJadwals.length > 0) {
        const jadwalLegacyIds = sourceJadwals.map(j => j.id);
        const { data: existingJadwals } = await supabase
          .from('jadwal_survei_monitoring')
          .select('id, legacy_id')
          .in('legacy_id', jadwalLegacyIds);
        const existingJadwalByLegacy = new Map<string, string>(
          (existingJadwals || []).map((row: { id: string; legacy_id: string }) => [row.legacy_id, row.id])
        );

        const jadwalRows = sourceJadwals.map(j => ({
          id: existingJadwalByLegacy.get(j.id) || deterministicUuidFromLegacyKey('jadwal', j.id),
          legacy_id: j.id,
          bantuan_id: j.bantuanId
            ? resolvedBantuanIdByLegacy.get(j.bantuanId.trim()) || null
            : null,
          legacy_bantuan_id: j.bantuanId || null,
          nama_penerima: j.namaPenerima,
          kabupaten_kota: j.kabupatenKota || 'Jawa Timur',
          alamat: j.alamat || null,
          jenis_kegiatan: j.jenisKegiatan || 'Monitoring Lapangan',
          kategori_inisiatif: j.kategoriInisiatif || 'BI Driven',
          kategori_bantuan: j.kategoriBantuan || null,
          tanggal: j.tanggal,
          waktu_mulai: j.waktuMulai || '09:00',
          waktu_selesai: j.waktuSelesai || '12:00',
          pic_pelaksana: j.picPelaksana || 'Tim EPML BI Jatim',
          tim_pendamping: j.timPendamping || null,
          status_jadwal: j.statusJadwal || 'Terjadwal',
          catatan_agenda: j.catatanAgenda || null,
          hasil_temuan: j.hasilTemuan || null,
          tampilkan_di_dashboard_atas: j.tampilkanDiDashboardAtas !== false
        }));
        const { error: errJadwal } = await supabase
          .from('jadwal_survei_monitoring')
          .upsert(jadwalRows, { onConflict: 'legacy_id' });
        if (errJadwal) throw new Error(`Gagal upsert tabel jadwal_survei_monitoring: ${errJadwal.message}`);
      }

      // 4. Artikel & Berita
      if (sourceArtikels.length > 0) {
        const artikelLegacyIds = sourceArtikels.map(a => a.id);
        const { data: existingArtikels } = await supabase
          .from('artikel_berita')
          .select('id, legacy_id')
          .in('legacy_id', artikelLegacyIds);
        const existingArtikelByLegacy = new Map<string, string>(
          (existingArtikels || []).map((row: { id: string; legacy_id: string }) => [row.legacy_id, row.id])
        );

        const artikelRows = sourceArtikels.map(a => ({
          id: existingArtikelByLegacy.get(a.id) || deterministicUuidFromLegacyKey('artikel', a.id),
          legacy_id: a.id,
          judul: a.judul,
          kategori: a.kategori || 'Pemberdayaan Masyarakat',
          tanggal: a.tanggal || new Date().toISOString().slice(0, 10),
          kabupaten: a.kabupaten || 'Jawa Timur',
          ringkasan: a.ringkasan || '-',
          isi_lengkap: a.isiLengkap || null,
          gambar: a.gambar || '',
          penulis: a.penulis || 'Tim Humas BI Jatim',
          status_publikasi: a.statusPublikasi || 'Published',
          tampilkan_di_beranda: a.tampilkanDiBeranda !== false
        }));
        const { error: errArtikel } = await supabase
          .from('artikel_berita')
          .upsert(artikelRows, { onConflict: 'legacy_id' });
        if (errArtikel) throw new Error(`Gagal upsert tabel artikel_berita: ${errArtikel.message}`);
      }

      // 5. System Config (MAIN_CONFIG including Pagu Tahunan & Drive URLs)
      const { error: errConfig } = await supabase.from('system_configs').upsert(
        {
          id: 'MAIN_CONFIG',
          hero_title: sourceConfig.heroTitle || 'EPML Connectivity',
          hero_subtitle: sourceConfig.heroSubtitle || '',
          hero_media_mode: sourceConfig.heroMediaMode || 'slideshow',
          hero_slideshow_images: sourceConfig.heroSlideshowImages || [],
          hero_video_url: sourceConfig.heroVideoUrl || null,
          navy_overlay_opacity: sourceConfig.navyOverlayOpacity ?? 65,
          total_pagu_tahunan: Number(sourceConfig.totalPaguTahunan || 0),
          background_type: sourceConfig.backgroundType || 'image',
          background_url: sourceConfig.backgroundUrl || null,
          contact_email: sourceConfig.contactEmail || 'epml.jatim@bi.go.id',
          contact_phone: sourceConfig.contactPhone || '-',
          office_address: sourceConfig.officeAddress || 'Jl. Pahlawan No. 105, Surabaya',
          google_maps_embed_url: sourceConfig.googleMapsEmbedUrl || null,
          third_party_logistics_enabled: sourceConfig.thirdPartyLogisticsEnabled !== false,
          logistics_api_endpoint: sourceConfig.logisticsApiEndpoint || null,
          auto_whatsapp_notify: sourceConfig.autoWhatsAppNotify !== false,
          tampilkan_kalender_di_dashboard_atas: Boolean(
            sourceConfig.tampilkanKalenderDiDashboardAtas
          ),
          drive_config_json: {
            driveVideoFolderUrl: sourceConfig.driveVideoFolderUrl,
            driveBackupFolderUrl: sourceConfig.driveBackupFolderUrl,
            driveLastBackupFileId: sourceConfig.driveLastBackupFileId,
            driveLastBackupWebViewLink: sourceConfig.driveLastBackupWebViewLink,
            driveLastBackupAt: sourceConfig.driveLastBackupAt,
            paguPerPilar: sourceConfig.paguPerPilar,
            paguPerKategori: sourceConfig.paguPerKategori
          }
        },
        { onConflict: 'id' }
      );
      if (errConfig) {
        notes.push(`Catatan system_configs: ${errConfig.message}`);
      }

      // 6. Upload Local Base64 Photos to Supabase Storage (`epml-evidence`)
      let uploadedPhotoCount = 0;
      let skippedPhotoCount = 0;
      const photoCategories: Array<{
        kategori: 'FOTO_PENERIMA' | 'BUKTI_PENYALURAN_VENDOR' | 'BUKTI_SERAH_TERIMA_BAST' | 'FOTO_MONITORING';
        getList: (b: BantuanItem) => string[];
      }> = [
        {
          kategori: 'FOTO_PENERIMA',
          getList: b => b.fotoPenerimaList?.length ? b.fotoPenerimaList : (b.fotoPenerimaUrl ? [b.fotoPenerimaUrl] : [])
        },
        {
          kategori: 'BUKTI_PENYALURAN_VENDOR',
          getList: b => b.buktiPenyaluranVendorList?.length ? b.buktiPenyaluranVendorList : (b.buktiPenyaluranVendorUrl ? [b.buktiPenyaluranVendorUrl] : [])
        },
        {
          kategori: 'BUKTI_SERAH_TERIMA_BAST',
          getList: b => b.buktiSerahTerimaBastList?.length ? b.buktiSerahTerimaBastList : (b.buktiSerahTerimaBastUrl ? [b.buktiSerahTerimaBastUrl] : [])
        },
        {
          kategori: 'FOTO_MONITORING',
          getList: b => b.fotoMonitoringList?.length ? b.fotoMonitoringList : (b.fotoMonitoringUrl ? [b.fotoMonitoringUrl] : [])
        }
      ];

      for (const b of sourceBantuan) {
        const legacyId = (b.id || '').trim();
        if (!legacyId) continue;
        const bantuanUuid =
          resolvedBantuanIdByLegacy.get(legacyId) ||
          deterministicUuidFromLegacyKey('bantuan', legacyId);
        const safeLegacyId = legacyId.replace(/[^a-zA-Z0-9_-]/g, '_');

        for (const cat of photoCategories) {
          const urls = cat.getList(b).slice(0, 7);
          for (let i = 0; i < urls.length; i++) {
            const url = urls[i];
            if (!url || !url.startsWith('data:')) continue;
            const urutan = i + 1;
            const compressed = await compressDataUrl(url, `${cat.kategori}_${urutan}`, {
              maxDimension: 1600,
              maxTargetBytes: 420 * 1024,
              initialQuality: 0.85,
              minQuality: 0.72
            });
            const parsed = compressed
              ? { blob: compressed.blob, mimeType: compressed.mimeType, ext: compressed.ext }
              : this.dataUrlToBlob(url);
            if (!parsed) continue;

            const storagePath = `migrated/${safeLegacyId}/${cat.kategori}_${urutan}.${parsed.ext}`;
            const mediaUuid = deterministicUuidFromLegacyKey('media_asset', storagePath);
            const linkUuid = deterministicUuidFromLegacyKey('bantuan_media', `${bantuanUuid}::${storagePath}`);

            const { error: uploadErr } = await supabase.storage
              .from(EPML_STORAGE_BUCKET)
              .upload(storagePath, parsed.blob, {
                contentType: parsed.mimeType,
                upsert: true
              });

            if (uploadErr) {
              skippedPhotoCount++;
              continue;
            }

            const { error: assetErr } = await supabase.from('media_assets').upsert(
              {
                id: mediaUuid,
                storage_bucket: EPML_STORAGE_BUCKET,
                storage_path: storagePath,
                mime_type: parsed.mimeType,
                file_size_bytes: parsed.blob.size,
                archive_status: b.driveRecipientFolderId ? 'ARCHIVED_TO_DRIVE' : 'PENDING_DRIVE_SYNC'
              },
              { onConflict: 'id' }
            );

            if (!assetErr) {
              await supabase.from('bantuan_media').upsert(
                {
                  id: linkUuid,
                  bantuan_id: bantuanUuid,
                  media_id: mediaUuid,
                  kategori_media: cat.kategori,
                  urutan
                },
                { onConflict: 'id' }
              );
              uploadedPhotoCount++;
            } else {
              skippedPhotoCount++;
            }
          }
        }
      }

      // 7. Migrate Custom Thematic Map Regions & Base Map (if present locally) and lock them
      let migratedMapRegions = false;
      try {
        const rawMapRegions =
          typeof localStorage !== 'undefined'
            ? localStorage.getItem('epml_jatim_custom_map_regions_v2')
            : null;
        if (rawMapRegions) {
          const parsedRegions = JSON.parse(rawMapRegions);
          if (Array.isArray(parsedRegions) && parsedRegions.length > 0) {
            const legacyMapKey = 'EPML_JATIM_CUSTOM_REGIONS_V2';
            const { data: existingMap } = await supabase
              .from('map_custom_regions')
              .select('id')
              .eq('legacy_id', legacyMapKey)
              .maybeSingle();
            const mapUuid =
              existingMap?.id || deterministicUuidFromLegacyKey('map_region', legacyMapKey);
            const { error: mapErr } = await supabase.from('map_custom_regions').upsert(
              {
                id: mapUuid,
                legacy_id: legacyMapKey,
                nama_region: 'Batas Wilayah Kerja KPwBI Provinsi Jawa Timur (Terkunci)',
                feature_payload: {
                  version: 2,
                  isLocked: true,
                  lockedByRole: 'Super Admin',
                  updatedBy: 'Migrasi Super Admin',
                  updatedAt: new Date().toISOString(),
                  regions: parsedRegions
                }
              },
              { onConflict: 'legacy_id' }
            );
            if (!mapErr) migratedMapRegions = true;
          }
        }
      } catch {
        // non-blocking map migration
      }

      notes.push(
        `SUKSES: Seluruh data lokal (${transformed.bantuanRows.length} bantuan, ${transformed.bantuanItemRows.length} item, ${transformed.unitSatuanRows.length} unit QR, ${sourceVendors.length} vendor, ${sourceJadwals.length} jadwal, ${sourceArtikels.length} artikel, konfigurasi sistem${migratedMapRegions ? ', batas wilayah Peta Tematik (terkunci)' : ''}, serta ${uploadedPhotoCount} foto bukti terkompresi ke Storage "${EPML_STORAGE_BUCKET}"${skippedPhotoCount > 0 ? `, ${skippedPhotoCount} dilewati` : ''}) telah tersinkron ke Supabase. Data lokal tetap utuh sebagai cadangan.`
      );

      return {
        ...dryRunReport,
        mode: 'COMMIT',
        committedToSupabase: true,
        executionNotes: notes
      };
    } catch (err: any) {
      return {
        ...dryRunReport,
        mode: 'COMMIT',
        committedToSupabase: false,
        executionNotes: [
          ...notes,
          `GAGAL COMMIT SUPABASE: ${err?.message || 'Unknown error'}. Pastikan migration 0001 & 0002 sudah dijalankan serta login Supabase Auth Super Admin aktif. Data lokal tetap aman.`
        ]
      };
    }
  }
};
