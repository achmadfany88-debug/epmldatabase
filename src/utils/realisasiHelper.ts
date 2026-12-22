/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { BantuanItem } from '../types';

/**
 * Determines whether a bantuan entry counts as REALISASI (actual realized expenditure).
 *
 * Business Rule:
 * - Rejected entries (`statusAsesmen === 'Ditolak'`) never count as Realisasi.
 * - Nominal counts as Realisasi ONLY IF:
 *   1. Goods have been received (`statusTahap === 'Barang Diterima'` or `'Penjadwalan Monitoring Bantuan'`), OR
 *   2. Payment to the vendor has occurred (`statusPembayaranVendor === 'Sudah Dibayar'`).
 * - Otherwise, the nominal remains in PROGNOSA (biaya awal / data kotor sebelum realisasi).
 */
export function isBantuanTerealisasi(item: BantuanItem): boolean {
  if (!item) return false;
  if (item.statusAsesmen === 'Ditolak') return false;

  const isBarangDiterima =
    item.statusTahap === 'Barang Diterima' ||
    item.statusTahap === 'Penjadwalan Monitoring Bantuan';

  const isVendorSudahDibayar = item.statusPembayaranVendor === 'Sudah Dibayar';

  return isBarangDiterima || isVendorSudahDibayar;
}

/**
 * Determines whether a bantuan entry is included in PROGNOSA (gross initial budget estimate
 * of all inputted non-rejected records before realization).
 */
export function isBantuanPrognosaEligible(item: BantuanItem): boolean {
  if (!item) return false;
  return item.statusAsesmen !== 'Ditolak';
}

export interface BudgetPrognosaRealisasiSummary {
  /** Total gross nominal (biaya awal) of all inputted non-rejected bantuan entries */
  totalPrognosa: number;
  /** Total realized nominal (only entries where goods are received OR vendor payment occurred) */
  totalRealisasi: number;
  /** Remaining unrealized nominal still in pipeline (totalPrognosa - totalRealisasi) */
  totalBelumRealisasi: number;
  /** Number of entries counted in Prognosa */
  jumlahPrognosa: number;
  /** Number of entries counted in Realisasi */
  jumlahTerealisasi: number;
  /** Number of entries not yet realized */
  jumlahBelumRealisasi: number;
  /** Realization ratio against Prognosa (0 - 100) */
  persentaseRealisasiTerhadapPrognosa: number;
}

export function calculateBudgetSummary(items: BantuanItem[]): BudgetPrognosaRealisasiSummary {
  let totalPrognosa = 0;
  let totalRealisasi = 0;
  let jumlahPrognosa = 0;
  let jumlahTerealisasi = 0;

  for (const item of items) {
    const nominal =
      typeof item.nominalBantuan === 'number' && !Number.isNaN(item.nominalBantuan)
        ? Math.max(0, item.nominalBantuan)
        : 0;

    if (isBantuanPrognosaEligible(item)) {
      totalPrognosa += nominal;
      jumlahPrognosa += 1;
    }

    if (isBantuanTerealisasi(item)) {
      totalRealisasi += nominal;
      jumlahTerealisasi += 1;
    }
  }

  const totalBelumRealisasi = Math.max(0, totalPrognosa - totalRealisasi);
  const jumlahBelumRealisasi = Math.max(0, jumlahPrognosa - jumlahTerealisasi);
  const persentaseRealisasiTerhadapPrognosa =
    totalPrognosa > 0 ? Math.round((totalRealisasi / totalPrognosa) * 100) : 0;

  return {
    totalPrognosa,
    totalRealisasi,
    totalBelumRealisasi,
    jumlahPrognosa,
    jumlahTerealisasi,
    jumlahBelumRealisasi,
    persentaseRealisasiTerhadapPrognosa
  };
}
