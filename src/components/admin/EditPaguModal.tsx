/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect } from 'react';
import {
  Coins,
  X,
  Check,
  ArrowUpRight,
  RotateCcw,
  AlertCircle,
  Layers,
  ShieldAlert,
  Split
} from 'lucide-react';
import { PaguPilarLimits, PaguKategoriLimits } from '../../types';

export interface PaguLimitsPayload {
  paguPerPilar: PaguPilarLimits;
  paguPerKategori: PaguKategoriLimits;
}

interface EditPaguModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentPagu: number;
  totalRealisasi: number;
  totalPrognosa?: number;
  currentPaguPerPilar?: PaguPilarLimits;
  currentPaguPerKategori?: PaguKategoriLimits;
  realisasiPerPilar?: PaguPilarLimits;
  realisasiPerKategori?: PaguKategoriLimits;
  onSavePagu: (newPagu: number, catatan?: string, limits?: PaguLimitsPayload) => void;
}

const DEFAULT_PILAR_LIMITS: PaguPilarLimits = {
  Edukasi: 0,
  'Pemberdayaan Masyarakat': 0,
  Lingkungan: 0
};

const DEFAULT_KATEGORI_LIMITS: PaguKategoriLimits = {
  'BI Driven': 0,
  Eksternal: 0
};

const parseRupiah = (raw: string): number => Math.max(0, parseInt(raw.replace(/\D/g, ''), 10) || 0);

const formatCompactRp = (val: number): string => {
  if (val >= 1e9) return `Rp ${(val / 1e9).toFixed(2)} M`;
  if (val >= 1e6) return `Rp ${(val / 1e6).toFixed(1)} Jt`;
  return `Rp ${val.toLocaleString('id-ID')}`;
};

export const EditPaguModal: React.FC<EditPaguModalProps> = ({
  isOpen,
  onClose,
  currentPagu,
  totalRealisasi,
  totalPrognosa = 0,
  currentPaguPerPilar,
  currentPaguPerKategori,
  realisasiPerPilar,
  realisasiPerKategori,
  onSavePagu
}) => {
  const [paguInput, setPaguInput] = useState<string>(String(currentPagu));
  const [pilarInputs, setPilarInputs] = useState<Record<keyof PaguPilarLimits, string>>({
    Edukasi: String(currentPaguPerPilar?.Edukasi || 0),
    'Pemberdayaan Masyarakat': String(currentPaguPerPilar?.['Pemberdayaan Masyarakat'] || 0),
    Lingkungan: String(currentPaguPerPilar?.Lingkungan || 0)
  });
  const [kategoriInputs, setKategoriInputs] = useState<Record<keyof PaguKategoriLimits, string>>({
    'BI Driven': String(currentPaguPerKategori?.['BI Driven'] || 0),
    Eksternal: String(currentPaguPerKategori?.Eksternal || 0)
  });
  const [catatan, setCatatan] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string>('');

  // Re-sync local modal fields whenever opened with updated props
  useEffect(() => {
    if (isOpen) {
      setPaguInput(String(currentPagu || 0));
      setPilarInputs({
        Edukasi: String(currentPaguPerPilar?.Edukasi || 0),
        'Pemberdayaan Masyarakat': String(currentPaguPerPilar?.['Pemberdayaan Masyarakat'] || 0),
        Lingkungan: String(currentPaguPerPilar?.Lingkungan || 0)
      });
      setKategoriInputs({
        'BI Driven': String(currentPaguPerKategori?.['BI Driven'] || 0),
        Eksternal: String(currentPaguPerKategori?.Eksternal || 0)
      });
      setCatatan('');
      setErrorMsg('');
    }
  }, [isOpen, currentPagu, currentPaguPerPilar, currentPaguPerKategori]);

  if (!isOpen) return null;

  const numericPagu = parseRupiah(paguInput);
  const numericPilar: PaguPilarLimits = {
    Edukasi: parseRupiah(pilarInputs.Edukasi),
    'Pemberdayaan Masyarakat': parseRupiah(pilarInputs['Pemberdayaan Masyarakat']),
    Lingkungan: parseRupiah(pilarInputs.Lingkungan)
  };
  const numericKategori: PaguKategoriLimits = {
    'BI Driven': parseRupiah(kategoriInputs['BI Driven']),
    Eksternal: parseRupiah(kategoriInputs.Eksternal)
  };

  const sumPilar =
    numericPilar.Edukasi + numericPilar['Pemberdayaan Masyarakat'] + numericPilar.Lingkungan;
  const sumKategori = numericKategori['BI Driven'] + numericKategori.Eksternal;

  const pilarExceedsTotal = numericPagu > 0 && sumPilar > numericPagu;
  const kategoriExceedsTotal = numericPagu > 0 && sumKategori > numericPagu;
  const sisaBelumDialokasiPilar = Math.max(0, numericPagu - sumPilar);
  const sisaBelumDialokasiKategori = Math.max(0, numericPagu - sumKategori);

  const sisaAnggaran = Math.max(0, numericPagu - totalRealisasi);
  const persentaseSerapan =
    numericPagu > 0 ? ((totalRealisasi / numericPagu) * 100).toFixed(1) : '0';
  const isPaguDeficit = numericPagu < totalRealisasi;

  const handleQuickAdd = (amount: number) => {
    const next = numericPagu + amount;
    setPaguInput(String(next));
    setErrorMsg('');
  };

  const handleResetDefault = () => {
    setPaguInput('0');
    setPilarInputs({
      Edukasi: '0',
      'Pemberdayaan Masyarakat': '0',
      Lingkungan: '0'
    });
    setKategoriInputs({
      'BI Driven': '0',
      Eksternal: '0'
    });
    setErrorMsg('');
  };

  const handleSplitPilarEqually = () => {
    if (numericPagu <= 0) return;
    const base = Math.floor(numericPagu / 3);
    const remainder = numericPagu - base * 3;
    setPilarInputs({
      Edukasi: String(base),
      'Pemberdayaan Masyarakat': String(base + remainder),
      Lingkungan: String(base)
    });
    setErrorMsg('');
  };

  const handleSplitKategoriRatio = (biRatio: number) => {
    if (numericPagu <= 0) return;
    const biDriven = Math.round(numericPagu * biRatio);
    const eksternal = Math.max(0, numericPagu - biDriven);
    setKategoriInputs({
      'BI Driven': String(biDriven),
      Eksternal: String(eksternal)
    });
    setErrorMsg('');
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setPaguInput(e.target.value.replace(/\D/g, ''));
    setErrorMsg('');
  };

  const handlePilarChange = (key: keyof PaguPilarLimits, rawValue: string) => {
    setPilarInputs(prev => ({ ...prev, [key]: rawValue.replace(/\D/g, '') }));
    setErrorMsg('');
  };

  const handleKategoriChange = (key: keyof PaguKategoriLimits, rawValue: string) => {
    setKategoriInputs(prev => ({ ...prev, [key]: rawValue.replace(/\D/g, '') }));
    setErrorMsg('');
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (numericPagu < 0) {
      setErrorMsg('Nominal pagu alokasi tahunan tidak boleh bernilai negatif.');
      return;
    }
    if (numericPagu < totalRealisasi) {
      setErrorMsg(
        `Nominal pagu (Rp ${numericPagu.toLocaleString('id-ID')}) tidak boleh lebih kecil dari realisasi yang sudah berjalan (Rp ${totalRealisasi.toLocaleString('id-ID')}).`
      );
      return;
    }
    if (pilarExceedsTotal) {
      setErrorMsg(
        `Total plafon 3 Pilar (Rp ${sumPilar.toLocaleString('id-ID')}) melebihi Total Pagu Alokasi Tahunan (Rp ${numericPagu.toLocaleString('id-ID')}). Sesuaikan pembagian plafon pilar terlebih dahulu.`
      );
      return;
    }
    if (kategoriExceedsTotal) {
      setErrorMsg(
        `Total plafon BI Driven + Eksternal (Rp ${sumKategori.toLocaleString('id-ID')}) melebihi Total Pagu Alokasi Tahunan (Rp ${numericPagu.toLocaleString('id-ID')}). Sesuaikan pembagian plafon kategori terlebih dahulu.`
      );
      return;
    }

    onSavePagu(numericPagu, catatan.trim(), {
      paguPerPilar: numericPilar,
      paguPerKategori: numericKategori
    });
    onClose();
  };

  const pilarList: Array<{ key: keyof PaguPilarLimits; label: string; colorClass: string }> = [
    { key: 'Edukasi', label: 'Pilar 1: Edukasi', colorClass: 'text-blue-900 dark:text-blue-300' },
    {
      key: 'Pemberdayaan Masyarakat',
      label: 'Pilar 2: Pemberdayaan Masyarakat',
      colorClass: 'text-emerald-800 dark:text-emerald-300'
    },
    { key: 'Lingkungan', label: 'Pilar 3: Lingkungan', colorClass: 'text-teal-800 dark:text-teal-300' }
  ];

  const kategoriList: Array<{ key: keyof PaguKategoriLimits; label: string; badgeClass: string }> = [
    {
      key: 'BI Driven',
      label: 'Kategori BI Driven',
      badgeClass: 'bg-blue-900 text-white'
    },
    {
      key: 'Eksternal',
      label: 'Kategori Eksternal',
      badgeClass: 'bg-teal-700 text-white'
    }
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-slate-950/75 backdrop-blur-xs overflow-y-auto">
      <div className="relative w-full max-w-2xl bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden my-4 max-h-[92vh] flex flex-col">
        {/* Modal Header */}
        <div className="p-5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-blue-900 text-white flex items-center justify-center shadow-xs">
              <Coins className="w-5 h-5 text-amber-300" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                Pengaturan Total Pagu &amp; Limit Plafon EPML Jatim
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Atur total pagu tahunan serta batas plafon per Pilar &amp; Kategori Inisiatif (BI Driven / Eksternal)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Body */}
        <form onSubmit={handleSubmit} className="p-5 sm:p-6 space-y-5 overflow-y-auto">
          {/* 1. Main Total Pagu Field */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-slate-800 dark:text-slate-200">
                1. Total Pagu Alokasi Tahunan (Rp) *
              </label>
              <span className="text-[11px] font-semibold text-blue-900 dark:text-blue-400">
                Saat Ini: {formatCompactRp(currentPagu)}
              </span>
            </div>
            <div className="relative">
              <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-bold text-slate-400">
                Rp
              </span>
              <input
                type="text"
                required
                value={numericPagu > 0 ? numericPagu.toLocaleString('id-ID') : ''}
                onChange={handleInputChange}
                placeholder="0"
                className="w-full pl-12 pr-4 py-2.5 text-base font-bold font-mono rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600 tabular-nums shadow-xs"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {[
                { label: '+500 Juta', val: 500000000 },
                { label: '+1 Milyar', val: 1000000000 },
                { label: '+2.5 Milyar', val: 2500000000 },
                { label: '+5 Milyar', val: 5000000000 }
              ].map(preset => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => handleQuickAdd(preset.val)}
                  className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-slate-100 dark:bg-slate-800 hover:bg-blue-50 dark:hover:bg-blue-950/60 text-slate-700 dark:text-slate-300 hover:text-blue-900 dark:hover:text-blue-300 border border-slate-200 dark:border-slate-700 transition-colors inline-flex items-center gap-1 cursor-pointer"
                >
                  <ArrowUpRight className="w-3 h-3 text-emerald-600" />
                  <span>{preset.label}</span>
                </button>
              ))}
              <button
                type="button"
                onClick={handleResetDefault}
                className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-slate-700 transition-colors inline-flex items-center gap-1 ml-auto cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Reset (Rp 0)</span>
              </button>
            </div>
          </div>

          {/* 2. Limit Pagu Per Pilar EPML */}
          <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5 text-blue-900 dark:text-blue-400" />
                  <span>2. Pembagian Limit Plafon per Pilar Program</span>
                </h4>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Edukasi, Pemberdayaan Masyarakat, dan Lingkungan (Total tidak melebihi Total Pagu)
                </p>
              </div>
              <button
                type="button"
                onClick={handleSplitPilarEqually}
                disabled={numericPagu <= 0}
                className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-blue-50 dark:bg-blue-950/60 text-blue-900 dark:text-blue-300 border border-blue-200 dark:border-blue-800 hover:bg-blue-100 disabled:opacity-40 inline-flex items-center gap-1 cursor-pointer"
              >
                <Split className="w-3 h-3" />
                <span>Bagi Rata 3 Pilar</span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {pilarList.map(pilar => {
                const limitVal = numericPilar[pilar.key];
                const realVal = realisasiPerPilar?.[pilar.key] || 0;
                const pctOfTotal = numericPagu > 0 ? Math.round((limitVal / numericPagu) * 100) : 0;
                return (
                  <div
                    key={pilar.key}
                    className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 space-y-1.5"
                  >
                    <label className={`block text-[11px] font-bold ${pilar.colorClass}`}>
                      {pilar.label}
                    </label>
                    <div className="relative">
                      <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[11px] font-bold text-slate-400">
                        Rp
                      </span>
                      <input
                        type="text"
                        value={limitVal > 0 ? limitVal.toLocaleString('id-ID') : ''}
                        onChange={e => handlePilarChange(pilar.key, e.target.value)}
                        placeholder="0"
                        className="w-full pl-8 pr-2.5 py-1.5 text-xs font-bold font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-blue-600 tabular-nums"
                      />
                    </div>
                    <div className="flex items-center justify-between text-[10px] text-slate-500">
                      <span>Porsi: {pctOfTotal}%</span>
                      <span className="font-mono">Realisasi: {formatCompactRp(realVal)}</span>
                    </div>
                  </div>
                );
              })}
            </div>

            <div
              className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg text-[11px] font-semibold ${
                pilarExceedsTotal
                  ? 'bg-red-50 dark:bg-red-950/50 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-800'
                  : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700'
              }`}
            >
              <span className="flex items-center gap-1.5">
                {pilarExceedsTotal && <ShieldAlert className="w-3.5 h-3.5 text-red-600 shrink-0" />}
                <span>
                  Terbagi ke 3 Pilar: <strong className="font-mono">Rp {sumPilar.toLocaleString('id-ID')}</strong>
                </span>
              </span>
              <span className="font-mono">
                {pilarExceedsTotal
                  ? `Melebihi Total Pagu: +Rp ${(sumPilar - numericPagu).toLocaleString('id-ID')}`
                  : `Belum Terbagi: Rp ${sisaBelumDialokasiPilar.toLocaleString('id-ID')}`}
              </span>
            </div>
          </div>

          {/* 3. Limit Pagu Per Kategori Inisiatif (BI Driven & Eksternal) */}
          <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400" />
                  <span>3. Pembagian Limit Plafon per Kategori Inisiatif</span>
                </h4>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Kontrol batas anggaran khusus inisiatif BI Driven dan usulan Eksternal
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => handleSplitKategoriRatio(0.5)}
                  disabled={numericPagu <= 0}
                  className="px-2 py-1 rounded-lg text-[10px] font-bold bg-teal-50 dark:bg-teal-950/60 text-teal-800 dark:text-teal-300 border border-teal-200 dark:border-teal-800 hover:bg-teal-100 disabled:opacity-40 cursor-pointer"
                >
                  Bagi 50 / 50
                </button>
                <button
                  type="button"
                  onClick={() => handleSplitKategoriRatio(0.7)}
                  disabled={numericPagu <= 0}
                  className="px-2 py-1 rounded-lg text-[10px] font-bold bg-blue-50 dark:bg-blue-950/60 text-blue-900 dark:text-blue-300 border border-blue-200 dark:border-blue-800 hover:bg-blue-100 disabled:opacity-40 cursor-pointer"
                >
                  Bagi 70 / 30
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {kategoriList.map(kat => {
                const limitVal = numericKategori[kat.key];
                const realVal = realisasiPerKategori?.[kat.key] || 0;
                const pctOfTotal = numericPagu > 0 ? Math.round((limitVal / numericPagu) * 100) : 0;
                return (
                  <div
                    key={kat.key}
                    className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 space-y-1.5"
                  >
                    <div className="flex items-center justify-between">
                      <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${kat.badgeClass}`}>
                        {kat.label}
                      </span>
                      <span className="text-[10px] font-bold text-slate-500">{pctOfTotal}% Pagu</span>
                    </div>
                    <div className="relative">
                      <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[11px] font-bold text-slate-400">
                        Rp
                      </span>
                      <input
                        type="text"
                        value={limitVal > 0 ? limitVal.toLocaleString('id-ID') : ''}
                        onChange={e => handleKategoriChange(kat.key, e.target.value)}
                        placeholder="0"
                        className="w-full pl-8 pr-2.5 py-1.5 text-xs font-bold font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-blue-600 tabular-nums"
                      />
                    </div>
                    <div className="flex items-center justify-between text-[10px] text-slate-500">
                      <span>Realisasi Saat Ini:</span>
                      <span className="font-mono font-semibold text-slate-700 dark:text-slate-300">
                        Rp {realVal.toLocaleString('id-ID')}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>

            <div
              className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg text-[11px] font-semibold ${
                kategoriExceedsTotal
                  ? 'bg-red-50 dark:bg-red-950/50 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-800'
                  : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700'
              }`}
            >
              <span className="flex items-center gap-1.5">
                {kategoriExceedsTotal && <ShieldAlert className="w-3.5 h-3.5 text-red-600 shrink-0" />}
                <span>
                  Terbagi ke BI Driven + Eksternal:{' '}
                  <strong className="font-mono">Rp {sumKategori.toLocaleString('id-ID')}</strong>
                </span>
              </span>
              <span className="font-mono">
                {kategoriExceedsTotal
                  ? `Melebihi Total Pagu: +Rp ${(sumKategori - numericPagu).toLocaleString('id-ID')}`
                  : `Belum Terbagi: Rp ${sisaBelumDialokasiKategori.toLocaleString('id-ID')}`}
              </span>
            </div>
          </div>

          {/* 4. Impact Simulation Box */}
          <div className="p-3.5 rounded-xl bg-blue-50/70 dark:bg-blue-950/40 border border-blue-100 dark:border-blue-900/60 space-y-2">
            <span className="text-[11px] font-bold text-blue-900 dark:text-blue-300 uppercase tracking-wider block">
              Ringkasan Pagu vs Prognosa &amp; Realisasi
            </span>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
              <div className="bg-white dark:bg-slate-900 p-2 rounded-lg border border-blue-100 dark:border-blue-900/40">
                <span className="text-[10px] text-slate-500 block">Prognosa</span>
                <span className="font-bold text-amber-700 dark:text-amber-400 font-mono">
                  {formatCompactRp(totalPrognosa)}
                </span>
              </div>
              <div className="bg-white dark:bg-slate-900 p-2 rounded-lg border border-blue-100 dark:border-blue-900/40">
                <span className="text-[10px] text-slate-500 block">Realisasi</span>
                <span className="font-bold text-slate-900 dark:text-slate-100 font-mono">
                  {formatCompactRp(totalRealisasi)}
                </span>
              </div>
              <div className="bg-white dark:bg-slate-900 p-2 rounded-lg border border-blue-100 dark:border-blue-900/40">
                <span className="text-[10px] text-slate-500 block">Sisa Pagu</span>
                <span
                  className={`font-bold font-mono ${
                    isPaguDeficit ? 'text-red-600' : 'text-emerald-700 dark:text-emerald-400'
                  }`}
                >
                  {formatCompactRp(sisaAnggaran)}
                </span>
              </div>
              <div className="bg-white dark:bg-slate-900 p-2 rounded-lg border border-blue-100 dark:border-blue-900/40">
                <span className="text-[10px] text-slate-500 block">Serapan</span>
                <span className="font-bold text-blue-900 dark:text-blue-400 font-mono">
                  {persentaseSerapan}%
                </span>
              </div>
            </div>
          </div>

          {/* 5. Catatan Perubahan */}
          <div>
            <label className="block text-xs font-bold text-slate-800 dark:text-slate-200 mb-1">
              Dasar Perubahan / Catatan Pembagian Plafon (Opsional)
            </label>
            <input
              type="text"
              value={catatan}
              onChange={e => setCatatan(e.target.value)}
              placeholder="Contoh: Penetapan plafon per pilar dan inisiatif EPML BI Jatim 2026"
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-blue-600"
            />
          </div>

          {/* Error Message */}
          {errorMsg && (
            <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 text-xs flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Modal Footer Actions */}
          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-semibold rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              className="px-4 py-2 text-xs font-bold rounded-lg bg-blue-900 hover:bg-blue-800 text-white flex items-center gap-1.5 shadow-sm transition-colors cursor-pointer"
            >
              <Check className="w-4 h-4" />
              <span>Simpan Pagu &amp; Limit Plafon</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
