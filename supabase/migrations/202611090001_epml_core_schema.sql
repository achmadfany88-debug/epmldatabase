-- ============================================================================
-- MIGRATION: 202611090001_epml_core_schema.sql
-- PROJECT: EPML v2.1 — Kantor Perwakilan Bank Indonesia Provinsi Jawa Timur
-- DESCRIPTION: Core schema, unit_qr_aliases, unit_condition_history,
--              media_assets, bantuan_media, strict RLS, and atomic RPCs.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. CUSTOM ENUM TYPES
DO $$ BEGIN
    CREATE TYPE public.epml_user_role AS ENUM (
        'Super Admin',
        'Admin Operasional',
        'PIC Asesmen & Lapangan',
        'Auditor',
        'Viewer'
    );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
    CREATE TYPE public.status_asesmen_type AS ENUM (
        'Asesmen',
        'Disetujui',
        'Ditolak',
        'Menunggu Tindak Lanjut'
    );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
    CREATE TYPE public.status_tahap_type AS ENUM (
        'Asesmen',
        'Usulan',
        'Pengadaan',
        'Pengiriman',
        'Selesai Dikirim',
        'Barang Diterima',
        'Penjadwalan Monitoring Bantuan'
    );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
    CREATE TYPE public.status_kondisi_fisik_type AS ENUM (
        'Baik & Lengkap',
        'Perlu Perbaikan Ringan',
        'Rusak Ringan',
        'Rusak Berat',
        'Kurang Jumlah',
        'Belum Diterima / Tahap Asesmen'
    );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- 2. SECURITY DEFINER ROLE HELPER (NON-RECURSIVE)
CREATE OR REPLACE FUNCTION public.get_auth_role()
RETURNS public.epml_user_role
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
STABLE
AS $$
DECLARE
    v_role public.epml_user_role;
BEGIN
    IF auth.uid() IS NULL THEN
        RETURN 'Viewer'::public.epml_user_role;
    END IF;

    SELECT role INTO v_role
    FROM public.user_profiles
    WHERE id = auth.uid() AND is_active = true;

    RETURN COALESCE(v_role, 'Viewer'::public.epml_user_role);
END;
$$;

-- 3. CORE TABLES

-- 3.1. user_profiles (Never stores password or secret2FA)
CREATE TABLE IF NOT EXISTS public.user_profiles (
    id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    legacy_id TEXT UNIQUE,
    username TEXT NOT NULL UNIQUE,
    email TEXT NOT NULL UNIQUE,
    full_name TEXT NOT NULL,
    role public.epml_user_role NOT NULL DEFAULT 'Viewer',
    allowed_menus TEXT[] NOT NULL DEFAULT ARRAY['ANALYTICS', 'MAP', 'REKAP'],
    is_email_verified BOOLEAN NOT NULL DEFAULT true,
    is_active BOOLEAN NOT NULL DEFAULT true,
    last_login TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- 3.2. user_invitations (Stores SHA-256 token_hash only, never raw token)
CREATE TABLE IF NOT EXISTS public.user_invitations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email TEXT NOT NULL,
    invited_role public.epml_user_role NOT NULL DEFAULT 'Viewer',
    allowed_menus TEXT[] NOT NULL DEFAULT ARRAY['ANALYTICS', 'MAP', 'REKAP'],
    token_hash TEXT NOT NULL UNIQUE,
    invited_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
    expires_at TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '7 days'),
    status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'ACCEPTED', 'REVOKED', 'EXPIRED')),
    accepted_at TIMESTAMPTZ,
    accepted_by_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    catatan TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- 3.3. master_wilayah (38 Kab/Kota Jawa Timur)
CREATE TABLE IF NOT EXISTS public.master_wilayah (
    kode_wilayah TEXT PRIMARY KEY,
    nama_wilayah TEXT NOT NULL UNIQUE,
    tipe_wilayah TEXT NOT NULL CHECK (tipe_wilayah IN ('Kabupaten', 'Kota')),
    is_wilayah_kerja BOOLEAN NOT NULL DEFAULT false,
    latitude DOUBLE PRECISION NOT NULL,
    longitude DOUBLE PRECISION NOT NULL,
    alokasi_pagu NUMERIC(15, 2) NOT NULL DEFAULT 0.00 CHECK (alokasi_pagu >= 0),
    anggaran_terpakai NUMERIC(15, 2) NOT NULL DEFAULT 0.00 CHECK (anggaran_terpakai >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- 3.4. map_custom_regions (Pen Tool Polygons & Multi-Zone Features)
CREATE TABLE IF NOT EXISTS public.map_custom_regions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    legacy_id TEXT UNIQUE,
    nama_region TEXT NOT NULL,
    kode_wilayah TEXT REFERENCES public.master_wilayah(kode_wilayah) ON DELETE SET NULL,
    feature_payload JSONB NOT NULL,
    created_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- 3.5. vendors
CREATE TABLE IF NOT EXISTS public.vendors (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    legacy_id TEXT UNIQUE NOT NULL,
    nama_vendor TEXT NOT NULL,
    kategori_vendor TEXT NOT NULL DEFAULT 'PKP' CHECK (kategori_vendor IN ('PKP', 'Non-PKP')),
    barang_jasa TEXT NOT NULL,
    lokasi TEXT NOT NULL,
    nama_pic TEXT NOT NULL,
    no_kontak TEXT NOT NULL,
    email TEXT,
    npwp TEXT,
    catatan TEXT,
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- 3.6. vendor_contracts
CREATE TABLE IF NOT EXISTS public.vendor_contracts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    legacy_id TEXT UNIQUE,
    vendor_id UUID NOT NULL REFERENCES public.vendors(id) ON DELETE CASCADE,
    tahun INTEGER NOT NULL,
    no_spk_kontrak TEXT NOT NULL,
    nama_paket TEXT NOT NULL,
    nominal NUMERIC(15, 2) NOT NULL DEFAULT 0 CHECK (nominal >= 0),
    status TEXT NOT NULL DEFAULT 'Selesai' CHECK (status IN ('Selesai', 'Berjalan', 'Asesmen')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- 3.7. bantuan (Main Bantuan Entity)
CREATE TABLE IF NOT EXISTS public.bantuan (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    legacy_id TEXT UNIQUE NOT NULL, -- e.g. EPML-JTM-2025-001
    nama_penerima TEXT NOT NULL,
    pic_asesmen TEXT NOT NULL,
    kategori_inisiatif TEXT NOT NULL DEFAULT 'BI Driven' CHECK (kategori_inisiatif IN ('BI Driven', 'Eksternal')),
    status_asesmen public.status_asesmen_type NOT NULL DEFAULT 'Disetujui',
    alamat TEXT NOT NULL,
    kabupaten_kota TEXT NOT NULL,
    latitude DOUBLE PRECISION NOT NULL,
    longitude DOUBLE PRECISION NOT NULL,
    no_hp TEXT,
    kategori_lembaga TEXT NOT NULL,
    kategori_bantuan TEXT NOT NULL CHECK (kategori_bantuan IN ('Edukasi', 'Pemberdayaan Masyarakat', 'Lingkungan')),
    bentuk_bantuan TEXT NOT NULL CHECK (bentuk_bantuan IN ('Barang', 'Jasa')),
    jenis_barang TEXT,
    daftar_jenis_barang TEXT[],
    spesifikasi_barang_json JSONB DEFAULT '[]'::jsonb,
    detail_bantuan TEXT NOT NULL,
    qty INTEGER NOT NULL DEFAULT 1 CHECK (qty > 0),
    satuan TEXT NOT NULL DEFAULT 'Unit',
    vendor_penyedia TEXT,
    daftar_vendor_json JSONB DEFAULT '[]'::jsonb,
    daftar_barang_vendor_json JSONB DEFAULT '[]'::jsonb,
    harga_satuan NUMERIC(15, 2) NOT NULL DEFAULT 0 CHECK (harga_satuan >= 0),
    nominal_bantuan NUMERIC(15, 2) NOT NULL DEFAULT 0 CHECK (nominal_bantuan >= 0),
    status_tahap public.status_tahap_type NOT NULL DEFAULT 'Pengadaan',
    status_kondisi_fisik public.status_kondisi_fisik_type NOT NULL DEFAULT 'Belum Diterima / Tahap Asesmen',
    catatan_kondisi_fisik TEXT,
    tanggal_penyaluran DATE NOT NULL,
    tanggal_jadwal_monitoring DATE,
    triwulan TEXT NOT NULL CHECK (triwulan IN ('Q1', 'Q2', 'Q3', 'Q4')),
    tahun INTEGER NOT NULL CHECK (tahun >= 2020 AND tahun <= 2100),
    drive_metadata JSONB DEFAULT '{}'::jsonb,
    is_deleted BOOLEAN NOT NULL DEFAULT false,
    deleted_at TIMESTAMPTZ,
    created_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- 3.8. bantuan_items (Catalog Items per Bantuan)
CREATE TABLE IF NOT EXISTS public.bantuan_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    legacy_id TEXT UNIQUE NOT NULL, -- e.g. EPML-JTM-2025-001-ITM-01
    bantuan_id UUID NOT NULL REFERENCES public.bantuan(id) ON DELETE CASCADE,
    unit_index INTEGER NOT NULL DEFAULT 1,
    nama_barang TEXT NOT NULL,
    jenis_barang TEXT,
    spesifikasi TEXT,
    qty INTEGER NOT NULL DEFAULT 1 CHECK (qty > 0),
    satuan TEXT NOT NULL DEFAULT 'Unit',
    harga_satuan NUMERIC(15, 2) NOT NULL DEFAULT 0 CHECK (harga_satuan >= 0),
    vendor_penyedia TEXT,
    kondisi public.status_kondisi_fisik_type NOT NULL DEFAULT 'Baik & Lengkap',
    catatan TEXT,
    kode_qr_range TEXT,
    updated_by_name TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    CONSTRAINT uq_bantuan_items_id_bantuan UNIQUE (id, bantuan_id)
);

-- 3.9. bantuan_unit_satuan (Physical Units with Permanent UUID)
CREATE TABLE IF NOT EXISTS public.bantuan_unit_satuan (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    legacy_unit_id TEXT UNIQUE NOT NULL, -- e.g. EPML-JTM-2025-001-ITM-1-U1
    bantuan_id UUID NOT NULL REFERENCES public.bantuan(id) ON DELETE CASCADE,
    item_id UUID NOT NULL,
    unit_number INTEGER NOT NULL CHECK (unit_number > 0),
    global_unit_index INTEGER NOT NULL CHECK (global_unit_index > 0),
    kode_qr_unit TEXT NOT NULL UNIQUE, -- Primary canonical QR code e.g. EPML-JTM-2025-001-U01
    nama_unit TEXT NOT NULL,
    kondisi public.status_kondisi_fisik_type NOT NULL DEFAULT 'Baik & Lengkap',
    catatan TEXT,
    diverifikasi_oleh UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
    updated_by_name TEXT,
    tanggal_verifikasi_lapangan TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    CONSTRAINT fk_unit_bantuan_item FOREIGN KEY (item_id, bantuan_id)
        REFERENCES public.bantuan_items(id, bantuan_id) ON DELETE CASCADE,
    CONSTRAINT uq_item_unit_number UNIQUE (item_id, unit_number),
    CONSTRAINT uq_bantuan_global_unit UNIQUE (bantuan_id, global_unit_index)
);

-- 3.10. unit_qr_aliases (Exact QR Alias Lookup Table for Legacy & Printed Stickers)
CREATE TABLE IF NOT EXISTS public.unit_qr_aliases (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    qr_code TEXT NOT NULL UNIQUE,
    unit_id UUID NOT NULL REFERENCES public.bantuan_unit_satuan(id) ON DELETE CASCADE,
    bantuan_id UUID NOT NULL REFERENCES public.bantuan(id) ON DELETE CASCADE,
    item_id UUID NOT NULL REFERENCES public.bantuan_items(id) ON DELETE CASCADE,
    is_primary BOOLEAN NOT NULL DEFAULT true,
    status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'REVOKED')),
    revoked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- 3.11. unit_condition_history (Immutable History of Unit Condition Inspections & Idempotency)
CREATE TABLE IF NOT EXISTS public.unit_condition_history (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    idempotency_key TEXT UNIQUE NOT NULL,
    unit_id UUID NOT NULL REFERENCES public.bantuan_unit_satuan(id) ON DELETE CASCADE,
    bantuan_id UUID NOT NULL REFERENCES public.bantuan(id) ON DELETE CASCADE,
    old_kondisi public.status_kondisi_fisik_type,
    new_kondisi public.status_kondisi_fisik_type NOT NULL,
    catatan TEXT,
    foto_eviden_url TEXT,
    inspected_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
    inspected_by_name TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- 3.12. media_assets & bantuan_media (Evidence Storage & Google Drive Archive Link)
CREATE TABLE IF NOT EXISTS public.media_assets (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    storage_bucket TEXT NOT NULL DEFAULT 'epml-evidence',
    storage_path TEXT NOT NULL,
    mime_type TEXT NOT NULL DEFAULT 'image/jpeg',
    file_size_bytes BIGINT,
    checksum_sha256 TEXT,
    drive_file_id TEXT,
    drive_web_view_link TEXT,
    archive_status TEXT NOT NULL DEFAULT 'PENDING_DRIVE_SYNC' CHECK (archive_status IN ('LOCAL_ONLY', 'PENDING_DRIVE_SYNC', 'ARCHIVED_TO_DRIVE', 'SYNC_FAILED')),
    uploaded_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE TABLE IF NOT EXISTS public.bantuan_media (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    bantuan_id UUID NOT NULL REFERENCES public.bantuan(id) ON DELETE CASCADE,
    unit_id UUID REFERENCES public.bantuan_unit_satuan(id) ON DELETE SET NULL,
    media_id UUID NOT NULL REFERENCES public.media_assets(id) ON DELETE RESTRICT,
    kategori_media TEXT NOT NULL CHECK (kategori_media IN ('FOTO_PENERIMA', 'BUKTI_PENYALURAN_VENDOR', 'BUKTI_SERAH_TERIMA_BAST', 'FOTO_MONITORING')),
    urutan INTEGER NOT NULL DEFAULT 1 CHECK (urutan >= 1 AND urutan <= 7),
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- 3.13. bantuan_activity_logs
CREATE TABLE IF NOT EXISTS public.bantuan_activity_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    legacy_id TEXT,
    bantuan_id UUID NOT NULL REFERENCES public.bantuan(id) ON DELETE CASCADE,
    aktor TEXT NOT NULL,
    performed_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
    aksi TEXT NOT NULL,
    keterangan TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- 3.14. jadwal_survei_monitoring
CREATE TABLE IF NOT EXISTS public.jadwal_survei_monitoring (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    legacy_id TEXT UNIQUE NOT NULL,
    bantuan_id UUID REFERENCES public.bantuan(id) ON DELETE SET NULL,
    legacy_bantuan_id TEXT,
    nama_penerima TEXT NOT NULL,
    kabupaten_kota TEXT NOT NULL,
    alamat TEXT,
    jenis_kegiatan TEXT NOT NULL CHECK (jenis_kegiatan IN ('Survei Asesmen', 'Monitoring Lapangan', 'Verifikasi BAST & Fisik', 'Evaluasi Dampak')),
    kategori_inisiatif TEXT NOT NULL DEFAULT 'BI Driven',
    kategori_bantuan TEXT,
    tanggal DATE NOT NULL,
    waktu_mulai TEXT NOT NULL DEFAULT '09:00',
    waktu_selesai TEXT NOT NULL DEFAULT '12:00',
    pic_pelaksana TEXT NOT NULL,
    petugas_lapangan_id UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
    tim_pendamping TEXT,
    status_jadwal TEXT NOT NULL DEFAULT 'Terjadwal' CHECK (status_jadwal IN ('Terjadwal', 'Sedang Berlangsung', 'Selesai', 'Dijadwalkan Ulang')),
    catatan_agenda TEXT,
    hasil_temuan TEXT,
    tampilkan_di_dashboard_atas BOOLEAN NOT NULL DEFAULT true,
    created_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- 3.15. artikel_berita
CREATE TABLE IF NOT EXISTS public.artikel_berita (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    legacy_id TEXT UNIQUE NOT NULL,
    judul TEXT NOT NULL,
    kategori TEXT NOT NULL,
    tanggal TEXT NOT NULL,
    kabupaten TEXT NOT NULL,
    ringkasan TEXT NOT NULL,
    isi_lengkap TEXT,
    gambar TEXT NOT NULL,
    penulis TEXT,
    status_publikasi TEXT NOT NULL DEFAULT 'Published' CHECK (status_publikasi IN ('Published', 'Draft')),
    tampilkan_di_beranda BOOLEAN NOT NULL DEFAULT true,
    author_id UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- 3.16. system_configs (Singleton Configuration)
CREATE TABLE IF NOT EXISTS public.system_configs (
    id TEXT PRIMARY KEY DEFAULT 'MAIN_CONFIG' CHECK (id = 'MAIN_CONFIG'),
    hero_title TEXT NOT NULL,
    hero_subtitle TEXT NOT NULL,
    hero_media_mode TEXT NOT NULL DEFAULT 'slideshow',
    hero_slideshow_images JSONB NOT NULL DEFAULT '[]'::jsonb,
    hero_video_url TEXT,
    navy_overlay_opacity INTEGER NOT NULL DEFAULT 65,
    total_pagu_tahunan NUMERIC(15, 2) NOT NULL DEFAULT 0,
    background_type TEXT NOT NULL DEFAULT 'image',
    background_url TEXT,
    contact_email TEXT NOT NULL,
    contact_phone TEXT NOT NULL,
    office_address TEXT NOT NULL,
    google_maps_embed_url TEXT,
    third_party_logistics_enabled BOOLEAN NOT NULL DEFAULT true,
    logistics_api_endpoint TEXT,
    auto_whatsapp_notify BOOLEAN NOT NULL DEFAULT true,
    tampilkan_kalender_di_dashboard_atas BOOLEAN NOT NULL DEFAULT false,
    drive_config_json JSONB DEFAULT '{}'::jsonb,
    custom_basemap_json JSONB DEFAULT '{}'::jsonb,
    updated_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- 3.17. system_audit_logs (WORM Append-Only Audit Table)
CREATE TABLE IF NOT EXISTS public.system_audit_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    legacy_id TEXT,
    username TEXT NOT NULL,
    role TEXT NOT NULL,
    performed_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    ip_address TEXT NOT NULL DEFAULT 'internal',
    aksi TEXT NOT NULL,
    target TEXT NOT NULL,
    detail TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'SUCCESS' CHECK (status IN ('SUCCESS', 'WARNING', 'FAILED')),
    old_data JSONB,
    new_data JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- 4. INDEXES
CREATE INDEX IF NOT EXISTS idx_unit_qr_aliases_exact ON public.unit_qr_aliases(qr_code) WHERE status = 'ACTIVE';
CREATE INDEX IF NOT EXISTS idx_bantuan_legacy_id ON public.bantuan(legacy_id);
CREATE INDEX IF NOT EXISTS idx_bantuan_tahun_wilayah ON public.bantuan(tahun, kabupaten_kota);
CREATE INDEX IF NOT EXISTS idx_unit_satuan_bantuan ON public.bantuan_unit_satuan(bantuan_id, global_unit_index);
CREATE INDEX IF NOT EXISTS idx_jadwal_tanggal ON public.jadwal_survei_monitoring(tanggal);

-- 5. ATOMIC RPC FOR QR SCANNER CONDITION UPDATE WITH IDEMPOTENCY
CREATE OR REPLACE FUNCTION public.rpc_update_unit_condition_via_qr(
    p_idempotency_key TEXT,
    p_qr_code TEXT,
    p_update_mode TEXT, -- 'UPDATE_SATUAN_UNIT' | 'SAME_ITEM_ALL_UNITS' | 'EDIT_SEKALIGUS_ALL'
    p_new_kondisi public.status_kondisi_fisik_type,
    p_catatan TEXT,
    p_actor_name TEXT,
    p_foto_eviden_url TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_alias RECORD;
    v_unit RECORD;
    v_bantuan RECORD;
    v_existing_history UUID;
BEGIN
    -- 1. Check Idempotency Key to prevent duplicate scan mutations
    SELECT id INTO v_existing_history
    FROM public.unit_condition_history
    WHERE idempotency_key = p_idempotency_key;

    IF v_existing_history IS NOT NULL THEN
        RETURN jsonb_build_object(
            'status', 'DUPLICATE_IGNORED',
            'idempotency_key', p_idempotency_key,
            'message', 'Pembaruan dengan idempotency key ini sudah pernah diproses.'
        );
    END IF;

    -- 2. Exact Lookup on unit_qr_aliases
    SELECT * INTO v_alias
    FROM public.unit_qr_aliases
    WHERE qr_code = p_qr_code;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'QR_NOT_FOUND: Kode QR "%" tidak terdaftar dalam sistem EPML.', p_qr_code;
    END IF;

    IF v_alias.status <> 'ACTIVE' THEN
        RAISE EXCEPTION 'QR_REVOKED: Kode QR "%" telah dicabut/tidak aktif.', p_qr_code;
    END IF;

    SELECT * INTO v_unit FROM public.bantuan_unit_satuan WHERE id = v_alias.unit_id;
    SELECT * INTO v_bantuan FROM public.bantuan WHERE id = v_alias.bantuan_id;

    -- 3. Record Condition History
    INSERT INTO public.unit_condition_history (
        idempotency_key, unit_id, bantuan_id, old_kondisi, new_kondisi,
        catatan, foto_eviden_url, inspected_by, inspected_by_name
    ) VALUES (
        p_idempotency_key, v_unit.id, v_bantuan.id, v_unit.kondisi, p_new_kondisi,
        p_catatan, p_foto_eviden_url, auth.uid(), p_actor_name
    );

    -- 4. Apply Update Based on Selected Scope Mode
    IF p_update_mode = 'UPDATE_SATUAN_UNIT' THEN
        UPDATE public.bantuan_unit_satuan
        SET kondisi = p_new_kondisi,
            catatan = p_catatan,
            updated_by_name = p_actor_name,
            diverifikasi_oleh = COALESCE(diverifikasi_oleh, auth.uid()),
            tanggal_verifikasi_lapangan = COALESCE(tanggal_verifikasi_lapangan, now()),
            updated_at = now()
        WHERE id = v_unit.id;
    ELSIF p_update_mode = 'SAME_ITEM_ALL_UNITS' THEN
        UPDATE public.bantuan_unit_satuan
        SET kondisi = p_new_kondisi,
            catatan = p_catatan,
            updated_by_name = p_actor_name,
            diverifikasi_oleh = COALESCE(diverifikasi_oleh, auth.uid()),
            tanggal_verifikasi_lapangan = COALESCE(tanggal_verifikasi_lapangan, now()),
            updated_at = now()
        WHERE item_id = v_alias.item_id;

        UPDATE public.bantuan_items
        SET kondisi = p_new_kondisi,
            catatan = p_catatan,
            updated_by_name = p_actor_name,
            updated_at = now()
        WHERE id = v_alias.item_id;
    ELSIF p_update_mode = 'EDIT_SEKALIGUS_ALL' THEN
        UPDATE public.bantuan_unit_satuan
        SET kondisi = p_new_kondisi,
            catatan = p_catatan,
            updated_by_name = p_actor_name,
            diverifikasi_oleh = COALESCE(diverifikasi_oleh, auth.uid()),
            tanggal_verifikasi_lapangan = COALESCE(tanggal_verifikasi_lapangan, now()),
            updated_at = now()
        WHERE bantuan_id = v_bantuan.id;

        UPDATE public.bantuan_items
        SET kondisi = p_new_kondisi,
            catatan = p_catatan,
            updated_by_name = p_actor_name,
            updated_at = now()
        WHERE bantuan_id = v_bantuan.id;
    END IF;

    -- 5. Update Parent Bantuan Status & Activity Log
    UPDATE public.bantuan
    SET status_kondisi_fisik = p_new_kondisi,
        catatan_kondisi_fisik = p_catatan,
        status_tahap = CASE
            WHEN p_new_kondisi = 'Baik & Lengkap' AND status_tahap = 'Pengiriman' THEN 'Barang Diterima'::public.status_tahap_type
            ELSE status_tahap
        END,
        updated_at = now()
    WHERE id = v_bantuan.id;

    INSERT INTO public.bantuan_activity_logs (
        bantuan_id, aktor, performed_by, aksi, keterangan
    ) VALUES (
        v_bantuan.id, p_actor_name, auth.uid(), 'SCAN_QR_UPDATE_FISIK',
        format('Verifikasi QR (%s) Mode %s: Status "%s". Catatan: %s', p_qr_code, p_update_mode, p_new_kondisi, p_catatan)
    );

    INSERT INTO public.system_audit_logs (
        username, role, performed_by, aksi, target, detail, status
    ) VALUES (
        p_actor_name, public.get_auth_role()::text, auth.uid(),
        'SCAN_QR_VERIFIKASI', v_bantuan.legacy_id,
        format('Pindai QR %s & Update kondisi: %s pada %s', p_qr_code, p_new_kondisi, v_bantuan.nama_penerima),
        CASE WHEN p_new_kondisi IN ('Rusak Ringan', 'Rusak Berat', 'Kurang Jumlah') THEN 'WARNING' ELSE 'SUCCESS' END
    );

    RETURN jsonb_build_object(
        'status', 'SUCCESS',
        'bantuan_legacy_id', v_bantuan.legacy_id,
        'qr_code', p_qr_code,
        'global_unit_index', v_unit.global_unit_index,
        'new_kondisi', p_new_kondisi
    );
END;
$$;
