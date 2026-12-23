/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Package,
  Search,
  Trophy,
  X
} from 'lucide-react';
import { BantuanItem } from '../../types';
import { extractCleanBarangItems } from './RincianBarangCell';

export type BarangRankingSortBy = 'qty' | 'penerima' | 'nominal';

export interface BarangPenerimaTrace {
  bantuanId: string;
  namaPenerima: string;
  kabupatenKota: string;
  pilar: string;
  statusAsesmen: string;
  spesifikasi: string;
  qty: number;
  satuan: string;
  nominal: number;
}

export interface RankedBarangSummary {
  key: string;
  namaBarang: string;
  totalQty: number;
  satuan: string;
  jumlahPenerima: number;
  totalNominal: number;
  persentaseUnit: number;
  persentaseNominal: number;
  spesifikasiList: string[];
  pilarList: string[];
  penerimaDetails: BarangPenerimaTrace[];
}

export interface RankingBarangResult {
  items: RankedBarangSummary[];
  totalUnit: number;
  totalUniqueJenis: number;
  totalNominal: number;
  totalPenerimaAktif: number;
}

const formatCompactRupiah = (amount: number): string => {
  if (amount >= 1_000_000_000) {
    return `Rp ${(amount / 1_000_000_000).toFixed(2)} M`;
  }
  if (amount >= 1_000_000) {
    return `Rp ${(amount / 1_000_000).toFixed(1)} Jt`;
  }
  return `Rp ${amount.toLocaleString('id-ID')}`;
};

/**
 * Aggregates and ranks all distributed/planned bantuan goods across recipients
 * so users can inspect exact unit counts and the most-needed aid mix.
 */
export const computeRankingBarangBantuan = (
  bantuanList: BantuanItem[],
  sortBy: BarangRankingSortBy = 'qty'
): RankingBarangResult => {
  const activeRecipients = bantuanList.filter(b => b.statusAsesmen !== 'Ditolak');
  const map = new Map<
    string,
    {
      key: string;
      namaBarang: string;
      totalQty: number;
      satuanCounts: Map<string, number>;
      recipientIds: Set<string>;
      totalNominal: number;
      spesifikasiSet: Set<string>;
      pilarSet: Set<string>;
      penerimaDetails: BarangPenerimaTrace[];
    }
  >();

  let totalUnit = 0;
  let totalNominal = 0;

  activeRecipients.forEach(item => {
    const cleanRows = extractCleanBarangItems(item);
    cleanRows.forEach(row => {
      const displayName = (row.namaBarang || '').trim();
      if (!displayName) return;
      const key = displayName.toLowerCase().replace(/\s+/g, ' ');
      const qty = Math.max(0, Number(row.qty) || 0);
      const nominal = Math.max(0, Number(row.subtotal) || 0);
      const satuan = (row.satuan || item.satuan || 'Unit').trim() || 'Unit';

      let entry = map.get(key);
      if (!entry) {
        entry = {
          key,
          namaBarang: displayName,
          totalQty: 0,
          satuanCounts: new Map(),
          recipientIds: new Set(),
          totalNominal: 0,
          spesifikasiSet: new Set(),
          pilarSet: new Set(),
          penerimaDetails: []
        };
        map.set(key, entry);
      }

      entry.totalQty += qty;
      entry.satuanCounts.set(satuan, (entry.satuanCounts.get(satuan) || 0) + qty);
      entry.recipientIds.add(item.id);
      entry.totalNominal += nominal;
      if (row.spesifikasi && row.spesifikasi.trim()) {
        entry.spesifikasiSet.add(row.spesifikasi.trim());
      }
      if (item.kategoriBantuan) {
        entry.pilarSet.add(item.kategoriBantuan);
      }
      entry.penerimaDetails.push({
        bantuanId: item.id,
        namaPenerima: item.namaPenerima,
        kabupatenKota: item.kabupatenKota.replace('Kabupaten ', 'Kab. '),
        pilar: item.kategoriBantuan,
        statusAsesmen: item.statusAsesmen || 'Asesmen',
        spesifikasi: row.spesifikasi || '',
        qty,
        satuan,
        nominal
      });

      totalUnit += qty;
      totalNominal += nominal;
    });
  });

  const items: RankedBarangSummary[] = Array.from(map.values()).map(entry => {
    // Choose most frequent satuan for this item
    let primarySatuan = 'Unit';
    let bestWeight = -1;
    entry.satuanCounts.forEach((w, sat) => {
      if (w > bestWeight) {
        bestWeight = w;
        primarySatuan = sat;
      }
    });

    const persentaseUnit =
      totalUnit > 0 ? Math.round((entry.totalQty / totalUnit) * 1000) / 10 : 0;
    const persentaseNominal =
      totalNominal > 0 ? Math.round((entry.totalNominal / totalNominal) * 1000) / 10 : 0;

    return {
      key: entry.key,
      namaBarang: entry.namaBarang,
      totalQty: entry.totalQty,
      satuan: primarySatuan,
      jumlahPenerima: entry.recipientIds.size,
      totalNominal: entry.totalNominal,
      persentaseUnit,
      persentaseNominal,
      spesifikasiList: Array.from(entry.spesifikasiSet),
      pilarList: Array.from(entry.pilarSet),
      penerimaDetails: entry.penerimaDetails.sort((a, b) => b.qty - a.qty)
    };
  });

  items.sort((a, b) => {
    if (sortBy === 'penerima') {
      return b.jumlahPenerima - a.jumlahPenerima || b.totalQty - a.totalQty || b.totalNominal - a.totalNominal;
    }
    if (sortBy === 'nominal') {
      return b.totalNominal - a.totalNominal || b.totalQty - a.totalQty;
    }
    return b.totalQty - a.totalQty || b.jumlahPenerima - a.jumlahPenerima || b.totalNominal - a.totalNominal;
  });

  return {
    items,
    totalUnit,
    totalUniqueJenis: items.length,
    totalNominal,
    totalPenerimaAktif: activeRecipients.length
  };
};

interface RankingBarangBantuanModalProps {
  isOpen: boolean;
  onClose: () => void;
  bantuanList: BantuanItem[];
  subtitle?: string;
}

export const RankingBarangBantuanModal: React.FC<RankingBarangBantuanModalProps> = ({
  isOpen,
  onClose,
  bantuanList,
  subtitle
}) => {
  const [sortBy, setSortBy] = useState<BarangRankingSortBy>('qty');
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedKey, setExpandedKey] = useState<string | null>(null);

  const ranking = useMemo(
    () => computeRankingBarangBantuan(bantuanList, sortBy),
    [bantuanList, sortBy]
  );

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return ranking.items;
    return ranking.items.filter(
      it =>
        it.namaBarang.toLowerCase().includes(q) ||
        it.spesifikasiList.some(s => s.toLowerCase().includes(q)) ||
        it.pilarList.some(p => p.toLowerCase().includes(q)) ||
        it.penerimaDetails.some(
          d =>
            d.namaPenerima.toLowerCase().includes(q) ||
            d.kabupatenKota.toLowerCase().includes(q)
        )
    );
  }, [ranking.items, searchQuery]);

  if (!isOpen) return null;

  const topItem = ranking.items[0];
  const maxMetricVal = Math.max(
    1,
    ...ranking.items.map(it =>
      sortBy === 'penerima'
        ? it.jumlahPenerima
        : sortBy === 'nominal'
        ? it.totalNominal
        : it.totalQty
    )
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/65 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden flex flex-col max-h-[88vh]"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 text-blue-900 dark:text-blue-300 flex items-center justify-center shrink-0">
              <Package className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100">
                Detail &amp; Ranking Unit Barang Bantuan EPML
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {subtitle ||
                  'Rekapitulasi jenis barang, total unit, peringkat terbanyak, dan bauran kebutuhan bantuan'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup jendela detail unit barang"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Summary KPI Strip */}
        <div className="px-5 py-3.5 bg-slate-50 dark:bg-slate-800/40 border-b border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 px-3.5 py-2.5">
            <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Total Unit Barang Terdata
            </p>
            <p className="text-lg font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
              {ranking.totalUnit.toLocaleString('id-ID')}{' '}
              <span className="text-xs font-medium text-slate-500">Unit Fisik</span>
            </p>
          </div>

          <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 px-3.5 py-2.5">
            <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Variasi Jenis Barang
            </p>
            <p className="text-lg font-bold text-blue-900 dark:text-blue-400 tabular-nums mt-0.5">
              {ranking.totalUniqueJenis}{' '}
              <span className="text-xs font-medium text-slate-500">
                Jenis &middot; {ranking.totalPenerimaAktif} Penerima
              </span>
            </p>
          </div>

          <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 px-3.5 py-2.5">
            <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 flex items-center gap-1">
              <Trophy className="w-3 h-3 text-amber-600" />
              <span>Paling Banyak Disalurkan (#1)</span>
            </p>
            {topItem ? (
              <p className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate mt-1 tabular-nums">
                {topItem.namaBarang}{' '}
                <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                  ({topItem.totalQty.toLocaleString('id-ID')} {topItem.satuan} &middot; {topItem.persentaseUnit}%)
                </span>
              </p>
            ) : (
              <p className="text-xs text-slate-400 mt-1">Belum ada data barang</p>
            )}
          </div>
        </div>

        {/* Controls: Search & Sort */}
        <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="relative flex-1 min-w-0">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Cari nama barang, spesifikasi, pilar, atau nama penerima..."
              className="w-full h-9 pl-8 pr-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-blue-800"
            />
          </div>

          <div className="flex items-center p-1 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shrink-0">
            <button
              type="button"
              onClick={() => setSortBy('qty')}
              className={`h-7 px-2.5 rounded-md text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                sortBy === 'qty'
                  ? 'bg-white dark:bg-slate-900 text-blue-900 dark:text-blue-300 shadow-2xs font-bold'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
              }`}
            >
              Unit Terbanyak
            </button>
            <button
              type="button"
              onClick={() => setSortBy('penerima')}
              className={`h-7 px-2.5 rounded-md text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                sortBy === 'penerima'
                  ? 'bg-white dark:bg-slate-900 text-blue-900 dark:text-blue-300 shadow-2xs font-bold'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
              }`}
            >
              Penerima Terbanyak
            </button>
            <button
              type="button"
              onClick={() => setSortBy('nominal')}
              className={`h-7 px-2.5 rounded-md text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                sortBy === 'nominal'
                  ? 'bg-white dark:bg-slate-900 text-blue-900 dark:text-blue-300 shadow-2xs font-bold'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
              }`}
            >
              Nominal Terbesar
            </button>
          </div>
        </div>

        {/* Ranked Table */}
        <div className="flex-1 overflow-y-auto p-5">
          {filteredItems.length > 0 ? (
            <div className="space-y-2.5">
              {filteredItems.map((it, idx) => {
                const rankNumber = ranking.items.findIndex(r => r.key === it.key) + 1 || idx + 1;
                const isExpanded = expandedKey === it.key;
                const activeMetricVal =
                  sortBy === 'penerima'
                    ? it.jumlahPenerima
                    : sortBy === 'nominal'
                    ? it.totalNominal
                    : it.totalQty;
                const barWidth = Math.max(5, Math.round((activeMetricVal / maxMetricVal) * 100));

                return (
                  <div
                    key={it.key}
                    className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={() => setExpandedKey(prev => (prev === it.key ? null : it.key))}
                      className="w-full p-3.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors cursor-pointer"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-start gap-3 min-w-0 flex-1">
                          <span
                            className={`w-7 h-7 rounded-lg text-xs font-bold flex items-center justify-center shrink-0 tabular-nums ${
                              rankNumber === 1
                                ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800'
                                : rankNumber <= 3
                                ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-900 dark:text-blue-300 border border-blue-200 dark:border-blue-800'
                                : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            #{rankNumber}
                          </span>

                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                              <p className="text-xs sm:text-sm font-bold text-slate-900 dark:text-slate-100">
                                {it.namaBarang}
                              </p>
                              <span className="text-[10.5px] text-slate-500 dark:text-slate-400">
                                {it.pilarList.join(', ')}
                              </span>
                            </div>

                            {it.spesifikasiList.length > 0 && (
                              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                                Spesifikasi: {it.spesifikasiList.join(' · ')}
                              </p>
                            )}

                            {/* Proportional Share Bar */}
                            <div className="mt-2 flex items-center gap-2.5">
                              <div className="flex-1 h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                                <div
                                  className="h-full rounded-full bg-blue-900 dark:bg-blue-500 transition-all"
                                  style={{ width: `${barWidth}%` }}
                                />
                              </div>
                              <span className="text-[10.5px] font-mono text-slate-500 dark:text-slate-400 shrink-0 tabular-nums">
                                Bauran {it.persentaseUnit}% unit
                              </span>
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-3 shrink-0">
                          <div className="text-right tabular-nums">
                            <p className="text-sm font-bold text-blue-900 dark:text-blue-300">
                              {it.totalQty.toLocaleString('id-ID')} {it.satuan}
                            </p>
                            <p className="text-[10.5px] text-slate-500 dark:text-slate-400">
                              {it.jumlahPenerima} penerima &middot; {formatCompactRupiah(it.totalNominal)}
                            </p>
                          </div>
                          {isExpanded ? (
                            <ChevronUp className="w-4 h-4 text-slate-400" />
                          ) : (
                            <ChevronDown className="w-4 h-4 text-slate-400" />
                          )}
                        </div>
                      </div>
                    </button>

                    {/* Expanded Recipient Breakdown */}
                    {isExpanded && (
                      <div className="px-4 pb-3.5 pt-2 border-t border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/30">
                        <p className="text-[10.5px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
                          Rincian Penerima &amp; Spesifikasi ({it.penerimaDetails.length} entri)
                        </p>
                        <div className="space-y-1.5">
                          {it.penerimaDetails.map((d, dIdx) => (
                            <div
                              key={`${d.bantuanId}-${dIdx}`}
                              className="flex flex-wrap items-center justify-between gap-2 text-[11px] bg-white dark:bg-slate-900 px-3 py-2 rounded-lg border border-slate-200/80 dark:border-slate-800"
                            >
                              <div className="min-w-0">
                                <span className="font-semibold text-slate-900 dark:text-slate-100">
                                  {d.namaPenerima}
                                </span>
                                <span className="text-slate-500 dark:text-slate-400">
                                  {' '}
                                  &middot; {d.kabupatenKota} &middot; {d.statusAsesmen}
                                </span>
                                {d.spesifikasi && (
                                  <span className="block text-[10.5px] text-slate-500 dark:text-slate-400 mt-0.5">
                                    Spek: {d.spesifikasi}
                                  </span>
                                )}
                              </div>
                              <div className="text-right tabular-nums shrink-0">
                                <span className="font-bold text-blue-900 dark:text-blue-300">
                                  {d.qty.toLocaleString('id-ID')} {d.satuan}
                                </span>
                                <span className="block text-[10px] text-slate-500 dark:text-slate-400">
                                  Rp {d.nominal.toLocaleString('id-ID')}
                                </span>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="text-center py-10 text-xs text-slate-400">
              Tidak ditemukan data barang bantuan yang cocok dengan pencarian Anda.
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 bg-white dark:bg-slate-900 text-xs">
          <span className="text-slate-500 dark:text-slate-400 tabular-nums">
            Klik baris barang untuk melihat rincian penerima &amp; spesifikasinya
          </span>
          <button
            type="button"
            onClick={onClose}
            className="h-9 px-4 rounded-lg bg-slate-900 dark:bg-slate-700 hover:bg-slate-800 text-white text-xs font-semibold transition-colors cursor-pointer"
          >
            Tutup
          </button>
        </div>
      </div>
    </div>
  );
};
