/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from 'react';
import {
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  Tooltip as RechartsTooltip,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid
} from 'recharts';
import {
  ArrowLeft,
  BarChart3,
  ChevronRight,
  Download,
  FileText,
  Moon,
  Package,
  Plus,
  RotateCcw,
  Sun,
  Trophy
} from 'lucide-react';
import {
  BantuanItem,
  KategoriSumberBantuan,
  UserAccount
} from '../../types';
import { WILAYAH_KERJA_KPW_JATIM } from '../../data/initialData';
import { calculateBudgetSummary, isBantuanTerealisasi } from '../../utils/realisasiHelper';
import {
  BarangRankingSortBy,
  computeRankingBarangBantuan,
  RankingBarangBantuanModal
} from './RankingBarangBantuanModal';

interface VisualInfografisEpmlPageProps {
  currentUser: UserAccount | null;
  bantuanList: BantuanItem[];
  darkMode: boolean;
  onToggleDarkMode: () => void;
  onOpenPencatatanFullPage?: () => void;
  onOpenCreateBantuan?: () => void;
  onOpenExportReport?: () => void;
  onBackToDashboard: () => void;
}

const KATEGORI_LEMBAGA_OPTIONS = [
  'Sekolah / Pesantren',
  'UMKM / Koperasi',
  'Kelompok Tani / Nelayan',
  'Komunitas Lingkungan',
  'Yayasan Sosial',
  'Lembaga Keagamaan',
  'Lainnya'
];

const PILAR_COLORS: Record<string, string> = {
  Edukasi: '#1E3A8A',
  'Pemberdayaan Masyarakat': '#047857',
  Lingkungan: '#0D9488'
};

const formatCompactRupiah = (amount: number): string => {
  if (amount >= 1_000_000_000) {
    return `Rp ${(amount / 1_000_000_000).toFixed(2)} M`;
  }
  if (amount >= 1_000_000) {
    return `Rp ${(amount / 1_000_000).toFixed(1)} Jt`;
  }
  return `Rp ${amount.toLocaleString('id-ID')}`;
};

export const VisualInfografisEpmlPage: React.FC<VisualInfografisEpmlPageProps> = ({
  currentUser,
  bantuanList,
  darkMode,
  onToggleDarkMode,
  onOpenPencatatanFullPage,
  onOpenCreateBantuan,
  onOpenExportReport,
  onBackToDashboard
}) => {
  const isReadOnlyRole = !currentUser || currentUser.role === 'Viewer' || currentUser.role === 'Auditor';

  // Interactive filter state for Visual Infografis EPML
  const [filterTahun, setFilterTahun] = useState<string>('ALL');
  const [filterKabupaten, setFilterKabupaten] = useState<string>('');
  const [filterKategoriLembaga, setFilterKategoriLembaga] = useState<string>('ALL');
  const [filterKategori, setFilterKategori] = useState<string>('ALL');
  const [filterKategoriInisiatif, setFilterKategoriInisiatif] = useState<string>('ALL');
  const [filterStatusAsesmen, setFilterStatusAsesmen] = useState<string>('ALL');
  const [barangSortBy, setBarangSortBy] = useState<BarangRankingSortBy>('qty');
  const [isBarangRankingModalOpen, setIsBarangRankingModalOpen] = useState<boolean>(false);

  const availableYears = useMemo(() => {
    const years = Array.from(new Set(bantuanList.map(b => b.tahun))).sort((a, b) => b - a);
    return years.length > 0 ? years : [new Date().getFullYear()];
  }, [bantuanList]);

  const hasActiveFilters =
    filterTahun !== 'ALL' ||
    filterKabupaten !== '' ||
    filterKategoriLembaga !== 'ALL' ||
    filterKategori !== 'ALL' ||
    filterKategoriInisiatif !== 'ALL' ||
    filterStatusAsesmen !== 'ALL';

  const handleResetFilters = () => {
    setFilterTahun('ALL');
    setFilterKabupaten('');
    setFilterKategoriLembaga('ALL');
    setFilterKategori('ALL');
    setFilterKategoriInisiatif('ALL');
    setFilterStatusAsesmen('ALL');
  };

  const filteredList = useMemo(() => {
    return bantuanList.filter(b => {
      const katInisiatif: KategoriSumberBantuan =
        b.kategoriInisiatif === 'Eksternal' ? 'Eksternal' : 'BI Driven';

      const matchTahun = filterTahun === 'ALL' || String(b.tahun) === filterTahun;
      const matchKab = !filterKabupaten || b.kabupatenKota === filterKabupaten;
      const matchLembaga = filterKategoriLembaga === 'ALL' || b.kategoriLembaga === filterKategoriLembaga;
      const matchPilar = filterKategori === 'ALL' || b.kategoriBantuan === filterKategori;
      const matchInisiatif = filterKategoriInisiatif === 'ALL' || katInisiatif === filterKategoriInisiatif;
      const matchStatus = filterStatusAsesmen === 'ALL' || (b.statusAsesmen || 'Asesmen') === filterStatusAsesmen;

      return matchTahun && matchKab && matchLembaga && matchPilar && matchInisiatif && matchStatus;
    });
  }, [
    bantuanList,
    filterTahun,
    filterKabupaten,
    filterKategoriLembaga,
    filterKategori,
    filterKategoriInisiatif,
    filterStatusAsesmen
  ]);

  const budgetSummary = useMemo(() => calculateBudgetSummary(filteredList), [filteredList]);
  const barangRanking = useMemo(
    () => computeRankingBarangBantuan(filteredList, barangSortBy),
    [filteredList, barangSortBy]
  );

  const infographicData = useMemo(() => {
    const uniqueWilayah = new Set(filteredList.map(b => b.kabupatenKota)).size;
    const totalQty = filteredList.reduce(
      (acc, b) => acc + (b.statusAsesmen === 'Ditolak' ? 0 : b.qty || 0),
      0
    );

    const statusCounts = {
      Disetujui: 0,
      Asesmen: 0,
      'Menunggu Tindak Lanjut': 0,
      Ditolak: 0
    };

    let biDrivenCount = 0;
    let eksternalCount = 0;
    let biDrivenPrognosa = 0;
    let biDrivenRealisasi = 0;
    let eksternalPrognosa = 0;
    let eksternalRealisasi = 0;

    const pilarMap: Record<string, { name: string; count: number; nominal: number }> = {
      Edukasi: { name: 'Edukasi', count: 0, nominal: 0 },
      'Pemberdayaan Masyarakat': { name: 'Pemberdayaan Masyarakat', count: 0, nominal: 0 },
      Lingkungan: { name: 'Lingkungan', count: 0, nominal: 0 }
    };

    const wilayahMap = new Map<string, { name: string; count: number; nominal: number }>();
    const lembagaMap = new Map<string, { name: string; count: number; nominal: number }>();

    filteredList.forEach(item => {
      const st = item.statusAsesmen || 'Asesmen';
      if (st in statusCounts) {
        statusCounts[st as keyof typeof statusCounts] += 1;
      }

      const nominal = st === 'Ditolak' ? 0 : item.nominalBantuan || 0;
      const isRealisasi = isBantuanTerealisasi(item);

      if (item.kategoriInisiatif === 'Eksternal') {
        eksternalCount += 1;
        eksternalPrognosa += nominal;
        if (isRealisasi) eksternalRealisasi += nominal;
      } else {
        biDrivenCount += 1;
        biDrivenPrognosa += nominal;
        if (isRealisasi) biDrivenRealisasi += nominal;
      }

      if (pilarMap[item.kategoriBantuan]) {
        pilarMap[item.kategoriBantuan].count += 1;
        pilarMap[item.kategoriBantuan].nominal += nominal;
      }

      const shortWil = item.kabupatenKota.replace('Kabupaten ', 'Kab. ');
      const existingWil = wilayahMap.get(shortWil) || { name: shortWil, count: 0, nominal: 0 };
      existingWil.count += 1;
      existingWil.nominal += nominal;
      wilayahMap.set(shortWil, existingWil);

      const katLembaga = item.kategoriLembaga || 'Lainnya';
      const existingLembaga = lembagaMap.get(katLembaga) || { name: katLembaga, count: 0, nominal: 0 };
      existingLembaga.count += 1;
      existingLembaga.nominal += nominal;
      lembagaMap.set(katLembaga, existingLembaga);
    });

    const pilarChart = Object.values(pilarMap);
    const totalPilarNominal = pilarChart.reduce((s, p) => s + p.nominal, 0);

    const statusChart = [
      { name: 'Disetujui', jumlah: statusCounts.Disetujui, fill: '#059669' },
      { name: 'Asesmen', jumlah: statusCounts.Asesmen, fill: '#1E3A8A' },
      { name: 'Menunggu', jumlah: statusCounts['Menunggu Tindak Lanjut'], fill: '#D97706' },
      { name: 'Ditolak', jumlah: statusCounts.Ditolak, fill: '#DC2626' }
    ];

    const topWilayah = Array.from(wilayahMap.values())
      .sort((a, b) => b.nominal - a.nominal || b.count - a.count)
      .slice(0, 8);
    const maxWilayahNominal = Math.max(1, ...topWilayah.map(w => w.nominal));

    const lembagaBreakdown = Array.from(lembagaMap.values()).sort(
      (a, b) => b.count - a.count || b.nominal - a.nominal
    );
    const maxLembagaCount = Math.max(1, ...lembagaBreakdown.map(l => l.count));

    return {
      uniqueWilayah,
      totalQty,
      statusCounts,
      biDrivenCount,
      eksternalCount,
      biDrivenPrognosa,
      biDrivenRealisasi,
      eksternalPrognosa,
      eksternalRealisasi,
      pilarChart,
      totalPilarNominal,
      statusChart,
      topWilayah,
      maxWilayahNominal,
      lembagaBreakdown,
      maxLembagaCount
    };
  }, [filteredList]);

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col">
      {/* Clean Single-Row Top Workspace Header */}
      <header className="sticky top-0 z-30 bg-white/95 dark:bg-slate-900/95 backdrop-blur-sm border-b border-slate-200 dark:border-slate-800">
        <div className="w-full px-4 sm:px-6 lg:px-8 xl:px-10 2xl:px-12 h-16 flex items-center justify-between gap-3">
          {/* Left: Back + Brand & Page Title */}
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={onBackToDashboard}
              className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>{currentUser ? 'Kembali ke Dashboard' : 'Kembali ke Beranda'}</span>
            </button>

            <div className="h-5 w-px bg-slate-200 dark:bg-slate-700 hidden sm:block shrink-0" />

            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-full overflow-hidden bg-white border border-slate-200 dark:border-slate-700 shrink-0 hidden sm:flex items-center justify-center">
                <img
                  src="/assets/aistudio/Logo_BI_Bulat_27bc9deb.png"
                  alt="Logo Bank Indonesia"
                  className="w-full h-full object-cover scale-[1.22]"
                />
              </div>
              <div className="min-w-0">
                <h1 className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100 truncate">
                  Visual Infografis EPML
                </h1>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate hidden lg:block">
                  Kantor Perwakilan Bank Indonesia Provinsi Jawa Timur
                  {currentUser ? ` · ${currentUser.namaLengkap}` : ''}
                </p>
              </div>
            </div>
          </div>

          {/* Center: Workspace Page Switcher */}
          {currentUser && onOpenPencatatanFullPage && (
            <nav
              aria-label="Navigasi Halaman Mode Full Page"
              className="hidden md:flex items-center p-1 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shrink-0"
            >
              <button
                type="button"
                onClick={onOpenPencatatanFullPage}
                className="h-7 px-3 rounded-md text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>Pencatatan &amp; Rekapitulasi</span>
              </button>
              <button
                type="button"
                aria-current="page"
                className="h-7 px-3 rounded-md bg-white dark:bg-slate-900 text-blue-900 dark:text-blue-300 shadow-2xs text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <BarChart3 className="w-3.5 h-3.5" />
                <span>Visual Infografis EPML</span>
              </button>
            </nav>
          )}

          {/* Right: Export, Theme & Quick Action */}
          <div className="flex items-center gap-2 shrink-0">
            {currentUser && onOpenPencatatanFullPage && (
              <button
                type="button"
                onClick={onOpenPencatatanFullPage}
                className="md:hidden h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
              >
                <FileText className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Pencatatan</span>
              </button>
            )}

            {currentUser && onOpenExportReport && (
              <button
                type="button"
                onClick={onOpenExportReport}
                className="h-9 px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                <span className="hidden sm:inline">Ekspor PDF / Excel</span>
              </button>
            )}

            <button
              type="button"
              onClick={onToggleDarkMode}
              title={darkMode ? 'Beralih ke Mode Terang' : 'Beralih ke Mode Gelap'}
              className="h-9 w-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 flex items-center justify-center transition-colors cursor-pointer shrink-0"
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            {!isReadOnlyRole && onOpenCreateBantuan && (
              <button
                type="button"
                onClick={onOpenCreateBantuan}
                className="h-9 px-4 rounded-lg bg-blue-900 hover:bg-blue-800 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Tambah Penerima</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 w-full px-4 sm:px-6 lg:px-8 xl:px-10 2xl:px-12 py-5 space-y-5">
        {/* Interactive Filter Strip */}
        <section className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-xs font-bold text-slate-900 dark:text-slate-100">
                Filter Data Infografis Real-Time
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Menampilkan statistik dari <strong className="text-slate-800 dark:text-slate-200 tabular-nums">{filteredList.length}</strong> dari{' '}
                <span className="tabular-nums">{bantuanList.length}</span> total data penerima bantuan EPML
              </p>
            </div>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="h-8 px-3 rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 hover:bg-amber-100 text-amber-800 dark:text-amber-300 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset Filter</span>
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
            <select
              value={filterTahun}
              onChange={e => setFilterTahun(e.target.value)}
              title="Filter Tahun Penyaluran"
              className={`w-full h-9 px-3 rounded-lg border transition-colors cursor-pointer text-xs font-medium ${
                filterTahun !== 'ALL'
                  ? 'border-blue-600 bg-blue-50 text-blue-900 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-700 font-bold'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200'
              }`}
            >
              <option value="ALL">Semua Tahun Penyaluran</option>
              {availableYears.map(yr => (
                <option key={yr} value={String(yr)}>
                  Tahun {yr}
                </option>
              ))}
            </select>

            <select
              value={filterKabupaten}
              onChange={e => setFilterKabupaten(e.target.value)}
              title="Filter Lokasi Wilayah Kabupaten/Kota"
              className={`w-full h-9 px-3 rounded-lg border transition-colors cursor-pointer text-xs font-medium ${
                filterKabupaten
                  ? 'border-blue-600 bg-blue-50 text-blue-900 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-700 font-bold'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200'
              }`}
            >
              <option value="">Semua Lokasi (13 Kab/Kota)</option>
              <optgroup label="13 Wilayah Kerja KPw BI Prov. Jatim">
                {WILAYAH_KERJA_KPW_JATIM.map(w => (
                  <option key={w} value={w}>
                    {w.replace('Kabupaten ', 'Kab. ')}
                  </option>
                ))}
              </optgroup>
            </select>

            <select
              value={filterKategoriLembaga}
              onChange={e => setFilterKategoriLembaga(e.target.value)}
              title="Filter Kategori Lembaga Penerima"
              className={`w-full h-9 px-3 rounded-lg border transition-colors cursor-pointer text-xs font-medium ${
                filterKategoriLembaga !== 'ALL'
                  ? 'border-blue-600 bg-blue-50 text-blue-900 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-700 font-bold'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200'
              }`}
            >
              <option value="ALL">Semua Kategori Lembaga</option>
              {KATEGORI_LEMBAGA_OPTIONS.map(kat => (
                <option key={kat} value={kat}>
                  {kat}
                </option>
              ))}
            </select>

            <select
              value={filterKategori}
              onChange={e => setFilterKategori(e.target.value)}
              title="Filter Pilar Program EPML"
              className={`w-full h-9 px-3 rounded-lg border transition-colors cursor-pointer text-xs font-medium ${
                filterKategori !== 'ALL'
                  ? 'border-blue-600 bg-blue-50 text-blue-900 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-700 font-bold'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200'
              }`}
            >
              <option value="ALL">Semua Pilar EPML</option>
              <option value="Edukasi">Edukasi</option>
              <option value="Pemberdayaan Masyarakat">Pemberdayaan Masyarakat</option>
              <option value="Lingkungan">Lingkungan</option>
            </select>

            <select
              value={filterKategoriInisiatif}
              onChange={e => setFilterKategoriInisiatif(e.target.value)}
              title="Filter Kategori Bantuan (BI Driven / Eksternal)"
              className={`w-full h-9 px-3 rounded-lg border transition-colors cursor-pointer text-xs font-medium ${
                filterKategoriInisiatif !== 'ALL'
                  ? 'border-blue-600 bg-blue-50 text-blue-900 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-700 font-bold'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200'
              }`}
            >
              <option value="ALL">Semua Kategori Bantuan</option>
              <option value="BI Driven">BI Driven</option>
              <option value="Eksternal">Eksternal</option>
            </select>

            <select
              value={filterStatusAsesmen}
              onChange={e => setFilterStatusAsesmen(e.target.value)}
              title="Filter Status Asesmen"
              className={`w-full h-9 px-3 rounded-lg border transition-colors cursor-pointer text-xs font-medium ${
                filterStatusAsesmen !== 'ALL'
                  ? 'border-blue-600 bg-blue-50 text-blue-900 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-700 font-bold'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200'
              }`}
            >
              <option value="ALL">Semua Status Asesmen</option>
              <option value="Asesmen">Asesmen</option>
              <option value="Menunggu Tindak Lanjut">Menunggu Tindak Lanjut</option>
              <option value="Disetujui">Diterima / Disetujui</option>
              <option value="Ditolak">Ditolak</option>
            </select>
          </div>
        </section>

        {/* PRIMARY INFOGRAPHICS SECTION */}
        <section aria-label="Visual Infografis EPML" className="space-y-4">
          {/* KPI Summary Row (4 Flat Single-Elevation Metrics) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 flex flex-col justify-between">
              <div>
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  Total Lembaga Penerima &amp; Unit
                </p>
                <p className="text-2xl font-bold text-slate-900 dark:text-slate-100 mt-1 tabular-nums">
                  {filteredList.length} <span className="text-sm font-semibold text-slate-500">Entri</span>
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1.5 tabular-nums">
                  {infographicData.uniqueWilayah} Kab/Kota &middot; {barangRanking.totalUnit.toLocaleString('id-ID')} Unit ({barangRanking.totalUniqueJenis} jenis)
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsBarangRankingModalOpen(true)}
                className="mt-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-[11px] font-bold text-blue-900 dark:text-blue-400 hover:underline inline-flex items-center justify-between w-full cursor-pointer"
              >
                <span>Cek Detail &amp; Ranking Barang</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Total Prognosa (Biaya Awal)
              </p>
              <p className="text-2xl font-bold text-amber-700 dark:text-amber-400 mt-1 tabular-nums">
                {formatCompactRupiah(budgetSummary.totalPrognosa)}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1.5 tabular-nums">
                Rp {budgetSummary.totalPrognosa.toLocaleString('id-ID')} &middot; {budgetSummary.jumlahPrognosa} usulan aktif
              </p>
            </div>

            <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Total Realisasi Penyaluran
              </p>
              <p className="text-2xl font-bold text-emerald-700 dark:text-emerald-400 mt-1 tabular-nums">
                {formatCompactRupiah(budgetSummary.totalRealisasi)}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1.5 tabular-nums">
                {budgetSummary.persentaseRealisasiTerhadapPrognosa}% dari prognosa &middot; {budgetSummary.jumlahTerealisasi} terealisasi
              </p>
            </div>

            <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Status Asesmen &amp; Sumber Inisiatif
              </p>
              <div className="flex items-baseline gap-3 mt-1 tabular-nums">
                <span className="text-2xl font-bold text-blue-900 dark:text-blue-400">
                  {infographicData.statusCounts.Disetujui}
                </span>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  Disetujui &middot; {infographicData.statusCounts.Asesmen} Asesmen &middot; {infographicData.statusCounts['Menunggu Tindak Lanjut']} Menunggu &middot; {infographicData.statusCounts.Ditolak} Ditolak
                </span>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1.5 tabular-nums">
                BI Driven: <strong className="text-slate-700 dark:text-slate-200">{infographicData.biDrivenCount}</strong> &middot; Eksternal:{' '}
                <strong className="text-slate-700 dark:text-slate-200">{infographicData.eksternalCount}</strong>
              </p>
            </div>
          </div>

          {/* Visual Charts Row (3 Balanced Panels) */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {/* Panel 1: Distribusi per Pilar EPML */}
            <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-5 flex flex-col justify-between">
              <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
                <div>
                  <h2 className="text-xs font-bold text-slate-900 dark:text-slate-100">
                    Komposisi Pilar EPML
                  </h2>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Proporsi nominal &amp; jumlah penerima per pilar
                  </p>
                </div>
                <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                  {filteredList.length} entri
                </span>
              </div>

              <div className="grid grid-cols-12 gap-3 items-center pt-4">
                <div className="col-span-5 h-44">
                  {infographicData.totalPilarNominal > 0 || filteredList.length > 0 ? (
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={infographicData.pilarChart.map(p => ({
                            ...p,
                            chartVal: infographicData.totalPilarNominal > 0 ? p.nominal : p.count
                          }))}
                          dataKey="chartVal"
                          nameKey="name"
                          cx="50%"
                          cy="50%"
                          innerRadius={38}
                          outerRadius={60}
                          paddingAngle={2}
                        >
                          {infographicData.pilarChart.map(entry => (
                            <Cell key={entry.name} fill={PILAR_COLORS[entry.name] || '#1E3A8A'} />
                          ))}
                        </Pie>
                        <RechartsTooltip
                          formatter={(val: unknown, _name: unknown, props: any) => {
                            const p = props?.payload;
                            if (!p) return String(val);
                            return [`Rp ${Number(p.nominal || 0).toLocaleString('id-ID')} (${p.count} entri)`, p.name];
                          }}
                          contentStyle={{
                            fontSize: '11px',
                            borderRadius: '8px',
                            border: '1px solid #cbd5e1'
                          }}
                        />
                      </PieChart>
                    </ResponsiveContainer>
                  ) : (
                    <div className="h-full flex items-center justify-center text-[11px] text-slate-400">
                      Belum ada data
                    </div>
                  )}
                </div>

                <div className="col-span-7 space-y-3">
                  {infographicData.pilarChart.map(pilar => {
                    const pct =
                      infographicData.totalPilarNominal > 0
                        ? Math.round((pilar.nominal / infographicData.totalPilarNominal) * 100)
                        : filteredList.length > 0
                        ? Math.round((pilar.count / filteredList.length) * 100)
                        : 0;
                    return (
                      <div key={pilar.name} className="space-y-1">
                        <div className="flex items-center justify-between text-[11px] gap-2">
                          <span className="font-semibold text-slate-800 dark:text-slate-200 truncate">
                            {pilar.name}
                          </span>
                          <span className="font-mono text-slate-500 dark:text-slate-400 shrink-0 tabular-nums">
                            {pilar.count} &middot; {pct}%
                          </span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                          <div
                            className="h-full rounded-full"
                            style={{
                              width: `${pct}%`,
                              backgroundColor: PILAR_COLORS[pilar.name] || '#1E3A8A'
                            }}
                          />
                        </div>
                        <div className="text-[10px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                          Rp {pilar.nominal.toLocaleString('id-ID')}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Panel 2: Status Asesmen Bar Chart */}
            <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-5 flex flex-col justify-between">
              <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
                <div>
                  <h2 className="text-xs font-bold text-slate-900 dark:text-slate-100">
                    Distribusi Status Asesmen
                  </h2>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Tahap persetujuan usulan penerima bantuan
                  </p>
                </div>
                <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                  4 kategori
                </span>
              </div>

              <div className="h-48 pt-4">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={infographicData.statusChart} margin={{ top: 8, right: 8, left: -22, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke={darkMode ? '#1e293b' : '#e2e8f0'} vertical={false} />
                    <XAxis
                      dataKey="name"
                      tick={{ fontSize: 10, fill: darkMode ? '#94a3b8' : '#475569' }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      allowDecimals={false}
                      tick={{ fontSize: 10, fill: darkMode ? '#94a3b8' : '#475569' }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <RechartsTooltip
                      formatter={(val: unknown) => [`${val} penerima`, 'Jumlah']}
                      contentStyle={{
                        fontSize: '11px',
                        borderRadius: '8px',
                        border: '1px solid #cbd5e1'
                      }}
                    />
                    <Bar dataKey="jumlah" radius={[5, 5, 0, 0]} maxBarSize={42}>
                      {infographicData.statusChart.map(item => (
                        <Cell key={item.name} fill={item.fill} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* Panel 3: Sebaran Wilayah Kerja Teratas */}
            <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-5 flex flex-col justify-between">
              <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
                <div>
                  <h2 className="text-xs font-bold text-slate-900 dark:text-slate-100">
                    Sebaran Wilayah Kerja Teratas
                  </h2>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Akumulasi nominal &amp; penerima per Kab/Kota
                  </p>
                </div>
                <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                  {infographicData.uniqueWilayah} wilayah
                </span>
              </div>

              <div className="pt-4 space-y-2.5 flex-1 flex flex-col justify-center">
                {infographicData.topWilayah.length > 0 ? (
                  infographicData.topWilayah.map(wil => {
                    const widthPct = Math.max(
                      6,
                      Math.round((wil.nominal / infographicData.maxWilayahNominal) * 100)
                    );
                    return (
                      <div key={wil.name} className="space-y-1">
                        <div className="flex items-center justify-between text-[11px] gap-2">
                          <span className="font-semibold text-slate-800 dark:text-slate-200 truncate">
                            {wil.name}
                          </span>
                          <span className="font-mono text-slate-600 dark:text-slate-300 shrink-0 tabular-nums">
                            {wil.count} entri &middot; {formatCompactRupiah(wil.nominal)}
                          </span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-blue-900 dark:bg-blue-500"
                            style={{ width: `${widthPct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })
                ) : (
                  <p className="text-xs text-slate-400 text-center py-6">
                    Belum ada sebaran wilayah untuk filter saat ini.
                  </p>
                )}
              </div>
            </div>
          </div>

          {/* Ranking & Bauran Bantuan Barang Paling Banyak Disalurkan */}
          <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-start gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 text-blue-900 dark:text-blue-300 flex items-center justify-center shrink-0 mt-0.5">
                  <Package className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-slate-100">
                    Ranking &amp; Bauran Bantuan Barang Paling Banyak Disalurkan
                  </h2>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                    Total <strong>{barangRanking.totalUnit.toLocaleString('id-ID')} unit fisik</strong> dari{' '}
                    <strong>{barangRanking.totalUniqueJenis} jenis barang</strong> &mdash; pemetaan kebutuhan bauran bantuan EPML
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <div className="flex items-center p-1 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                  <button
                    type="button"
                    onClick={() => setBarangSortBy('qty')}
                    className={`h-7 px-2.5 rounded-md text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      barangSortBy === 'qty'
                        ? 'bg-white dark:bg-slate-900 text-blue-900 dark:text-blue-300 shadow-2xs font-bold'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
                    }`}
                  >
                    Unit Terbanyak
                  </button>
                  <button
                    type="button"
                    onClick={() => setBarangSortBy('penerima')}
                    className={`h-7 px-2.5 rounded-md text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      barangSortBy === 'penerima'
                        ? 'bg-white dark:bg-slate-900 text-blue-900 dark:text-blue-300 shadow-2xs font-bold'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
                    }`}
                  >
                    Penerima Terbanyak
                  </button>
                  <button
                    type="button"
                    onClick={() => setBarangSortBy('nominal')}
                    className={`h-7 px-2.5 rounded-md text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      barangSortBy === 'nominal'
                        ? 'bg-white dark:bg-slate-900 text-blue-900 dark:text-blue-300 shadow-2xs font-bold'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
                    }`}
                  >
                    Nominal Terbesar
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setIsBarangRankingModalOpen(true)}
                  className="h-9 px-3 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/50 hover:bg-blue-100 dark:hover:bg-blue-900/60 text-blue-900 dark:text-blue-300 text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Trophy className="w-3.5 h-3.5 text-amber-600" />
                  <span>Cek Detail Lengkap</span>
                </button>
              </div>
            </div>

            {barangRanking.items.length > 0 ? (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
                {/* Left: Horizontal Ranking Bar Chart (Top 8) */}
                <div className="lg:col-span-7 flex flex-col justify-between">
                  <div className="h-64 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={barangRanking.items.slice(0, 8).map(it => ({
                          ...it,
                          shortName:
                            it.namaBarang.length > 26
                              ? `${it.namaBarang.slice(0, 26)}...`
                              : it.namaBarang,
                          metricVal:
                            barangSortBy === 'penerima'
                              ? it.jumlahPenerima
                              : barangSortBy === 'nominal'
                              ? it.totalNominal
                              : it.totalQty
                        }))}
                        layout="vertical"
                        margin={{ top: 4, right: 20, left: 10, bottom: 4 }}
                      >
                        <CartesianGrid
                          strokeDasharray="3 3"
                          stroke={darkMode ? '#1e293b' : '#e2e8f0'}
                          horizontal={false}
                        />
                        <XAxis
                          type="number"
                          allowDecimals={false}
                          tick={{ fontSize: 10, fill: darkMode ? '#94a3b8' : '#475569' }}
                          axisLine={false}
                          tickLine={false}
                          tickFormatter={val =>
                            barangSortBy === 'nominal'
                              ? formatCompactRupiah(Number(val))
                              : String(val)
                          }
                        />
                        <YAxis
                          type="category"
                          dataKey="shortName"
                          width={145}
                          tick={{ fontSize: 11, fill: darkMode ? '#e2e8f0' : '#1e293b', fontWeight: 600 }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <RechartsTooltip
                          formatter={(_val: unknown, _name: unknown, props: any) => {
                            const p = props?.payload;
                            if (!p) return ['', ''];
                            return [
                              `${Number(p.totalQty).toLocaleString('id-ID')} ${p.satuan} (${p.persentaseUnit}% bauran) · ${p.jumlahPenerima} penerima · Rp ${Number(p.totalNominal).toLocaleString('id-ID')}`,
                              p.namaBarang
                            ];
                          }}
                          contentStyle={{
                            fontSize: '11px',
                            borderRadius: '8px',
                            border: '1px solid #cbd5e1'
                          }}
                        />
                        <Bar dataKey="metricVal" radius={[0, 6, 6, 0]} maxBarSize={24}>
                          {barangRanking.items.slice(0, 8).map((entry, i) => (
                            <Cell
                              key={entry.key}
                              fill={i === 0 ? '#1E3A8A' : i === 1 ? '#047857' : i === 2 ? '#0D9488' : '#3B82F6'}
                            />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                {/* Right: Ranked Goods Mix List (Top 6) */}
                <div className="lg:col-span-5 space-y-2.5 flex flex-col justify-center">
                  {barangRanking.items.slice(0, 6).map((it, idx) => {
                    const topMetric = Math.max(
                      1,
                      barangSortBy === 'penerima'
                        ? barangRanking.items[0].jumlahPenerima
                        : barangSortBy === 'nominal'
                        ? barangRanking.items[0].totalNominal
                        : barangRanking.items[0].totalQty
                    );
                    const curMetric =
                      barangSortBy === 'penerima'
                        ? it.jumlahPenerima
                        : barangSortBy === 'nominal'
                        ? it.totalNominal
                        : it.totalQty;
                    const barPct = Math.max(6, Math.round((curMetric / topMetric) * 100));

                    return (
                      <button
                        key={it.key}
                        type="button"
                        onClick={() => setIsBarangRankingModalOpen(true)}
                        className="w-full text-left p-2.5 rounded-lg border border-slate-100 dark:border-slate-800 hover:border-blue-300 dark:hover:border-blue-700 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors cursor-pointer space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className={`w-5 h-5 rounded text-[10px] font-bold flex items-center justify-center shrink-0 tabular-nums ${
                                idx === 0
                                  ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                              }`}
                            >
                              #{idx + 1}
                            </span>
                            <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                              {it.namaBarang}
                            </span>
                          </div>
                          <span className="font-mono text-[11px] font-bold text-blue-900 dark:text-blue-300 shrink-0 tabular-nums">
                            {it.totalQty.toLocaleString('id-ID')} {it.satuan} &middot; {it.persentaseUnit}%
                          </span>
                        </div>

                        <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                          <div
                            className="h-full rounded-full"
                            style={{
                              width: `${barPct}%`,
                              backgroundColor:
                                idx === 0 ? '#1E3A8A' : idx === 1 ? '#047857' : idx === 2 ? '#0D9488' : '#3B82F6'
                            }}
                          />
                        </div>

                        <div className="flex items-center justify-between text-[10.5px] text-slate-500 dark:text-slate-400 tabular-nums">
                          <span className="truncate">
                            {it.spesifikasiList[0] ? `Spek: ${it.spesifikasiList[0]}` : it.pilarList.join(', ')}
                          </span>
                          <span className="shrink-0 ml-2">
                            {it.jumlahPenerima} penerima &middot; {formatCompactRupiah(it.totalNominal)}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              <p className="text-xs text-slate-400 text-center py-8">
                Belum ada data rincian barang bantuan untuk filter saat ini.
              </p>
            )}
          </div>

          {/* Secondary Breakdown Row: Kategori Lembaga & Sumber Inisiatif */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-5">
              <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
                <div>
                  <h2 className="text-xs font-bold text-slate-900 dark:text-slate-100">
                    Distribusi Kategori Lembaga Penerima
                  </h2>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Sebaran penerima bantuan berdasarkan klasifikasi lembaga
                  </p>
                </div>
                <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                  {infographicData.lembagaBreakdown.length} kategori
                </span>
              </div>

              <div className="pt-4 space-y-2.5">
                {infographicData.lembagaBreakdown.length > 0 ? (
                  infographicData.lembagaBreakdown.map(lem => {
                    const widthPct = Math.max(
                      6,
                      Math.round((lem.count / infographicData.maxLembagaCount) * 100)
                    );
                    return (
                      <div key={lem.name} className="space-y-1">
                        <div className="flex items-center justify-between text-[11px] gap-2">
                          <span className="font-semibold text-slate-800 dark:text-slate-200 truncate">
                            {lem.name}
                          </span>
                          <span className="font-mono text-slate-600 dark:text-slate-300 shrink-0 tabular-nums">
                            {lem.count} entri &middot; {formatCompactRupiah(lem.nominal)}
                          </span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-teal-700 dark:bg-teal-500"
                            style={{ width: `${widthPct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })
                ) : (
                  <p className="text-xs text-slate-400 text-center py-6">
                    Belum ada data kategori lembaga untuk filter saat ini.
                  </p>
                )}
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-5 flex flex-col justify-between">
              <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
                <div>
                  <h2 className="text-xs font-bold text-slate-900 dark:text-slate-100">
                    Komparasi Sumber Inisiatif (BI Driven vs Eksternal)
                  </h2>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Ringkasan jumlah entri, prognosa, dan realisasi berdasarkan sumber inisiatif
                  </p>
                </div>
                <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                  {filteredList.length} entri
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 pt-4 flex-1 items-stretch">
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-4 flex flex-col justify-between">
                  <div>
                    <p className="text-xs font-bold text-blue-900 dark:text-blue-300">BI Driven</p>
                    <p className="text-2xl font-bold text-slate-900 dark:text-slate-100 mt-1 tabular-nums">
                      {infographicData.biDrivenCount}{' '}
                      <span className="text-xs font-medium text-slate-500">entri</span>
                    </p>
                  </div>
                  <div className="mt-3 pt-3 border-t border-slate-200/80 dark:border-slate-700/70 space-y-1 text-[11px] tabular-nums">
                    <div className="flex justify-between">
                      <span className="text-slate-500 dark:text-slate-400">Prognosa</span>
                      <span className="font-semibold text-amber-700 dark:text-amber-400">
                        {formatCompactRupiah(infographicData.biDrivenPrognosa)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500 dark:text-slate-400">Realisasi</span>
                      <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                        {formatCompactRupiah(infographicData.biDrivenRealisasi)}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-4 flex flex-col justify-between">
                  <div>
                    <p className="text-xs font-bold text-teal-800 dark:text-teal-300">Eksternal</p>
                    <p className="text-2xl font-bold text-slate-900 dark:text-slate-100 mt-1 tabular-nums">
                      {infographicData.eksternalCount}{' '}
                      <span className="text-xs font-medium text-slate-500">entri</span>
                    </p>
                  </div>
                  <div className="mt-3 pt-3 border-t border-slate-200/80 dark:border-slate-700/70 space-y-1 text-[11px] tabular-nums">
                    <div className="flex justify-between">
                      <span className="text-slate-500 dark:text-slate-400">Prognosa</span>
                      <span className="font-semibold text-amber-700 dark:text-amber-400">
                        {formatCompactRupiah(infographicData.eksternalPrognosa)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500 dark:text-slate-400">Realisasi</span>
                      <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                        {formatCompactRupiah(infographicData.eksternalRealisasi)}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* Detail & Ranking Unit Barang Modal */}
      <RankingBarangBantuanModal
        isOpen={isBarangRankingModalOpen}
        onClose={() => setIsBarangRankingModalOpen(false)}
        bantuanList={filteredList}
        subtitle={
          hasActiveFilters
            ? `Rekapitulasi & ranking barang berdasarkan filter aktif (${filteredList.length} penerima)`
            : 'Rekapitulasi seluruh unit barang bantuan, jumlah masing-masing, serta ranking bauran bantuan paling banyak disalurkan'
        }
      />
    </div>
  );
};
