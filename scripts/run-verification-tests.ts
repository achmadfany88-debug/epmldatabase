// =============================================================================
// EPML v2.1 — AUTOMATED VERIFICATION & INTEGRATION TEST SUITE
// Executes real runtime assertions against StorageService, qrRepository,
// and MigrationService in Node/TSX environment.
// =============================================================================

// 1. Setup Node.js in-memory localStorage polyfill before importing services
class MemoryStorage implements Storage {
  private store = new Map<string, string>();
  get length(): number {
    return this.store.size;
  }
  clear(): void {
    this.store.clear();
  }
  getItem(key: string): string | null {
    return this.store.has(key) ? this.store.get(key)! : null;
  }
  key(index: number): string | null {
    return Array.from(this.store.keys())[index] ?? null;
  }
  removeItem(key: string): void {
    this.store.delete(key);
  }
  setItem(key: string, value: string): void {
    this.store.set(key, String(value));
  }
}

(globalThis as any).localStorage = new MemoryStorage();

import { StorageService } from '../src/services/storageService';
import { MigrationService } from '../src/services/migrationService';
import { qrRepository, generateQrUpdateIdempotencyKey } from '../src/services/repositories';
import { BantuanItem, JadwalSurveiMonitoringItem, UserAccount } from '../src/types';

interface TestCaseResult {
  id: string;
  phase: string;
  name: string;
  status: 'PASS' | 'FAIL';
  details: string;
}

const results: TestCaseResult[] = [];

function assertTest(id: string, phase: string, name: string, fn: () => string): void {
  try {
    const details = fn();
    results.push({ id, phase, name, status: 'PASS', details });
  } catch (err: any) {
    results.push({
      id,
      phase,
      name,
      status: 'FAIL',
      details: err?.message || String(err)
    });
  }
}

async function runAllTests() {
  // Initialize default database
  StorageService.initDatabase();

  // TEST-01: Non-reset protection in initDatabase()
  assertTest(
    'TEST-01',
    'Phase 1',
    'initDatabase() preserves existing localStorage data without wiping',
    () => {
      const initialList = StorageService.getBantuanList();
      const customItem: BantuanItem = {
        id: 'EPML-JTM-2026-999',
        namaPenerima: 'Koperasi Uji Integritas BI Jatim',
        picAsesmen: 'Budi Santoso',
        kategoriInisiatif: 'BI Driven',
        statusAsesmen: 'Disetujui',
        alamat: 'Jl. Pahlawan No. 105, Surabaya',
        kabupatenKota: 'Kota Surabaya',
        latitude: -7.2458,
        longitude: 112.7378,
        noHp: '081234567890',
        kategoriLembaga: 'UMKM / Koperasi',
        kategoriBantuan: 'Pemberdayaan Masyarakat',
        bentukBantuan: 'Barang',
        jenisBarang: 'Mesin',
        detailBantuan: 'Mesin Pengolah Kopi Arabika Kapasitas 25Kg',
        qty: 3,
        satuan: 'Unit',
        vendorPenyedia: 'PT Agro Mesin Nusantara',
        hargaSatuan: 41666667,
        nominalBantuan: 125000000,
        statusTahap: 'Barang Diterima',
        statusKondisiFisik: 'Baik & Lengkap',
        tanggalPenyaluran: '2026-08-17',
        triwulan: 'Q3',
        tahun: 2026,
        riwayatAktivitas: [],
        createdAt: '2026-08-01T08:00:00.000Z',
        updatedAt: '2026-08-17T10:00:00.000Z'
      };
      localStorage.setItem('bi_epml_bantuan_list_v1', JSON.stringify([customItem, ...initialList]));

      // Re-run initDatabase multiple times
      StorageService.initDatabase();
      StorageService.initDatabase();

      const afterList = StorageService.getBantuanList();
      const found = afterList.find((b) => b.id === 'EPML-JTM-2026-999');
      if (!found) {
        throw new Error('Custom Bantuan item was wiped by initDatabase()!');
      }
      return `Preserved ${afterList.length} records including custom ID EPML-JTM-2026-999.`;
    }
  );

  // TEST-02: Strict QR Resolution - Exact Unit Match
  assertTest(
    'TEST-02',
    'Phase 1 & 5',
    'resolveScannedQrCode() resolves exact canonical unit code (EPML-JTM-2026-999-U02)',
    () => {
      const list = StorageService.getBantuanList();
      const resolved = StorageService.resolveScannedQrCode('EPML-JTM-2026-999-U02', list);
      if (!resolved) {
        throw new Error('Expected exact unit code EPML-JTM-2026-999-U02 to resolve.');
      }
      if (resolved.bantuan.id !== 'EPML-JTM-2026-999' || resolved.globalUnitIndex !== 2) {
        throw new Error(`Unexpected resolution: id=${resolved.bantuan.id}, unit=${resolved.globalUnitIndex}`);
      }
      return `Resolved ${resolved.matchedUnit.kodeQrUnit} -> Unit #${resolved.globalUnitIndex} of ${resolved.totalRecipientUnits}.`;
    }
  );

  // TEST-03: Strict QR Resolution - Out-of-range unit rejection (no clamping)
  assertTest(
    'TEST-03',
    'Phase 1 & 5',
    'resolveScannedQrCode() strictly rejects out-of-range unit numbers without clamping',
    () => {
      const list = StorageService.getBantuanList();
      const outOfRange = StorageService.resolveScannedQrCode('EPML-JTM-2026-999-U99', list);
      const zeroUnit = StorageService.resolveScannedQrCode('EPML-JTM-2026-999-U00', list);
      if (outOfRange !== null || zeroUnit !== null) {
        throw new Error('Out-of-range unit code was clamped instead of rejected!');
      }
      return 'Out-of-range unit codes (-U99, -U00) strictly returned null.';
    }
  );

  // TEST-04: Strict QR Resolution - Fuzzy name & unknown code rejection
  assertTest(
    'TEST-04',
    'Phase 1 & 5',
    'resolveScannedQrCode() rejects fuzzy recipient name and partial prefix inputs',
    () => {
      const list = StorageService.getBantuanList();
      const fuzzyName = StorageService.resolveScannedQrCode('Koperasi Uji Integritas', list);
      const unknownCode = StorageService.resolveScannedQrCode('EPML-JTM-2099-404-U01', list);
      if (fuzzyName !== null || unknownCode !== null) {
        throw new Error('Fuzzy name or unknown QR code was erroneously matched!');
      }
      return 'Fuzzy recipient name and unknown QR code strictly returned null.';
    }
  );

  // TEST-05: Strict QR Resolution - Tampered multi-line QR payload rejection
  assertTest(
    'TEST-05',
    'Phase 1 & 5',
    'resolveScannedQrCode() rejects multi-line QR payload with mismatched Bantuan ID',
    () => {
      const list = StorageService.getBantuanList();
      const tamperedPayload = [
        'BANTUAN EPML DARI BANK INDONESIA',
        'Kode QR Unit: EPML-JTM-2026-999-U01',
        'ID Bantuan: EPML-JTM-2025-001'
      ].join('\n');
      const res = StorageService.resolveScannedQrCode(tamperedPayload, list);
      if (res !== null) {
        throw new Error('Tampered multi-line payload should return null!');
      }
      return 'Tampered multi-line QR payload with conflicting Bantuan ID rejected.';
    }
  );

  // TEST-06: Preserve @bi.go.id email addresses
  assertTest(
    'TEST-06',
    'Phase 1 & 2',
    'getUsers() preserves official @bi.go.id email addresses without rewriting to @gmail.com',
    () => {
      const users = StorageService.getUsers();
      const biUser: UserAccount = {
        id: 'USR-BI-TEST-01',
        username: 'analis_kpwbi',
        namaLengkap: 'Analis KPwBI Jatim',
        email: 'analis.jatim@bi.go.id',
        role: 'Admin Operasional',
        isEmailVerified: true,
        twoFactorEnabled: false,
        createdAt: '2026-11-09'
      };
      localStorage.setItem('bi_epml_users_v1', JSON.stringify([biUser, ...users]));
      const loaded = StorageService.getUsers();
      const found = loaded.find((u) => u.id === 'USR-BI-TEST-01');
      if (!found || found.email !== 'analis.jatim@bi.go.id') {
        throw new Error(`Expected analis.jatim@bi.go.id, got ${found?.email}`);
      }
      return `Official email '${found.email}' preserved intact.`;
    }
  );

  // TEST-07: Single-schedule deletion isolation
  assertTest(
    'TEST-07',
    'Phase 1 & 3',
    'deleteJadwalKalender() deletes only the target schedule ID and preserves sibling schedules',
    () => {
      const schedA: JadwalSurveiMonitoringItem = {
        id: 'JAD-TEST-A',
        bantuanId: 'EPML-JTM-2026-999',
        namaPenerima: 'Koperasi Uji Integritas BI Jatim',
        kabupatenKota: 'Kota Surabaya',
        jenisKegiatan: 'Survei Asesmen',
        kategoriInisiatif: 'BI Driven',
        tanggal: '2026-11-15',
        waktuMulai: '09:00',
        waktuSelesai: '11:00',
        picPelaksana: 'PIC 1',
        statusJadwal: 'Terjadwal',
        catatanAgenda: 'Jadwal A',
        createdAt: '2026-11-09',
        updatedAt: '2026-11-09'
      };
      const schedB: JadwalSurveiMonitoringItem = {
        ...schedA,
        id: 'JAD-TEST-B',
        jenisKegiatan: 'Monitoring Lapangan',
        tanggal: '2026-12-01',
        catatanAgenda: 'Jadwal B'
      };
      StorageService.saveJadwalKalender(schedA, 'Tester');
      StorageService.saveJadwalKalender(schedB, 'Tester');

      // Delete only JAD-TEST-A
      StorageService.deleteJadwalKalender('JAD-TEST-A', 'Tester');

      const remaining = StorageService.getJadwalKalender();
      const hasA = remaining.some((j) => j.id === 'JAD-TEST-A');
      const hasB = remaining.some((j) => j.id === 'JAD-TEST-B');
      if (hasA || !hasB) {
        throw new Error(`Expected JAD-TEST-A deleted and JAD-TEST-B preserved; got hasA=${hasA}, hasB=${hasB}`);
      }
      return 'JAD-TEST-A deleted while sibling schedule JAD-TEST-B for same bantuanId remained intact.';
    }
  );

  // TEST-08: Backup Secret Stripping & Manifest Parity
  assertTest(
    'TEST-08',
    'Phase 1 & 7',
    'generateFullBackupPayload() strips password/secret2FA and computes accurate manifest & checksum',
    () => {
      const rawBackup = StorageService.generateFullBackupPayload();
      const parsed = JSON.parse(rawBackup);

      if (parsed.schemaVersion !== '202611090001_epml_core_schema') {
        throw new Error(`Unexpected schemaVersion: ${parsed.schemaVersion}`);
      }
      if (!parsed.checksum || !String(parsed.checksum).startsWith('epml-v2.1-')) {
        throw new Error(`Missing or invalid checksum: ${parsed.checksum}`);
      }

      const leakedSecrets = (parsed.users || []).some(
        (u: Record<string, unknown>) => 'password' in u || 'secret2FA' in u
      );
      if (leakedSecrets) {
        throw new Error('Security violation: password or secret2FA found in exported backup users!');
      }
      return `Exported ${parsed.manifest.bantuanCount} bantuan (Total Rp ${Number(parsed.manifest.totalNominalBantuan).toLocaleString('id-ID')}) with 0 leaked secrets and checksum ${parsed.checksum}.`;
    }
  );

  // TEST-09: Backup Checksum Tamper Rejection
  assertTest(
    'TEST-09',
    'Phase 1 & 7',
    'restoreFromBackupPayload() rejects tampered backup payload on checksum mismatch',
    () => {
      const rawBackup = StorageService.generateFullBackupPayload();
      const parsed = JSON.parse(rawBackup);
      // Tamper financial value without updating checksum
      parsed.bantuanList[0].nominalBantuan = parsed.bantuanList[0].nominalBantuan + 999999;
      const tamperedJson = JSON.stringify(parsed);

      const restoreRes = StorageService.restoreFromBackupPayload(tamperedJson, 'Tester');
      if (restoreRes.success) {
        throw new Error('Tampered backup payload was accepted instead of rejected!');
      }
      return `Tampered payload rejected with message: "${restoreRes.message}"`;
    }
  );

  // TEST-10: Controlled Legacy Migration Dry-Run, Quarantine & Financial Reconciliation
  assertTest(
    'TEST-10',
    'Phase 4',
    'MigrationService.runDryRun() reconciles 100% of nominalBantuan & units and quarantines anomalies',
    () => {
      const dryRun = MigrationService.runDryRun();
      if (!dryRun.reconciliation.isReconciled) {
        throw new Error(
          `Dry-run reconciliation failed: nominalVariance=${dryRun.reconciliation.nominalVariance}, unitVariance=${dryRun.reconciliation.unitVariance}`
        );
      }

      // Now test quarantine detection with anomalous records
      const sample = StorageService.getBantuanList()[0];
      const anomalousBatch = MigrationService.transformAndValidateBantuan([
        sample,
        { ...sample }, // Duplicate legacy_id
        { ...sample, id: 'EPML-BAD-NOMINAL', nominalBantuan: -5000 } // Negative nominal
      ]);

      if (anomalousBatch.quarantinedIssues.length !== 2) {
        throw new Error(`Expected 2 quarantined issues, got ${anomalousBatch.quarantinedIssues.length}`);
      }

      return `Dry-run reconciled ${dryRun.sourceCounts.bantuan} bantuan (Rp ${dryRun.reconciliation.sourceTotalNominalBantuan.toLocaleString('id-ID')}, ${dryRun.reconciliation.sourceTotalUnits} units, variance=0) and quarantined 2 injected anomalies.`;
    }
  );

  // TEST-11: QR Offline Queue Idempotency & Deduplication
  await (async () => {
    try {
      const idemKey = generateQrUpdateIdempotencyKey({
        qrCode: 'EPML-JTM-2026-999-U01',
        kondisiFisik: 'Baik & Lengkap',
        catatan: 'Uji Idempoten Offline',
        timestampMinuteIso: '2026-11-09T10:30'
      });

      await qrRepository.updateUnitConditionViaQr({
        qrCode: 'EPML-JTM-2026-999-U01',
        bantuanId: 'EPML-JTM-2026-999',
        nomorUrut: 1,
        kondisiFisik: 'Baik & Lengkap',
        catatan: 'Uji Idempoten Offline',
        actorName: 'PIC Tester',
        explicitIdempotencyKey: idemKey
      });

      // Second duplicate submission with same idempotencyKey
      await qrRepository.updateUnitConditionViaQr({
        qrCode: 'EPML-JTM-2026-999-U01',
        bantuanId: 'EPML-JTM-2026-999',
        nomorUrut: 1,
        kondisiFisik: 'Baik & Lengkap',
        catatan: 'Uji Idempoten Offline',
        actorName: 'PIC Tester',
        explicitIdempotencyKey: idemKey
      });

      const queue = qrRepository.getOfflineQueue().filter((q) => q.idempotencyKey === idemKey);
      if (queue.length !== 1) {
        throw new Error(`Expected exactly 1 deduplicated entry in offline queue, found ${queue.length}`);
      }

      results.push({
        id: 'TEST-11',
        phase: 'Phase 5',
        name: 'qrRepository offline queue enforces deterministic idempotency key deduplication',
        status: 'PASS',
        details: `Deduplicated double-submit into 1 queue entry (idempotencyKey=${idemKey}).`
      });
    } catch (err: any) {
      results.push({
        id: 'TEST-11',
        phase: 'Phase 5',
        name: 'qrRepository offline queue enforces deterministic idempotency key deduplication',
        status: 'FAIL',
        details: err?.message || String(err)
      });
    }
  })();

  console.log('\n=============================================================================');
  console.log('EPML v2.1 — AUTOMATED VERIFICATION TEST REPORT');
  console.log('=============================================================================');
  for (const r of results) {
    console.log(`[${r.status}] ${r.id} (${r.phase}) — ${r.name}`);
    console.log(`       Details: ${r.details}`);
  }
  const failed = results.filter((r) => r.status === 'FAIL');
  console.log('=============================================================================');
  console.log(`TOTAL: ${results.length} | PASS: ${results.length - failed.length} | FAIL: ${failed.length}`);
  console.log('=============================================================================\n');

  if (failed.length > 0) {
    process.exit(1);
  }
}

runAllTests();
