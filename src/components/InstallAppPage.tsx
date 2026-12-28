/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  ArrowLeft,
  CheckCircle2,
  Download,
  ExternalLink,
  MoreVertical,
  PlusSquare,
  QrCode,
  RefreshCw,
  Share,
  ShieldCheck,
  Smartphone,
  Zap,
  Moon,
  Sun
} from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface InstallAppPageProps {
  onBack: () => void;
  darkMode: boolean;
  onToggleDarkMode: () => void;
}

type PlatformTab = 'android' | 'ios';

export const InstallAppPage: React.FC<InstallAppPageProps> = ({
  onBack,
  darkMode,
  onToggleDarkMode
}) => {
  const { isInstallable, isInstalled, isIOS, isAndroid, isSafari, install } = usePWAInstall();
  const [activeTab, setActiveTab] = useState<PlatformTab>(() => (isIOS ? 'ios' : 'android'));
  const [installFeedback, setInstallFeedback] = useState<string>('');
  const [isPrompting, setIsPrompting] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');

  const installPageUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/?page=install-app`
      : '';

  useEffect(() => {
    if (isIOS) {
      setActiveTab('ios');
    } else if (isAndroid) {
      setActiveTab('android');
    }
  }, [isIOS, isAndroid]);

  useEffect(() => {
    if (!installPageUrl) return;
    let active = true;
    QRCode.toDataURL(installPageUrl, {
      width: 220,
      margin: 2,
      color: {
        dark: '#0f172a',
        light: '#ffffff'
      }
    })
      .then(url => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl('');
      });
    return () => {
      active = false;
    };
  }, [installPageUrl]);

  const handleInstallClick = async () => {
    setIsPrompting(true);
    setInstallFeedback('');
    try {
      const result = await install();
      if (result === 'accepted') {
        setInstallFeedback('Aplikasi EPML Jatim berhasil dipasang ke layar utama perangkat Anda.');
      } else if (result === 'dismissed') {
        setInstallFeedback('Pemasangan dibatalkan. Anda dapat menekan tombol ini kembali kapan saja.');
      } else {
        setActiveTab(isIOS ? 'ios' : 'android');
        setInstallFeedback(
          isIOS
            ? 'Pada iPhone/iPad, silakan ikuti panduan pemasangan di tab iOS menggunakan Safari.'
            : 'Browser Anda tidak memicu jendela instal otomatis saat ini. Silakan ikuti langkah pemasangan manual di bawah.'
        );
      }
    } finally {
      setIsPrompting(false);
    }
  };

  const androidSteps = [
    {
      title: 'Buka Website di Chrome atau Edge',
      desc: 'Pastikan halaman EPML Jatim dibuka menggunakan Google Chrome atau Microsoft Edge pada HP Android Anda.'
    },
    {
      title: 'Tekan Tombol Unduh atau Menu Browser',
      desc: 'Klik tombol "Unduh & Instal Aplikasi" di atas. Jika tidak muncul otomatis, ketuk ikon titik tiga (⋮) di pojok kanan atas browser.'
    },
    {
      title: 'Pilih "Instal Aplikasi" / "Tambahkan ke Layar Utama"',
      desc: 'Pilih opsi Instal aplikasi (Install app) atau Tambahkan ke layar utama (Add to Home screen).'
    },
    {
      title: 'Konfirmasi Pemasangan',
      desc: 'Ketuk "Instal" pada kotak konfirmasi. Ikon EPML Jatim akan langsung muncul di layar utama dan bisa dibuka seperti aplikasi biasa.'
    }
  ];

  const iosSteps = [
    {
      title: 'Buka Website Melalui Safari',
      desc: 'Pada iPhone atau iPad, pastikan link EPML Jatim dibuka langsung menggunakan browser Safari (bukan dari browser dalam WhatsApp/Instagram).'
    },
    {
      title: 'Ketuk Tombol Bagikan (Share)',
      desc: 'Ketuk ikon Bagikan (kotak dengan panah mengarah ke atas) yang berada di bilah bawah layar Safari.'
    },
    {
      title: 'Pilih "Tambahkan ke Layar Utama"',
      desc: 'Gulir daftar menu ke bawah lalu ketuk "Tambahkan ke Layar Utama" (Add to Home Screen).'
    },
    {
      title: 'Ketuk "Tambah" di Pojok Kanan Atas',
      desc: 'Periksa nama aplikasi "EPML Jatim" lalu ketuk Tambah (Add). Aplikasi siap digunakan dalam mode layar penuh.'
    }
  ];

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col">
      {/* Clean Top Header */}
      <header className="sticky top-0 z-30 bg-white/95 dark:bg-slate-900/95 backdrop-blur-sm border-b border-slate-200 dark:border-slate-800">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={onBack}
              className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold flex items-center gap-1.5 transition-colors shrink-0 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Kembali</span>
            </button>
            <div className="h-5 w-px bg-slate-200 dark:bg-slate-700 hidden sm:block" />
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-full overflow-hidden bg-white ring-1 ring-slate-200 dark:ring-slate-700 shrink-0">
                <img
                  src="/assets/aistudio/Logo_BI_Bulat_27bc9deb.png"
                  alt="Logo Bank Indonesia"
                  className="w-full h-full object-cover scale-[1.2]"
                />
              </div>
              <div className="min-w-0">
                <h1 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                  Instal Aplikasi EPML Jatim
                </h1>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate hidden sm:block">
                  Panduan pemasangan &amp; unduh aplikasi untuk Android dan iOS
                </p>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onToggleDarkMode}
            title={darkMode ? 'Mode Terang' : 'Mode Gelap'}
            className="w-9 h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 flex items-center justify-center transition-colors shrink-0 cursor-pointer"
          >
            {darkMode ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 py-8 sm:py-10 space-y-8">
        {/* Main Download / Install Hero Card */}
        <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
          <div className="p-6 sm:p-8 grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
            <div className="lg:col-span-8 space-y-5">
              <div className="flex items-start gap-4">
                <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-2xl bg-white border border-slate-200 dark:border-slate-700 shadow-sm p-2 shrink-0 flex items-center justify-center overflow-hidden">
                  <img
                    src="/assets/aistudio/Logo_BI_Bulat_27bc9deb.png"
                    alt="Ikon Aplikasi EPML Jatim"
                    className="w-full h-full object-contain rounded-full"
                  />
                </div>
                <div className="space-y-1.5 min-w-0">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-blue-900 dark:text-blue-400">
                    KPw Bank Indonesia Provinsi Jawa Timur
                  </p>
                  <h2 className="text-xl sm:text-2xl font-extrabold text-slate-900 dark:text-white leading-tight">
                    EPML Connectivity (EPML Jatim)
                  </h2>
                  <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed max-w-xl">
                    Pasang langsung di layar utama HP Android maupun iPhone/iPad Anda tanpa perlu membuka Play Store atau App Store. Ringan, aman, dan langsung terhubung dengan data real-time.
                  </p>
                </div>
              </div>

              {/* Action Area */}
              {isInstalled ? (
                <div className="flex items-center gap-3 p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/70">
                  <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <div>
                    <p className="text-sm font-bold text-emerald-900 dark:text-emerald-200">
                      Aplikasi EPML Jatim sudah terpasang
                    </p>
                    <p className="text-xs text-emerald-700 dark:text-emerald-300/90 mt-0.5">
                      Saat ini Anda membuka aplikasi dalam mode layar penuh (standalone).
                    </p>
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center gap-3">
                    {isInstallable ? (
                      <button
                        type="button"
                        onClick={handleInstallClick}
                        disabled={isPrompting}
                        className="h-11 px-5 rounded-xl bg-blue-900 hover:bg-blue-800 disabled:opacity-60 text-white text-sm font-bold shadow-sm flex items-center gap-2 transition-colors cursor-pointer"
                      >
                        <Download className="w-4 h-4" />
                        <span>{isPrompting ? 'Membuka Pemasangan...' : 'Unduh & Instal Aplikasi'}</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setActiveTab(isIOS ? 'ios' : 'android');
                          document
                            .getElementById('panduan-pemasangan')
                            ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                        }}
                        className="h-11 px-5 rounded-xl bg-blue-900 hover:bg-blue-800 text-white text-sm font-bold shadow-sm flex items-center gap-2 transition-colors cursor-pointer"
                      >
                        <Smartphone className="w-4 h-4" />
                        <span>Pasang di Android / iOS</span>
                      </button>
                    )}

                    <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                      <span className="font-semibold text-slate-700 dark:text-slate-200">
                        Kompatibel:
                      </span>
                      <span>Android (Chrome / Edge) &middot; iOS (Safari)</span>
                    </div>
                  </div>

                  {installFeedback && (
                    <div className="p-3 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-200">
                      {installFeedback}
                    </div>
                  )}

                  {isIOS && !isSafari && (
                    <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 text-xs text-amber-800 dark:text-amber-200 flex items-start gap-2">
                      <ExternalLink className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>
                        Terdeteksi browser selain Safari di perangkat iOS. Salin link halaman ini lalu buka melalui <strong>Safari</strong> agar menu <em>Tambahkan ke Layar Utama</em> tersedia.
                      </span>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* QR Code for quick phone access */}
            <div className="lg:col-span-4 flex flex-col items-center justify-center p-5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80 text-center">
              <div className="w-36 h-36 rounded-xl bg-white p-2 border border-slate-200 shadow-xs flex items-center justify-center overflow-hidden">
                {qrDataUrl ? (
                  <img
                    src={qrDataUrl}
                    alt="QR Code Halaman Instal Aplikasi EPML Jatim"
                    className="w-full h-full object-contain"
                  />
                ) : (
                  <QrCode className="w-16 h-16 text-slate-300" />
                )}
              </div>
              <p className="mt-3 text-xs font-bold text-slate-800 dark:text-slate-100">
                Pindai dari Kamera HP
              </p>
              <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed max-w-[200px]">
                Buka halaman unduh &amp; panduan ini langsung di HP Android atau iPhone Anda.
              </p>
            </div>
          </div>

          {/* Subtle Benefits Bar */}
          <div className="border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 px-6 sm:px-8 py-4 grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
            <div className="flex items-center gap-2.5 text-slate-700 dark:text-slate-300">
              <Zap className="w-4 h-4 text-blue-900 dark:text-blue-400 shrink-0" />
              <span>Akses cepat layar penuh dari home screen</span>
            </div>
            <div className="flex items-center gap-2.5 text-slate-700 dark:text-slate-300">
              <RefreshCw className="w-4 h-4 text-blue-900 dark:text-blue-400 shrink-0" />
              <span>Data &amp; pemindaian QR selalu tersinkronisasi</span>
            </div>
            <div className="flex items-center gap-2.5 text-slate-700 dark:text-slate-300">
              <ShieldCheck className="w-4 h-4 text-blue-900 dark:text-blue-400 shrink-0" />
              <span>Aman &amp; mengikuti kebijakan sesi login EPML</span>
            </div>
          </div>
        </section>

        {/* Step-by-Step Platform Instructions */}
        <section id="panduan-pemasangan" className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div>
              <h3 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white">
                Panduan Pemasangan Langkah demi Langkah
              </h3>
              <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-0.5">
                Pilih sistem operasi perangkat Anda untuk mengikuti instruksi pemasangan.
              </p>
            </div>

            {/* Clean Segmented Tabs */}
            <div className="inline-flex rounded-xl p-1 bg-slate-200/80 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 self-start">
              <button
                type="button"
                onClick={() => setActiveTab('android')}
                className={`px-4 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  activeTab === 'android'
                    ? 'bg-white dark:bg-slate-900 text-blue-900 dark:text-blue-300 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                Android (Chrome / Edge)
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('ios')}
                className={`px-4 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  activeTab === 'ios'
                    ? 'bg-white dark:bg-slate-900 text-blue-900 dark:text-blue-300 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                iOS / iPhone (Safari)
              </button>
            </div>
          </div>

          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm p-6 sm:p-8">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {(activeTab === 'android' ? androidSteps : iosSteps).map((step, index) => (
                <div
                  key={step.title}
                  className="flex items-start gap-4 p-4 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-700/70"
                >
                  <div className="w-8 h-8 rounded-lg bg-blue-900 text-white text-xs font-extrabold flex items-center justify-center shrink-0 tabular-nums">
                    {index + 1}
                  </div>
                  <div className="space-y-1">
                    <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                      {step.title}
                    </h4>
                    <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                      {step.desc}
                    </p>
                  </div>
                </div>
              ))}
            </div>

            {/* Visual Hint Bar */}
            <div className="mt-6 pt-5 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-3 text-xs text-slate-600 dark:text-slate-300">
              {activeTab === 'android' ? (
                <>
                  <span className="font-semibold text-slate-800 dark:text-slate-100">
                    Ikon yang perlu dicari di Android:
                  </span>
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-medium">
                    <MoreVertical className="w-3.5 h-3.5 text-slate-700 dark:text-slate-200" />
                    Menu browser
                  </span>
                  <span aria-hidden="true">→</span>
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-medium">
                    <Download className="w-3.5 h-3.5 text-blue-900 dark:text-blue-400" />
                    Instal aplikasi
                  </span>
                </>
              ) : (
                <>
                  <span className="font-semibold text-slate-800 dark:text-slate-100">
                    Ikon yang perlu dicari di Safari iOS:
                  </span>
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-medium">
                    <Share className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                    Bagikan (Share)
                  </span>
                  <span aria-hidden="true">→</span>
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-medium">
                    <PlusSquare className="w-3.5 h-3.5 text-slate-700 dark:text-slate-200" />
                    Tambahkan ke Layar Utama
                  </span>
                </>
              )}
            </div>
          </div>
        </section>
      </main>
    </div>
  );
};
