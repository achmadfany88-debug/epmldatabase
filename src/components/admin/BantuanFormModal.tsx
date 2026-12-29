/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useMemo } from 'react';
import { WILAYAH_JAWA_TIMUR, WILAYAH_KERJA_KPW_JATIM } from '../../data/initialData';
import { StorageService } from '../../services/storageService';
import { compressImageFile } from '../../utils/imageCompression';
import {
  generateUniqueFormBantuanId,
  reyearDraftBantuanId
} from '../../utils/bantuanIdGenerator';
import {
  DRIVE_PHOTO_ARCHIVE_ROOT_URL,
  syncRecipientPhotosToGoogleDrive,
  getActiveBudgetYear,
  setActiveBudgetYear,
  getYearlyFoldersRegistry,
  ensureYearlyArchiveFoldersForYear,
  getAccessToken
} from '../../services/googleDriveService';
import { GoogleDriveConnectButton } from '../common/GoogleDriveConnectButton';
import { MultiPhotoUploader } from '../common/MultiPhotoUploader';
import { ImageLightboxModal } from '../common/ImageLightboxModal';
import { QrStickerDesignCard } from './PrintQrStickerModal';
import { 
  BantuanItem, 
  BentukBantuan, 
  ItemBarangVendor, 
  JenisBarang, 
  KategoriBantuan, 
  KategoriSumberBantuan,
  KategoriLembaga, 
  RekananVendorBantuan,
  SpesifikasiItemBarang,
  StatusAsesmen, 
  StatusKondisiFisik, 
  StatusPembayaranVendor,
  StatusTahap,
  VendorItem 
} from '../../types';
import { 
  X, 
  Plus, 
  Trash2, 
  Upload, 
  MapPin, 
  Navigation, 
  CheckCircle, 
  Image as ImageIcon,
  Building2,
  Lock,
  Tag,
  Check,
  CheckSquare,
  Square,
  Phone,
  Info,
  Layers,
  Sparkles,
  RefreshCw,
  Package,
  Coins,
  QrCode,
  FolderOpen,
  ExternalLink,
  Calendar
} from 'lucide-react';

const isoToDdMmYyyy = (iso?: string): string => {
  if (!iso) return '';
  const trimmed = iso.trim();
  const isoMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) {
    return `${isoMatch[3]}/${isoMatch[2]}/${isoMatch[1]}`;
  }
  const dmyMatch = trimmed.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (dmyMatch) return trimmed;
  return '';
};

const ddMmYyyyToIso = (value: string): string | null => {
  const trimmed = value.trim();
  if (!trimmed) return '';
  const dmy = trimmed.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (dmy) {
    const day = parseInt(dmy[1], 10);
    const month = parseInt(dmy[2], 10);
    const year = parseInt(dmy[3], 10);
    if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
      return null;
    }
    const probe = new Date(year, month - 1, day);
    if (
      probe.getFullYear() !== year ||
      probe.getMonth() !== month - 1 ||
      probe.getDate() !== day
    ) {
      return null;
    }
    return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }
  const iso = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso) return trimmed;
  return null;
};

const formatDdMmYyyyInput = (nextRaw: string, prevRaw: string): string => {
  if (nextRaw.length < prevRaw.length) {
    return nextRaw.replace(/[^0-9/]/g, '').slice(0, 10);
  }
  const digits = nextRaw.replace(/\D/g, '').slice(0, 8);
  if (digits.length <= 2) return digits;
  if (digits.length <= 4) return `${digits.slice(0, 2)}/${digits.slice(2)}`;
  return `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4)}`;
};

interface BantuanFormModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (item: BantuanItem) => void;
  initialItem?: BantuanItem | null;
  actorName: string;
}

export const BantuanFormModal: React.FC<BantuanFormModalProps> = ({
  isOpen,
  onClose,
  onSave,
  initialItem,
  actorName
}) => {
  const [formData, setFormData] = useState<Partial<BantuanItem>>(() => {
    const activeYr = getActiveBudgetYear();
    return {
      id: generateUniqueFormBantuanId(
        activeYr,
        StorageService.getBantuanList().map(b => b.id)
      ),
      namaPenerima: '',
      picAsesmen: actorName || 'Dimas Wicaksono, S.E.',
      kategoriInisiatif: 'BI Driven',
      statusAsesmen: 'Asesmen',
      alamat: '',
      kabupatenKota: 'Kota Surabaya',
      latitude: -7.2575,
      longitude: 112.7521,
      noHp: '081234567890',
      kategoriLembaga: 'Sekolah / Pesantren',
      kategoriBantuan: 'Edukasi',
      bentukBantuan: 'Barang',
      jenisBarang: 'Personal Computer / Laptop',
      detailBantuan: '',
      qty: 1,
      satuan: 'Unit',
      vendorPenyedia: '',
      hargaSatuan: 0,
      nominalBantuan: 0,
      statusTahap: 'Asesmen',
      statusPembayaranVendor: 'Belum Dibayar',
      statusKondisiFisik: 'Belum Diterima / Tahap Asesmen',
      catatanKondisiFisik: '',
      tanggalPencatatan: new Date().toISOString().slice(0, 10),
      tanggalSurvei: '',
      tanggalPenyaluran: '',
      tanggalJadwalMonitoring: '',
      triwulan: '',
      tahun: activeYr,
      fotoPenerimaUrl: '',
      buktiPenyaluranVendorUrl: '',
      buktiSerahTerimaBastUrl: '',
      fotoMonitoringUrl: ''
    };
  });

  const [tanggalPencatatanInput, setTanggalPencatatanInput] = useState<string>(() =>
    isoToDdMmYyyy(new Date().toISOString().slice(0, 10))
  );
  const [tanggalSurveiInput, setTanggalSurveiInput] = useState<string>('');
  const [tanggalPenyaluranInput, setTanggalPenyaluranInput] = useState<string>('');
  const [dateFieldErrors, setDateFieldErrors] = useState<{ pencatatan?: string; survei?: string; penyaluran?: string }>({});

  const [vendorItems, setVendorItems] = useState<ItemBarangVendor[]>([]);

  // Registered vendors in system for quick selection
  const [registeredVendors, setRegisteredVendors] = useState<VendorItem[]>(() => StorageService.getVendors());

  // Multiple Choice Jenis Barang
  const [selectedJenisBarang, setSelectedJenisBarang] = useState<JenisBarang[]>(['Personal Computer / Laptop']);

  // Dedicated Specifications for EACH selected item type
  const [spesifikasiList, setSpesifikasiList] = useState<SpesifikasiItemBarang[]>([
    {
      jenisBarang: 'Personal Computer / Laptop',
      deskripsi: ''
    }
  ]);

  // Nested Item definition for vendor
  interface FormVendorItem {
    id: string;
    namaBarang: string;
    spesifikasi: string;
    qty: number | '';
    satuan: string;
    hargaSatuan: number | '';
  }

  // Multi-Vendor list with nested items for this recipient
  interface FormRekananVendor {
    id: string;
    namaVendor: string;
    kategoriPengadaan: (JenisBarang | string)[];
    kontak: string;
    pic: string;
    kategoriPajak: 'PKP' | 'Non-PKP';
    catatan?: string;
    items: FormVendorItem[];
  }

  const [prognosaItems, setPrognosaItems] = useState<FormVendorItem[]>([
    {
      id: `prg-${Date.now()}-1`,
      namaBarang: '',
      spesifikasi: '',
      qty: '',
      satuan: 'Unit',
      hargaSatuan: ''
    }
  ]);
  const [transitionNotice, setTransitionNotice] = useState<string>('');

  const [rekananVendors, setRekananVendors] = useState<FormRekananVendor[]>([
    {
      id: `vnd-${Date.now()}-1`,
      namaVendor: '',
      kategoriPengadaan: ['Personal Computer / Laptop'],
      kontak: '',
      pic: '',
      kategoriPajak: 'PKP',
      catatan: '',
      items: [
        {
          id: `itm-${Date.now()}-1`,
          namaBarang: '',
          spesifikasi: '',
          qty: '',
          satuan: 'Unit',
          hargaSatuan: ''
        }
      ]
    }
  ]);

  // Documentation Photo Lists (Up to 7 photos for each stage)
  const [fotoPenerimaList, setFotoPenerimaList] = useState<string[]>([]);
  const [buktiPenyaluranVendorList, setBuktiPenyaluranVendorList] = useState<string[]>([]);
  const [buktiSerahTerimaBastList, setBuktiSerahTerimaBastList] = useState<string[]>([]);
  const [fotoMonitoringList, setFotoMonitoringList] = useState<string[]>([]);

  // Lightbox Zoom Modal State
  const [lightboxState, setLightboxState] = useState<{ isOpen: boolean; url: string; caption: string }>({
    isOpen: false,
    url: '',
    caption: ''
  });
  const [isSyncingDrive, setIsSyncingDrive] = useState(false);
  const [driveSyncStatus, setDriveSyncStatus] = useState('');

  useEffect(() => {
    setRegisteredVendors(StorageService.getVendors());

    if (initialItem) {
      const initialRecordDate =
        initialItem.tanggalPencatatan ||
        (initialItem.createdAt ? initialItem.createdAt.slice(0, 10) : new Date().toISOString().slice(0, 10));
      const initialSurveyDate =
        initialItem.tanggalSurvei ||
        ((initialItem.kategoriInisiatif || 'BI Driven') === 'BI Driven' ? initialItem.tanggalPencatatan || '' : '');
      setFormData({
        ...initialItem,
        tanggalPencatatan: initialRecordDate,
        tanggalSurvei: initialSurveyDate,
        triwulan: initialItem.triwulan || ''
      });
      setTanggalPencatatanInput(isoToDdMmYyyy(initialRecordDate));
      setTanggalSurveiInput(isoToDdMmYyyy(initialSurveyDate));
      setTanggalPenyaluranInput(isoToDdMmYyyy(initialItem.tanggalPenyaluran));
      setDateFieldErrors({});
      setVendorItems(initialItem.daftarBarangVendor || []);

      // Initialize photo lists (up to 7 photos per category)
      setFotoPenerimaList(
        initialItem.fotoPenerimaList && initialItem.fotoPenerimaList.length > 0
          ? initialItem.fotoPenerimaList
          : (initialItem.fotoPenerimaUrl ? [initialItem.fotoPenerimaUrl] : [])
      );
      setBuktiPenyaluranVendorList(
        initialItem.buktiPenyaluranVendorList && initialItem.buktiPenyaluranVendorList.length > 0
          ? initialItem.buktiPenyaluranVendorList
          : (initialItem.buktiPenyaluranVendorUrl ? [initialItem.buktiPenyaluranVendorUrl] : [])
      );
      setBuktiSerahTerimaBastList(
        initialItem.buktiSerahTerimaBastList && initialItem.buktiSerahTerimaBastList.length > 0
          ? initialItem.buktiSerahTerimaBastList
          : (initialItem.buktiSerahTerimaBastUrl ? [initialItem.buktiSerahTerimaBastUrl] : [])
      );
      setFotoMonitoringList(
        initialItem.fotoMonitoringList && initialItem.fotoMonitoringList.length > 0
          ? initialItem.fotoMonitoringList
          : (initialItem.fotoMonitoringUrl ? [initialItem.fotoMonitoringUrl] : [])
      );

      // Initialize multiple choice Jenis Barang
      const jenisArr: JenisBarang[] = (initialItem.daftarJenisBarang && initialItem.daftarJenisBarang.length > 0)
        ? initialItem.daftarJenisBarang
        : (initialItem.jenisBarang ? [initialItem.jenisBarang] : ['Personal Computer / Laptop']);
      setSelectedJenisBarang(jenisArr);

      // Initialize specifications for each selected item type
      if (initialItem.spesifikasiBarangList && initialItem.spesifikasiBarangList.length > 0) {
        setSpesifikasiList(initialItem.spesifikasiBarangList);
      } else {
        const specs: SpesifikasiItemBarang[] = jenisArr.map(j => ({
          jenisBarang: j,
          deskripsi: initialItem.detailBantuan || ''
        }));
        setSpesifikasiList(specs);
      }

      setTransitionNotice('');

      // Initialize Prognosa items vs Multi-Vendor list with nested items
      const isInitialApproved = (initialItem.statusAsesmen || 'Disetujui') === 'Disetujui';

      if (initialItem.daftarVendor && initialItem.daftarVendor.length > 0 && isInitialApproved) {
        const mappedVendors: FormRekananVendor[] = initialItem.daftarVendor.map((v, vIdx) => {
          let vItems: FormVendorItem[] = [];
          if (v.items && v.items.length > 0) {
            vItems = v.items.map((it, itmIdx) => ({
              id: it.id || `itm-${vIdx}-${itmIdx}`,
              namaBarang: it.namaBarang,
              spesifikasi: it.spesifikasi || '',
              qty: it.qty,
              satuan: it.satuan || 'Unit',
              hargaSatuan: it.hargaSatuan
            }));
          } else if (vIdx === 0 && initialItem.daftarBarangVendor && initialItem.daftarBarangVendor.length > 0) {
            vItems = initialItem.daftarBarangVendor.map((it, itmIdx) => ({
              id: it.id || `itm-${vIdx}-${itmIdx}`,
              namaBarang: it.namaBarang,
              spesifikasi: it.spesifikasi || '',
              qty: it.qty,
              satuan: it.satuan || 'Unit',
              hargaSatuan: it.hargaSatuan
            }));
          } else {
            vItems = [
              {
                id: `itm-${Date.now()}-${vIdx}-1`,
                namaBarang: (v.kategoriPengadaan && v.kategoriPengadaan[0]) || '',
                spesifikasi: '',
                qty: initialItem.qty || '',
                satuan: initialItem.satuan || 'Unit',
                hargaSatuan: initialItem.hargaSatuan || ''
              }
            ];
          }

          return {
            id: v.id || `vnd-${Date.now()}-${vIdx}`,
            namaVendor: v.namaVendor || '',
            kategoriPengadaan: v.kategoriPengadaan && v.kategoriPengadaan.length > 0 ? v.kategoriPengadaan : [...jenisArr],
            kontak: v.kontak || '',
            pic: v.pic || '',
            kategoriPajak: v.kategoriPajak || 'PKP',
            catatan: v.catatan || '',
            items: vItems
          };
        });
        setRekananVendors(mappedVendors);
        const flattened = mappedVendors.flatMap(v => v.items);
        setPrognosaItems(
          flattened.length > 0
            ? flattened.map((it, idx) => ({ ...it, id: it.id || `prg-${Date.now()}-${idx}` }))
            : [
                {
                  id: `prg-${Date.now()}-1`,
                  namaBarang: '',
                  spesifikasi: '',
                  qty: '',
                  satuan: 'Unit',
                  hargaSatuan: ''
                }
              ]
        );
      } else if (initialItem.vendorPenyedia && isInitialApproved) {
        let vItems: FormVendorItem[] = [];
        if (initialItem.daftarBarangVendor && initialItem.daftarBarangVendor.length > 0) {
          vItems = initialItem.daftarBarangVendor.map((it, itmIdx) => ({
            id: it.id || `itm-0-${itmIdx}`,
            namaBarang: it.namaBarang,
            spesifikasi: it.spesifikasi || '',
            qty: it.qty,
            satuan: it.satuan || 'Unit',
            hargaSatuan: it.hargaSatuan
          }));
        } else {
          vItems = [
            {
              id: `itm-${Date.now()}-1`,
              namaBarang: '',
              spesifikasi: '',
              qty: initialItem.qty || '',
              satuan: initialItem.satuan || 'Unit',
              hargaSatuan: initialItem.hargaSatuan || ''
            }
          ];
        }

        setRekananVendors([
          {
            id: `vnd-${Date.now()}-1`,
            namaVendor: initialItem.vendorPenyedia,
            kategoriPengadaan: [...jenisArr],
            kontak: '',
            pic: '',
            kategoriPajak: 'PKP',
            catatan: '',
            items: vItems
          }
        ]);
        setPrognosaItems(vItems.map((it, idx) => ({ ...it, id: it.id || `prg-${Date.now()}-${idx}` })));
      } else {
        // Initial record is in Prognosa mode (Asesmen / Menunggu Tindak Lanjut / Ditolak) or has no vendor yet
        const loadedPrognosaItems: FormVendorItem[] =
          initialItem.daftarBarangVendor && initialItem.daftarBarangVendor.length > 0
            ? initialItem.daftarBarangVendor.map((it, idx) => ({
                id: it.id || `prg-${Date.now()}-${idx}`,
                namaBarang: it.namaBarang || jenisArr[0] || 'Barang Bantuan',
                spesifikasi: it.spesifikasi || '',
                qty: it.qty ?? '',
                satuan: it.satuan || initialItem.satuan || 'Unit',
                hargaSatuan: it.hargaSatuan ?? ''
              }))
            : [
                {
                  id: `prg-${Date.now()}-1`,
                  namaBarang: '',
                  spesifikasi: initialItem.detailBantuan || '',
                  qty: initialItem.qty || '',
                  satuan: initialItem.satuan || 'Unit',
                  hargaSatuan: initialItem.hargaSatuan || ''
                }
              ];

        setPrognosaItems(loadedPrognosaItems);
        setRekananVendors([
          {
            id: `vnd-${Date.now()}-1`,
            namaVendor: isInitialApproved ? (initialItem.vendorPenyedia || '') : '',
            kategoriPengadaan: [...jenisArr],
            kontak: '',
            pic: '',
            kategoriPajak: 'PKP',
            catatan: '',
            items: loadedPrognosaItems.map((it, idx) => ({
              ...it,
              id: `itm-${Date.now()}-${idx}`
            }))
          }
        ]);
      }
    } else {
      const activeYr = getActiveBudgetYear();
      const todayIso = new Date().toISOString().slice(0, 10);
      setTransitionNotice('');
      setDateFieldErrors({});
      setTanggalPencatatanInput(isoToDdMmYyyy(todayIso));
      setTanggalSurveiInput('');
      setTanggalPenyaluranInput('');
      setFormData({
        id: generateUniqueFormBantuanId(
          activeYr,
          StorageService.getBantuanList().map(b => b.id)
        ),
        namaPenerima: '',
        picAsesmen: actorName || 'Dimas Wicaksono, S.E.',
        kategoriInisiatif: 'BI Driven',
        statusAsesmen: 'Asesmen',
        alamat: '',
        kabupatenKota: 'Kota Surabaya',
        latitude: -7.2575,
        longitude: 112.7521,
        noHp: '081234567890',
        kategoriLembaga: 'Sekolah / Pesantren',
        kategoriBantuan: 'Edukasi',
        bentukBantuan: 'Barang',
        jenisBarang: 'Personal Computer / Laptop',
        detailBantuan: '',
        qty: 1,
        satuan: 'Unit',
        vendorPenyedia: '',
        hargaSatuan: 0,
        nominalBantuan: 0,
        statusTahap: 'Asesmen',
        statusPembayaranVendor: 'Belum Dibayar',
        statusKondisiFisik: 'Belum Diterima / Tahap Asesmen',
        catatanKondisiFisik: '',
        tanggalPencatatan: todayIso,
        tanggalSurvei: '',
        tanggalPenyaluran: '',
        tanggalJadwalMonitoring: '',
        triwulan: '',
        tahun: activeYr,
        fotoPenerimaUrl: '',
        buktiPenyaluranVendorUrl: '',
        buktiSerahTerimaBastUrl: '',
        fotoMonitoringUrl: ''
      });
      setVendorItems([]);
      setSelectedJenisBarang(['Personal Computer / Laptop']);
      setSpesifikasiList([
        {
          jenisBarang: 'Personal Computer / Laptop',
          deskripsi: ''
        }
      ]);
      setPrognosaItems([
        {
          id: `prg-${Date.now()}-1`,
          namaBarang: '',
          spesifikasi: '',
          qty: '',
          satuan: 'Unit',
          hargaSatuan: ''
        }
      ]);
      setRekananVendors([
        {
          id: `vnd-${Date.now()}-1`,
          namaVendor: '',
          kategoriPengadaan: ['Personal Computer / Laptop'],
          kontak: '',
          pic: '',
          kategoriPajak: 'PKP',
          catatan: '',
          items: [
            {
              id: `itm-${Date.now()}-1`,
              namaBarang: '',
              spesifikasi: '',
              qty: '',
              satuan: 'Unit',
              hargaSatuan: ''
            }
          ]
        }
      ]);
      setFotoPenerimaList([]);
      setBuktiPenyaluranVendorList([]);
      setBuktiSerahTerimaBastList([]);
      setFotoMonitoringList([]);
    }
  }, [initialItem, isOpen, actorName]);

  const isVendorMode = formData.statusAsesmen === 'Disetujui';
  const isRejectedMode = formData.statusAsesmen === 'Ditolak';
  const isPrognosaMode = !isVendorMode && !isRejectedMode;
  const isEksternalKategori = (formData.kategoriInisiatif || 'BI Driven') === 'Eksternal';

  // Real-time calculated Total Nominal (from Vendor items when Diterima/Disetujui, or Prognosa items when Asesmen/Menunggu Tindak Lanjut)
  const totalNominalBantuan = useMemo(() => {
    let total = 0;
    if (isVendorMode) {
      rekananVendors.forEach(vnd => {
        (vnd.items || []).forEach(itm => {
          const q = typeof itm.qty === 'number' ? itm.qty : parseInt(String(itm.qty), 10) || 0;
          const h = typeof itm.hargaSatuan === 'number' ? itm.hargaSatuan : parseInt(String(itm.hargaSatuan), 10) || 0;
          total += q * h;
        });
      });
    } else {
      prognosaItems.forEach(itm => {
        const q = typeof itm.qty === 'number' ? itm.qty : parseInt(String(itm.qty), 10) || 0;
        const h = typeof itm.hargaSatuan === 'number' ? itm.hargaSatuan : parseInt(String(itm.hargaSatuan), 10) || 0;
        total += q * h;
      });
    }
    return total;
  }, [isVendorMode, rekananVendors, prognosaItems]);

  // Real-time calculated Total QTY
  const totalQtyBantuan = useMemo(() => {
    let total = 0;
    if (isVendorMode) {
      rekananVendors.forEach(vnd => {
        (vnd.items || []).forEach(itm => {
          const q = typeof itm.qty === 'number' ? itm.qty : parseInt(String(itm.qty), 10) || 0;
          total += q;
        });
      });
    } else {
      prognosaItems.forEach(itm => {
        const q = typeof itm.qty === 'number' ? itm.qty : parseInt(String(itm.qty), 10) || 0;
        total += q;
      });
    }
    return total || 1;
  }, [isVendorMode, rekananVendors, prognosaItems]);

  if (!isOpen) return null;

  // Auto update coordinates when Kabupaten changes
  const handleKabupatenChange = (kab: string) => {
    const wil = WILAYAH_JAWA_TIMUR.find(w => w.nama === kab);
    setFormData(prev => ({
      ...prev,
      kabupatenKota: kab,
      latitude: wil ? wil.lat : prev.latitude,
      longitude: wil ? wil.lng : prev.longitude
    }));
  };

  // Handle Multiple Choice Jenis Barang (synced directly into Prognosa items when in Prognosa mode)
  const handleToggleJenisBarang = (item: JenisBarang) => {
    const isSelected = selectedJenisBarang.includes(item);
    if (isSelected) {
      if (selectedJenisBarang.length === 1) return; // minimal 1 jenis barang terpilih
      const updated = selectedJenisBarang.filter(j => j !== item);
      setSelectedJenisBarang(updated);
      setSpesifikasiList(prev => prev.filter(s => s.jenisBarang !== item));
      if (isPrognosaMode) {
        setPrognosaItems(prev => {
          if (prev.length <= 1) return prev;
          const idx = prev.findIndex(
            p =>
              p.namaBarang.trim().toLowerCase() === item.toLowerCase() &&
              !p.spesifikasi.trim() &&
              (p.qty === '' || Number(p.qty) === 0) &&
              (p.hargaSatuan === '' || Number(p.hargaSatuan) === 0)
          );
          if (idx === -1) return prev;
          return prev.filter((_, i) => i !== idx);
        });
      }
    } else {
      const updated = [...selectedJenisBarang, item];
      setSelectedJenisBarang(updated);
      setSpesifikasiList(prev => [
        ...prev,
        {
          jenisBarang: item,
          deskripsi: ''
        }
      ]);
      if (isPrognosaMode) {
        setPrognosaItems(prev => {
          const alreadyExists = prev.some(
            p => p.namaBarang.trim().toLowerCase() === item.toLowerCase()
          );
          if (alreadyExists) return prev;
          if (
            prev.length === 1 &&
            !prev[0].namaBarang.trim() &&
            !prev[0].spesifikasi.trim() &&
            (prev[0].qty === '' || Number(prev[0].qty) === 0) &&
            (prev[0].hargaSatuan === '' || Number(prev[0].hargaSatuan) === 0)
          ) {
            return [{ ...prev[0], namaBarang: item }];
          }
          return [
            ...prev,
            {
              id: `prg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              namaBarang: item,
              spesifikasi: '',
              qty: '',
              satuan: 'Unit',
              hargaSatuan: ''
            }
          ];
        });
      }
    }
  };

  // Handle Status Asesmen switch: seamlessly migrate Prognosa <-> Vendor data
  const handleStatusAsesmenChange = (nextStatus: StatusAsesmen) => {
    const prevWasApproved = formData.statusAsesmen === 'Disetujui';
    const nextIsApproved = nextStatus === 'Disetujui';

    if (!prevWasApproved && nextIsApproved) {
      // Carry over all inputted Prognosa items directly into Vendor #1 and replace Prognosa section
      const migratedItems: FormVendorItem[] =
        prognosaItems.length > 0
          ? prognosaItems.map((it, idx) => ({
              id: it.id || `itm-${Date.now()}-${idx + 1}`,
              namaBarang: it.namaBarang,
              spesifikasi: it.spesifikasi,
              qty: it.qty,
              satuan: it.satuan || 'Unit',
              hargaSatuan: it.hargaSatuan
            }))
          : [
              {
                id: `itm-${Date.now()}-1`,
                namaBarang: '',
                spesifikasi: '',
                qty: '',
                satuan: 'Unit',
                hargaSatuan: ''
              }
            ];

      setRekananVendors(prev => {
        if (prev.length === 0) {
          return [
            {
              id: `vnd-${Date.now()}-1`,
              namaVendor: '',
              kategoriPengadaan: [...selectedJenisBarang],
              kontak: '',
              pic: '',
              kategoriPajak: 'PKP',
              catatan: '',
              items: migratedItems
            }
          ];
        }
        const first = prev[0];
        return [
          {
            ...first,
            kategoriPengadaan:
              first.kategoriPengadaan && first.kategoriPengadaan.length > 0
                ? first.kategoriPengadaan
                : [...selectedJenisBarang],
            items: migratedItems
          },
          ...prev.slice(1)
        ];
      });

      setFormData(prev => ({
        ...prev,
        statusAsesmen: nextStatus,
        statusTahap: prev.statusTahap === 'Asesmen' ? 'Pengadaan' : prev.statusTahap
      }));
      setTransitionNotice(
        'Status berganti menjadi Diterima / Disetujui: bagian Input Prognosa otomatis digantikan oleh bagian Vendor dan seluruh rincian barang prognosa telah diperbarui ke dalam Vendor Rekanan #1.'
      );
      return;
    }

    if (prevWasApproved && !nextIsApproved) {
      // Preserve items from Vendor back into Prognosa and hide vendor information
      const flattenedItems: FormVendorItem[] = rekananVendors.flatMap(v => v.items || []);
      if (flattenedItems.length > 0) {
        setPrognosaItems(
          flattenedItems.map((it, idx) => ({
            ...it,
            id: it.id || `prg-${Date.now()}-${idx + 1}`
          }))
        );
      }

      setFormData(prev => ({
        ...prev,
        statusAsesmen: nextStatus,
        statusPembayaranVendor: 'Belum Dibayar',
        statusTahap: prev.statusTahap === 'Pengadaan' ? 'Asesmen' : prev.statusTahap
      }));
      setTransitionNotice('');
      return;
    }

    setFormData(prev => ({
      ...prev,
      statusAsesmen: nextStatus
    }));
  };

  // Prognosa Item Actions (used during Asesmen / Menunggu Tindak Lanjut)
  const handleAddPrognosaItem = () => {
    setPrognosaItems(prev => [
      ...prev,
      {
        id: `prg-${Date.now()}-${prev.length + 1}`,
        namaBarang: '',
        spesifikasi: '',
        qty: '',
        satuan: 'Unit',
        hargaSatuan: ''
      }
    ]);
  };

  const handleRemovePrognosaItem = (itemIdx: number) => {
    setPrognosaItems(prev => {
      if (prev.length <= 1) {
        return [
          {
            id: `prg-${Date.now()}-1`,
            namaBarang: '',
            spesifikasi: '',
            qty: '',
            satuan: 'Unit',
            hargaSatuan: ''
          }
        ];
      }
      return prev.filter((_, i) => i !== itemIdx);
    });
  };

  const handleUpdatePrognosaItem = (
    itemIdx: number,
    field: keyof FormVendorItem,
    value: any
  ) => {
    setPrognosaItems(prev => {
      const next = [...prev];
      if (!next[itemIdx]) return prev;
      next[itemIdx] = {
        ...next[itemIdx],
        [field]: value
      };
      return next;
    });
  };

  // Multi-Vendor Actions
  const handleAddVendor = () => {
    setRekananVendors(prev => [
      ...prev,
      {
        id: `vnd-${Date.now()}-${prev.length + 1}`,
        namaVendor: '',
        kategoriPengadaan: [...selectedJenisBarang],
        kontak: '',
        pic: '',
        kategoriPajak: 'PKP',
        catatan: '',
        items: [
          {
            id: `itm-${Date.now()}-1`,
            namaBarang: '',
            spesifikasi: '',
            qty: '',
            satuan: 'Unit',
            hargaSatuan: ''
          }
        ]
      }
    ]);
  };

  const handleRemoveVendor = (index: number) => {
    if (rekananVendors.length <= 1) {
      setRekananVendors([
        {
          id: `vnd-${Date.now()}-1`,
          namaVendor: '',
          kategoriPengadaan: [...selectedJenisBarang],
          kontak: '',
          pic: '',
          kategoriPajak: 'PKP',
          catatan: '',
          items: [
            {
              id: `itm-${Date.now()}-1`,
              namaBarang: '',
              spesifikasi: '',
              qty: '',
              satuan: 'Unit',
              hargaSatuan: ''
            }
          ]
        }
      ]);
      return;
    }
    setRekananVendors(prev => prev.filter((_, i) => i !== index));
  };

  const handleUpdateVendorField = (index: number, field: keyof FormRekananVendor, value: unknown) => {
    setRekananVendors(prev => {
      const next = [...prev];
      next[index] = { ...next[index], [field]: value };
      return next;
    });
  };
  const handleUpdateVendor = handleUpdateVendorField;

  const handleSelectRegisteredVendor = (index: number, vendorName: string) => {
    const match = registeredVendors.find(v => v.namaVendor === vendorName);
    if (match) {
      const matchedCategories: (JenisBarang | string)[] = [];
      JENIS_BARANG_OPTIONS.forEach(opt => {
        if (match.barangJasa.toLowerCase().includes(opt.toLowerCase())) {
          matchedCategories.push(opt);
        }
      });
      const finalCats = matchedCategories.length > 0 ? matchedCategories : [...selectedJenisBarang];

      setRekananVendors(prev => {
        const next = [...prev];
        next[index] = {
          ...next[index],
          namaVendor: match.namaVendor,
          kontak: match.noKontak || match.email || '',
          pic: match.namaPic || '',
          kategoriPajak: match.kategoriVendor || 'PKP',
          kategoriPengadaan: finalCats
        };
        return next;
      });
    } else {
      handleUpdateVendorField(index, 'namaVendor', vendorName);
    }
  };

  const handleToggleVendorKategori = (vendorIdx: number, cat: JenisBarang) => {
    setRekananVendors(prev => {
      const next = [...prev];
      const currentCats = next[vendorIdx].kategoriPengadaan || [];
      const exists = currentCats.includes(cat);
      const updatedCats = exists
        ? currentCats.filter(c => c !== cat)
        : [...currentCats, cat];
      next[vendorIdx] = { ...next[vendorIdx], kategoriPengadaan: updatedCats };
      return next;
    });
  };

  const handleSyncVendorKategoriWithBantuan = (vendorIdx: number) => {
    setRekananVendors(prev => {
      const next = [...prev];
      next[vendorIdx] = { ...next[vendorIdx], kategoriPengadaan: [...selectedJenisBarang] };
      return next;
    });
  };

  // Manage items directly under each vendor
  const handleAddItemToVendor = (vendorIdx: number) => {
    setRekananVendors(prev => {
      const next = [...prev];
      const vendor = next[vendorIdx];
      const newItem: FormVendorItem = {
        id: `itm-${Date.now()}-${(vendor.items || []).length + 1}`,
        namaBarang: '',
        spesifikasi: '',
        qty: '',
        satuan: 'Unit',
        hargaSatuan: ''
      };
      next[vendorIdx] = {
        ...vendor,
        items: [...(vendor.items || []), newItem]
      };
      return next;
    });
  };

  const handleRemoveItemFromVendor = (vendorIdx: number, itemIdx: number) => {
    setRekananVendors(prev => {
      const next = [...prev];
      const vendor = next[vendorIdx];
      const currentItems = vendor.items || [];
      if (currentItems.length <= 1) {
        next[vendorIdx] = {
          ...vendor,
          items: [
            {
              id: `itm-${Date.now()}-1`,
              namaBarang: '',
              spesifikasi: '',
              qty: '',
              satuan: 'Unit',
              hargaSatuan: ''
            }
          ]
        };
        return next;
      }
      next[vendorIdx] = {
        ...vendor,
        items: currentItems.filter((_, i) => i !== itemIdx)
      };
      return next;
    });
  };

  const handleUpdateVendorItem = (
    vendorIdx: number,
    itemIdx: number,
    field: keyof FormVendorItem,
    value: any
  ) => {
    setRekananVendors(prev => {
      const next = [...prev];
      const vendor = next[vendorIdx];
      const currentItems = [...(vendor.items || [])];
      if (!currentItems[itemIdx]) return prev;
      currentItems[itemIdx] = {
        ...currentItems[itemIdx],
        [field]: value
      };
      next[vendorIdx] = {
        ...vendor,
        items: currentItems
      };
      return next;
    });
  };

  // Handle compressed photo upload so file size remains lightweight while keeping normal visual quality
  const handlePhotoFileUpload = async (
    field: 'fotoPenerimaUrl' | 'buktiPenyaluranVendorUrl' | 'buktiSerahTerimaBastUrl' | 'fotoMonitoringUrl',
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressImageFile(file, {
        maxDimension: 1600,
        maxTargetBytes: 420 * 1024,
        initialQuality: 0.85,
        minQuality: 0.72
      });
      if (compressed.dataUrl) {
        setFormData(prev => ({ ...prev, [field]: compressed.dataUrl }));
        return;
      }
    } catch {
      // fall through
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setFormData(prev => ({ ...prev, [field]: reader.result as string }));
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.namaPenerima || !formData.id) return;

    // Validate flexible dd/mm/yyyy dates when sections 3-6 are visible (non-Ditolak)
    let resolvedTanggalPencatatan = formData.tanggalPencatatan || new Date().toISOString().slice(0, 10);
    let resolvedTanggalSurvei = formData.tanggalSurvei || '';
    let resolvedTanggalPenyaluran = formData.tanggalPenyaluran || '';

    if (!isRejectedMode) {
      const parsedPencatatan = ddMmYyyyToIso(tanggalPencatatanInput);
      const parsedSurvei = ddMmYyyyToIso(tanggalSurveiInput);
      const parsedPenyaluran = ddMmYyyyToIso(tanggalPenyaluranInput);
      const nextErrors: { pencatatan?: string; survei?: string; penyaluran?: string } = {};

      if (parsedPencatatan === null) {
        nextErrors.pencatatan = 'Format tanggal harus dd/mm/yyyy yang valid (contoh: 23/12/2026).';
      }
      if (parsedSurvei === null) {
        nextErrors.survei = 'Format tanggal harus dd/mm/yyyy yang valid (contoh: 23/12/2026).';
      }
      if (parsedPenyaluran === null) {
        nextErrors.penyaluran = 'Format tanggal harus dd/mm/yyyy yang valid (contoh: 23/12/2026).';
      }

      if (nextErrors.pencatatan || nextErrors.survei || nextErrors.penyaluran) {
        setDateFieldErrors(nextErrors);
        return;
      }

      setDateFieldErrors({});
      resolvedTanggalPencatatan = parsedPencatatan || new Date().toISOString().slice(0, 10);
      resolvedTanggalSurvei = parsedSurvei || '';
      resolvedTanggalPenyaluran = parsedPenyaluran || '';
    }

    // Collect items according to active status mode:
    // - Ditolak -> Only Section 1 & 2 recorded (no items, no vendor, nominal 0)
    // - Disetujui (Diterima) -> Vendor mode (replaces Prognosa, stores real vendor data)
    // - Asesmen / Menunggu Tindak Lanjut -> Prognosa mode (no vendor information)
    const allItems: ItemBarangVendor[] = [];
    let cleanedDaftarVendor: RekananVendorBantuan[] = [];
    let vendorSummary = '';
    let primarySatuan = formData.satuan || 'Unit';

    if (isRejectedMode) {
      cleanedDaftarVendor = [];
      vendorSummary = '';
      primarySatuan = formData.satuan || 'Unit';
    } else if (isVendorMode) {
      cleanedDaftarVendor = rekananVendors.map(vnd => {
        const vItems: ItemBarangVendor[] = (vnd.items || []).map(itm => {
          const q = typeof itm.qty === 'number' ? itm.qty : parseInt(String(itm.qty), 10) || 1;
          const h = typeof itm.hargaSatuan === 'number' ? itm.hargaSatuan : parseInt(String(itm.hargaSatuan), 10) || 0;
          const itemObj: ItemBarangVendor = {
            id: itm.id,
            namaBarang: itm.namaBarang || (vnd.kategoriPengadaan && vnd.kategoriPengadaan[0]) || 'Barang Bantuan',
            spesifikasi: itm.spesifikasi || '',
            qty: q,
            satuan: itm.satuan || 'Unit',
            hargaSatuan: h,
            subtotal: q * h
          };
          allItems.push(itemObj);
          return itemObj;
        });

        const vNominal = vItems.reduce((acc, curr) => acc + (curr.qty * curr.hargaSatuan), 0);
        return {
          id: vnd.id,
          namaVendor: vnd.namaVendor,
          kategoriPengadaan: vnd.kategoriPengadaan,
          kontak: vnd.kontak,
          pic: vnd.pic,
          kategoriPajak: vnd.kategoriPajak,
          nominalAlokasi: vNominal,
          items: vItems,
          catatan: vnd.catatan
        };
      });

      const validVendorNames = rekananVendors
        .map(v => v.namaVendor.trim())
        .filter(Boolean);
      vendorSummary = validVendorNames.length > 0
        ? validVendorNames.join(', ')
        : (formData.vendorPenyedia || 'Belum Ditentukan');
      primarySatuan = rekananVendors[0]?.items[0]?.satuan || formData.satuan || 'Unit';
    } else {
      // Prognosa mode: save item breakdown (Nama Barang, Spesifikasi, QTY, Satuan, Harga Satuan) WITHOUT vendor info
      prognosaItems.forEach(itm => {
        const q = typeof itm.qty === 'number' ? itm.qty : parseInt(String(itm.qty), 10) || 1;
        const h = typeof itm.hargaSatuan === 'number' ? itm.hargaSatuan : parseInt(String(itm.hargaSatuan), 10) || 0;
        allItems.push({
          id: itm.id,
          namaBarang: itm.namaBarang || selectedJenisBarang[0] || 'Barang Bantuan',
          spesifikasi: itm.spesifikasi || '',
          qty: q,
          satuan: itm.satuan || 'Unit',
          hargaSatuan: h,
          subtotal: q * h
        });
      });
      cleanedDaftarVendor = [];
      vendorSummary = '';
      primarySatuan = prognosaItems[0]?.satuan || formData.satuan || 'Unit';
    }

    // Build clean detailBantuan directly from actual item names & specifications (without "[Peralatan Lainnya]:" prefix)
    let combinedDetailBantuan = formData.detailBantuan || '';
    if (allItems.length > 0) {
      combinedDetailBantuan = allItems
        .map(it => {
          const nama = (it.namaBarang || '').trim();
          const spek = (it.spesifikasi || '').trim();
          if (nama && spek) return `${nama} — ${spek}`;
          return nama || spek;
        })
        .filter(Boolean)
        .join('; ');
    } else if (formData.bentukBantuan === 'Barang' && spesifikasiList.length > 0) {
      const details = spesifikasiList
        .map(s => (s.deskripsi || '').trim())
        .filter(desc => desc.length > 0);
      if (details.length > 0) {
        combinedDetailBantuan = details.join('; ');
      } else {
        const nonGenericJenis = spesifikasiList
          .map(s => s.jenisBarang)
          .filter(j => j !== 'Peralatan Lainnya');
        combinedDetailBantuan = nonGenericJenis.join(', ');
      }
    }

    const payload: BantuanItem = {
      id: initialItem ? initialItem.id : (formData.id || '').trim(),
      namaPenerima: formData.namaPenerima!,
      picAsesmen: formData.picAsesmen || actorName,
      kategoriInisiatif: (formData.kategoriInisiatif as KategoriSumberBantuan) || 'BI Driven',
      statusAsesmen:
        (formData.kategoriInisiatif || 'BI Driven') === 'BI Driven' &&
        (formData.statusAsesmen === 'Menunggu Tindak Lanjut' ||
          formData.statusAsesmen === 'Ditolak')
          ? 'Asesmen'
          : ((formData.statusAsesmen as StatusAsesmen) || 'Asesmen'),
      alamat: formData.alamat || '',
      kabupatenKota: formData.kabupatenKota || 'Kota Surabaya',
      latitude: Number(formData.latitude) || -7.2575,
      longitude: Number(formData.longitude) || 112.7521,
      noHp: formData.noHp || '',
      kategoriLembaga: (formData.kategoriLembaga as KategoriLembaga) || 'Sekolah / Pesantren',
      kategoriBantuan: (formData.kategoriBantuan as KategoriBantuan) || 'Edukasi',
      bentukBantuan: (formData.bentukBantuan as BentukBantuan) || 'Barang',
      jenisBarang: selectedJenisBarang[0] || 'Personal Computer / Laptop',
      daftarJenisBarang: selectedJenisBarang,
      spesifikasiBarangList: spesifikasiList,
      detailBantuan: isRejectedMode ? (formData.detailBantuan || 'Permohonan Ditolak pada Tahap Asesmen') : combinedDetailBantuan,
      qty: isRejectedMode ? 1 : totalQtyBantuan,
      satuan: primarySatuan,
      vendorPenyedia: vendorSummary,
      daftarVendor: cleanedDaftarVendor,
      daftarBarangVendor: allItems,
      hargaSatuan: isRejectedMode ? 0 : (allItems[0]?.hargaSatuan || 0),
      nominalBantuan: isRejectedMode ? 0 : totalNominalBantuan,
      statusTahap: isRejectedMode
        ? 'Asesmen'
        : ((formData.statusTahap as StatusTahap) || (isVendorMode ? 'Pengadaan' : 'Asesmen')),
      statusPembayaranVendor: isVendorMode
        ? ((formData.statusPembayaranVendor as StatusPembayaranVendor) || 'Belum Dibayar')
        : 'Belum Dibayar',
      statusKondisiFisik: isRejectedMode
        ? 'Belum Diterima / Tahap Asesmen'
        : ((formData.statusKondisiFisik as StatusKondisiFisik) || 'Belum Diterima / Tahap Asesmen'),
      catatanKondisiFisik: formData.catatanKondisiFisik || '',
      tanggalPencatatan: resolvedTanggalPencatatan,
      tanggalSurvei: isRejectedMode ? '' : resolvedTanggalSurvei,
      tanggalPenyaluran: isRejectedMode ? '' : resolvedTanggalPenyaluran,
      tanggalJadwalMonitoring: isRejectedMode ? '' : (formData.tanggalJadwalMonitoring || ''),
      triwulan: isRejectedMode ? '' : ((formData.triwulan as 'Q1' | 'Q2' | 'Q3' | 'Q4' | '') || ''),
      tahun: Number(formData.tahun) || new Date().getFullYear(),
      fotoPenerimaUrl: fotoPenerimaList[0] || formData.fotoPenerimaUrl || '',
      fotoPenerimaList: fotoPenerimaList,
      buktiPenyaluranVendorUrl: buktiPenyaluranVendorList[0] || formData.buktiPenyaluranVendorUrl || '',
      buktiPenyaluranVendorList: buktiPenyaluranVendorList,
      buktiSerahTerimaBastUrl: buktiSerahTerimaBastList[0] || formData.buktiSerahTerimaBastUrl || '',
      buktiSerahTerimaBastList: buktiSerahTerimaBastList,
      fotoMonitoringUrl: fotoMonitoringList[0] || formData.fotoMonitoringUrl || '',
      fotoMonitoringList: fotoMonitoringList,
      driveYearFolderId: initialItem?.driveYearFolderId || formData.driveYearFolderId,
      driveYearFolderName: initialItem?.driveYearFolderName || formData.driveYearFolderName,
      driveRecipientFolderId: initialItem?.driveRecipientFolderId || formData.driveRecipientFolderId,
      driveRecipientFolderName: initialItem?.driveRecipientFolderName || formData.driveRecipientFolderName,
      driveRecipientFolderUrl: initialItem?.driveRecipientFolderUrl || formData.driveRecipientFolderUrl,
      driveUploadedPhotoMap: initialItem?.driveUploadedPhotoMap || formData.driveUploadedPhotoMap || {},
      driveLastSyncedAt: initialItem?.driveLastSyncedAt || formData.driveLastSyncedAt,
      kondisiPerItem: initialItem?.kondisiPerItem,
      qrCodeDataUrl: initialItem?.qrCodeDataUrl || formData.qrCodeDataUrl,
      riwayatAktivitas: initialItem?.riwayatAktivitas || [],
      createdAt: initialItem?.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    const finalizeSave = async () => {
      setIsSyncingDrive(true);
      try {
        // Automatically create folder "EPML {tahun}" -> "{namaPenerima}" in Google Drive & upload all photos
        try {
          const driveRes = await syncRecipientPhotosToGoogleDrive(
            payload,
            msg => setDriveSyncStatus(msg),
            true
          );
          if (driveRes.synced) {
            payload.driveYearFolderId = driveRes.yearFolderId;
            payload.driveYearFolderName = driveRes.yearFolderName;
            payload.driveRecipientFolderId = driveRes.recipientFolderId;
            payload.driveRecipientFolderName = driveRes.recipientFolderName;
            payload.driveRecipientFolderUrl = driveRes.recipientFolderUrl;
            payload.driveUploadedPhotoMap = driveRes.uploadedPhotoMap;
            payload.driveLastSyncedAt = new Date().toLocaleString('id-ID');
          }
        } catch (driveErr) {
          console.warn('Google Drive sync skipped or deferred:', driveErr);
        }

        // Generate QR code ONLY ONCE when creating a brand-new record (never regenerate on update)
        if (!payload.qrCodeDataUrl) {
          const qrDataUrl = await StorageService.generateQrCodeDataUrl(payload);
          if (qrDataUrl) {
            payload.qrCodeDataUrl = qrDataUrl;
          }
        }
        onSave(payload);
        onClose();
      } finally {
        setIsSyncingDrive(false);
        setDriveSyncStatus('');
      }
    };

    finalizeSave();
  };

  const JENIS_BARANG_OPTIONS: JenisBarang[] = [
    'Elektronik',
    'Furniture',
    'Gadget',
    'Personal Computer / Laptop',
    'Inventaris',
    'Alat Percetakan',
    'Alat Pembelajaran',
    'Mesin',
    'Alat Kesehatan',
    'Kendaraan Operasional',
    'Peralatan Lainnya'
  ];

  const TAHAP_OPTIONS: StatusTahap[] = [
    'Asesmen',
    'Usulan',
    'Pengadaan',
    'Pengiriman',
    'Selesai Dikirim',
    'Barang Diterima',
    'Penjadwalan Monitoring Bantuan'
  ];

  const renderTanggalField = (label: string, ariaLabel: string) => (
    <div>
      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
        {label}
      </label>
      <div className="relative flex items-center">
        <input
          type="text"
          inputMode="numeric"
          maxLength={10}
          placeholder="dd/mm/yyyy"
          value={tanggalPencatatanInput}
          onChange={e => {
            const formatted = formatDdMmYyyyInput(e.target.value, tanggalPencatatanInput);
            setTanggalPencatatanInput(formatted);
            const iso = ddMmYyyyToIso(formatted);
            if (iso !== null) {
              setFormData(prev => ({ ...prev, tanggalPencatatan: iso }));
              setDateFieldErrors(prev => ({ ...prev, pencatatan: undefined }));
            }
          }}
          className={`w-full pl-3 pr-9 py-2 text-xs font-mono rounded-lg border bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 ${
            dateFieldErrors.pencatatan
              ? 'border-red-500 focus:ring-red-500'
              : 'border-slate-200 dark:border-slate-700 focus:ring-blue-800'
          }`}
        />
        <div className="absolute right-2 flex items-center justify-center w-6 h-6 text-slate-400 hover:text-blue-800 dark:hover:text-blue-300">
          <Calendar className="w-3.5 h-3.5 pointer-events-none" />
          <input
            type="date"
            aria-label={ariaLabel}
            value={formData.tanggalPencatatan || ''}
            onChange={e => {
              const iso = e.target.value;
              setFormData(prev => ({ ...prev, tanggalPencatatan: iso }));
              setTanggalPencatatanInput(isoToDdMmYyyy(iso));
              setDateFieldErrors(prev => ({ ...prev, pencatatan: undefined }));
            }}
            className="absolute inset-0 opacity-0 cursor-pointer"
          />
        </div>
      </div>
      {dateFieldErrors.pencatatan && (
        <p className="text-[10px] text-red-600 dark:text-red-400 mt-1">{dateFieldErrors.pencatatan}</p>
      )}
    </div>
  );

  const tanggalSurveiField = (
    <div>
      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
        Tanggal Survei (dd/mm/yyyy)
      </label>
      <div className="relative flex items-center">
        <input
          type="text"
          inputMode="numeric"
          maxLength={10}
          placeholder="dd/mm/yyyy"
          value={tanggalSurveiInput}
          onChange={e => {
            const formatted = formatDdMmYyyyInput(e.target.value, tanggalSurveiInput);
            setTanggalSurveiInput(formatted);
            const iso = ddMmYyyyToIso(formatted);
            if (iso !== null) {
              setFormData(prev => ({ ...prev, tanggalSurvei: iso }));
              setDateFieldErrors(prev => ({ ...prev, survei: undefined }));
            }
          }}
          className={`w-full pl-3 pr-9 py-2 text-xs font-mono rounded-lg border bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 ${
            dateFieldErrors.survei
              ? 'border-red-500 focus:ring-red-500'
              : 'border-slate-200 dark:border-slate-700 focus:ring-blue-800'
          }`}
        />
        <div className="absolute right-2 flex items-center justify-center w-6 h-6 text-slate-400 hover:text-blue-800 dark:hover:text-blue-300">
          <Calendar className="w-3.5 h-3.5 pointer-events-none" />
          <input
            type="date"
            aria-label="Pilih Tanggal Survei"
            value={formData.tanggalSurvei || ''}
            onChange={e => {
              const iso = e.target.value;
              setFormData(prev => ({ ...prev, tanggalSurvei: iso }));
              setTanggalSurveiInput(isoToDdMmYyyy(iso));
              setDateFieldErrors(prev => ({ ...prev, survei: undefined }));
            }}
            className="absolute inset-0 opacity-0 cursor-pointer"
          />
        </div>
      </div>
      {dateFieldErrors.survei && (
        <p className="text-[10px] text-red-600 dark:text-red-400 mt-1">{dateFieldErrors.survei}</p>
      )}
    </div>
  );

  const tahunAnggaranField = (
    <div>
      <div className="flex items-center justify-between mb-1 gap-2">
        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 truncate">
          Tahun Anggaran (Otomatis Buat Folder Drive)
        </label>
        <button
          type="button"
          onClick={async () => {
            const nextYr = (formData.tahun || getActiveBudgetYear()) + 1;
            setActiveBudgetYear(nextYr);
            const updatedId =
              !initialItem && formData.id
                ? reyearDraftBantuanId(
                    formData.id,
                    nextYr,
                    StorageService.getBantuanList().map(b => b.id)
                  )
                : formData.id;
            setFormData(prev => ({
              ...prev,
              tahun: nextYr,
              id: updatedId
            }));
            const token = await getAccessToken();
            if (token) {
              ensureYearlyArchiveFoldersForYear(nextYr, token).catch(() => {});
            }
          }}
          className="text-[10px] font-bold text-blue-900 dark:text-blue-300 hover:underline cursor-pointer shrink-0"
          title="Tambah / beralih ke tahun anggaran berikutnya & buat folder otomatis"
        >
          + Tahun Berikutnya
        </button>
      </div>
      <select
        value={formData.tahun || getActiveBudgetYear()}
        onChange={async e => {
          const selectedYr = parseInt(e.target.value, 10) || getActiveBudgetYear();
          setActiveBudgetYear(selectedYr);
          const updatedId =
            !initialItem && formData.id
              ? reyearDraftBantuanId(
                  formData.id,
                  selectedYr,
                  StorageService.getBantuanList().map(b => b.id)
                )
              : formData.id;
          setFormData(prev => ({
            ...prev,
            tahun: selectedYr,
            id: updatedId
          }));
          const token = await getAccessToken();
          if (token) {
            ensureYearlyArchiveFoldersForYear(selectedYr, token).catch(() => {});
          }
        }}
        className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-semibold"
      >
        {Array.from(
          new Set([
            2024,
            2025,
            2026,
            2027,
            2028,
            2029,
            2030,
            getActiveBudgetYear(),
            formData.tahun || getActiveBudgetYear(),
            ...getYearlyFoldersRegistry().map(y => y.tahun)
          ])
        )
          .sort((a, b) => a - b)
          .map(yr => (
            <option key={yr} value={yr}>
              Tahun Anggaran {yr} (Folder Drive: EPML {yr})
            </option>
          ))}
      </select>
    </div>
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-slate-950/70 backdrop-blur-xs overflow-y-auto">
      <div className="relative w-full max-w-4xl bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden my-6">
        {/* Modal Header */}
        <div className="p-5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 flex items-center justify-between">
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
              {initialItem ? 'Edit Data Penyaluran Bantuan EPML' : 'Form Input Penerima Bantuan EPML Baru'}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Pencatatan data penerima, geo-tagging, rincian vendor, dan tahapan distribusi
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="p-6 space-y-6 max-h-[80vh] overflow-y-auto">
          {/* SECTION 1: IDENTITAS & ASESMEN */}
          <div>
            <h4 className="text-xs font-bold uppercase tracking-wider text-blue-900 dark:text-blue-400 pb-2 mb-3 border-b border-slate-100 dark:border-slate-800">
              1. Identitas Bantuan & Status Asesmen
            </h4>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1 flex items-center gap-1.5">
                  <span>Nomor / ID Bantuan *</span>
                  {initialItem && (
                    <span className="inline-flex items-center gap-1 text-[10px] font-bold text-blue-900 dark:text-blue-300">
                      <Lock className="w-3 h-3" />
                      <span>QR Permanen</span>
                    </span>
                  )}
                </label>
                <input
                  type="text"
                  required
                  readOnly={Boolean(initialItem)}
                  disabled={Boolean(initialItem)}
                  value={initialItem ? initialItem.id : formData.id}
                  onChange={e => {
                    if (initialItem) return;
                    setFormData({ ...formData, id: e.target.value });
                  }}
                  title={
                    initialItem
                      ? 'ID dikunci agar kode QR permanen dan tidak berubah saat data diperbarui'
                      : 'Nomor / ID Bantuan unik'
                  }
                  className={`w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 font-mono ${
                    initialItem
                      ? 'bg-slate-100 dark:bg-slate-800/80 text-slate-600 dark:text-slate-400 cursor-not-allowed'
                      : 'bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                  }`}
                />
                {initialItem && (
                  <p className="mt-1 text-[10px] text-slate-500 dark:text-slate-400">
                    ID &amp; QR Code terkunci permanen — tidak perlu generate ulang saat memperbarui data.
                  </p>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Nama Lembaga / Penerima *
                </label>
                <input
                  type="text"
                  required
                  placeholder="Contoh: Koperasi Tani Kopi Ijen Makmur"
                  value={formData.namaPenerima}
                  onChange={e => setFormData({ ...formData, namaPenerima: e.target.value })}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-blue-800"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  PIC Asesmen Bantuan *
                </label>
                <input
                  type="text"
                  required
                  value={formData.picAsesmen}
                  onChange={e => setFormData({ ...formData, picAsesmen: e.target.value })}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Kategori Bantuan (BI Driven / Eksternal) *
                </label>
                <select
                  value={formData.kategoriInisiatif || 'BI Driven'}
                  onChange={e => {
                    const nextKategori = e.target.value as KategoriSumberBantuan;
                    const needsResetStatus =
                      nextKategori === 'BI Driven' &&
                      (formData.statusAsesmen === 'Menunggu Tindak Lanjut' ||
                        formData.statusAsesmen === 'Ditolak');
                    setFormData(prev => ({
                      ...prev,
                      kategoriInisiatif: nextKategori,
                      ...(needsResetStatus ? { statusAsesmen: 'Asesmen' as StatusAsesmen } : {})
                    }));
                  }}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-semibold"
                >
                  <option value="BI Driven">BI Driven</option>
                  <option value="Eksternal">Eksternal</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Status Asesmen *
                </label>
                <select
                  value={
                    (formData.kategoriInisiatif || 'BI Driven') === 'BI Driven' &&
                    (formData.statusAsesmen === 'Menunggu Tindak Lanjut' ||
                      formData.statusAsesmen === 'Ditolak')
                      ? 'Asesmen'
                      : formData.statusAsesmen
                  }
                  onChange={e => handleStatusAsesmenChange(e.target.value as StatusAsesmen)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-semibold"
                >
                  <option value="Asesmen">Asesmen (Input Prognosa)</option>
                  {(formData.kategoriInisiatif || 'BI Driven') === 'Eksternal' && (
                    <option value="Menunggu Tindak Lanjut">
                      Menunggu Tindak Lanjut (Input Prognosa)
                    </option>
                  )}
                  <option value="Disetujui">Diterima / Disetujui (Input Vendor)</option>
                  {(formData.kategoriInisiatif || 'BI Driven') === 'Eksternal' && (
                    <option value="Ditolak">Ditolak</option>
                  )}
                </select>
                <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-1">
                  {isVendorMode
                    ? 'Mode Vendor aktif: lengkapi data rekanan & pengadaan.'
                    : isRejectedMode
                    ? 'Status Ditolak: pencatatan hanya sampai poin 2 (Identitas & Lokasi).'
                    : 'Mode Prognosa aktif: tanpa informasi vendor hingga status Diterima.'}
                </p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Kategori Lembaga
                </label>
                <select
                  value={formData.kategoriLembaga}
                  onChange={e => setFormData({ ...formData, kategoriLembaga: e.target.value as KategoriLembaga })}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                >
                  <option value="Sekolah / Pesantren">Sekolah / Pesantren</option>
                  <option value="UMKM / Koperasi">UMKM / Koperasi</option>
                  <option value="Kelompok Tani / Nelayan">Kelompok Tani / Nelayan</option>
                  <option value="Komunitas Lingkungan">Komunitas Lingkungan</option>
                  <option value="Yayasan Sosial">Yayasan Sosial</option>
                  <option value="Lembaga Keagamaan">Lembaga Keagamaan</option>
                  <option value="Lainnya">Lainnya</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  No. HP Penerima (WhatsApp) *
                </label>
                <input
                  type="text"
                  required
                  placeholder="081234567890"
                  value={formData.noHp}
                  onChange={e => setFormData({ ...formData, noHp: e.target.value })}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                />
              </div>

              {tahunAnggaranField}

              {isEksternalKategori &&
                renderTanggalField('Tanggal Pencatatan (dd/mm/yyyy)', 'Pilih Tanggal Pencatatan')}
            </div>
          </div>

          {/* SECTION 2: LOKASI & GEO-TAGGING PRESISI */}
          <div>
            <h4 className="text-xs font-bold uppercase tracking-wider text-blue-900 dark:text-blue-400 pb-2 mb-3 border-b border-slate-100 dark:border-slate-800 flex items-center gap-1.5">
              <MapPin className="w-3.5 h-3.5" />
              <span>2. Lokasi & Geo-Tagging Presisi Jawa Timur</span>
            </h4>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="md:col-span-1">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Kabupaten / Kota *
                </label>
                <select
                  value={formData.kabupatenKota}
                  onChange={e => handleKabupatenChange(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                >
                  <optgroup label="13 Wilayah Kerja KPw Bank Indonesia Prov. Jatim">
                    {WILAYAH_KERJA_KPW_JATIM.map(nama => (
                      <option key={nama} value={nama}>
                        {nama}
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label="Wilayah Jawa Timur Lainnya">
                    {WILAYAH_JAWA_TIMUR.filter(w => !WILAYAH_KERJA_KPW_JATIM.includes(w.nama as any)).map(w => (
                      <option key={w.nama} value={w.nama}>
                        {w.nama}
                      </option>
                    ))}
                  </optgroup>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Latitude
                </label>
                <input
                  type="number"
                  step="any"
                  value={formData.latitude}
                  onChange={e => setFormData({ ...formData, latitude: parseFloat(e.target.value) })}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Longitude
                </label>
                <input
                  type="number"
                  step="any"
                  value={formData.longitude}
                  onChange={e => setFormData({ ...formData, longitude: parseFloat(e.target.value) })}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-mono"
                />
              </div>

              <div className="md:col-span-3">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Alamat Lengkap Penerima *
                </label>
                <input
                  type="text"
                  required
                  placeholder="Nama jalan, nomor, RT/RW, Dusun, Desa/Kelurahan, Kecamatan..."
                  value={formData.alamat}
                  onChange={e => setFormData({ ...formData, alamat: e.target.value })}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>
          </div>

          {isRejectedMode ? (
            <div className="p-4 rounded-xl bg-red-50/80 dark:bg-red-950/30 border border-red-200 dark:border-red-900/70 flex items-start gap-3">
              <Info className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
              <div className="text-xs text-red-900 dark:text-red-200 space-y-0.5">
                <p className="font-bold">Status Asesmen: Ditolak</p>
                <p className="text-[11px] leading-relaxed text-red-800/90 dark:text-red-300/90">
                  Karena permohonan berstatus <strong>Ditolak</strong>, form pencatatan hanya memerlukan poin <strong>1 (Identitas Bantuan &amp; Status Asesmen)</strong> dan poin <strong>2 (Lokasi &amp; Geo-Tagging)</strong>. Bagian rincian barang, distribusi, dokumentasi, dan QR Code tidak perlu diisi.
                </p>
              </div>
            </div>
          ) : (
          <>
          {/* SECTION 3: RINCIAN BANTUAN & VENDOR PENYEDIA */}
          <div className="space-y-5">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800">
              <h4 className="text-xs font-bold uppercase tracking-wider text-blue-900 dark:text-blue-400 flex items-center gap-1.5">
                <Layers className="w-4 h-4" />
                <span>
                  {isVendorMode
                    ? '3. Rincian Bantuan, Spesifikasi Barang & Rekanan Vendor'
                    : '3. Rincian Bantuan, Spesifikasi & Input Prognosa (Estimasi Awal)'}
                </span>
              </h4>
              <span className="text-[11px] text-slate-500 font-medium">
                {isVendorMode ? 'Dukungan Multi-Item & Multi-Vendor' : 'Tanpa Informasi Vendor (Tahap Prognosa)'}
              </span>
            </div>

            {/* Row 1: Kategori & Bentuk Bantuan */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Kategori Bantuan EPML *
                </label>
                <select
                  value={formData.kategoriBantuan}
                  onChange={e => setFormData({ ...formData, kategoriBantuan: e.target.value as KategoriBantuan })}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                >
                  <option value="Edukasi">Edukasi</option>
                  <option value="Pemberdayaan Masyarakat">Pemberdayaan Masyarakat</option>
                  <option value="Lingkungan">Lingkungan</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Bentuk Bantuan *
                </label>
                <select
                  value={formData.bentukBantuan}
                  onChange={e => setFormData({ ...formData, bentukBantuan: e.target.value as BentukBantuan })}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                >
                  <option value="Barang">Barang (Fisik)</option>
                  <option value="Jasa">Jasa (Pelatihan / Pendampingan / Konsultasi)</option>
                </select>
              </div>
            </div>

            {/* Row 2: Jenis Barang (Multiple Choice) or Durasi Jasa */}
            {formData.bentukBantuan === 'Barang' ? (
              !isVendorMode && (
                <div className="p-4 bg-slate-50/80 dark:bg-slate-800/40 rounded-xl border border-slate-200 dark:border-slate-700/80 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <label className="block text-xs font-bold text-slate-900 dark:text-slate-100">
                        Jenis Barang (Bisa Dipilih Lebih Dari 1 / Multiple Choice) *
                      </label>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Pilih satu atau beberapa jenis barang bantuan. Pilihan otomatis terintegrasi ke daftar Input Prognosa Bantuan.
                      </p>
                    </div>
                    <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-blue-100 dark:bg-blue-900/60 text-blue-900 dark:text-blue-300">
                      {selectedJenisBarang.length} Jenis Barang Dipilih
                    </span>
                  </div>

                  {/* Multiple Choice Chips / Checkbox Grid */}
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2 pt-1">
                    {JENIS_BARANG_OPTIONS.map(opt => {
                      const isSelected = selectedJenisBarang.includes(opt);
                      return (
                        <button
                          type="button"
                          key={opt}
                          onClick={() => handleToggleJenisBarang(opt)}
                          className={`p-2.5 rounded-lg border text-left text-xs font-medium flex items-center justify-between gap-1.5 transition-all cursor-pointer ${
                            isSelected
                              ? 'bg-blue-900 text-white border-blue-900 shadow-xs'
                              : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-blue-400 dark:hover:border-blue-500'
                          }`}
                        >
                          <span className="truncate">{opt}</span>
                          {isSelected ? (
                            <CheckSquare className="w-4 h-4 shrink-0 text-white" />
                          ) : (
                            <Square className="w-4 h-4 shrink-0 text-slate-300 dark:text-slate-600" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )
            ) : (
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Durasi / Lingkup Jasa
                </label>
                <input
                  type="text"
                  placeholder="Contoh: 6 Bulan / 12 Sesi Pelatihan"
                  value={formData.satuan}
                  onChange={e => setFormData({ ...formData, satuan: e.target.value })}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                />
              </div>
            )}

            {/* Row 3: Jasa Description Field (for Barang, per-item details are entered directly in Input Prognosa Bantuan / Vendor) */}
            {formData.bentukBantuan !== 'Barang' && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Deskripsi Singkat Pelayanan Jasa *
                </label>
                <textarea
                  rows={3}
                  required
                  placeholder="Materi pelatihan, kurikulum pembinaan, sasaran penerima manfaat, dan modul pendampingan..."
                  value={formData.detailBantuan}
                  onChange={e => setFormData({ ...formData, detailBantuan: e.target.value })}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                />
              </div>
            )}

            {/* Row 4: Conditional PROGNOSA Section (Asesmen / Menunggu Tindak Lanjut) OR Multi-Vendor Section (Diterima / Disetujui) */}
            {isPrognosaMode ? (
              <div className="p-4 bg-amber-50/70 dark:bg-amber-950/20 rounded-xl border border-amber-200 dark:border-amber-800/70 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="text-xs font-bold text-amber-950 dark:text-amber-200 flex items-center gap-1.5">
                      <Package className="w-4 h-4 text-amber-700 dark:text-amber-400" />
                      <span>
                        Input Prognosa Bantuan — Estimasi Biaya Awal ({formData.statusAsesmen})
                      </span>
                    </span>
                    <p className="text-[11px] text-amber-900/80 dark:text-amber-300/80 mt-0.5">
                      Inputkan Nama Barang, Spesifikasi, QTY, Satuan, dan Harga Satuan untuk perhitungan otomatis Total Prognosa. Informasi Vendor akan muncul otomatis menggantikan bagian ini setelah status diubah menjadi <strong>Diterima / Disetujui</strong>.
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={handleAddPrognosaItem}
                    className="px-3 py-1.5 text-xs bg-amber-600 hover:bg-amber-700 text-white font-bold rounded-lg flex items-center gap-1.5 transition-colors shadow-xs cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>+ Tambah Item Prognosa</span>
                  </button>
                </div>

                {/* Prognosa Items List */}
                <div className="space-y-2 pt-1">
                  {prognosaItems.map((item, iIdx) => {
                    const itemQty = typeof item.qty === 'number' ? item.qty : parseInt(String(item.qty), 10) || 0;
                    const itemHarga = typeof item.hargaSatuan === 'number' ? item.hargaSatuan : parseInt(String(item.hargaSatuan), 10) || 0;
                    const subtotal = itemQty * itemHarga;

                    return (
                      <div
                        key={item.id || iIdx}
                        className="p-3 rounded-xl border border-amber-200/80 dark:border-amber-900/60 bg-white dark:bg-slate-900 shadow-2xs space-y-2"
                      >
                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                          {/* Nama Barang */}
                          <div className="sm:col-span-3">
                            <label className="block text-[10px] font-semibold text-slate-600 dark:text-slate-400 mb-0.5">
                              Nama Barang *
                            </label>
                            <input
                              type="text"
                              required={formData.statusAsesmen !== 'Ditolak'}
                              placeholder=""
                              value={item.namaBarang}
                              onChange={e => handleUpdatePrognosaItem(iIdx, 'namaBarang', e.target.value)}
                              className="w-full px-2.5 py-1.5 text-xs rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-amber-600"
                            />
                          </div>

                          {/* Spesifikasi */}
                          <div className="sm:col-span-3">
                            <label className="block text-[10px] font-semibold text-slate-600 dark:text-slate-400 mb-0.5">
                              Spesifikasi
                            </label>
                            <input
                              type="text"
                              placeholder="Merek, tipe, kapasitas, dimensi..."
                              value={item.spesifikasi || ''}
                              onChange={e => handleUpdatePrognosaItem(iIdx, 'spesifikasi', e.target.value)}
                              className="w-full px-2.5 py-1.5 text-xs rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-amber-600"
                            />
                          </div>

                          {/* QTY */}
                          <div className="sm:col-span-1">
                            <label className="block text-[10px] font-semibold text-slate-600 dark:text-slate-400 mb-0.5">
                              QTY *
                            </label>
                            <input
                              type="text"
                              inputMode="numeric"
                              placeholder="1"
                              value={item.qty === '' ? '' : item.qty}
                              onChange={e => {
                                const raw = e.target.value.replace(/[^0-9]/g, '');
                                handleUpdatePrognosaItem(iIdx, 'qty', raw === '' ? '' : Number(raw));
                              }}
                              className="w-full px-2 py-1.5 text-xs text-center font-semibold rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-amber-600"
                            />
                          </div>

                          {/* Satuan */}
                          <div className="sm:col-span-1">
                            <label className="block text-[10px] font-semibold text-slate-600 dark:text-slate-400 mb-0.5">
                              Satuan
                            </label>
                            <input
                              type="text"
                              placeholder="Unit"
                              value={item.satuan || ''}
                              onChange={e => handleUpdatePrognosaItem(iIdx, 'satuan', e.target.value)}
                              className="w-full px-2 py-1.5 text-xs rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-amber-600"
                            />
                          </div>

                          {/* Harga Satuan */}
                          <div className="sm:col-span-2">
                            <label className="block text-[10px] font-semibold text-slate-600 dark:text-slate-400 mb-0.5">
                              Harga Satuan (Rp) *
                            </label>
                            <input
                              type="text"
                              inputMode="numeric"
                              placeholder="0"
                              value={item.hargaSatuan === '' ? '' : item.hargaSatuan}
                              onChange={e => {
                                const raw = e.target.value.replace(/[^0-9]/g, '');
                                handleUpdatePrognosaItem(iIdx, 'hargaSatuan', raw === '' ? '' : Number(raw));
                              }}
                              className="w-full px-2 py-1.5 text-xs text-right font-medium rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-amber-600 tabular-nums"
                            />
                          </div>

                          {/* Subtotal & Delete */}
                          <div className="sm:col-span-2 flex items-center justify-between gap-1 pt-3 sm:pt-0">
                            <div className="text-right">
                              <span className="block text-[9px] text-slate-400">Total Item</span>
                              <span className="text-xs font-bold text-amber-800 dark:text-amber-300 tabular-nums">
                                Rp {subtotal.toLocaleString('id-ID')}
                              </span>
                            </div>

                            {prognosaItems.length > 1 && (
                              <button
                                type="button"
                                onClick={() => handleRemovePrognosaItem(iIdx)}
                                title="Hapus Item Prognosa Ini"
                                className="p-1 rounded text-red-500 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
            <div className="p-4 bg-slate-50/90 dark:bg-slate-800/60 rounded-xl border border-slate-200 dark:border-slate-700 space-y-3">
              {transitionNotice && (
                <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-[11px] font-semibold text-emerald-900 dark:text-emerald-200 flex items-center gap-2">
                  <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>{transitionNotice}</span>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="text-xs font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                    <Building2 className="w-4 h-4 text-blue-900 dark:text-blue-400" />
                    <span>Vendor / Rekanan Penyedia (Dapat Menggunakan Beberapa Vendor)</span>
                  </span>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Satu penerima bantuan bisa menggunakan beberapa vendor dengan keterangan kategori barang/jasa masing-masing.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={handleAddVendor}
                  className="px-3 py-1.5 text-xs bg-blue-900 hover:bg-blue-800 text-white font-bold rounded-lg flex items-center gap-1.5 transition-colors shadow-xs"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Tambah Vendor Baru</span>
                </button>
              </div>

              {/* Vendor Cards List */}
              <div className="space-y-3 pt-1">
                {rekananVendors.map((vendor, vIdx) => (
                  <div
                    key={vendor.id || vIdx}
                    className="p-3.5 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs space-y-3"
                  >
                    {/* Header Vendor Card */}
                    <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800">
                      <div className="flex items-center gap-2">
                        <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-blue-100 dark:bg-blue-950 text-blue-900 dark:text-blue-300">
                          Vendor Rekanan #{vIdx + 1}
                        </span>
                        {registeredVendors.length > 0 && (
                          <div className="text-[11px] text-slate-500 flex items-center gap-1">
                            <span>Pilih Rekanan Terdaftar:</span>
                            <select
                              value={registeredVendors.some(v => v.namaVendor === vendor.namaVendor) ? vendor.namaVendor : ''}
                              onChange={e => {
                                if (e.target.value) {
                                  handleSelectRegisteredVendor(vIdx, e.target.value);
                                }
                              }}
                              className="px-2 py-0.5 text-[11px] rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                            >
                              <option value="">-- Cari Vendor di Database BI --</option>
                              {registeredVendors.map(rv => (
                                <option key={rv.id} value={rv.namaVendor}>
                                  {rv.namaVendor} ({rv.kategoriVendor}) - {rv.barangJasa.slice(0, 30)}...
                                </option>
                              ))}
                            </select>
                          </div>
                        )}
                      </div>

                      {rekananVendors.length > 1 && (
                        <button
                          type="button"
                          onClick={() => handleRemoveVendor(vIdx)}
                          title="Hapus Rekanan Vendor Ini"
                          className="p-1 rounded text-red-500 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors flex items-center gap-1 text-[11px]"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Hapus Vendor</span>
                        </button>
                      )}
                    </div>

                    {/* Inputs Row: Nama, Kontak/PIC, Kategori Pajak */}
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                          Nama Perusahaan / CV Vendor *
                        </label>
                        <input
                          type="text"
                          required
                          placeholder="Contoh: PT Surya Mandiri Solusindo"
                          value={vendor.namaVendor}
                          onChange={e => handleUpdateVendor(vIdx, 'namaVendor', e.target.value)}
                          className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-blue-800"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                          No. Kontak / WhatsApp Vendor
                        </label>
                        <input
                          type="text"
                          placeholder="0812-xxxx-xxxx"
                          value={vendor.kontak || ''}
                          onChange={e => handleUpdateVendor(vIdx, 'kontak', e.target.value)}
                          className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                          Kategori Pajak Vendor (Dropdown)
                        </label>
                        <select
                          value={vendor.kategoriPajak || 'PKP'}
                          onChange={e => handleUpdateVendor(vIdx, 'kategoriPajak', e.target.value as 'PKP' | 'Non-PKP')}
                          className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-medium"
                        >
                          <option value="PKP">PKP (Pengusaha Kena Pajak)</option>
                          <option value="Non-PKP">Non-PKP</option>
                        </select>
                      </div>
                    </div>

                    {/* Daftar Item Barang / Jasa Yang Disediakan Vendor Ini */}
                    <div className="pt-3 border-t border-slate-100 dark:border-slate-800/80 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <Package className="w-3.5 h-3.5 text-blue-900 dark:text-blue-400" />
                          <span className="text-[11px] font-bold text-slate-800 dark:text-slate-200">
                            Rincian Item Barang & Anggaran Pengadaan (Vendor #{vIdx + 1})
                          </span>
                          <span className="text-[10px] text-slate-500">
                            ({(vendor.items || []).length} Item)
                          </span>
                        </div>

                        <button
                          type="button"
                          onClick={() => handleAddItemToVendor(vIdx)}
                          className="px-2.5 py-1 text-[11px] bg-blue-50 hover:bg-blue-100 dark:bg-blue-950/60 dark:hover:bg-blue-900/60 text-blue-900 dark:text-blue-300 font-semibold rounded-md border border-blue-200 dark:border-blue-800 flex items-center gap-1 transition-colors cursor-pointer"
                        >
                          <Plus className="w-3 h-3" />
                          <span>+ Tambah Item Barang Vendor</span>
                        </button>
                      </div>

                      {/* Items List */}
                      <div className="space-y-2">
                        {(vendor.items || []).map((item, iIdx) => {
                          const itemQty = typeof item.qty === 'number' ? item.qty : parseInt(String(item.qty), 10) || 0;
                          const itemHarga = typeof item.hargaSatuan === 'number' ? item.hargaSatuan : parseInt(String(item.hargaSatuan), 10) || 0;
                          const subtotal = itemQty * itemHarga;

                          return (
                            <div
                              key={item.id || iIdx}
                              className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 space-y-2"
                            >
                              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                                {/* Item Name / Jenis */}
                                <div className="sm:col-span-3">
                                  <label className="block text-[10px] font-semibold text-slate-600 dark:text-slate-400 mb-0.5">
                                    Nama / Jenis Barang *
                                  </label>
                                  <input
                                    type="text"
                                    required
                                    placeholder=""
                                    value={item.namaBarang}
                                    onChange={e => handleUpdateVendorItem(vIdx, iIdx, 'namaBarang', e.target.value)}
                                    className="w-full px-2 py-1.5 text-xs rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-blue-800"
                                  />
                                </div>

                                {/* Spesifikasi Ringkas */}
                                <div className="sm:col-span-3">
                                  <label className="block text-[10px] font-semibold text-slate-600 dark:text-slate-400 mb-0.5">
                                    Spesifikasi / Merek
                                  </label>
                                  <input
                                    type="text"
                                    placeholder="Merek, tipe, dimensi..."
                                    value={item.spesifikasi || ''}
                                    onChange={e => handleUpdateVendorItem(vIdx, iIdx, 'spesifikasi', e.target.value)}
                                    className="w-full px-2 py-1.5 text-xs rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-blue-800"
                                  />
                                </div>

                                {/* QTY - Overlay placeholder, no sticky 1 */}
                                <div className="sm:col-span-1">
                                  <label className="block text-[10px] font-semibold text-slate-600 dark:text-slate-400 mb-0.5">
                                    QTY *
                                  </label>
                                  <input
                                    type="text"
                                    inputMode="numeric"
                                    placeholder="1"
                                    value={item.qty === '' ? '' : item.qty}
                                    onChange={e => {
                                      const raw = e.target.value.replace(/[^0-9]/g, '');
                                      handleUpdateVendorItem(vIdx, iIdx, 'qty', raw === '' ? '' : Number(raw));
                                    }}
                                    className="w-full px-2 py-1.5 text-xs text-center font-semibold rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-blue-800"
                                  />
                                </div>

                                {/* Satuan */}
                                <div className="sm:col-span-1">
                                  <label className="block text-[10px] font-semibold text-slate-600 dark:text-slate-400 mb-0.5">
                                    Satuan
                                  </label>
                                  <input
                                    type="text"
                                    placeholder="Unit"
                                    value={item.satuan || ''}
                                    onChange={e => handleUpdateVendorItem(vIdx, iIdx, 'satuan', e.target.value)}
                                    className="w-full px-2 py-1.5 text-xs rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-blue-800"
                                  />
                                </div>

                                {/* Harga Satuan - Overlay placeholder, no sticky 0 */}
                                <div className="sm:col-span-2">
                                  <label className="block text-[10px] font-semibold text-slate-600 dark:text-slate-400 mb-0.5">
                                    Harga Satuan (Rp) *
                                  </label>
                                  <input
                                    type="text"
                                    inputMode="numeric"
                                    placeholder="0"
                                    value={item.hargaSatuan === '' ? '' : item.hargaSatuan}
                                    onChange={e => {
                                      const raw = e.target.value.replace(/[^0-9]/g, '');
                                      handleUpdateVendorItem(vIdx, iIdx, 'hargaSatuan', raw === '' ? '' : Number(raw));
                                    }}
                                    className="w-full px-2 py-1.5 text-xs text-right font-medium rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-blue-800 tabular-nums"
                                  />
                                </div>

                                {/* Subtotal & Delete */}
                                <div className="sm:col-span-2 flex items-center justify-between gap-1 pt-3 sm:pt-0">
                                  <div className="text-right">
                                    <span className="block text-[9px] text-slate-400">Subtotal Item</span>
                                    <span className="text-xs font-bold text-blue-900 dark:text-blue-300 tabular-nums">
                                      Rp {subtotal.toLocaleString('id-ID')}
                                    </span>
                                  </div>

                                  {(vendor.items || []).length > 1 && (
                                    <button
                                      type="button"
                                      onClick={() => handleRemoveItemFromVendor(vIdx, iIdx)}
                                      title="Hapus Item Ini"
                                      className="p-1 rounded text-red-500 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      {/* Subtotal Vendor Card Footer */}
                      <div className="flex items-center justify-between px-3 py-2 bg-blue-50/50 dark:bg-blue-950/30 rounded-lg border border-blue-100 dark:border-blue-900/30">
                        <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                          Subtotal Alokasi Vendor #{vIdx + 1} ({vendor.namaVendor || 'Vendor Belum Dinamai'}):
                        </span>
                        <span className="text-xs font-bold text-blue-900 dark:text-blue-200 tabular-nums">
                          Rp {(vendor.items || []).reduce((acc, itm) => {
                            const q = typeof itm.qty === 'number' ? itm.qty : parseInt(String(itm.qty), 10) || 0;
                            const h = typeof itm.hargaSatuan === 'number' ? itm.hargaSatuan : parseInt(String(itm.hargaSatuan), 10) || 0;
                            return acc + (q * h);
                          }, 0).toLocaleString('id-ID')}
                        </span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
            )}

            {/* TOTAL NOMINAL BANTUAN / PROGNOSA EPML */}
            <div
              className={`p-4 text-white rounded-xl shadow-md border flex flex-col sm:flex-row items-center justify-between gap-4 ${
                isVendorMode
                  ? 'bg-gradient-to-r from-blue-900 via-blue-950 to-slate-900 border-blue-800'
                  : 'bg-gradient-to-r from-amber-700 via-amber-800 to-slate-900 border-amber-700'
              }`}
            >
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-white/10 flex items-center justify-center shrink-0 border border-white/20">
                  <Coins className="w-5 h-5 text-amber-300" />
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-bold uppercase tracking-wider text-blue-100">
                      {isVendorMode
                        ? 'Total Nominal Bantuan EPML (Vendor)'
                        : 'Total Prognosa Bantuan EPML (Estimasi Awal)'}
                    </span>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-white/15 text-white">
                      {isVendorMode
                        ? `${rekananVendors.filter(v => v.namaVendor.trim()).length || 1} Rekanan Terlibat • ${totalQtyBantuan} Total QTY`
                        : `${prognosaItems.length} Item Prognosa • ${totalQtyBantuan} Total QTY`}
                    </span>
                  </div>
                  <p className="text-[11px] text-white/80 mt-0.5">
                    {isVendorMode
                      ? 'Dihitung otomatis dari akumulasi seluruh item barang dan pengadaan yang disediakan oleh rekanan vendor di atas.'
                      : 'Dihitung otomatis dari akumulasi seluruh item prognosa (QTY × Harga Satuan) sebelum penunjukan vendor.'}
                  </p>
                </div>
              </div>

              <div className="text-right shrink-0">
                <span className="text-xs text-white/80 block">
                  {isVendorMode ? 'Akumulasi Anggaran EPML' : 'Akumulasi Estimasi Prognosa'}
                </span>
                <span className="text-2xl sm:text-3xl font-black text-amber-300 tracking-tight tabular-nums">
                  Rp {totalNominalBantuan.toLocaleString('id-ID')}
                </span>
              </div>
            </div>
          </div>

          {isVendorMode && (
            <>
              {/* SECTION 4: PROGRESS 7 TAHAP, KONDISI FISIK & WAKTU */}
              <div>
                <h4 className="text-xs font-bold uppercase tracking-wider text-blue-900 dark:text-blue-400 pb-2 mb-3 border-b border-slate-100 dark:border-slate-800">
                  4. Tahap Distribusi & Pemantauan Fisik
                </h4>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Progres Tahapan Penyaluran *
                    </label>
                    <select
                      value={formData.statusTahap}
                      onChange={e => setFormData({ ...formData, statusTahap: e.target.value as StatusTahap })}
                      className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-medium"
                    >
                      {TAHAP_OPTIONS.map((thp, i) => (
                        <option key={thp} value={thp}>
                          {i + 1}. {thp}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Status Pembayaran ke Vendor *
                    </label>
                    <select
                      value={formData.statusPembayaranVendor || 'Belum Dibayar'}
                      onChange={e =>
                        setFormData({
                          ...formData,
                          statusPembayaranVendor: e.target.value as StatusPembayaranVendor
                        })
                      }
                      className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-medium"
                    >
                      <option value="Belum Dibayar">Belum Dibayar (Masuk Prognosa / Biaya Awal)</option>
                      <option value="Sudah Dibayar">Sudah Dibayar ke Vendor (Masuk Realisasi)</option>
                    </select>
                    <p className="text-[10px] text-slate-400 mt-1">
                      Nominal masuk ke Realisasi jika barang sudah diterima atau pembayaran vendor sudah terjadi.
                    </p>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Status Kondisi Fisik Barang *
                    </label>
                    <select
                      value={formData.statusKondisiFisik}
                      onChange={e => setFormData({ ...formData, statusKondisiFisik: e.target.value as StatusKondisiFisik })}
                      className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                    >
                      <option value="Baik & Lengkap">Baik & Lengkap</option>
                      <option value="Perlu Perbaikan Ringan">Perlu Perbaikan Ringan</option>
                      <option value="Rusak Ringan">Rusak Ringan</option>
                      <option value="Rusak Berat">Rusak Berat</option>
                      <option value="Kurang Jumlah">Kurang Jumlah</option>
                      <option value="Belum Diterima / Tahap Asesmen">Belum Diterima / Tahap Asesmen</option>
                    </select>
                  </div>

                  {tanggalSurveiField}

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Tanggal Penyaluran (dd/mm/yyyy)
                    </label>
                    <div className="relative flex items-center">
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={10}
                        placeholder="dd/mm/yyyy"
                        value={tanggalPenyaluranInput}
                        onChange={e => {
                          const formatted = formatDdMmYyyyInput(e.target.value, tanggalPenyaluranInput);
                          setTanggalPenyaluranInput(formatted);
                          const iso = ddMmYyyyToIso(formatted);
                          if (iso !== null) {
                            setFormData(prev => ({ ...prev, tanggalPenyaluran: iso }));
                            setDateFieldErrors(prev => ({ ...prev, penyaluran: undefined }));
                          }
                        }}
                        className={`w-full pl-3 pr-9 py-2 text-xs font-mono rounded-lg border bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 ${
                          dateFieldErrors.penyaluran
                            ? 'border-red-500 focus:ring-red-500'
                            : 'border-slate-200 dark:border-slate-700 focus:ring-blue-800'
                        }`}
                      />
                      <div className="absolute right-2 flex items-center justify-center w-6 h-6 text-slate-400 hover:text-blue-800 dark:hover:text-blue-300">
                        <Calendar className="w-3.5 h-3.5 pointer-events-none" />
                        <input
                          type="date"
                          aria-label="Pilih Tanggal Penyaluran"
                          value={formData.tanggalPenyaluran || ''}
                          onChange={e => {
                            const iso = e.target.value;
                            setFormData(prev => ({ ...prev, tanggalPenyaluran: iso }));
                            setTanggalPenyaluranInput(isoToDdMmYyyy(iso));
                            setDateFieldErrors(prev => ({ ...prev, penyaluran: undefined }));
                          }}
                          className="absolute inset-0 opacity-0 cursor-pointer"
                        />
                      </div>
                    </div>
                    {dateFieldErrors.penyaluran && (
                      <p className="text-[10px] text-red-600 dark:text-red-400 mt-1">{dateFieldErrors.penyaluran}</p>
                    )}
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Jadwal Monitoring Bantuan
                    </label>
                    <input
                      type="date"
                      value={formData.tanggalJadwalMonitoring || ''}
                      onChange={e => setFormData({ ...formData, tanggalJadwalMonitoring: e.target.value })}
                      className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Triwulan Penyaluran
                    </label>
                    <select
                      value={formData.triwulan || ''}
                      onChange={e => setFormData({ ...formData, triwulan: e.target.value as 'Q1' | 'Q2' | 'Q3' | 'Q4' | '' })}
                      className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                    >
                      <option value="">-- Pilih Triwulan --</option>
                      <option value="Q1">Triwulan I (Q1)</option>
                      <option value="Q2">Triwulan II (Q2)</option>
                      <option value="Q3">Triwulan III (Q3)</option>
                      <option value="Q4">Triwulan IV (Q4)</option>
                    </select>
                  </div>

                  <div className="md:col-span-3">
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Catatan Kondisi Fisik Lapangan
                    </label>
                    <input
                      type="text"
                      placeholder="Catatan hasil pengecekan kelengkapan, nomor seri barang, atau laporan kendala..."
                      value={formData.catatanKondisiFisik || ''}
                      onChange={e => setFormData({ ...formData, catatanKondisiFisik: e.target.value })}
                      className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>
              </div>

              {/* SECTION 5: UPLOAD FOTO & DOKUMENTASI KE GOOGLE DRIVE (EPML TAHUN -> NAMA PENERIMA) */}
              <div className="space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between pb-2 border-b border-slate-100 dark:border-slate-800 gap-1">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-blue-900 dark:text-blue-400 flex items-center gap-1.5">
                    <Upload className="w-3.5 h-3.5" />
                    <span>5. Upload Foto & Arsip Dokumentasi ke Google Drive</span>
                  </h4>
                  <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    Maksimal 7 foto per tahapan &bull; Otomatis tersimpan di Google Drive
                  </span>
                </div>

                {/* Google Drive Auto-Folder Hierarchy Info Banner */}
                <div className="p-4 rounded-xl bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800/70 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-blue-900 text-white">
                        <FolderOpen className="w-3 h-3 text-amber-300" />
                        <span>Struktur Folder Otomatis Google Drive</span>
                      </span>
                      <span className="text-xs font-mono font-bold text-blue-950 dark:text-blue-200 bg-white dark:bg-slate-900 px-2.5 py-0.5 rounded-lg border border-blue-200 dark:border-blue-800">
                        EPML {formData.tahun || new Date().getFullYear()} /{' '}
                        {formData.namaPenerima?.trim() || '[Nama Penerima Bantuan]'}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                      Saat menyimpan data penerima, sistem langsung membuat folder tahun input{' '}
                      <strong>&ldquo;EPML {formData.tahun || new Date().getFullYear()}&rdquo;</strong> dan subfolder{' '}
                      <strong>&ldquo;{formData.namaPenerima?.trim() || 'Nama Penerima Bantuan'}&rdquo;</strong> di Google Drive, lalu mengunggah seluruh foto lokasi, bukti penyerahan, BAST, dan monitoring ke folder tersebut.{' '}
                      <strong className="text-emerald-700 dark:text-emerald-400">
                        Apabila data penerima dihapus di menu Pencatatan, arsip foto di Google Drive tetap aman dan tidak dihapus.
                      </strong>
                    </p>
                    {formData.driveRecipientFolderUrl && (
                      <a
                        href={formData.driveRecipientFolderUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 dark:text-emerald-400 hover:underline pt-0.5"
                      >
                        <ExternalLink className="w-3 h-3" />
                        <span>
                          Buka Folder Khusus Penerima Ini ({formData.driveYearFolderName || `EPML ${formData.tahun}`} / {formData.driveRecipientFolderName || formData.namaPenerima})
                        </span>
                      </a>
                    )}
                  </div>

                  <div className="shrink-0">
                    <GoogleDriveConnectButton
                      folderUrl={formData.driveRecipientFolderUrl || DRIVE_PHOTO_ARCHIVE_ROOT_URL}
                      folderLabel={
                        formData.driveRecipientFolderUrl
                          ? 'Folder Drive Penerima'
                          : 'Folder Induk Arsip Foto'
                      }
                    />
                  </div>
                </div>

                {driveSyncStatus && (
                  <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-xs font-bold text-emerald-900 dark:text-emerald-200 flex items-center gap-2 animate-in fade-in">
                    <RefreshCw className="w-4 h-4 animate-spin text-emerald-600 shrink-0" />
                    <span>{driveSyncStatus}</span>
                  </div>
                )}
                
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  <MultiPhotoUploader
                    label="Foto Lokasi / Penerima"
                    subtitle="Survei lokasi, kondisi fisik & serah dokumen"
                    photos={fotoPenerimaList}
                    onChange={setFotoPenerimaList}
                    onEnlarge={(url, cap) => setLightboxState({ isOpen: true, url, caption: cap || 'Foto Lokasi / Penerima' })}
                    maxPhotos={7}
                    storageContext={{
                      bantuanId: formData.id || 'DRAFT',
                      kategoriMedia: 'FOTO_PENERIMA'
                    }}
                  />

                  <MultiPhotoUploader
                    label="Bukti Penyaluran Vendor"
                    subtitle="Armada pengiriman, packing & serah rekanan"
                    photos={buktiPenyaluranVendorList}
                    onChange={setBuktiPenyaluranVendorList}
                    onEnlarge={(url, cap) => setLightboxState({ isOpen: true, url, caption: cap || 'Bukti Penyaluran Vendor' })}
                    maxPhotos={7}
                    storageContext={{
                      bantuanId: formData.id || 'DRAFT',
                      kategoriMedia: 'BUKTI_PENYALURAN_VENDOR'
                    }}
                  />

                  <MultiPhotoUploader
                    label="Bukti Serah Terima (BAST)"
                    subtitle="Tanda tangan BAST & serah terima fisik"
                    photos={buktiSerahTerimaBastList}
                    onChange={setBuktiSerahTerimaBastList}
                    onEnlarge={(url, cap) => setLightboxState({ isOpen: true, url, caption: cap || 'Bukti Serah Terima (BAST)' })}
                    maxPhotos={7}
                    storageContext={{
                      bantuanId: formData.id || 'DRAFT',
                      kategoriMedia: 'BUKTI_SERAH_TERIMA_BAST'
                    }}
                  />

                  <MultiPhotoUploader
                    label="Foto Monitoring Lapangan"
                    subtitle="Evaluasi pemanfaatan & operasional barang"
                    photos={fotoMonitoringList}
                    onChange={setFotoMonitoringList}
                    onEnlarge={(url, cap) => setLightboxState({ isOpen: true, url, caption: cap || 'Foto Monitoring Lapangan' })}
                    maxPhotos={7}
                    storageContext={{
                      bantuanId: formData.id || 'DRAFT',
                      kategoriMedia: 'FOTO_MONITORING'
                    }}
                  />
                </div>
              </div>
            </>
          )}

          {/* Section 6: Auto-Generated QR Sticker Preview */}
          <div className="space-y-3 pt-2">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between border-b border-slate-100 dark:border-slate-800 pb-2 gap-1">
              <h4 className="text-xs font-bold uppercase tracking-wider text-blue-900 dark:text-blue-400 flex items-center gap-1.5">
                <QrCode className="w-3.5 h-3.5" />
                <span>6. Generate Otomatis Label Stiker QR Informasi Penerima Bantuan</span>
              </h4>
              <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                Otomatis ter-generate & siap cetak ukuran A4 Potrait (3×6)
              </span>
            </div>

            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 flex flex-col md:flex-row items-center gap-5">
              <div className="w-full max-w-[350px] h-[175px] shrink-0">
                <QrStickerDesignCard
                  item={{
                    id: formData.id || 'EPML-JTM-2025-NEW',
                    namaPenerima: formData.namaPenerima || 'Nama Lembaga Penerima EPML',
                    picAsesmen: formData.picAsesmen || actorName,
                    statusAsesmen: (formData.statusAsesmen as StatusAsesmen) || 'Disetujui',
                    alamat: formData.alamat || '-',
                    kabupatenKota: formData.kabupatenKota || 'Kota Surabaya',
                    latitude: Number(formData.latitude) || -7.2575,
                    longitude: Number(formData.longitude) || 112.7521,
                    noHp: formData.noHp || '-',
                    kategoriLembaga: (formData.kategoriLembaga as KategoriLembaga) || 'Sekolah / Pesantren',
                    kategoriBantuan: (formData.kategoriBantuan as KategoriBantuan) || 'Edukasi',
                    bentukBantuan: (formData.bentukBantuan as BentukBantuan) || 'Barang',
                    jenisBarang: selectedJenisBarang[0] || 'Personal Computer / Laptop',
                    detailBantuan: formData.detailBantuan || selectedJenisBarang.join(', ') || 'Paket Bantuan EPML',
                    qty: totalQtyBantuan || 1,
                    satuan: isVendorMode
                      ? (rekananVendors[0]?.items[0]?.satuan || formData.satuan || 'Unit')
                      : (prognosaItems[0]?.satuan || formData.satuan || 'Unit'),
                    vendorPenyedia: isVendorMode
                      ? (rekananVendors[0]?.namaVendor || formData.vendorPenyedia || 'Rekanan Vendor BI')
                      : '',
                    hargaSatuan: 0,
                    nominalBantuan: totalNominalBantuan || 0,
                    statusTahap: (formData.statusTahap as StatusTahap) || (isVendorMode ? 'Pengadaan' : 'Asesmen'),
                    statusKondisiFisik: (formData.statusKondisiFisik as StatusKondisiFisik) || 'Baik & Lengkap',
                    catatanKondisiFisik: '',
                    tanggalPenyaluran: formData.tanggalPenyaluran || '',
                    triwulan: (formData.triwulan as 'Q1' | 'Q2' | 'Q3' | 'Q4' | '') || '',
                    tahun: Number(formData.tahun) || 2025,
                    riwayatAktivitas: [],
                    createdAt: new Date().toISOString(),
                    updatedAt: new Date().toISOString()
                  }}
                  compact={false}
                />
              </div>

              <div className="flex-1 space-y-1.5 text-xs text-slate-600 dark:text-slate-300">
                <p className="font-bold text-slate-900 dark:text-white">
                  QR Code Penerima Bantuan Ter-Generate Secara Instan
                </p>
                <p className="leading-relaxed">
                  Begitu Anda menekan tombol <strong>Simpan Data Bantuan EPML</strong>, sistem otomatis menyimpan gambar QR Code resmi berlabel <strong>&ldquo;Bantuan EPML dari Bank Indonesia&rdquo;</strong> (kombinasi warna Biru, Putih, dan Hijau) ke dalam menu <strong>QR Code &amp; Tracking Fisik</strong> dan siap dicetak dalam format lembar A4 Potrait (3×6 stiker).
                </p>
              </div>
            </div>
          </div>
          </>
          )}

          {/* Action Buttons */}
          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              disabled={isSyncingDrive}
              className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors disabled:opacity-50"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={isSyncingDrive}
              className="px-5 py-2 rounded-lg bg-blue-900 hover:bg-blue-800 text-white text-xs font-bold transition-colors shadow-xs inline-flex items-center gap-2 disabled:opacity-60 cursor-pointer"
            >
              {isSyncingDrive ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  <span>Menyimpan & Sinkron ke Google Drive...</span>
                </>
              ) : isRejectedMode ? (
                <span>Simpan Data Pencatatan (Ditolak)</span>
              ) : (
                <span>Simpan Data, Buat Folder Drive & Generate QR</span>
              )}
            </button>
          </div>
        </form>
      </div>

      {/* Lightbox Preview Modal for Enlarged Photo */}
      <ImageLightboxModal
        isOpen={lightboxState.isOpen}
        imageUrl={lightboxState.url}
        caption={lightboxState.caption}
        onClose={() => setLightboxState({ isOpen: false, url: '', caption: '' })}
      />
    </div>
  );
};
