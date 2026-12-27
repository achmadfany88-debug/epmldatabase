/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect } from 'react';
import {
  KeyRound,
  X,
  Eye,
  EyeOff,
  RefreshCw,
  AlertTriangle,
  CheckCircle2,
  Copy,
  Check,
  ShieldCheck,
  Lock
} from 'lucide-react';
import { UserAccount } from '../../types';
import { AuthService } from '../../services/authService';

interface SelfChangePasswordModalProps {
  isOpen: boolean;
  currentUser: UserAccount;
  onClose: () => void;
  onPasswordChanged?: (message: string, source: 'supabase' | 'local_fallback') => void;
}

function generateStrongPassword(length = 12): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const symbols = '!@#$%*';
  const all = upper + lower + digits + symbols;
  const randomBytes = new Uint32Array(length);
  window.crypto.getRandomValues(randomBytes);
  const chars: string[] = [
    upper[randomBytes[0] % upper.length],
    lower[randomBytes[1] % lower.length],
    digits[randomBytes[2] % digits.length],
    symbols[randomBytes[3] % symbols.length]
  ];
  for (let i = 4; i < length; i++) {
    chars.push(all[randomBytes[i] % all.length]);
  }
  const shuffleBytes = new Uint32Array(chars.length);
  window.crypto.getRandomValues(shuffleBytes);
  for (let i = chars.length - 1; i > 0; i--) {
    const j = shuffleBytes[i] % (i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

function evaluatePasswordStrength(password: string): {
  score: number;
  label: string;
  barClass: string;
  textClass: string;
} {
  if (!password) {
    return { score: 0, label: '', barClass: 'bg-slate-200 dark:bg-slate-700', textClass: 'text-slate-400' };
  }
  let score = 0;
  if (password.length >= 8) score += 1;
  if (password.length >= 12) score += 1;
  if (/[A-Z]/.test(password) && /[a-z]/.test(password)) score += 1;
  if (/\d/.test(password)) score += 1;
  if (/[^A-Za-z0-9]/.test(password)) score += 1;

  if (score <= 2) {
    return { score: 1, label: 'Lemah', barClass: 'bg-red-500', textClass: 'text-red-600 dark:text-red-400' };
  }
  if (score === 3) {
    return { score: 2, label: 'Cukup', barClass: 'bg-amber-500', textClass: 'text-amber-600 dark:text-amber-400' };
  }
  if (score === 4) {
    return { score: 3, label: 'Kuat', barClass: 'bg-blue-600', textClass: 'text-blue-700 dark:text-blue-400' };
  }
  return { score: 4, label: 'Sangat Kuat', barClass: 'bg-emerald-600', textClass: 'text-emerald-700 dark:text-emerald-400' };
}

export const SelfChangePasswordModal: React.FC<SelfChangePasswordModalProps> = ({
  isOpen,
  currentUser,
  onClose,
  onPasswordChanged
}) => {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [successInfo, setSuccessInfo] = useState<{
    source: 'supabase' | 'local_fallback';
    message: string;
    ephemeralPassword: string;
  } | null>(null);
  const [copiedSuccessPass, setCopiedSuccessPass] = useState(false);

  // Clear all in-memory password state whenever modal closes or opens
  useEffect(() => {
    if (!isOpen) {
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setShowCurrent(false);
      setShowNew(false);
      setShowConfirm(false);
      setIsSubmitting(false);
      setErrorMessage('');
      setSuccessInfo(null);
      setCopiedSuccessPass(false);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const strength = evaluatePasswordStrength(newPassword);
  const passwordsMatch =
    confirmPassword.length > 0 && newPassword.trim() === confirmPassword.trim();

  const handleClose = () => {
    if (isSubmitting) return;
    onClose();
  };

  const handleGenerate = () => {
    const generated = generateStrongPassword(12);
    setNewPassword(generated);
    setConfirmPassword(generated);
    setShowNew(true);
    setShowConfirm(true);
    setErrorMessage('');
  };

  const handleCopySavedPassword = async () => {
    if (!successInfo?.ephemeralPassword) return;
    try {
      await navigator.clipboard.writeText(successInfo.ephemeralPassword);
      setCopiedSuccessPass(true);
      window.setTimeout(() => setCopiedSuccessPass(false), 2000);
    } catch {
      // Clipboard API may be blocked in sandboxed iframe
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setErrorMessage('');

    const cleanNew = newPassword.trim();
    const cleanConfirm = confirmPassword.trim();

    if (!currentPassword) {
      setErrorMessage('Password saat ini wajib diisi untuk verifikasi identitas.');
      return;
    }

    if (cleanNew.length < 8) {
      setErrorMessage('Password baru minimal 8 karakter.');
      return;
    }

    if (cleanNew !== cleanConfirm) {
      setErrorMessage('Konfirmasi password baru tidak sama.');
      return;
    }

    if (cleanNew === currentPassword) {
      setErrorMessage('Password baru harus berbeda dari password saat ini.');
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await AuthService.changeOwnPassword({
        currentPassword,
        newPassword: cleanNew,
        currentUser
      });

      if (!res.success) {
        setErrorMessage(res.error || 'Gagal memperbarui password. Silakan coba lagi.');
        return;
      }

      const source = res.source || 'supabase';
      const successMessage =
        source === 'supabase'
          ? 'Password akun Anda berhasil diperbarui langsung di Supabase Auth dan siap digunakan di semua perangkat.'
          : 'Password akun lokal Anda berhasil diperbarui.';

      setSuccessInfo({
        source,
        message: successMessage,
        ephemeralPassword: cleanNew
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      onPasswordChanged?.(successMessage, source);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-xs"
      onClick={handleClose}
    >
      <div
        className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 max-w-md w-full overflow-hidden shadow-2xl animate-in fade-in zoom-in-95 duration-150"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between px-6 pt-5 pb-3 border-b border-slate-100 dark:border-slate-800">
          <div className="min-w-0">
            <h4 className="text-base font-extrabold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-[#002B66] dark:text-blue-400 shrink-0" />
              <span>Ganti Password Saya</span>
            </h4>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
              {currentUser.namaLengkap} (@{currentUser.username}) &bull; {currentUser.role}
            </p>
            {currentUser.email && (
              <p className="text-[11px] font-mono text-slate-400 dark:text-slate-500 truncate mt-0.5">
                {currentUser.email}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={handleClose}
            disabled={isSubmitting}
            className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-1 rounded-lg cursor-pointer shrink-0 disabled:opacity-50"
            aria-label="Tutup modal ganti password"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Success View */}
        {successInfo ? (
          <div className="px-6 py-5 space-y-4 text-xs">
            <div className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 flex items-start gap-3">
              <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-bold text-emerald-900 dark:text-emerald-200 text-sm">
                  Password Berhasil Diperbarui
                </p>
                <p className="text-emerald-800 dark:text-emerald-300 leading-relaxed">
                  {successInfo.message}
                </p>
              </div>
            </div>

            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold text-slate-600 dark:text-slate-300">
                  Salinan Sementara (hilang saat modal ditutup)
                </span>
                <button
                  type="button"
                  onClick={handleCopySavedPassword}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-bold text-[#002B66] dark:text-blue-300 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
                >
                  {copiedSuccessPass ? (
                    <>
                      <Check className="w-3 h-3 text-emerald-600" />
                      <span>Tersalin</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" />
                      <span>Salin</span>
                    </>
                  )}
                </button>
              </div>
              <p className="font-mono text-sm font-semibold text-slate-900 dark:text-slate-100 bg-white dark:bg-slate-900 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 select-all break-all">
                {successInfo.ephemeralPassword}
              </p>
            </div>

            <div className="flex justify-end pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={handleClose}
                className="px-5 py-2 rounded-xl bg-[#002B66] hover:bg-blue-900 text-white font-bold text-xs cursor-pointer transition-colors"
              >
                Selesai
              </button>
            </div>
          </div>
        ) : (
          /* Form View */
          <form onSubmit={handleSubmit} noValidate className="px-6 py-4 space-y-4 text-xs">
            <div className="p-3 rounded-xl bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200/80 dark:border-blue-900/50 text-[11px] text-blue-900 dark:text-blue-200 leading-relaxed flex items-start gap-2.5">
              <ShieldCheck className="w-4 h-4 text-[#002B66] dark:text-blue-400 shrink-0 mt-0.5" />
              <span>
                Perubahan disimpan terenkripsi langsung ke database akun Anda (<strong>Supabase Auth</strong>) tanpa perlu bantuan Super Admin. Gunakan password baru tersebut saat login berikutnya.
              </span>
            </div>

            {/* Password Saat Ini */}
            <div>
              <label
                htmlFor="self-current-password"
                className="block font-bold text-slate-700 dark:text-slate-200 mb-1"
              >
                Password Saat Ini <span className="text-red-500">*</span>
              </label>
              <div className="relative">
                <Lock className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="self-current-password"
                  type={showCurrent ? 'text' : 'password'}
                  value={currentPassword}
                  onChange={e => {
                    setCurrentPassword(e.target.value);
                    if (errorMessage) setErrorMessage('');
                  }}
                  placeholder="Masukkan password Anda sekarang"
                  className="w-full pl-9 pr-9 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-800"
                  autoComplete="current-password"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowCurrent(prev => !prev)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                  aria-label={showCurrent ? 'Sembunyikan password saat ini' : 'Tampilkan password saat ini'}
                >
                  {showCurrent ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {/* Password Baru */}
            <div>
              <div className="flex items-center justify-between mb-1">
                <label
                  htmlFor="self-new-password"
                  className="font-bold text-slate-700 dark:text-slate-200"
                >
                  Password Baru <span className="text-red-500">*</span>
                </label>
                <button
                  type="button"
                  onClick={handleGenerate}
                  className="text-[11px] font-bold text-[#002B66] dark:text-blue-400 hover:underline inline-flex items-center gap-1 cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>Buat Otomatis</span>
                </button>
              </div>
              <div className="relative">
                <input
                  id="self-new-password"
                  type={showNew ? 'text' : 'password'}
                  value={newPassword}
                  onChange={e => {
                    setNewPassword(e.target.value);
                    if (errorMessage) setErrorMessage('');
                  }}
                  placeholder="Minimal 8 karakter (huruf, angka, simbol)"
                  className="w-full pl-3 pr-9 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-mono focus:outline-none focus:ring-2 focus:ring-blue-800"
                  autoComplete="new-password"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowNew(prev => !prev)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                  aria-label={showNew ? 'Sembunyikan password baru' : 'Tampilkan password baru'}
                >
                  {showNew ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>

              {newPassword.length > 0 && (
                <div className="mt-2 space-y-1">
                  <div className="grid grid-cols-4 gap-1">
                    {[1, 2, 3, 4].map(level => (
                      <div
                        key={level}
                        className={`h-1.5 rounded-full transition-colors ${
                          level <= strength.score
                            ? strength.barClass
                            : 'bg-slate-200 dark:bg-slate-700'
                        }`}
                      />
                    ))}
                  </div>
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-slate-500 dark:text-slate-400">Kekuatan password</span>
                    <span className={`font-bold ${strength.textClass}`}>{strength.label}</span>
                  </div>
                </div>
              )}
            </div>

            {/* Konfirmasi Password Baru */}
            <div>
              <label
                htmlFor="self-confirm-password"
                className="block font-bold text-slate-700 dark:text-slate-200 mb-1"
              >
                Konfirmasi Password Baru <span className="text-red-500">*</span>
              </label>
              <div className="relative">
                <input
                  id="self-confirm-password"
                  type={showConfirm ? 'text' : 'password'}
                  value={confirmPassword}
                  onChange={e => {
                    setConfirmPassword(e.target.value);
                    if (errorMessage) setErrorMessage('');
                  }}
                  placeholder="Ulangi password baru"
                  className="w-full pl-3 pr-9 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-mono focus:outline-none focus:ring-2 focus:ring-blue-800"
                  autoComplete="new-password"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowConfirm(prev => !prev)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                  aria-label={showConfirm ? 'Sembunyikan konfirmasi password' : 'Tampilkan konfirmasi password'}
                >
                  {showConfirm ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              {confirmPassword.length > 0 && (
                <p
                  className={`mt-1 text-[11px] font-semibold ${
                    passwordsMatch
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-red-600 dark:text-red-400'
                  }`}
                >
                  {passwordsMatch ? 'Konfirmasi password cocok.' : 'Konfirmasi password belum cocok.'}
                </p>
              )}
            </div>

            {errorMessage && (
              <div
                role="alert"
                className="p-2.5 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 font-semibold flex items-start gap-2"
              >
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{errorMessage}</span>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={handleClose}
                disabled={isSubmitting}
                className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold text-xs text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={isSubmitting}
                className="px-4 py-2 rounded-xl bg-[#002B66] hover:bg-blue-900 text-white font-bold text-xs shadow-xs cursor-pointer transition-colors disabled:opacity-60"
              >
                {isSubmitting ? 'Menyimpan...' : 'Simpan Password Baru'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
