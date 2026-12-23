/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from 'react';
import {
  Building2,
  ChevronRight,
  MapPin,
  Package,
  Search,
  X
} from 'lucide-react';
import { BantuanItem } from '../../types';
import { calculateBudgetSummary, isBantuanTerealisasi } from '../../utils/realisasiHelper';
import {
  extractCleanBarangItems,
  RincianBarangDetailModal
} from '../admin/RincianBarangCell';

interface RegionRecipientsModalProps {
  regionName: string | null;
  items: BantuanItem[];
  periodLabel: string;
  onClose: () => void;
}

export const RegionRecipientsModal: React.FC<RegionRecipientsModalProps> = ({
  regionName,
  items,
  periodLabel,
  onClose
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedBarangItem, setSelectedBarangItem] = useState<BantuanItem | null>(null);

  const budgetSummary = useMemo(() => calculateBudgetSummary(items), [items]);

  const totalUnits = useMemo(() => {
    return items.reduce((sum, b) => {
      if (b.statusAsesmen === 'Ditolak') return sum;
      const rows = extractCleanBarangItems(b);
      if (rows.length > 0) {
        return sum + rows.reduce((acc, r) => acc + (r.qty || 0), 0);
      }
      return sum + (b.qty || 0);
    }, 0);
  }, [items]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return items;
    return items.filter(b => {
      const cleanRows = extractCleanBarangItems(b);
      const barangText = cleanRows
        .map(r => `${r.namaBarang} ${r.spesifikasi}`)
        .join(' ')
        .toLowerCase();
      return (
        b.namaPenerima.toLowerCase().includes(q) ||
        b.kategoriLembaga.toLowerCase().includes(q) ||
        b.kategoriBantuan.toLowerCase().includes(q) ||
        (b.statusAsesmen || '').toLowerCase().includes(q) ||
        barangText.includes(q)
      );
    });
  }, [items, searchQuery]);

  if (!regionName) return null;

  return (
    <>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/65 backdrop-blur-xs"
        onClick={onClose}
      >
        <div
          className="w-full max-w-5xl bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden flex flex-col max-h-[88vh]"
          onClick={e => e.stopPropagation()}
        >
          {/* Header */}
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 text-blue-900 dark:text-blue-300 flex items-center justify-center shrink-0">
                <MapPin className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100 truncate">
                  Daftar Penerima Bantuan &mdash; {regionName}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Wilayah Kerja KPw Bank Indonesia Provinsi Jawa Timur &middot; {periodLabel}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup daftar penerima wilayah"
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Regional KPI Summary Strip */}
          <div className="px-5 py-3.5 bg-slate-50 dark:bg-slate-800/40 border-b border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 px-3.5 py-2.5">
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Total Lembaga Penerima
              </p>
              <p className="text-lg font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
                {items.length}{' '}
                <span className="text-xs font-medium text-slate-500">
                  Lembaga &middot; {totalUnits.toLocaleString('id-ID')} Unit Barang
                </span>
              </p>
            </div>

            <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 px-3.5 py-2.5">
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Total Prognosa Wilayah
              </p>
              <p className="text-lg font-bold text-amber-700 dark:text-amber-400 tabular-nums mt-0.5">
                Rp {budgetSummary.totalPrognosa.toLocaleString('id-ID')}
              </p>
            </div>

            <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 px-3.5 py-2.5">
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Total Realisasi Wilayah
              </p>
              <p className="text-lg font-bold text-emerald-700 dark:text-emerald-400 tabular-nums mt-0.5">
                Rp {budgetSummary.totalRealisasi.toLocaleString('id-ID')}
              </p>
            </div>
          </div>

          {/* Search Strip */}
          {items.length > 0 && (
            <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2.5">
              <div className="relative flex-1 min-w-[220px]">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                  placeholder="Cari nama penerima, jenis lembaga, pilar, atau item barang..."
                  className="w-full h-9 pl-8 pr-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-blue-800"
                />
              </div>
              <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                Menampilkan <strong>{filteredItems.length}</strong> dari {items.length} penerima
              </span>
            </div>
          )}

          {/* Recipients List Table */}
          <div className="flex-1 overflow-y-auto p-5">
            {filteredItems.length > 0 ? (
              <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-slate-50 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300">
                    <tr>
                      <th className="p-3 w-10 text-center font-semibold">No</th>
                      <th className="p-3 min-w-[210px] font-semibold">Nama Penerima &amp; Lembaga</th>
                      <th className="p-3 text-right font-semibold whitespace-nowrap">Prognosa</th>
                      <th className="p-3 text-right font-semibold whitespace-nowrap">Realisasi</th>
                      <th className="p-3 min-w-[250px] font-semibold">Item Barang Bantuan (Klik untuk Detail &amp; QTY)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {filteredItems.map((item, idx) => {
                      const isRejected = item.statusAsesmen === 'Ditolak';
                      const isRealized = isBantuanTerealisasi(item);
                      const prognosaNominal = isRejected ? 0 : item.nominalBantuan || 0;
                      const realisasiNominal = isRealized ? item.nominalBantuan || 0 : 0;
                      const barangRows = extractCleanBarangItems(item);
                      const itemTotalQty =
                        barangRows.reduce((s, r) => s + (r.qty || 0), 0) || item.qty || 0;

                      return (
                        <tr
                          key={item.id}
                          className="bg-white dark:bg-slate-900 hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                        >
                          <td className="p-3 text-center font-mono text-slate-400 align-top">
                            {idx + 1}
                          </td>

                          {/* Penerima & Lembaga */}
                          <td className="p-3 align-top">
                            <p className="font-bold text-slate-900 dark:text-slate-100 leading-snug">
                              {item.namaPenerima}
                            </p>
                            <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                              <span className="inline-flex items-center gap-1">
                                <Building2 className="w-3 h-3 text-slate-400 shrink-0" />
                                <span>{item.kategoriLembaga}</span>
                              </span>
                              <span>&middot;</span>
                              <span className="font-medium text-slate-700 dark:text-slate-300">
                                {item.kategoriBantuan}
                              </span>
                            </div>
                            <span
                              className={`inline-block mt-1 text-[10px] font-semibold ${
                                item.statusAsesmen === 'Disetujui'
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : item.statusAsesmen === 'Ditolak'
                                  ? 'text-red-600 dark:text-red-400'
                                  : item.statusAsesmen === 'Menunggu Tindak Lanjut'
                                  ? 'text-amber-700 dark:text-amber-400'
                                  : 'text-blue-800 dark:text-blue-400'
                              }`}
                            >
                              Status: {item.statusAsesmen || 'Asesmen'}
                            </span>
                          </td>

                          {/* Nominal Prognosa */}
                          <td className="p-3 text-right align-top whitespace-nowrap tabular-nums">
                            {isRejected ? (
                              <span className="text-slate-400">-</span>
                            ) : (
                              <>
                                <p className="font-bold text-amber-700 dark:text-amber-400">
                                  Rp {prognosaNominal.toLocaleString('id-ID')}
                                </p>
                                <span className="text-[10px] text-slate-400 block mt-0.5">
                                  Estimasi awal
                                </span>
                              </>
                            )}
                          </td>

                          {/* Nominal Realisasi */}
                          <td className="p-3 text-right align-top whitespace-nowrap tabular-nums">
                            {isRealized ? (
                              <>
                                <p className="font-bold text-emerald-700 dark:text-emerald-400">
                                  Rp {realisasiNominal.toLocaleString('id-ID')}
                                </p>
                                <span className="text-[10px] text-emerald-600 dark:text-emerald-400 block mt-0.5">
                                  Terealisasi
                                </span>
                              </>
                            ) : (
                              <>
                                <p className="font-semibold text-slate-400">Rp 0</p>
                                <span className="text-[10px] text-slate-400 block mt-0.5">
                                  {isRejected ? 'Ditolak' : 'Belum terealisasi'}
                                </span>
                              </>
                            )}
                          </td>

                          {/* Clickable Item Barang Bantuan */}
                          <td className="p-3 align-top">
                            {isRejected ? (
                              <span className="text-[11px] text-slate-400 italic">
                                Tidak ada penyaluran barang
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setSelectedBarangItem(item)}
                                title="Klik untuk melihat detail lengkap barang, spesifikasi, dan QTY"
                                className="group w-full text-left p-2 -m-1 rounded-lg border border-transparent hover:border-blue-200 dark:hover:border-blue-800 hover:bg-blue-50/70 dark:hover:bg-blue-950/40 transition-colors cursor-pointer"
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div className="min-w-0 space-y-1">
                                    {barangRows.length > 0 ? (
                                      <>
                                        {barangRows.slice(0, 2).map((row, rIdx) => (
                                          <div key={`${row.namaBarang}-${rIdx}`} className="leading-snug">
                                            <span className="font-semibold text-slate-900 dark:text-slate-100 group-hover:text-blue-900 dark:group-hover:text-blue-300">
                                              {row.namaBarang}
                                            </span>
                                            {row.spesifikasi && (
                                              <span className="text-[10.5px] text-slate-500 dark:text-slate-400">
                                                {' '}
                                                &mdash; {row.spesifikasi}
                                              </span>
                                            )}
                                            <span className="text-[10.5px] font-mono text-blue-900 dark:text-blue-300 font-semibold ml-1.5 tabular-nums">
                                              ({row.qty.toLocaleString('id-ID')} {row.satuan})
                                            </span>
                                          </div>
                                        ))}
                                        {barangRows.length > 2 && (
                                          <p className="text-[10.5px] font-semibold text-blue-800 dark:text-blue-400">
                                            +{barangRows.length - 2} item barang lainnya
                                          </p>
                                        )}
                                      </>
                                    ) : (
                                      <span className="text-[11px] text-slate-400 italic">
                                        Belum ada rincian item barang
                                      </span>
                                    )}
                                  </div>
                                  <ChevronRight className="w-4 h-4 text-slate-400 group-hover:text-blue-800 dark:group-hover:text-blue-400 shrink-0 mt-0.5 transition-transform group-hover:translate-x-0.5" />
                                </div>

                                <div className="mt-1.5 flex items-center gap-1.5 text-[10px] font-semibold text-blue-800 dark:text-blue-400 tabular-nums">
                                  <Package className="w-3 h-3 shrink-0" />
                                  <span>
                                    Total {itemTotalQty.toLocaleString('id-ID')} {item.satuan || 'Unit'} &middot; Klik untuk cek detail &amp; QTY
                                  </span>
                                </div>
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="text-center py-10 text-xs text-slate-400">
                {items.length === 0
                  ? `Belum ada data penerima bantuan EPML terdata di ${regionName} untuk periode yang dipilih.`
                  : 'Tidak ditemukan penerima yang cocok dengan kata kunci pencarian.'}
              </div>
            )}
          </div>

          {/* Footer */}
          <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 bg-white dark:bg-slate-900 text-xs">
            <span className="text-slate-500 dark:text-slate-400">
              Klik item barang pada baris penerima untuk melihat rincian barang, spesifikasi, dan QTY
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

      {/* Nested Item Goods & QTY Detail Modal (Purely barang & QTY, without opening full recording form) */}
      <RincianBarangDetailModal
        item={selectedBarangItem}
        onClose={() => setSelectedBarangItem(null)}
      />
    </>
  );
};
