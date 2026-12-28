/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { StorageService } from '../../services/storageService';
import { BantuanItem } from '../../types';
import { WILAYAH_KERJA_KPW_JATIM } from '../../data/initialData';
import { QrStickerDesignCard, PrintQrStickerModal } from './PrintQrStickerModal';
import { 
  X, 
  FileSpreadsheet, 
  Printer, 
  QrCode,
  FileText
} from 'lucide-react';

interface ExportReportModalProps {
  isOpen: boolean;
  onClose: () => void;
  bantuanList: BantuanItem[];
}

const getKategoriLembaga = (nama: string): string => {
  const lower = nama.toLowerCase();
  if (lower.includes('smk') || lower.includes('sma') || lower.includes('sekolah') || lower.includes('universitas') || lower.includes('kampus') || lower.includes('inkubasi')) {
    return 'Sekolah / SMK / Vokasi';
  }
  if (lower.includes('pesantren') || lower.includes('pondok') || lower.includes('yayasan') || lower.includes('madrasah')) {
    return 'Pondok Pesantren / Yayasan';
  }
  if (lower.includes('koperasi') || lower.includes('umkm') || lower.includes('sentra') || lower.includes('kelompok tani') || lower.includes('gabungan') || lower.includes('usaha')) {
    return 'UMKM / Koperasi / Kelompok Tani';
  }
  if (lower.includes('komunitas') || lower.includes('pokdarwis') || lower.includes('bank sampah') || lower.includes('konservasi') || lower.includes('desa') || lower.includes('karang taruna')) {
    return 'Komunitas / Pokmas / Bank Sampah';
  }
  return 'Lembaga Lainnya';
};

const escapeHtml = (value: unknown): string => {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
};

export const ExportReportModal: React.FC<ExportReportModalProps> = ({
  isOpen,
  onClose,
  bantuanList
}) => {
  const [filterKab, setFilterKab] = useState('');
  const [filterTahun, setFilterTahun] = useState<string>('ALL');
  const [filterKategoriLembaga, setFilterKategoriLembaga] = useState<string>('ALL');
  const [filterTriwulan, setFilterTriwulan] = useState<string>('ALL');
  const [filterKategori, setFilterKategori] = useState<string>('ALL');
  const [filterBentuk] = useState<string>('ALL');
  const [filterTahap] = useState<string>('ALL');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [previewMode, setPreviewMode] = useState<'OFFICIAL_PDF' | 'QR_STICKER_BATCH'>('OFFICIAL_PDF');
  const [isPrintStickerModalOpen, setIsPrintStickerModalOpen] = useState(false);
  const [isPrintingPdf, setIsPrintingPdf] = useState(false);
  const [reportSeqNumber] = useState(() => Math.floor(1000 + Math.random() * 9000));

  useEffect(() => {
    return () => {
      const leftover = document.getElementById('epml-report-print-iframe');
      if (leftover) {
        leftover.remove();
      }
    };
  }, []);

  if (!isOpen) return null;

  const availableYears = Array.from(new Set([2024, 2025, 2026, ...bantuanList.map(b => b.tahun)])).sort((a, b) => b - a);

  // Filter evaluation
  const filteredList = bantuanList.filter(item => {
    if (filterKab && item.kabupatenKota !== filterKab) return false;
    if (filterTahun !== 'ALL' && item.tahun.toString() !== filterTahun) return false;
    if (filterKategoriLembaga !== 'ALL' && getKategoriLembaga(item.namaPenerima) !== filterKategoriLembaga) return false;
    if (filterTriwulan !== 'ALL' && item.triwulan !== filterTriwulan) return false;
    if (filterKategori !== 'ALL' && item.kategoriBantuan !== filterKategori) return false;
    if (filterBentuk !== 'ALL' && item.bentukBantuan !== filterBentuk) return false;
    if (filterTahap !== 'ALL' && item.statusTahap !== filterTahap) return false;
    if (startDate && item.tanggalPenyaluran < startDate) return false;
    if (endDate && item.tanggalPenyaluran > endDate) return false;
    return true;
  });

  const totalNominal = filteredList.reduce((acc, curr) => acc + curr.nominalBantuan, 0);
  const uniqueWilayahCount = new Set(filteredList.map(b => b.kabupatenKota)).size;
  const formattedPrintDate = new Date().toLocaleDateString('id-ID', {
    day: 'numeric',
    month: 'long',
    year: 'numeric'
  });
  const reportDocNumber = `REK-EPML/JTM/${new Date().getFullYear()}/${reportSeqNumber}`;

  const handleDownloadExcel = () => {
    const csvData = StorageService.exportToCSV(filteredList);
    const blob = new Blob([csvData], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `Laporan_Rekapitulasi_EPML_BI_Jatim_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  /**
   * Prints the Official Report via an isolated hidden A4 Portrait iframe so:
   * 1. Background modal/dashboard DOM never causes duplicate or trailing blank pages.
   * 2. Full A4 portrait printable area (@page size: A4 portrait; margin: 10mm) fits all 9 columns cleanly without clipping.
   * 3. 1-page reports stay strictly 1 page; multi-page reports repeat only <thead> and keep <tfoot> strictly on the last page.
   */
  const handlePrintPdf = () => {
    if (isPrintingPdf) return;
    setIsPrintingPdf(true);

    // Clean up any leftover print iframe from a previous print attempt
    const prevIframe = document.getElementById('epml-report-print-iframe');
    if (prevIframe) {
      prevIframe.remove();
    }

    const logoUrl = new URL('/assets/aistudio/Logo_BI_Bulat_27bc9deb.png', window.location.origin).href;

    const rowsHtml =
      filteredList.length > 0
        ? filteredList
            .map((item, idx) => {
              const wilayahShort = item.kabupatenKota.replace('Kabupaten ', 'Kab. ');
              const jenisLabel = item.bentukBantuan === 'Barang' ? item.jenisBarang || 'Barang' : 'Jasa';
              const statusAsesmenLabel = item.statusAsesmen || 'Asesmen';
              const statusAsesmenColor =
                statusAsesmenLabel === 'Disetujui'
                  ? '#047857'
                  : statusAsesmenLabel === 'Ditolak'
                  ? '#b91c1c'
                  : statusAsesmenLabel === 'Menunggu Tindak Lanjut'
                  ? '#b45309'
                  : '#1e3a8a';
              const kondisiColor =
                item.statusKondisiFisik === 'Baik & Lengkap' ? '#047857' : '#b45309';

              return `
                <tr>
                  <td class="c-center c-num">${idx + 1}</td>
                  <td>
                    <div class="rec-name">${escapeHtml(item.namaPenerima)}</div>
                    <div class="rec-id">${escapeHtml(item.id)}</div>
                    <div class="rec-addr">${escapeHtml(item.alamat)}</div>
                  </td>
                  <td>${escapeHtml(wilayahShort)}</td>
                  <td>${escapeHtml(item.kategoriBantuan)}</td>
                  <td>
                    <div class="det-type">${escapeHtml(jenisLabel)}</div>
                    <div class="det-desc">${escapeHtml(item.detailBantuan)}</div>
                    ${
                      item.statusAsesmen === 'Disetujui' && item.vendorPenyedia
                        ? `<div class="det-vendor">Vendor: ${escapeHtml(item.vendorPenyedia)}</div>`
                        : `<div class="det-vendor">Prognosa (${escapeHtml(item.statusAsesmen)})</div>`
                    }
                  </td>
                  <td class="c-center c-num">${escapeHtml(item.qty)} ${escapeHtml(item.satuan)}</td>
                  <td class="c-right c-num c-bold">Rp ${item.nominalBantuan.toLocaleString('id-ID')}</td>
                  <td class="c-center" style="color:${statusAsesmenColor};font-weight:600;">${escapeHtml(statusAsesmenLabel)}</td>
                  <td class="c-center" style="color:${kondisiColor};font-weight:600;">${escapeHtml(item.statusKondisiFisik)}</td>
                </tr>
              `;
            })
            .join('')
        : `
            <tr>
              <td colspan="9" class="c-center" style="padding:18px;color:#64748b;">
                Tidak ada data yang memenuhi kriteria filter.
              </td>
            </tr>
          `;

    const printDocumentHtml = `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="utf-8" />
  <title>Laporan Rekapitulasi Penyaluran Bantuan EPML - ${escapeHtml(reportDocNumber)}</title>
  <style>
    @page {
      size: A4 portrait;
      margin: 10mm;
    }
    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    html, body {
      margin: 0;
      padding: 0;
      width: 100%;
      background: #ffffff;
      color: #0f172a;
      font-family: 'Plus Jakarta Sans', 'Segoe UI', Arial, sans-serif;
      font-size: 9pt;
      line-height: 1.35;
    }
    .sheet {
      width: 100%;
      max-width: 190mm;
      margin: 0 auto;
    }
    .letterhead {
      display: flex;
      align-items: center;
      gap: 12px;
      border-bottom: 2px solid #0f172a;
      padding-bottom: 10px;
      margin-bottom: 14px;
    }
    .logo-wrap {
      width: 44px;
      height: 44px;
      border-radius: 50%;
      overflow: hidden;
      background: #ffffff;
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .logo-wrap img {
      width: 100%;
      height: 100%;
      object-fit: cover;
      border-radius: 50%;
      transform: scale(1.22);
    }
    .letterhead-title {
      margin: 0;
      font-size: 13pt;
      font-weight: 800;
      color: #172554;
      letter-spacing: 0.02em;
    }
    .doc-title-block {
      text-align: center;
      margin-bottom: 14px;
    }
    .doc-title {
      margin: 0;
      font-size: 11.5pt;
      font-weight: 800;
      text-transform: uppercase;
      text-decoration: underline;
      letter-spacing: 0.03em;
      color: #0f172a;
    }
    .doc-subtitle {
      margin: 3px 0 0;
      font-size: 8.5pt;
      color: #475569;
    }
    .doc-meta {
      margin: 2px 0 0;
      font-size: 8pt;
      color: #64748b;
      font-family: 'JetBrains Mono', Consolas, monospace;
    }
    .kpi-strip {
      display: table;
      width: 100%;
      table-layout: fixed;
      background: #f8fafc;
      border: 1px solid #cbd5e1;
      border-radius: 6px;
      margin-bottom: 14px;
    }
    .kpi-cell {
      display: table-cell;
      padding: 8px 10px;
      vertical-align: top;
    }
    .kpi-label {
      font-size: 7.5pt;
      color: #64748b;
      display: block;
    }
    .kpi-value {
      font-size: 10pt;
      font-weight: 800;
      color: #0f172a;
      margin-top: 2px;
      font-variant-numeric: tabular-nums;
    }
    .kpi-value-blue {
      color: #1e3a8a;
    }
    table.report-table {
      width: 100%;
      border-collapse: collapse;
      table-layout: fixed;
      font-size: 7.6pt;
    }
    table.report-table thead {
      display: table-header-group;
    }
    table.report-table tfoot {
      display: table-row-group;
    }
    table.report-table tr {
      break-inside: avoid;
      page-break-inside: avoid;
    }
    table.report-table th,
    table.report-table td {
      border: 1px solid #cbd5e1;
      padding: 5px 4px;
      vertical-align: top;
      word-wrap: break-word;
      overflow-wrap: break-word;
    }
    table.report-table thead th {
      background: #f1f5f9;
      color: #1e293b;
      font-weight: 700;
      text-align: left;
      font-size: 7.4pt;
    }
    table.report-table thead th.c-center,
    table.report-table td.c-center {
      text-align: center;
    }
    table.report-table thead th.c-right,
    table.report-table td.c-right {
      text-align: right;
    }
    .c-num {
      font-variant-numeric: tabular-nums;
    }
    .c-bold {
      font-weight: 700;
    }
    .rec-name {
      font-weight: 700;
      color: #0f172a;
    }
    .rec-id {
      font-size: 6.8pt;
      color: #64748b;
      font-family: 'JetBrains Mono', Consolas, monospace;
      margin-top: 1px;
      overflow-wrap: anywhere;
      word-break: break-all;
    }
    .rec-addr {
      font-size: 7pt;
      color: #475569;
      margin-top: 1px;
    }
    .det-type {
      font-weight: 600;
      color: #0f172a;
    }
    .det-desc {
      font-size: 7pt;
      color: #475569;
      margin-top: 1px;
    }
    .det-vendor {
      font-size: 6.6pt;
      color: #64748b;
      margin-top: 1px;
    }
    table.report-table tfoot td {
      background: #f1f5f9;
      font-weight: 700;
      color: #0f172a;
      padding: 6px 4px;
    }
    table.report-table tfoot td.total-val {
      color: #172554;
    }
  </style>
</head>
<body>
  <div class="sheet">
    <div class="letterhead">
      <div class="logo-wrap">
        <img id="bi-print-logo" src="${escapeHtml(logoUrl)}" alt="Logo Bank Indonesia" />
      </div>
      <h1 class="letterhead-title">Kantor Perwakilan Bank Indonesia Provinsi Jawa Timur</h1>
    </div>

    <div class="doc-title-block">
      <h2 class="doc-title">LAPORAN REKAPITULASI PENYALURAN BANTUAN EPML</h2>
      <p class="doc-subtitle">Program Edukasi, Pemberdayaan Masyarakat, dan Lingkungan Provinsi Jawa Timur</p>
      <p class="doc-meta">Nomor: ${escapeHtml(reportDocNumber)} &middot; Tanggal Cetak: ${escapeHtml(formattedPrintDate)}</p>
    </div>

    <div class="kpi-strip">
      <div class="kpi-cell">
        <span class="kpi-label">Total Lembaga Penerima:</span>
        <div class="kpi-value">${filteredList.length} Penerima</div>
      </div>
      <div class="kpi-cell">
        <span class="kpi-label">Cakupan Wilayah:</span>
        <div class="kpi-value">${uniqueWilayahCount} Kabupaten/Kota</div>
      </div>
      <div class="kpi-cell">
        <span class="kpi-label">Total Anggaran Terealisasi:</span>
        <div class="kpi-value kpi-value-blue">Rp ${totalNominal.toLocaleString('id-ID')}</div>
      </div>
    </div>

    <table class="report-table">
      <colgroup>
        <col style="width: 4%;" />
        <col style="width: 19%;" />
        <col style="width: 10%;" />
        <col style="width: 11%;" />
        <col style="width: 17%;" />
        <col style="width: 7%;" />
        <col style="width: 13%;" />
        <col style="width: 9%;" />
        <col style="width: 10%;" />
      </colgroup>
      <thead>
        <tr>
          <th class="c-center">No</th>
          <th>Nama Penerima &amp; Alamat</th>
          <th>Wilayah</th>
          <th>Pilar EPML</th>
          <th>Detail Bantuan</th>
          <th class="c-center">QTY</th>
          <th class="c-right">Nominal (Rp)</th>
          <th class="c-center">Status Asesmen</th>
          <th class="c-center">Kondisi Fisik</th>
        </tr>
      </thead>
      <tbody>
        ${rowsHtml}
      </tbody>
      <tfoot>
        <tr>
          <td colspan="6" class="c-right" style="text-transform:uppercase;">
            Total Akumulasi Realisasi Bantuan:
          </td>
          <td class="c-right c-num total-val">
            Rp ${totalNominal.toLocaleString('id-ID')}
          </td>
          <td colspan="2"></td>
        </tr>
      </tfoot>
    </table>
  </div>
</body>
</html>`;

    const iframe = document.createElement('iframe');
    iframe.id = 'epml-report-print-iframe';
    iframe.setAttribute('aria-hidden', 'true');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    iframe.style.opacity = '0';
    iframe.style.pointerEvents = 'none';
    document.body.appendChild(iframe);

    const doc = iframe.contentDocument || iframe.contentWindow?.document;
    if (!doc || !iframe.contentWindow) {
      iframe.remove();
      setIsPrintingPdf(false);
      window.print();
      return;
    }

    doc.open();
    doc.write(printDocumentHtml);
    doc.close();

    let printed = false;
    let cleanedUp = false;
    const removeIframe = () => {
      if (cleanedUp) return;
      cleanedUp = true;
      if (iframe.parentNode) {
        iframe.parentNode.removeChild(iframe);
      }
      setIsPrintingPdf(false);
    };

    const triggerPrint = () => {
      if (printed) return;
      printed = true;
      try {
        const win = iframe.contentWindow;
        if (!win) {
          removeIframe();
          return;
        }
        win.addEventListener(
          'afterprint',
          () => {
            setTimeout(removeIframe, 300);
          },
          { once: true }
        );
        win.focus();
        win.print();
        // Release button loading state promptly once print dialog opens/closes
        setTimeout(() => setIsPrintingPdf(false), 400);
        // Generous fallback cleanup (60s) if a browser omits afterprint on iframes
        setTimeout(removeIframe, 60000);
      } catch {
        removeIframe();
      }
    };

    const logoImg = doc.getElementById('bi-print-logo') as HTMLImageElement | null;
    if (logoImg && !logoImg.complete) {
      logoImg.addEventListener('load', () => setTimeout(triggerPrint, 80), { once: true });
      logoImg.addEventListener('error', () => setTimeout(triggerPrint, 80), { once: true });
      setTimeout(triggerPrint, 1200);
    } else {
      setTimeout(triggerPrint, 120);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-slate-950/75 backdrop-blur-xs overflow-y-auto print:static print:inset-auto print:block print:bg-white print:p-0 print:overflow-visible">
      <div className="relative w-full max-w-5xl bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden my-4 max-h-[92vh] flex flex-col print:max-w-none print:max-h-none print:my-0 print:rounded-none print:border-0 print:shadow-none print:overflow-visible">
        {/* Header - No print */}
        <div className="p-4 sm:p-5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 flex items-center justify-between shrink-0 no-print">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-blue-900 text-white flex items-center justify-center">
              <FileSpreadsheet className="w-5 h-5 text-amber-300" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                Pusat Pelaporan, Ekspor Audit & Batch Stiker QR EPML
              </h3>
              <p className="text-xs text-slate-500">
                Unduh rekapitulasi Excel (.CSV), Dokumen Resmi PDF ber-Kop Bank Indonesia, atau Cetak Batch Stiker QR A4 (3×6)
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Filter Controls Bar - No print */}
        <div className="p-4 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 text-xs shrink-0 no-print space-y-3">
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5">
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                Tahun Anggaran:
              </label>
              <select
                value={filterTahun}
                onChange={e => setFilterTahun(e.target.value)}
                className="w-full px-2 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-200 text-xs"
              >
                <option value="ALL">Semua Tahun</option>
                {availableYears.map(yr => (
                  <option key={yr} value={yr.toString()}>{yr}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                Lokasi (Kab/Kota):
              </label>
              <select
                value={filterKab}
                onChange={e => setFilterKab(e.target.value)}
                className="w-full px-2 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-200 text-xs"
              >
                <option value="">Semua 13 Wilayah Kerja</option>
                {WILAYAH_KERJA_KPW_JATIM.map(nama => (
                  <option key={nama} value={nama}>{nama.replace('Kabupaten ', 'Kab. ')}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                Kategori Lembaga:
              </label>
              <select
                value={filterKategoriLembaga}
                onChange={e => setFilterKategoriLembaga(e.target.value)}
                className="w-full px-2 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-200 text-xs"
              >
                <option value="ALL">Semua Kategori Lembaga</option>
                <option value="Sekolah / SMK / Vokasi">Sekolah / SMK / Vokasi</option>
                <option value="Pondok Pesantren / Yayasan">Pondok Pesantren / Yayasan</option>
                <option value="UMKM / Koperasi / Kelompok Tani">UMKM / Koperasi / Kelompok Tani</option>
                <option value="Komunitas / Pokmas / Bank Sampah">Komunitas / Pokmas / Bank Sampah</option>
                <option value="Lembaga Lainnya">Lembaga Lainnya</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                Triwulan:
              </label>
              <select
                value={filterTriwulan}
                onChange={e => setFilterTriwulan(e.target.value)}
                className="w-full px-2 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-200 text-xs"
              >
                <option value="ALL">Semua Triwulan</option>
                <option value="Q1">Triwulan I (Q1)</option>
                <option value="Q2">Triwulan II (Q2)</option>
                <option value="Q3">Triwulan III (Q3)</option>
                <option value="Q4">Triwulan IV (Q4)</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                Pilar EPML:
              </label>
              <select
                value={filterKategori}
                onChange={e => setFilterKategori(e.target.value)}
                className="w-full px-2 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-200 text-xs"
              >
                <option value="ALL">Semua Pilar</option>
                <option value="Edukasi">Edukasi</option>
                <option value="Pemberdayaan Masyarakat">Pemberdayaan Masyarakat</option>
                <option value="Lingkungan">Lingkungan</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                Dari Tanggal:
              </label>
              <input
                type="date"
                value={startDate}
                onChange={e => setStartDate(e.target.value)}
                className="w-full px-2 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-200 text-xs"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                Sampai Tanggal:
              </label>
              <input
                type="date"
                value={endDate}
                onChange={e => setEndDate(e.target.value)}
                className="w-full px-2 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-200 text-xs"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
            <div className="flex items-center gap-3">
              <span className="text-xs text-slate-500">
                Hasil Filter: <strong>{filteredList.length}</strong> entri penerima &middot; Total Realisasi:{' '}
                <strong className="text-blue-900 dark:text-blue-400 tabular-nums">
                  Rp {totalNominal.toLocaleString('id-ID')}
                </strong>
              </span>

              <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 p-0.5 bg-slate-100 dark:bg-slate-800">
                <button
                  type="button"
                  onClick={() => setPreviewMode('OFFICIAL_PDF')}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-semibold flex items-center gap-1 transition-all ${
                    previewMode === 'OFFICIAL_PDF'
                      ? 'bg-white dark:bg-slate-900 text-blue-900 dark:text-blue-300 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  <FileText className="w-3 h-3" />
                  <span>Preview Laporan PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewMode('QR_STICKER_BATCH')}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-semibold flex items-center gap-1 transition-all ${
                    previewMode === 'QR_STICKER_BATCH'
                      ? 'bg-white dark:bg-slate-900 text-emerald-700 dark:text-emerald-300 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  <QrCode className="w-3 h-3" />
                  <span>Batch Stiker QR A4 (3×6)</span>
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={handleDownloadExcel}
                className="px-3.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white font-semibold text-xs flex items-center gap-1.5 shadow-xs"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>Unduh Excel (.CSV)</span>
              </button>

              <button
                onClick={() => setIsPrintStickerModalOpen(true)}
                className="px-3.5 py-1.5 rounded-lg bg-linear-to-r from-[#002B66] to-emerald-700 hover:from-blue-900 hover:to-emerald-600 text-white font-semibold text-xs flex items-center gap-1.5 shadow-xs"
              >
                <QrCode className="w-3.5 h-3.5" />
                <span>Cetak Batch Stiker QR A4 ({filteredList.length})</span>
              </button>

              <button
                onClick={handlePrintPdf}
                disabled={isPrintingPdf}
                className="px-3.5 py-1.5 rounded-lg bg-blue-900 hover:bg-blue-800 disabled:opacity-60 text-white font-semibold text-xs flex items-center gap-1.5 shadow-xs cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>{isPrintingPdf ? 'Menyiapkan PDF A4...' : 'Cetak Laporan PDF (A4 Potrait)'}</span>
              </button>
            </div>
          </div>
        </div>

        {/* Printable Official Document or QR Sticker Batch Preview */}
        <div className="p-6 overflow-y-auto flex-1 bg-slate-100 dark:bg-slate-950">
          {previewMode === 'QR_STICKER_BATCH' ? (
            <div className="max-w-4xl mx-auto space-y-4">
              <div className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    Pratinjau Lembar Cetak Stiker QR A4 (Potrait &middot; 3 Horizontal × 6 Vertikal)
                  </h4>
                  <p className="text-xs text-slate-500">
                    Menampilkan {Math.min(filteredList.length, 18)} dari {filteredList.length} stiker hasil filter &middot; Tanpa garis potong (border solid minimalis)
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setIsPrintStickerModalOpen(true)}
                  className="px-4 py-2 rounded-xl bg-blue-900 hover:bg-blue-800 text-white font-bold text-xs flex items-center gap-1.5 shadow-sm"
                >
                  <Printer className="w-4 h-4 text-amber-300" />
                  <span>Buka Cetak PDF / Unduh Lembar A4 (3×6)</span>
                </button>
              </div>

              <div
                className="mx-auto bg-white shadow-xl border border-slate-300 p-4 sm:p-5"
                style={{ width: '100%', maxWidth: '794px', minHeight: '980px' }}
              >
                <div className="grid grid-cols-3 grid-rows-6 gap-2.5 h-full">
                  {Array.from({ length: 18 }).map((_, slotIdx) => {
                    const item = filteredList[slotIdx];
                    if (!item) {
                      return (
                        <div
                          key={`empty-batch-${slotIdx}`}
                          className="rounded-lg border border-slate-100 bg-slate-50/40 flex items-center justify-center min-h-[145px]"
                        >
                          <span className="text-[10px] text-slate-300 font-medium">
                            Slot #{slotIdx + 1} Kosong
                          </span>
                        </div>
                      );
                    }
                    return (
                      <div key={item.id} className="min-h-[145px]">
                        <QrStickerDesignCard item={item} compact />
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : (
          <div className="bg-white text-slate-900 p-6 sm:p-9 rounded-xl shadow-lg border border-slate-200 w-full max-w-[794px] mx-auto">
            {/* Printable Area Indicator (on-screen only) */}
            <div className="flex items-center justify-between text-[10px] text-slate-400 pb-2 mb-3 border-b border-dashed border-slate-200 no-print">
              <span>Pratinjau Area Cetak &middot; A4 Potrait (210 &times; 297 mm &middot; Margin 10 mm)</span>
              <span>Semua 9 kolom pas tanpa terpotong</span>
            </div>

            {/* Bank Indonesia Official Letterhead (KOP SURAT) */}
            <div className="border-b-2 border-slate-900 pb-3.5 mb-5">
              <div className="flex items-center gap-3.5">
                <div className="w-11 h-11 rounded-full overflow-hidden bg-white flex items-center justify-center shrink-0">
                  <img
                    src="/assets/aistudio/Logo_BI_Bulat_27bc9deb.png"
                    alt="Logo Bank Indonesia"
                    className="w-full h-full object-cover rounded-full scale-[1.22]"
                  />
                </div>
                <div className="flex-1">
                  <h2 className="text-base font-extrabold tracking-wide text-blue-950">
                    Kantor Perwakilan Bank Indonesia Provinsi Jawa Timur
                  </h2>
                </div>
              </div>
            </div>

            {/* Document Title */}
            <div className="text-center mb-5">
              <h4 className="text-sm sm:text-base font-bold underline uppercase tracking-wide">
                LAPORAN REKAPITULASI PENYALURAN BANTUAN EPML
              </h4>
              <p className="text-xs text-slate-600 mt-1">
                Program Edukasi, Pemberdayaan Masyarakat, dan Lingkungan Provinsi Jawa Timur
              </p>
              <p className="text-[11px] text-slate-500 font-mono mt-0.5">
                Nomor: {reportDocNumber} &middot; Tanggal Cetak: {formattedPrintDate}
              </p>
            </div>

            {/* Summary KPI Strip */}
            <div className="grid grid-cols-3 gap-3 p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs mb-5">
              <div>
                <span className="text-slate-500 text-[11px]">Total Lembaga Penerima:</span>
                <p className="font-bold text-slate-900 text-sm tabular-nums">{filteredList.length} Penerima</p>
              </div>
              <div>
                <span className="text-slate-500 text-[11px]">Cakupan Wilayah:</span>
                <p className="font-bold text-slate-900 text-sm">
                  {uniqueWilayahCount} Kabupaten/Kota
                </p>
              </div>
              <div>
                <span className="text-slate-500 text-[11px]">Total Anggaran Terealisasi:</span>
                <p className="font-bold text-blue-900 text-sm tabular-nums">
                  Rp {totalNominal.toLocaleString('id-ID')}
                </p>
              </div>
            </div>

            {/* Data Table (Exact 9-Column A4 Portrait Fit) */}
            <div className="w-full">
              <table className="w-full table-fixed text-[10px] border-collapse border border-slate-300">
                <colgroup>
                  <col className="w-[4%]" />
                  <col className="w-[19%]" />
                  <col className="w-[10%]" />
                  <col className="w-[11%]" />
                  <col className="w-[17%]" />
                  <col className="w-[7%]" />
                  <col className="w-[13%]" />
                  <col className="w-[9%]" />
                  <col className="w-[10%]" />
                </colgroup>
                <thead>
                  <tr className="bg-slate-100 text-slate-800 font-bold">
                    <th className="border border-slate-300 px-1 py-1.5 text-center">No</th>
                    <th className="border border-slate-300 px-1.5 py-1.5 text-left">Nama Penerima &amp; Alamat</th>
                    <th className="border border-slate-300 px-1.5 py-1.5 text-left">Wilayah</th>
                    <th className="border border-slate-300 px-1.5 py-1.5 text-left">Pilar EPML</th>
                    <th className="border border-slate-300 px-1.5 py-1.5 text-left">Detail Bantuan</th>
                    <th className="border border-slate-300 px-1 py-1.5 text-center">QTY</th>
                    <th className="border border-slate-300 px-1.5 py-1.5 text-right">Nominal (Rp)</th>
                    <th className="border border-slate-300 px-1 py-1.5 text-center">Status Asesmen</th>
                    <th className="border border-slate-300 px-1 py-1.5 text-center">Kondisi Fisik</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredList.map((item, idx) => (
                    <tr key={item.id} className="hover:bg-slate-50 align-top">
                      <td className="border border-slate-300 px-1 py-1.5 text-center tabular-nums">{idx + 1}</td>
                      <td className="border border-slate-300 px-1.5 py-1.5 break-words">
                        <strong className="block text-slate-900 leading-snug">{item.namaPenerima}</strong>
                        <span className="text-[9px] text-slate-500 font-mono block break-all">{item.id}</span>
                        <p className="text-[9px] text-slate-600 leading-snug">{item.alamat}</p>
                      </td>
                      <td className="border border-slate-300 px-1.5 py-1.5 break-words">
                        {item.kabupatenKota.replace('Kabupaten ', 'Kab. ')}
                      </td>
                      <td className="border border-slate-300 px-1.5 py-1.5 break-words">{item.kategoriBantuan}</td>
                      <td className="border border-slate-300 px-1.5 py-1.5 break-words">
                        <span className="font-semibold block leading-snug">
                          {item.bentukBantuan === 'Barang' ? item.jenisBarang || 'Barang' : 'Jasa'}
                        </span>
                        <span className="text-[9px] text-slate-600 block leading-snug">{item.detailBantuan}</span>
                        {item.statusAsesmen === 'Disetujui' && item.vendorPenyedia ? (
                          <span className="text-[8.5px] text-slate-400 block leading-snug">Vendor: {item.vendorPenyedia}</span>
                        ) : (
                          <span className="text-[8.5px] text-amber-700 block leading-snug">Prognosa ({item.statusAsesmen})</span>
                        )}
                      </td>
                      <td className="border border-slate-300 px-1 py-1.5 text-center tabular-nums break-words">
                        {item.qty} {item.satuan}
                      </td>
                      <td className="border border-slate-300 px-1.5 py-1.5 text-right font-semibold tabular-nums break-words">
                        Rp {item.nominalBantuan.toLocaleString('id-ID')}
                      </td>
                      <td className="border border-slate-300 px-1 py-1.5 text-center font-medium break-words">
                        <span
                          className={
                            (item.statusAsesmen || 'Asesmen') === 'Disetujui'
                              ? 'text-emerald-700'
                              : (item.statusAsesmen || 'Asesmen') === 'Ditolak'
                              ? 'text-red-700'
                              : (item.statusAsesmen || 'Asesmen') === 'Menunggu Tindak Lanjut'
                              ? 'text-amber-700'
                              : 'text-blue-900'
                          }
                        >
                          {item.statusAsesmen || 'Asesmen'}
                        </span>
                      </td>
                      <td className="border border-slate-300 px-1 py-1.5 text-center font-medium break-words">
                        <span className={item.statusKondisiFisik === 'Baik & Lengkap' ? 'text-emerald-700' : 'text-amber-700'}>
                          {item.statusKondisiFisik}
                        </span>
                      </td>
                    </tr>
                  ))}
                  {filteredList.length === 0 && (
                    <tr>
                      <td colSpan={9} className="border border-slate-300 p-6 text-center text-slate-500">
                        Tidak ada data yang memenuhi kriteria filter.
                      </td>
                    </tr>
                  )}
                </tbody>
                <tfoot>
                  <tr className="bg-slate-100 font-bold">
                    <td colSpan={6} className="border border-slate-300 px-1.5 py-2 text-right uppercase">
                      Total Akumulasi Realisasi Bantuan:
                    </td>
                    <td className="border border-slate-300 px-1.5 py-2 text-right tabular-nums text-blue-950">
                      Rp {totalNominal.toLocaleString('id-ID')}
                    </td>
                    <td colSpan={2} className="border border-slate-300 px-1 py-2"></td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
          )}
        </div>
      </div>

      <PrintQrStickerModal
        isOpen={isPrintStickerModalOpen}
        onClose={() => setIsPrintStickerModalOpen(false)}
        items={filteredList}
        filterSummaryText={`Tahun: ${filterTahun === 'ALL' ? 'Semua' : filterTahun} | Lokasi: ${filterKab ? filterKab.replace('Kabupaten ', 'Kab. ') : 'Semua 13 Wilayah'} | Kategori: ${filterKategoriLembaga === 'ALL' ? 'Semua Lembaga' : filterKategoriLembaga}`}
      />
    </div>
  );
};
