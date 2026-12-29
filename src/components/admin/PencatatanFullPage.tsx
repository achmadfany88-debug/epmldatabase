/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  BarChart3,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Download,
  Edit,
  Eye,
  FileText,
  Moon,
  Plus,
  RotateCcw,
  Search,
  Sun,
  Trash2,
  Upload,
  AlertTriangle
} from 'lucide-react';
import {
  BantuanItem,
  KategoriSumberBantuan,
  StatusAsesmen,
  UserAccount
} from '../../types';
import { WILAYAH_KERJA_KPW_JATIM } from '../../data/initialData';
import { StorageService } from '../../services/storageService';
import { bantuanRepository } from '../../services/repositories';
import { BulkImportBantuanModal } from './BulkImportBantuanModal';
import { RincianBarangCell, RincianBarangDetailModal } from './RincianBarangCell';

interface PencatatanFullPageProps {
  currentUser: UserAccount;
  bantuanList: BantuanItem[];
  darkMode: boolean;
  onToggleDarkMode: () => void;
  onUpdateBantuanList: (newList: BantuanItem[]) => void;
  onRefreshData: () => void;
  onHydrateFromSupabase?: () => Promise<void>;
  onOpenCreateBantuan: () => void;
  onOpenEditBantuan: (item: BantuanItem) => void;
  onOpenDetailBantuan: (item: BantuanItem) => void;
  onOpenExportReport: () => void;
  onOpenVisualInfografis: () => void;
  onBackToDashboard: () => void;
  onShowToast?: (message: string, variant?: 'info' | 'error') => void;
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

const formatDateShort = (iso?: string): string => {
  if (!iso) return '-';
  const m = iso.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  return iso;
};

export const PencatatanFullPage: React.FC<PencatatanFullPageProps> = ({
  currentUser,
  bantuanList,
  darkMode,
  onToggleDarkMode,
  onUpdateBantuanList,
  onRefreshData,
  onHydrateFromSupabase,
  onOpenCreateBantuan,
  onOpenEditBantuan,
  onOpenDetailBantuan,
  onOpenExportReport,
  onOpenVisualInfografis,
  onBackToDashboard,
  onShowToast
}) => {
  const isReadOnlyRole = currentUser.role === 'Viewer' || currentUser.role === 'Auditor';

  // Filters & search state
  const [tableSearch, setTableSearch] = useState('');
  const [filterTahun, setFilterTahun] = useState<string>('ALL');
  const [filterKabupaten, setFilterKabupaten] = useState<string>('');
  const [filterKategoriLembaga, setFilterKategoriLembaga] = useState<string>('ALL');
  const [filterKategori, setFilterKategori] = useState<string>('ALL');
  const [filterKategoriInisiatif, setFilterKategoriInisiatif] = useState<string>('ALL');
  const [filterStatusAsesmen, setFilterStatusAsesmen] = useState<string>('ALL');

  // View controls
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [itemsPerPage, setItemsPerPage] = useState<number>(15);
  const [isBulkImportCsvOpen, setIsBulkImportCsvOpen] = useState<boolean>(false);
  const [bulkImportSuccessMessage, setBulkImportSuccessMessage] = useState<string>('');
  const [deleteTarget, setDeleteTarget] = useState<BantuanItem | null>(null);
  const [isDeleting, setIsDeleting] = useState<boolean>(false);
  const [selectedItemsDetail, setSelectedItemsDetail] = useState<BantuanItem | null>(null);
  const [acceptedPromptItem, setAcceptedPromptItem] = useState<BantuanItem | null>(null);

  const availableYears = useMemo(() => {
    const years = Array.from(new Set(bantuanList.map(b => b.tahun))).sort((a, b) => b - a);
    return years.length > 0 ? years : [new Date().getFullYear()];
  }, [bantuanList]);

  const hasActiveFilters =
    tableSearch.trim() !== '' ||
    filterTahun !== 'ALL' ||
    filterKabupaten !== '' ||
    filterKategoriLembaga !== 'ALL' ||
    filterKategori !== 'ALL' ||
    filterKategoriInisiatif !== 'ALL' ||
    filterStatusAsesmen !== 'ALL';

  const handleResetFilters = () => {
    setTableSearch('');
    setFilterTahun('ALL');
    setFilterKabupaten('');
    setFilterKategoriLembaga('ALL');
    setFilterKategori('ALL');
    setFilterKategoriInisiatif('ALL');
    setFilterStatusAsesmen('ALL');
  };

  // Filtered list driving BOTH infographics and table
  const filteredList = useMemo(() => {
    const q = tableSearch.trim().toLowerCase();
    const matched = bantuanList.filter(b => {
      const katInisiatif: KategoriSumberBantuan =
        b.kategoriInisiatif === 'Eksternal' ? 'Eksternal' : 'BI Driven';

      const matchSearch =
        !q ||
        b.id.toLowerCase().includes(q) ||
        b.namaPenerima.toLowerCase().includes(q) ||
        b.picAsesmen.toLowerCase().includes(q) ||
        b.kabupatenKota.toLowerCase().includes(q) ||
        b.kategoriBantuan.toLowerCase().includes(q) ||
        b.kategoriLembaga.toLowerCase().includes(q) ||
        b.detailBantuan.toLowerCase().includes(q) ||
        (b.vendorPenyedia || '').toLowerCase().includes(q) ||
        (b.alamat || '').toLowerCase().includes(q);

      const matchTahun = filterTahun === 'ALL' || String(b.tahun) === filterTahun;
      const matchKab = !filterKabupaten || b.kabupatenKota === filterKabupaten;
      const matchLembaga = filterKategoriLembaga === 'ALL' || b.kategoriLembaga === filterKategoriLembaga;
      const matchPilar = filterKategori === 'ALL' || b.kategoriBantuan === filterKategori;
      const matchInisiatif = filterKategoriInisiatif === 'ALL' || katInisiatif === filterKategoriInisiatif;
      const matchStatus = filterStatusAsesmen === 'ALL' || (b.statusAsesmen || 'Asesmen') === filterStatusAsesmen;

      return matchSearch && matchTahun && matchKab && matchLembaga && matchPilar && matchInisiatif && matchStatus;
    });
    return StorageService.sortBantuanByInputOrder(matched).reverse();
  }, [
    bantuanList,
    tableSearch,
    filterTahun,
    filterKabupaten,
    filterKategoriLembaga,
    filterKategori,
    filterKategoriInisiatif,
    filterStatusAsesmen
  ]);

  useEffect(() => {
    setCurrentPage(1);
  }, [
    tableSearch,
    filterTahun,
    filterKabupaten,
    filterKategoriLembaga,
    filterKategori,
    filterKategoriInisiatif,
    filterStatusAsesmen,
    itemsPerPage
  ]);

  // Pagination
  const effectivePerPage = itemsPerPage === 0 ? Math.max(1, filteredList.length) : itemsPerPage;
  const totalPages = Math.max(1, Math.ceil(filteredList.length / effectivePerPage));
  const validCurrentPage = Math.min(Math.max(1, currentPage), totalPages);
  const startIndex = (validCurrentPage - 1) * effectivePerPage;
  const paginatedList = useMemo(() => {
    return filteredList.slice(startIndex, startIndex + effectivePerPage);
  }, [filteredList, startIndex, effectivePerPage]);

  const handleQuickChangeKategoriInisiatif = (item: BantuanItem, newInisiatif: KategoriSumberBantuan) => {
    if (isReadOnlyRole) return;
    const updatedItem: BantuanItem = {
      ...item,
      kategoriInisiatif: newInisiatif
    };
    void bantuanRepository
      .save(updatedItem, currentUser.namaLengkap, currentUser.role, currentUser.allowedMenus)
      .then(async res => {
        if (!res.success && res.error) {
          onShowToast?.(`Tersimpan lokal, sinkronisasi Supabase tertunda: ${res.error}`, 'error');
        } else if (res.source === 'supabase' && onHydrateFromSupabase) {
          await onHydrateFromSupabase();
        }
      });
    onUpdateBantuanList(StorageService.getBantuanList());
    onRefreshData();
  };

  const handleQuickChangeStatusAsesmen = (item: BantuanItem, newStatus: StatusAsesmen) => {
    if (isReadOnlyRole) return;
    const prevStatus = item.statusAsesmen || 'Asesmen';
    if (prevStatus === newStatus) return;

    const updatedItem: BantuanItem = {
      ...item,
      statusAsesmen: newStatus,
      statusTahap:
        newStatus === 'Disetujui'
          ? item.statusTahap === 'Asesmen'
            ? 'Pengadaan'
            : item.statusTahap
          : newStatus === 'Ditolak'
          ? 'Asesmen'
          : item.statusTahap === 'Pengadaan'
          ? 'Asesmen'
          : item.statusTahap,
      statusPembayaranVendor:
        newStatus === 'Disetujui' ? item.statusPembayaranVendor || 'Belum Dibayar' : 'Belum Dibayar'
    };

    void bantuanRepository
      .save(updatedItem, currentUser.namaLengkap, currentUser.role, currentUser.allowedMenus)
      .then(async res => {
        if (!res.success && res.error) {
          onShowToast?.(`Tersimpan lokal, sinkronisasi Supabase tertunda: ${res.error}`, 'error');
        } else if (res.source === 'supabase' && onHydrateFromSupabase) {
          await onHydrateFromSupabase();
        }
      });

    onUpdateBantuanList(StorageService.getBantuanList());
    onRefreshData();

    if (newStatus === 'Disetujui' && prevStatus !== 'Disetujui') {
      setAcceptedPromptItem(updatedItem);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || isReadOnlyRole || isDeleting) return;
    setIsDeleting(true);
    const target = deleteTarget;
    try {
      const res = await bantuanRepository.softDelete(target.id, currentUser.namaLengkap);
      onUpdateBantuanList(StorageService.getBantuanList());
      onRefreshData();
      if (!res.success && res.error) {
        onShowToast?.(`Dihapus lokal, sinkronisasi Supabase gagal: ${res.error}`, 'error');
      } else {
        if (res.source === 'supabase' && onHydrateFromSupabase) {
          await onHydrateFromSupabase();
        }
        onShowToast?.(`Data "${target.namaPenerima}" berhasil dihapus.`, 'info');
      }
      setDeleteTarget(null);
    } finally {
      setIsDeleting(false);
    }
  };

  const handleBulkImportComplete = async (summaryMessage: string, hasSyncError?: boolean) => {
    onUpdateBantuanList(StorageService.getBantuanList());
    onRefreshData();
    if (onHydrateFromSupabase) {
      await onHydrateFromSupabase();
    }
    if (!hasSyncError) {
      setBulkImportSuccessMessage(summaryMessage);
    }
    onShowToast?.(summaryMessage, hasSyncError ? 'error' : 'info');
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col">
      {/* Clean Single-Row Top Workspace Header */}
      <header className="sticky top-0 z-30 bg-white/95 dark:bg-slate-900/95 backdrop-blur-sm border-b border-slate-200 dark:border-slate-800">
        <div className="w-full px-4 sm:px-6 lg:px-8 xl:px-10 2xl:px-12 h-16 flex items-center justify-between gap-4">
          {/* Left: Back + Brand & Workspace Title */}
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={onBackToDashboard}
              className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Kembali ke Dashboard</span>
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
                  Pencatatan &amp; Rekapitulasi Penerima EPML
                </h1>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate hidden md:block">
                  Mode Layar Penuh &middot; Kantor Perwakilan Bank Indonesia Provinsi Jawa Timur &middot; {currentUser.namaLengkap}
                </p>
              </div>
            </div>
          </div>

          {/* Center: Workspace Page Switcher */}
          <nav
            aria-label="Navigasi Halaman Mode Full Page"
            className="hidden md:flex items-center p-1 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shrink-0"
          >
            <button
              type="button"
              aria-current="page"
              className="h-7 px-3 rounded-md bg-white dark:bg-slate-900 text-blue-900 dark:text-blue-300 shadow-2xs text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Pencatatan &amp; Rekapitulasi</span>
            </button>
            <button
              type="button"
              onClick={onOpenVisualInfografis}
              className="h-7 px-3 rounded-md text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
            >
              <BarChart3 className="w-3.5 h-3.5" />
              <span>Visual Infografis EPML</span>
            </button>
          </nav>

          {/* Right: View Controls & Primary CTA */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onOpenVisualInfografis}
              className="md:hidden h-9 px-3 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/50 text-blue-900 dark:text-blue-300 text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <BarChart3 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Infografis</span>
            </button>

            <button
              type="button"
              onClick={onToggleDarkMode}
              title={darkMode ? 'Beralih ke Mode Terang' : 'Beralih ke Mode Gelap'}
              className="h-9 w-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 flex items-center justify-center transition-colors cursor-pointer shrink-0"
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </div>
      </header>

      {/* Main Full-Page Workspace Body */}
      <main className="flex-1 w-full px-4 sm:px-6 lg:px-8 xl:px-10 2xl:px-12 py-5 space-y-5">
        {/* SECTION A: SEARCH, ACTIONS & MULTI-FILTER TOOLBAR */}
        <section className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
          {/* Row 1: Search & Action Buttons */}
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative flex-1 min-w-[260px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={tableSearch}
                onChange={e => setTableSearch(e.target.value)}
                placeholder="Cari ID Bantuan, Nama Lembaga Penerima, Kabupaten/Kota, PIC, Detail, atau Alamat..."
                className="w-full h-9 pl-10 pr-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-800/20 focus:border-blue-800"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={handleResetFilters}
                  className="h-9 px-3 rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 hover:bg-amber-100 text-amber-800 dark:text-amber-300 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reset Filter</span>
                </button>
              )}

              <button
                type="button"
                onClick={onOpenExportReport}
                className="h-9 px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                <span>Ekspor PDF / Excel</span>
              </button>

              {!isReadOnlyRole && (
                <>
                  <button
                    type="button"
                    onClick={() => setIsBulkImportCsvOpen(true)}
                    className="h-9 px-3.5 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/50 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 text-emerald-800 dark:text-emerald-300 text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Upload className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                    <span>Impor Excel (.xlsx)</span>
                  </button>

                  <button
                    type="button"
                    onClick={onOpenCreateBantuan}
                    className="h-9 px-4 rounded-lg bg-blue-900 hover:bg-blue-800 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Tambah Penerima</span>
                  </button>
                </>
              )}
            </div>
          </div>

          {bulkImportSuccessMessage && (
            <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-900 dark:text-emerald-200 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span className="font-semibold">{bulkImportSuccessMessage}</span>
              </div>
              <button
                type="button"
                onClick={() => setBulkImportSuccessMessage('')}
                className="text-emerald-700 dark:text-emerald-300 hover:underline text-[11px] font-bold cursor-pointer"
              >
                Tutup
              </button>
            </div>
          )}

          {/* Row 2: 6-Column Filter Bar */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 pt-2.5 border-t border-slate-100 dark:border-slate-800">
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
                <option key={yr} value={String(yr)}>Tahun {yr}</option>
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
                  <option key={w} value={w}>{w.replace('Kabupaten ', 'Kab. ')}</option>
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
                <option key={kat} value={kat}>{kat}</option>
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

        {/* SECTION C: FULL-WIDTH REKAPITULASI DATA TABLE */}
        <section className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden flex flex-col">
          <div className="overflow-x-auto overflow-y-auto max-h-[68vh] scroll-smooth">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="sticky top-0 z-10 bg-slate-50/95 dark:bg-slate-800/95 backdrop-blur-xs border-b border-slate-200 dark:border-slate-700">
                <tr className="text-slate-600 dark:text-slate-300 font-semibold">
                  <th className="p-3 w-10 text-center">No</th>
                  <th className="p-3 min-w-[180px]">ID &amp; Penerima</th>
                  <th className="p-3 whitespace-nowrap">PIC Asesmen</th>
                  <th className="p-3 whitespace-nowrap">Kategori Bantuan</th>
                  <th className="p-3 text-center whitespace-nowrap">Status Asesmen</th>
                  <th className="p-3 whitespace-nowrap">Tgl Catat / Salur</th>
                  <th className="p-3 min-w-[190px]">Alamat Lengkap</th>
                  <th className="p-3 whitespace-nowrap">Kabupaten/Kota</th>
                  <th className="p-3 min-w-[140px]">Pilar &amp; Bentuk</th>
                  <th className="p-3 min-w-[180px]">Rincian Barang / Jasa</th>
                  <th className="p-3 text-right whitespace-nowrap">Nominal (Rp)</th>
                  <th className="p-3 text-center whitespace-nowrap">Tahap Penyaluran</th>
                  <th className="p-3 text-center whitespace-nowrap">Kondisi Fisik</th>
                  <th className="p-3 text-center whitespace-nowrap">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {paginatedList.map((item, idx) => {
                  const rowNum = startIndex + idx + 1;
                  const currentInisiatif: KategoriSumberBantuan =
                    item.kategoriInisiatif === 'Eksternal' ? 'Eksternal' : 'BI Driven';
                  return (
                    <tr
                      key={item.id}
                      className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="p-3 text-center tabular-nums text-slate-400 font-medium">
                        {rowNum}
                      </td>
                      <td className="p-3">
                        <span className="font-mono text-[10px] text-blue-900 dark:text-blue-400 font-bold block">
                          {item.id}
                        </span>
                        <span className="font-bold text-slate-900 dark:text-slate-100 block">
                          {item.namaPenerima}
                        </span>
                        <span className="text-[10px] text-slate-400 font-mono">
                          {item.noHp}
                        </span>
                      </td>
                      <td className="p-3 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {item.picAsesmen}
                      </td>
                      <td className="p-3 whitespace-nowrap">
                        <select
                          disabled={isReadOnlyRole}
                          value={currentInisiatif}
                          onChange={e =>
                            handleQuickChangeKategoriInisiatif(
                              item,
                              e.target.value as KategoriSumberBantuan
                            )
                          }
                          title="Ubah Kategori Bantuan (BI Driven / Eksternal)"
                          className={`h-7 px-2 rounded-md text-[11px] font-semibold border transition-colors cursor-pointer disabled:opacity-60 ${
                            currentInisiatif === 'BI Driven'
                              ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-900 dark:text-blue-300 border-blue-200 dark:border-blue-800'
                              : 'bg-teal-50 dark:bg-teal-950/60 text-teal-800 dark:text-teal-300 border-teal-200 dark:border-teal-800'
                          }`}
                        >
                          <option value="BI Driven">BI Driven</option>
                          <option value="Eksternal">Eksternal</option>
                        </select>
                      </td>
                      <td className="p-3 text-center whitespace-nowrap">
                        <select
                          disabled={isReadOnlyRole}
                          value={item.statusAsesmen || 'Asesmen'}
                          onChange={e =>
                            handleQuickChangeStatusAsesmen(
                              item,
                              e.target.value as StatusAsesmen
                            )
                          }
                          title="Ubah Status Asesmen"
                          className={`h-7 px-2.5 pr-6 rounded-md text-[11px] font-bold border transition-colors cursor-pointer disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-blue-500/40 ${
                            item.statusAsesmen === 'Disetujui'
                              ? 'bg-emerald-600 text-white border-emerald-700'
                              : item.statusAsesmen === 'Ditolak'
                              ? 'bg-red-600 text-white border-red-700'
                              : item.statusAsesmen === 'Menunggu Tindak Lanjut'
                              ? 'bg-amber-500 text-white border-amber-600'
                              : 'bg-blue-900 text-white border-blue-950'
                          }`}
                        >
                          <option value="Asesmen" className="bg-white text-slate-900">
                            Asesmen
                          </option>
                          {(currentInisiatif === 'Eksternal' ||
                            item.statusAsesmen === 'Menunggu Tindak Lanjut') && (
                            <option
                              value="Menunggu Tindak Lanjut"
                              className="bg-white text-slate-900"
                            >
                              Menunggu Tindak Lanjut
                            </option>
                          )}
                          <option value="Disetujui" className="bg-white text-slate-900">
                            Diterima / Disetujui
                          </option>
                          {(currentInisiatif === 'Eksternal' ||
                            item.statusAsesmen === 'Ditolak') && (
                            <option value="Ditolak" className="bg-white text-slate-900">
                              Ditolak
                            </option>
                          )}
                        </select>
                      </td>
                      <td className="p-3 whitespace-nowrap font-mono text-[10px] tabular-nums">
                        <span className="block text-slate-700 dark:text-slate-200">
                          Catat: {formatDateShort(item.tanggalPencatatan || item.createdAt?.slice(0, 10))}
                        </span>
                        <span className="block text-slate-400">
                          Salur: {formatDateShort(item.tanggalPenyaluran)}
                          {item.triwulan ? ` · ${item.triwulan}` : ''}
                        </span>
                      </td>
                      <td className="p-3 max-w-[240px]">
                        <p
                          className="text-[11px] text-slate-700 dark:text-slate-300 leading-snug line-clamp-2"
                          title={item.alamat}
                        >
                          {item.alamat || '-'}
                        </p>
                      </td>
                      <td className="p-3 whitespace-nowrap">
                        <span className="font-medium text-slate-800 dark:text-slate-200 block">
                          {item.kabupatenKota.replace('Kabupaten ', 'Kab. ')}
                        </span>
                        <span className="text-[10px] text-slate-400 font-mono tabular-nums">
                          {item.latitude.toFixed(4)}, {item.longitude.toFixed(4)}
                        </span>
                      </td>
                      <td className="p-3">
                        <span className="font-semibold text-slate-800 dark:text-slate-200 block">
                          {item.kategoriBantuan}
                        </span>
                        <span className="text-[10px] text-slate-500">
                          {item.bentukBantuan}{' '}
                          {item.daftarJenisBarang && item.daftarJenisBarang.length > 0
                            ? `(${item.daftarJenisBarang.join(', ')})`
                            : item.jenisBarang
                            ? `(${item.jenisBarang})`
                            : ''}
                        </span>
                      </td>
                      <td className="p-3 max-w-xs">
                        <RincianBarangCell
                          item={item}
                          onOpenItemsDetail={setSelectedItemsDetail}
                        />
                      </td>
                      <td className="p-3 text-right font-bold tabular-nums text-slate-900 dark:text-slate-100 whitespace-nowrap">
                        Rp {item.nominalBantuan.toLocaleString('id-ID')}
                      </td>
                      <td className="p-3 text-center whitespace-nowrap">
                        <span className="text-[11px] font-semibold text-blue-900 dark:text-blue-300">
                          {item.statusTahap}
                        </span>
                      </td>
                      <td className="p-3 text-center whitespace-nowrap">
                        <span
                          className={`text-[11px] font-semibold ${
                            item.statusKondisiFisik === 'Baik & Lengkap'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-amber-700 dark:text-amber-400'
                          }`}
                        >
                          {item.statusKondisiFisik}
                        </span>
                      </td>
                      <td className="p-3 text-center whitespace-nowrap">
                        <div className="flex items-center justify-center gap-1">
                          <button
                            type="button"
                            onClick={() => onOpenDetailBantuan(item)}
                            title="Lihat Detail & QR Informasi Penerima"
                            className="p-1.5 text-blue-700 hover:bg-blue-50 dark:hover:bg-slate-800 rounded cursor-pointer"
                          >
                            <Eye className="w-4 h-4" />
                          </button>
                          {!isReadOnlyRole && (
                            <>
                              <button
                                type="button"
                                onClick={() => onOpenEditBantuan(item)}
                                title="Edit Data Bantuan"
                                className="p-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded cursor-pointer"
                              >
                                <Edit className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setDeleteTarget(item)}
                                title="Hapus Entri Data"
                                className="p-1.5 text-red-600 hover:bg-red-50 dark:hover:bg-slate-800 rounded cursor-pointer"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}

                {filteredList.length === 0 && (
                  <tr>
                    <td colSpan={14} className="p-10 text-center">
                      <p className="text-sm font-semibold text-slate-700 dark:text-slate-300">
                        Tidak ada data penerima yang sesuai dengan filter saat ini.
                      </p>
                      <p className="text-xs text-slate-500 mt-1">
                        Ubah kriteria pencarian/filter atau tambahkan data penerima bantuan EPML baru.
                      </p>
                      <div className="mt-4 flex items-center justify-center gap-2">
                        {hasActiveFilters && (
                          <button
                            type="button"
                            onClick={handleResetFilters}
                            className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            Reset Filter
                          </button>
                        )}
                        {!isReadOnlyRole && (
                          <button
                            type="button"
                            onClick={onOpenCreateBantuan}
                            className="px-4 py-2 rounded-lg bg-blue-900 hover:bg-blue-800 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>Tambah Penerima Baru</span>
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination Footer */}
          <div className="px-4 py-3 border-t border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600 dark:text-slate-400">
            <div className="flex flex-wrap items-center gap-3 tabular-nums">
              <span>
                Menampilkan{' '}
                <strong className="text-slate-900 dark:text-slate-100">
                  {filteredList.length === 0 ? 0 : startIndex + 1} - {Math.min(startIndex + effectivePerPage, filteredList.length)}
                </strong>{' '}
                dari <strong className="text-slate-900 dark:text-slate-100">{filteredList.length}</strong> penerima
              </span>
              <span aria-hidden="true">&middot;</span>
              <label className="inline-flex items-center gap-1.5">
                <span>Tampilkan:</span>
                <select
                  value={itemsPerPage}
                  onChange={e => setItemsPerPage(Number(e.target.value))}
                  className="h-7 px-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-800 dark:text-slate-200"
                >
                  <option value={10}>10 / hal</option>
                  <option value={15}>15 / hal</option>
                  <option value={25}>25 / hal</option>
                  <option value={50}>50 / hal</option>
                  <option value={0}>Semua</option>
                </select>
              </label>
            </div>

            {totalPages > 1 && (
              <div className="flex items-center gap-1 tabular-nums">
                <button
                  type="button"
                  disabled={validCurrentPage <= 1}
                  onClick={() => setCurrentPage(1)}
                  className="p-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 disabled:opacity-40 cursor-pointer"
                  title="Halaman Pertama"
                >
                  <ChevronsLeft className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  disabled={validCurrentPage <= 1}
                  onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                  className="p-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 disabled:opacity-40 cursor-pointer"
                  title="Sebelumnya"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <span className="px-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Hal {validCurrentPage} / {totalPages}
                </span>
                <button
                  type="button"
                  disabled={validCurrentPage >= totalPages}
                  onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                  className="p-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 disabled:opacity-40 cursor-pointer"
                  title="Berikutnya"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  disabled={validCurrentPage >= totalPages}
                  onClick={() => setCurrentPage(totalPages)}
                  className="p-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 disabled:opacity-40 cursor-pointer"
                  title="Halaman Terakhir"
                >
                  <ChevronsRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
        </section>
      </main>

      {/* Bulk Import CSV Modal */}
      <BulkImportBantuanModal
        isOpen={isBulkImportCsvOpen}
        onClose={() => setIsBulkImportCsvOpen(false)}
        existingBantuanList={bantuanList}
        actorName={currentUser.namaLengkap}
        actorRole={currentUser.role}
        actorAllowedMenus={currentUser.allowedMenus}
        onImportComplete={(summaryMessage, hasSyncError) => {
          void handleBulkImportComplete(summaryMessage, hasSyncError);
        }}
      />

      {/* Interactive Rincian Barang & QTY Modal */}
      <RincianBarangDetailModal
        item={selectedItemsDetail}
        onClose={() => setSelectedItemsDetail(null)}
        onOpenFullDetail={onOpenDetailBantuan}
      />

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-xs">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl p-5 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-red-100 dark:bg-red-950/70 text-red-600 dark:text-red-400 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  Konfirmasi Hapus Data Penerima
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  Anda yakin ingin menghapus data <strong>{deleteTarget.namaPenerima}</strong> ({deleteTarget.id})? Arsip foto di Google Drive tetap aman dan tidak terhapus.
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => setDeleteTarget(null)}
                className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onClick={handleConfirmDelete}
                className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-bold cursor-pointer disabled:opacity-60"
              >
                {isDeleting ? 'Menghapus...' : 'Ya, Hapus Data'}
              </button>
            </div>
          </div>
        </div>
      )}

      {acceptedPromptItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl p-5 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-emerald-100 dark:bg-emerald-950/70 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                <CheckCircle2 className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  Status Diubah ke Diterima
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  <strong>Silahkan lengkapi data setelah diterima</strong> untuk{' '}
                  <strong>{acceptedPromptItem.namaPenerima}</strong> ({acceptedPromptItem.id}), seperti data vendor, tahap distribusi, tanggal survei, dan dokumentasi.
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setAcceptedPromptItem(null)}
                className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                Nanti Saja
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = acceptedPromptItem;
                  setAcceptedPromptItem(null);
                  onOpenEditBantuan(target);
                }}
                className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
              >
                Lengkapi Data Sekarang
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
