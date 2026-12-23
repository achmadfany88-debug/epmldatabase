/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Package, X, ExternalLink, ChevronRight } from 'lucide-react';
import { BantuanItem } from '../../types';

export interface CleanBarangRow {
  namaBarang: string;
  spesifikasi: string;
  qty: number;
  satuan: string;
  hargaSatuan: number;
  subtotal: number;
  vendorName?: string;
}

const JENIS_BARANG_PREFIX_REGEX =
  /^\[(?:Peralatan Lainnya|Elektronik|Furniture|Gadget|Personal Computer \/ Laptop|Inventaris|Alat Percetakan|Alat Pembelajaran|Mesin|Alat Kesehatan|Kendaraan Operasional)\]\s*:\s*/i;

/**
 * Strips legacy bracketed category prefixes such as "[Peralatan Lainnya]: Kipas Angin"
 * so only the actual item name and specification are displayed.
 */
export const stripCategoryBracketPrefix = (text: string): string => {
  if (!text) return '';
  return text
    .split(';')
    .map(part => part.trim().replace(JENIS_BARANG_PREFIX_REGEX, '').trim())
    .filter(part => part.length > 0 && part.toLowerCase() !== 'peralatan lainnya')
    .join('; ');
};

/**
 * Extracts structured barang/jasa items (name, specification, QTY, unit, unit price, subtotal)
 * cleanly from a BantuanItem without displaying generic "Peralatan Lainnya" labels.
 */
export const extractCleanBarangItems = (item: BantuanItem): CleanBarangRow[] => {
  const isApproved = item.statusAsesmen === 'Disetujui';
  const defaultSatuan = item.satuan || 'Unit';

  // 1. Approved records with structured per-vendor items
  if (isApproved && Array.isArray(item.daftarVendor) && item.daftarVendor.length > 0) {
    const vendorRows: CleanBarangRow[] = [];
    item.daftarVendor.forEach(v => {
      if (Array.isArray(v.items) && v.items.length > 0) {
        v.items.forEach(it => {
          const cleanName = stripCategoryBracketPrefix(it.namaBarang || '') || (it.namaBarang || '').trim();
          const cleanSpec = stripCategoryBracketPrefix(it.spesifikasi || '') || (it.spesifikasi || '').trim();
          if (!cleanName && !cleanSpec) return;
          const qty = Number(it.qty) || 0;
          const hargaSatuan = Number(it.hargaSatuan) || 0;
          const subtotal = typeof it.subtotal === 'number' && it.subtotal > 0 ? it.subtotal : qty * hargaSatuan;
          vendorRows.push({
            namaBarang: cleanName || cleanSpec,
            spesifikasi: cleanName ? cleanSpec : '',
            qty,
            satuan: it.satuan || defaultSatuan,
            hargaSatuan,
            subtotal,
            vendorName: v.namaVendor || item.vendorPenyedia || undefined
          });
        });
      }
    });
    if (vendorRows.length > 0) {
      return vendorRows;
    }
  }

  // 2. Prognosa items or flat daftarBarangVendor items
  if (Array.isArray(item.daftarBarangVendor) && item.daftarBarangVendor.length > 0) {
    const flatRows: CleanBarangRow[] = [];
    item.daftarBarangVendor.forEach(it => {
      const cleanName = stripCategoryBracketPrefix(it.namaBarang || '') || (it.namaBarang || '').trim();
      const cleanSpec = stripCategoryBracketPrefix(it.spesifikasi || '') || (it.spesifikasi || '').trim();
      if (!cleanName && !cleanSpec) return;
      const qty = Number(it.qty) || 0;
      const hargaSatuan = Number(it.hargaSatuan) || 0;
      const subtotal = typeof it.subtotal === 'number' && it.subtotal > 0 ? it.subtotal : qty * hargaSatuan;
      flatRows.push({
        namaBarang: cleanName || cleanSpec,
        spesifikasi: cleanName ? cleanSpec : '',
        qty,
        satuan: it.satuan || defaultSatuan,
        hargaSatuan,
        subtotal,
        vendorName: isApproved && item.vendorPenyedia ? item.vendorPenyedia : undefined
      });
    });
    if (flatRows.length > 0) {
      return flatRows;
    }
  }

  // 3. Specification list fallback
  if (Array.isArray(item.spesifikasiBarangList) && item.spesifikasiBarangList.length > 0) {
    const specRows = item.spesifikasiBarangList
      .map(s => {
        const cleanDesc = stripCategoryBracketPrefix(s.deskripsi || '');
        if (!cleanDesc) return null;
        const qty = Number(s.qty) || Number(item.qty) || 1;
        const hargaSatuan = Number(s.hargaSatuan) || Number(item.hargaSatuan) || 0;
        return {
          namaBarang: cleanDesc,
          spesifikasi: '',
          qty,
          satuan: s.satuan || defaultSatuan,
          hargaSatuan,
          subtotal: qty * hargaSatuan || Number(item.nominalBantuan) || 0,
          vendorName: isApproved && item.vendorPenyedia ? item.vendorPenyedia : undefined
        } as CleanBarangRow;
      })
      .filter((row): row is CleanBarangRow => row !== null);

    if (specRows.length > 0) {
      return specRows;
    }
  }

  // 4. Plain detailBantuan fallback (stripped of "[Peralatan Lainnya]: ")
  const cleanedDetail = stripCategoryBracketPrefix(item.detailBantuan || '');
  if (cleanedDetail) {
    return [
      {
        namaBarang: cleanedDetail,
        spesifikasi: '',
        qty: Number(item.qty) || 1,
        satuan: defaultSatuan,
        hargaSatuan: Number(item.hargaSatuan) || 0,
        subtotal: Number(item.nominalBantuan) || 0,
        vendorName: isApproved && item.vendorPenyedia ? item.vendorPenyedia : undefined
      }
    ];
  }

  return [];
};

interface RincianBarangCellProps {
  item: BantuanItem;
  onOpenItemsDetail: (item: BantuanItem) => void;
}

export const RincianBarangCell: React.FC<RincianBarangCellProps> = ({
  item,
  onOpenItemsDetail
}) => {
  const isRejected = item.statusAsesmen === 'Ditolak';
  const rows = extractCleanBarangItems(item);
  const firstRow = rows[0];
  const extraCount = Math.max(0, rows.length - 1);

  if (isRejected) {
    return (
      <div className="text-[11px] text-slate-400 dark:text-slate-500">
        <span>Permohonan ditolak pada tahap asesmen</span>
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={() => onOpenItemsDetail(item)}
      title="Klik untuk melihat detail rincian barang, spesifikasi & QTY"
      className="group w-full text-left rounded-lg p-1.5 -m-1.5 hover:bg-blue-50/80 dark:hover:bg-blue-950/40 transition-colors cursor-pointer"
    >
      {firstRow ? (
        <div className="space-y-0.5">
          <div className="flex items-start justify-between gap-1.5">
            <p className="font-semibold text-slate-800 dark:text-slate-100 text-[11px] leading-snug line-clamp-1 group-hover:text-blue-900 dark:group-hover:text-blue-300">
              {firstRow.namaBarang}
            </p>
            <ChevronRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-blue-700 dark:group-hover:text-blue-400 shrink-0 mt-0.5 transition-transform group-hover:translate-x-0.5" />
          </div>

          {firstRow.spesifikasi && (
            <p className="text-[10.5px] text-slate-600 dark:text-slate-400 leading-snug line-clamp-1">
              {firstRow.spesifikasi}
            </p>
          )}

          {extraCount > 0 && (
            <p className="text-[10px] font-semibold text-blue-800 dark:text-blue-400">
              +{extraCount} item barang lainnya
            </p>
          )}
        </div>
      ) : (
        <p className="text-[11px] text-slate-400 italic">Belum ada rincian barang</p>
      )}

      <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 tabular-nums">
        {item.statusAsesmen === 'Disetujui' && item.vendorPenyedia ? (
          <span>
            Vendor:{' '}
            <strong className="text-slate-700 dark:text-slate-200 font-medium">
              {item.vendorPenyedia}
            </strong>
            {item.daftarVendor && item.daftarVendor.length > 1
              ? ` (${item.daftarVendor.length} Vendor)`
              : ''}
          </span>
        ) : (
          <span className="text-amber-700 dark:text-amber-400 font-medium">
            Prognosa (Tahap Awal)
          </span>
        )}
        <span>&middot;</span>
        <span className="font-semibold text-slate-700 dark:text-slate-300">
          QTY: {item.qty} {item.satuan}
        </span>
      </div>
    </button>
  );
};

interface RincianBarangDetailModalProps {
  item: BantuanItem | null;
  onClose: () => void;
  onOpenFullDetail?: (item: BantuanItem) => void;
}

export const RincianBarangDetailModal: React.FC<RincianBarangDetailModalProps> = ({
  item,
  onClose,
  onOpenFullDetail
}) => {
  if (!item) return null;

  const rows = extractCleanBarangItems(item);
  const isApproved = item.statusAsesmen === 'Disetujui';
  const showVendorColumn = isApproved && rows.some(r => Boolean(r.vendorName));
  const totalQty = rows.reduce((sum, r) => sum + (r.qty || 0), 0) || item.qty || 0;
  const totalNominal =
    rows.reduce((sum, r) => sum + (r.subtotal || 0), 0) || item.nominalBantuan || 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/65 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden flex flex-col max-h-[85vh]"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 text-blue-900 dark:text-blue-300 flex items-center justify-center shrink-0">
              <Package className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                Rincian Barang, Spesifikasi &amp; QTY
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                {item.namaPenerima} &middot; <span className="font-mono">{item.id}</span>
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup rincian barang"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Summary Strip */}
        <div className="px-5 py-3 bg-slate-50 dark:bg-slate-800/50 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2">
            <span className="text-slate-500 dark:text-slate-400">Status Pencatatan:</span>
            {isApproved ? (
              <span className="font-bold text-emerald-700 dark:text-emerald-400">
                Disetujui (Pengadaan Vendor)
              </span>
            ) : (
              <span className="font-bold text-amber-700 dark:text-amber-400">
                {item.statusAsesmen} &middot; Prognosa (Tahap Awal)
              </span>
            )}
          </div>
          <div className="flex items-center gap-3 tabular-nums">
            <span className="text-slate-600 dark:text-slate-300">
              Total Item: <strong>{rows.length}</strong>
            </span>
            <span className="text-slate-600 dark:text-slate-300">
              Total QTY: <strong>{totalQty.toLocaleString('id-ID')} {item.satuan || 'Unit'}</strong>
            </span>
          </div>
        </div>

        {/* Items Table */}
        <div className="flex-1 overflow-y-auto p-5">
          {rows.length > 0 ? (
            <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-slate-50 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300">
                  <tr>
                    <th className="p-3 w-10 text-center font-semibold">No</th>
                    <th className="p-3 font-semibold">Nama Barang / Jasa &amp; Spesifikasi</th>
                    {showVendorColumn && <th className="p-3 font-semibold">Vendor</th>}
                    <th className="p-3 text-center font-semibold whitespace-nowrap">QTY</th>
                    <th className="p-3 text-right font-semibold whitespace-nowrap">Harga Satuan</th>
                    <th className="p-3 text-right font-semibold whitespace-nowrap">Subtotal</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {rows.map((row, idx) => (
                    <tr key={`${row.namaBarang}-${idx}`} className="bg-white dark:bg-slate-900">
                      <td className="p-3 text-center font-mono text-slate-400">{idx + 1}</td>
                      <td className="p-3">
                        <p className="font-semibold text-slate-900 dark:text-slate-100 leading-snug">
                          {row.namaBarang}
                        </p>
                        {row.spesifikasi ? (
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
                            Spesifikasi: {row.spesifikasi}
                          </p>
                        ) : (
                          <p className="text-[11px] text-slate-400 italic mt-0.5">
                            Spesifikasi belum diisi
                          </p>
                        )}
                      </td>
                      {showVendorColumn && (
                        <td className="p-3 text-[11px] text-slate-700 dark:text-slate-300">
                          {row.vendorName || '-'}
                        </td>
                      )}
                      <td className="p-3 text-center whitespace-nowrap tabular-nums">
                        <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-blue-50 dark:bg-blue-950/60 text-blue-900 dark:text-blue-300 font-bold">
                          {row.qty.toLocaleString('id-ID')} {row.satuan}
                        </span>
                      </td>
                      <td className="p-3 text-right font-mono text-slate-600 dark:text-slate-300 whitespace-nowrap tabular-nums">
                        {row.hargaSatuan > 0 ? `Rp ${row.hargaSatuan.toLocaleString('id-ID')}` : '-'}
                      </td>
                      <td className="p-3 text-right font-bold text-slate-900 dark:text-slate-100 whitespace-nowrap tabular-nums">
                        Rp {row.subtotal.toLocaleString('id-ID')}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="bg-slate-50 dark:bg-slate-800/60 border-t border-slate-200 dark:border-slate-700 font-bold">
                  <tr>
                    <td
                      colSpan={showVendorColumn ? 3 : 2}
                      className="p-3 text-right text-slate-700 dark:text-slate-200"
                    >
                      Total Keseluruhan
                    </td>
                    <td className="p-3 text-center text-blue-900 dark:text-blue-300 whitespace-nowrap tabular-nums">
                      {totalQty.toLocaleString('id-ID')} {item.satuan || 'Unit'}
                    </td>
                    <td className="p-3" />
                    <td className="p-3 text-right text-slate-900 dark:text-slate-100 whitespace-nowrap tabular-nums">
                      Rp {totalNominal.toLocaleString('id-ID')}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          ) : (
            <div className="text-center py-8 text-xs text-slate-400">
              Belum ada rincian barang dan QTY yang tercatat untuk penerima ini.
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 bg-white dark:bg-slate-900">
          {onOpenFullDetail ? (
            <button
              type="button"
              onClick={() => {
                const target = item;
                onClose();
                onOpenFullDetail(target);
              }}
              className="h-9 px-3.5 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/50 hover:bg-blue-100 dark:hover:bg-blue-900/60 text-blue-900 dark:text-blue-300 text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>Lihat Detail Lengkap Penerima</span>
            </button>
          ) : (
            <div />
          )}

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
