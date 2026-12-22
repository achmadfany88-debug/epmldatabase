-- =============================================================================
-- MIGRATION: 202611090002_epml_rls_and_policies.sql
-- PROJECT  : EPML v2.1/v2.2 — Kantor Perwakilan Bank Indonesia Provinsi Jawa Timur
-- PURPOSE  : Schema-aligned Row-Level Security (RLS) policies, Column-Level
--            Allowlist Triggers for PIC Asesmen & Lapangan, Safe Public Landing
--            View (v_public_landing_config), Least-Privilege Grants, Supabase
--            Storage Bucket & Policies (`epml-evidence`), Dynamic Audit Trigger,
--            and 38 Kab/Kota Jawa Timur Seed Data.
-- =============================================================================

BEGIN;

-- =============================================================================
-- 0. ADDITIVE SCHEMA ALIGNMENT (SAFE IDEMPOTENT EXTENSIONS FOR 0001)
-- =============================================================================

ALTER TABLE public.bantuan
  ADD COLUMN IF NOT EXISTS assigned_pic_id UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS updated_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS public.anomali_distribusi (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_id TEXT UNIQUE,
  bantuan_id UUID REFERENCES public.bantuan(id) ON DELETE CASCADE,
  jenis_anomali TEXT NOT NULL,
  tingkat_risiko TEXT NOT NULL DEFAULT 'SEDANG' CHECK (tingkat_risiko IN ('RENDAH', 'SEDANG', 'TINGGI', 'KRITIS')),
  deskripsi TEXT NOT NULL,
  status_penanganan TEXT NOT NULL DEFAULT 'TERBUKA' CHECK (status_penanganan IN ('TERBUKA', 'PROSES', 'SELESAI')),
  created_by UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- =============================================================================
-- 1. NON-RECURSIVE SECURITY DEFINER HELPERS (MATCHING 0001 epml_user_role)
-- =============================================================================

CREATE OR REPLACE FUNCTION public.fn_is_active_user()
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
STABLE
AS $$
DECLARE
  v_active BOOLEAN;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN false;
  END IF;

  SELECT is_active INTO v_active
  FROM public.user_profiles
  WHERE id = auth.uid();

  RETURN COALESCE(v_active, false);
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_current_user_role()
RETURNS public.epml_user_role
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
STABLE
AS $$
BEGIN
  RETURN public.get_auth_role();
END;
$$;

-- =============================================================================
-- 2. COLUMN-LEVEL SECURITY & ANTI-ESCALATION TRIGGERS (ALLOWLIST ENFORCEMENT)
-- =============================================================================

-- 2.1 Prevent Privilege Escalation & Self-Reactivation on public.user_profiles
CREATE OR REPLACE FUNCTION public.fn_guard_user_profile_update()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller_role public.epml_user_role;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN NEW; -- Service role / backend context
  END IF;

  v_caller_role := public.fn_current_user_role();

  IF v_caller_role IS DISTINCT FROM 'Super Admin'::public.epml_user_role THEN
    IF NEW.role IS DISTINCT FROM OLD.role
       OR NEW.email IS DISTINCT FROM OLD.email
       OR NEW.is_active IS DISTINCT FROM OLD.is_active
       OR NEW.allowed_menus IS DISTINCT FROM OLD.allowed_menus THEN
      RAISE EXCEPTION 'PENOLAKAN KEAMANAN: Hanya Super Admin yang diizinkan mengubah role, email, status aktif, atau hak akses menu.';
    END IF;
  END IF;

  -- Even Super Admin cannot self-demote or self-deactivate accidentally
  IF NEW.id = auth.uid() AND (NEW.role IS DISTINCT FROM OLD.role OR NEW.is_active IS DISTINCT FROM OLD.is_active) THEN
    RAISE EXCEPTION 'PENOLAKAN KEAMANAN: Pengguna tidak diperbolehkan mengubah role atau status aktif akunnya sendiri.';
  END IF;

  NEW.updated_at := timezone('utc'::text, now());
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_user_profile_update ON public.user_profiles;
CREATE TRIGGER trg_guard_user_profile_update
BEFORE UPDATE ON public.user_profiles
FOR EACH ROW EXECUTE FUNCTION public.fn_guard_user_profile_update();

-- 2.2 Strict Column Allowlist for PIC Asesmen & Lapangan on public.bantuan
CREATE OR REPLACE FUNCTION public.fn_guard_bantuan_pic_update()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller_role public.epml_user_role;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  v_caller_role := public.fn_current_user_role();

  IF v_caller_role = 'PIC Asesmen & Lapangan'::public.epml_user_role THEN
    -- PIC is strictly prohibited from mutating identity, financial, procurement, or quantity columns
    IF NEW.legacy_id IS DISTINCT FROM OLD.legacy_id
       OR NEW.nama_penerima IS DISTINCT FROM OLD.nama_penerima
       OR NEW.kategori_inisiatif IS DISTINCT FROM OLD.kategori_inisiatif
       OR NEW.kategori_lembaga IS DISTINCT FROM OLD.kategori_lembaga
       OR NEW.kategori_bantuan IS DISTINCT FROM OLD.kategori_bantuan
       OR NEW.bentuk_bantuan IS DISTINCT FROM OLD.bentuk_bantuan
       OR NEW.detail_bantuan IS DISTINCT FROM OLD.detail_bantuan
       OR NEW.nominal_bantuan IS DISTINCT FROM OLD.nominal_bantuan
       OR NEW.harga_satuan IS DISTINCT FROM OLD.harga_satuan
       OR NEW.qty IS DISTINCT FROM OLD.qty
       OR NEW.satuan IS DISTINCT FROM OLD.satuan
       OR NEW.tahun IS DISTINCT FROM OLD.tahun
       OR NEW.triwulan IS DISTINCT FROM OLD.triwulan
       OR NEW.kabupaten_kota IS DISTINCT FROM OLD.kabupaten_kota
       OR NEW.alamat IS DISTINCT FROM OLD.alamat
       OR NEW.no_hp IS DISTINCT FROM OLD.no_hp
       OR NEW.vendor_penyedia IS DISTINCT FROM OLD.vendor_penyedia
       OR NEW.daftar_vendor_json IS DISTINCT FROM OLD.daftar_vendor_json
       OR NEW.daftar_barang_vendor_json IS DISTINCT FROM OLD.daftar_barang_vendor_json
       OR NEW.assigned_pic_id IS DISTINCT FROM OLD.assigned_pic_id
       OR NEW.created_by IS DISTINCT FROM OLD.created_by
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'PENOLAKAN KEAMANAN (ALLOWLIST): PIC Asesmen & Lapangan hanya diizinkan memperbarui kondisi fisik, catatan lapangan, status tahap/asesmen, koordinat, dan dokumentasi.';
    END IF;
  END IF;

  NEW.updated_by := COALESCE(auth.uid(), NEW.updated_by);
  NEW.updated_at := timezone('utc'::text, now());
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_bantuan_pic_update ON public.bantuan;
CREATE TRIGGER trg_guard_bantuan_pic_update
BEFORE UPDATE ON public.bantuan
FOR EACH ROW EXECUTE FUNCTION public.fn_guard_bantuan_pic_update();

-- 2.3 Strict Column Allowlist for PIC Asesmen & Lapangan on public.bantuan_unit_satuan
CREATE OR REPLACE FUNCTION public.fn_guard_unit_satuan_pic_update()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller_role public.epml_user_role;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  v_caller_role := public.fn_current_user_role();

  IF v_caller_role = 'PIC Asesmen & Lapangan'::public.epml_user_role THEN
    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.legacy_unit_id IS DISTINCT FROM OLD.legacy_unit_id
       OR NEW.bantuan_id IS DISTINCT FROM OLD.bantuan_id
       OR NEW.item_id IS DISTINCT FROM OLD.item_id
       OR NEW.unit_number IS DISTINCT FROM OLD.unit_number
       OR NEW.global_unit_index IS DISTINCT FROM OLD.global_unit_index
       OR NEW.kode_qr_unit IS DISTINCT FROM OLD.kode_qr_unit
       OR NEW.nama_unit IS DISTINCT FROM OLD.nama_unit
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'PENOLAKAN KEAMANAN (ALLOWLIST): PIC tidak diizinkan mengubah identitas unit, nomor urut, kode QR unit, atau nama unit.';
    END IF;
  END IF;

  NEW.diverifikasi_oleh := COALESCE(auth.uid(), NEW.diverifikasi_oleh);
  NEW.tanggal_verifikasi_lapangan := timezone('utc'::text, now());
  NEW.updated_at := timezone('utc'::text, now());
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_unit_satuan_pic_update ON public.bantuan_unit_satuan;
CREATE TRIGGER trg_guard_unit_satuan_pic_update
BEFORE UPDATE ON public.bantuan_unit_satuan
FOR EACH ROW EXECUTE FUNCTION public.fn_guard_unit_satuan_pic_update();

-- 2.4 Strict Column Allowlist for PIC Asesmen & Lapangan on public.jadwal_survei_monitoring
CREATE OR REPLACE FUNCTION public.fn_guard_jadwal_pic_update()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller_role public.epml_user_role;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  v_caller_role := public.fn_current_user_role();

  IF v_caller_role = 'PIC Asesmen & Lapangan'::public.epml_user_role THEN
    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.legacy_id IS DISTINCT FROM OLD.legacy_id
       OR NEW.bantuan_id IS DISTINCT FROM OLD.bantuan_id
       OR NEW.nama_penerima IS DISTINCT FROM OLD.nama_penerima
       OR NEW.kabupaten_kota IS DISTINCT FROM OLD.kabupaten_kota
       OR NEW.jenis_kegiatan IS DISTINCT FROM OLD.jenis_kegiatan
       OR NEW.petugas_lapangan_id IS DISTINCT FROM OLD.petugas_lapangan_id
       OR NEW.created_by IS DISTINCT FROM OLD.created_by THEN
      RAISE EXCEPTION 'PENOLAKAN KEAMANAN (ALLOWLIST): PIC hanya diizinkan memperbarui status jadwal, catatan agenda, dan hasil temuan survei/monitoring.';
    END IF;
  END IF;

  NEW.updated_at := timezone('utc'::text, now());
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_jadwal_pic_update ON public.jadwal_survei_monitoring;
CREATE TRIGGER trg_guard_jadwal_pic_update
BEFORE UPDATE ON public.jadwal_survei_monitoring
FOR EACH ROW EXECUTE FUNCTION public.fn_guard_jadwal_pic_update();

-- 2.5 WORM Immutability Guard on public.system_audit_logs
CREATE OR REPLACE FUNCTION public.fn_prevent_audit_log_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'PENOLAKAN KEAMANAN (WORM): Log audit pada system_audit_logs bersifat permanen dan tidak dapat diubah atau dihapus.';
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_audit_log_mutation ON public.system_audit_logs;
CREATE TRIGGER trg_prevent_audit_log_mutation
BEFORE UPDATE OR DELETE ON public.system_audit_logs
FOR EACH ROW EXECUTE FUNCTION public.fn_prevent_audit_log_mutation();

-- =============================================================================
-- 3. SAFE PUBLIC VIEW FOR LANDING CONFIGURATION (LIMITED SAFE COLUMNS ONLY)
-- =============================================================================

DROP VIEW IF EXISTS public.v_public_landing_config;
CREATE VIEW public.v_public_landing_config
WITH (security_invoker = false)
AS
SELECT
  id,
  hero_title,
  hero_subtitle,
  hero_media_mode,
  hero_slideshow_images,
  hero_video_url,
  navy_overlay_opacity,
  contact_email,
  contact_phone,
  office_address,
  google_maps_embed_url,
  tampilkan_kalender_di_dashboard_atas
FROM public.system_configs
WHERE id = 'MAIN_CONFIG';

REVOKE ALL ON public.system_configs FROM PUBLIC, anon;
GRANT SELECT ON public.v_public_landing_config TO anon, authenticated;

-- =============================================================================
-- 4. ENABLE ROW LEVEL SECURITY (RLS) ON ALL TABLES
-- =============================================================================

ALTER TABLE public.user_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.master_wilayah ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.map_custom_regions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vendors ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vendor_contracts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bantuan ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bantuan_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bantuan_unit_satuan ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.unit_qr_aliases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.unit_condition_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.media_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bantuan_media ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bantuan_activity_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.jadwal_survei_monitoring ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.anomali_distribusi ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.artikel_berita ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.system_configs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.system_audit_logs ENABLE ROW LEVEL SECURITY;

-- =============================================================================
-- 5. RLS POLICIES PER TABLE (5 ROLES: Super Admin, Admin Operasional,
--    PIC Asesmen & Lapangan, Auditor, Viewer)
-- =============================================================================

-- 5.1 user_profiles (No recursive subquery)
DROP POLICY IF EXISTS pol_user_profiles_select ON public.user_profiles;
CREATE POLICY pol_user_profiles_select ON public.user_profiles
FOR SELECT TO authenticated
USING (
  id = auth.uid()
  OR (
    public.fn_is_active_user()
    AND public.fn_current_user_role() IN ('Super Admin', 'Admin Operasional', 'Auditor')
  )
);

DROP POLICY IF EXISTS pol_user_profiles_insert ON public.user_profiles;
CREATE POLICY pol_user_profiles_insert ON public.user_profiles
FOR INSERT TO authenticated
WITH CHECK (
  public.fn_is_active_user()
  AND public.fn_current_user_role() = 'Super Admin'
);

DROP POLICY IF EXISTS pol_user_profiles_update ON public.user_profiles;
CREATE POLICY pol_user_profiles_update ON public.user_profiles
FOR UPDATE TO authenticated
USING (
  public.fn_is_active_user()
  AND (id = auth.uid() OR public.fn_current_user_role() = 'Super Admin')
)
WITH CHECK (
  public.fn_is_active_user()
  AND (id = auth.uid() OR public.fn_current_user_role() = 'Super Admin')
);

DROP POLICY IF EXISTS pol_user_profiles_delete ON public.user_profiles;
CREATE POLICY pol_user_profiles_delete ON public.user_profiles
FOR DELETE TO authenticated
USING (
  public.fn_is_active_user()
  AND public.fn_current_user_role() = 'Super Admin'
  AND id <> auth.uid()
);

-- 5.2 user_invitations (Super Admin only)
DROP POLICY IF EXISTS pol_user_invitations_all ON public.user_invitations;
CREATE POLICY pol_user_invitations_all ON public.user_invitations
FOR ALL TO authenticated
USING (
  public.fn_is_active_user()
  AND public.fn_current_user_role() = 'Super Admin'
)
WITH CHECK (
  public.fn_is_active_user()
  AND public.fn_current_user_role() = 'Super Admin'
);

-- 5.3 master_wilayah & map_custom_regions
DROP POLICY IF EXISTS pol_master_wilayah_select ON public.master_wilayah;
CREATE POLICY pol_master_wilayah_select ON public.master_wilayah
FOR SELECT TO anon, authenticated
USING (true);

DROP POLICY IF EXISTS pol_master_wilayah_write ON public.master_wilayah;
CREATE POLICY pol_master_wilayah_write ON public.master_wilayah
FOR ALL TO authenticated
USING (
  public.fn_is_active_user()
  AND public.fn_current_user_role() IN ('Super Admin', 'Admin Operasional')
)
WITH CHECK (
  public.fn_is_active_user()
  AND public.fn_current_user_role() IN ('Super Admin', 'Admin Operasional')
);

DROP POLICY IF EXISTS pol_map_custom_regions_select ON public.map_custom_regions;
CREATE POLICY pol_map_custom_regions_select ON public.map_custom_regions
FOR SELECT TO anon, authenticated
USING (true);

DROP POLICY IF EXISTS pol_map_custom_regions_write ON public.map_custom_regions;
CREATE POLICY pol_map_custom_regions_write ON public.map_custom_regions
FOR ALL TO authenticated
USING (
  public.fn_is_active_user()
  AND public.fn_current_user_role() IN ('Super Admin', 'Admin Operasional')
)
WITH CHECK (
  public.fn_is_active_user()
  AND public.fn_current_user_role() IN ('Super Admin', 'Admin Operasional')
);

-- 5.4 vendors & vendor_contracts
DROP POLICY IF EXISTS pol_vendors_select ON public.vendors;
CREATE POLICY pol_vendors_select ON public.vendors
FOR SELECT TO authenticated
USING (public.fn_is_active_user());

DROP POLICY IF EXISTS pol_vendors_insert ON public.vendors;
CREATE POLICY pol_vendors_insert ON public.vendors
FOR INSERT TO authenticated
WITH CHECK (
  public.fn_is_active_user()
  AND public.fn_current_user_role() IN ('Super Admin', 'Admin Operasional')
);

DROP POLICY IF EXISTS pol_vendors_update ON public.vendors;
CREATE POLICY pol_vendors_update ON public.vendors
FOR UPDATE TO authenticated
USING (
  public.fn_is_active_user()
  AND public.fn_current_user_role() IN ('Super Admin', 'Admin Operasional')
)
WITH CHECK (
  public.fn_is_active_user()
  AND public.fn_current_user_role() IN ('Super Admin', 'Admin Operasional')
);

DROP POLICY IF EXISTS pol_vendors_delete ON public.vendors;
CREATE POLICY pol_vendors_delete ON public.vendors
FOR DELETE TO authenticated
USING (
  public.fn_is_active_user()
  AND public.fn_current_user_role() = 'Super Admin'
);

DROP POLICY IF EXISTS pol_vendor_contracts_select ON public.vendor_contracts;
CREATE POLICY pol_vendor_contracts_select ON public.vendor_contracts
FOR SELECT TO authenticated
USING (public.fn_is_active_user());

DROP POLICY IF EXISTS pol_vendor_contracts_write ON public.vendor_contracts;
CREATE POLICY pol_vendor_contracts_write ON public.vendor_contracts
FOR ALL TO authenticated
USING (
  public.fn_is_active_user()
  AND public.fn_current_user_role() IN ('Super Admin', 'Admin Operasional')
)
WITH CHECK (
  public.fn_is_active_user()
  AND public.fn_current_user_role() IN ('Super Admin', 'Admin Operasional')
);

-- 5.5 bantuan
DROP POLICY IF EXISTS pol_bantuan_select ON public.bantuan;
CREATE POLICY pol_bantuan_select ON public.bantuan
FOR SELECT TO authenticated
USING (
  public.fn_is_active_user()
  AND (
    public.fn_current_user_role() <> 'PIC Asesmen & Lapangan'
    OR assigned_pic_id IS NULL
    OR assigned_pic_id = auth.uid()
  )
);

DROP POLICY IF EXISTS pol_bantuan_insert ON public.bantuan;
CREATE POLICY pol_bantuan_insert ON public.bantuan
FOR INSERT TO authenticated
WITH CHECK (
  public.fn_is_active_user()
  AND public.fn_current_user_role() IN ('Super Admin', 'Admin Operasional')
);

DROP POLICY IF EXISTS pol_bantuan_update ON public.bantuan;
CREATE POLICY pol_bantuan_update ON public.bantuan
FOR UPDATE TO authenticated
USING (
  public.fn_is_active_user()
  AND (
    public.fn_current_user_role() IN ('Super Admin', 'Admin Operasional')
    OR (
      public.fn_current_user_role() = 'PIC Asesmen & Lapangan'
      AND (assigned_pic_id IS NULL OR assigned_pic_id = auth.uid())
    )
  )
)
WITH CHECK (
  public.fn_is_active_user()
  AND (
    public.fn_current_user_role() IN ('Super Admin', 'Admin Operasional')
    OR (
      public.fn_current_user_role() = 'PIC Asesmen & Lapangan'
      AND (assigned_pic_id IS NULL OR assigned_pic_id = auth.uid())
    )
  )
);

DROP POLICY IF EXISTS pol_bantuan_delete ON public.bantuan;
CREATE POLICY pol_bantuan_delete ON public.bantuan
FOR DELETE TO authenticated
USING (
  public.fn_is_active_user()
  AND public.fn_current_user_role() = 'Super Admin'
);

-- 5.6 bantuan_items
DROP POLICY IF EXISTS pol_bantuan_items_select ON public.bantuan_items;
CREATE POLICY pol_bantuan_items_select ON public.bantuan_items
FOR SELECT TO authenticated
USING (public.fn_is_active_user());

DROP POLICY IF EXISTS pol_bantuan_items_write ON public.bantuan_items;
CREATE POLICY pol_bantuan_items_write ON public.bantuan_items
FOR ALL TO authenticated
USING (
  public.fn_is_active_user()
  AND public.fn_current_user_role() IN ('Super Admin', 'Admin Operasional')
)
WITH CHECK (
  public.fn_is_active_user()
  AND public.fn_current_user_role() IN ('Super Admin', 'Admin Operasional')
);

-- 5.7 bantuan_unit_satuan, unit_qr_aliases & unit_condition_history
DROP POLICY IF EXISTS pol_unit_satuan_select ON public.bantuan_unit_satuan;
CREATE POLICY pol_unit_satuan_select ON public.bantuan_unit_satuan
FOR SELECT TO authenticated
USING (public.fn_is_active_user());

DROP POLICY IF EXISTS pol_unit_satuan_insert ON public.bantuan_unit_satuan;
CREATE POLICY pol_unit_satuan_insert ON public.bantuan_unit_satuan
FOR INSERT TO authenticated
WITH CHECK (
  public.fn_is_active_user()
  AND public.fn_current_user_role() IN ('Super Admin', 'Admin Operasional')
);

DROP POLICY IF EXISTS pol_unit_satuan_update ON public.bantuan_unit_satuan;
CREATE POLICY pol_unit_satuan_update ON public.bantuan_unit_satuan
FOR UPDATE TO authenticated
USING (
  public.fn_is_active_user()
  AND public.fn_current_user_role() IN ('Super Admin', 'Admin Operasional', 'PIC Asesmen & Lapangan')
)
WITH CHECK (
  public.fn_is_active_user()
  AND public.fn_current_user_role() IN ('Super Admin', 'Admin Operasional', 'PIC Asesmen & Lapangan')
);

DROP POLICY IF EXISTS pol_unit_satuan_delete ON public.bantuan_unit_satuan;
CREATE POLICY pol_unit_satuan_delete ON public.bantuan_unit_satuan
FOR DELETE TO authenticated
USING (
  public.fn_is_active_user()
  AND public.fn_current_user_role() = 'Super Admin'
);

DROP POLICY IF EXISTS pol_unit_qr_aliases_select ON public.unit_qr_aliases;
CREATE POLICY pol_unit_qr_aliases_select ON public.unit_qr_aliases
FOR SELECT TO authenticated
USING (public.fn_is_active_user());

DROP POLICY IF EXISTS pol_unit_qr_aliases_write ON public.unit_qr_aliases;
CREATE POLICY pol_unit_qr_aliases_write ON public.unit_qr_aliases
FOR ALL TO authenticated
USING (
  public.fn_is_active_user()
  AND public.fn_current_user_role() IN ('Super Admin', 'Admin Operasional')
)
WITH CHECK (
  public.fn_is_active_user()
  AND public.fn_current_user_role() IN ('Super Admin', 'Admin Operasional')
);

DROP POLICY IF EXISTS pol_unit_condition_history_select ON public.unit_condition_history;
CREATE POLICY pol_unit_condition_history_select ON public.unit_condition_history
FOR SELECT TO authenticated
USING (public.fn_is_active_user());

DROP POLICY IF EXISTS pol_unit_condition_history_insert ON public.unit_condition_history;
CREATE POLICY pol_unit_condition_history_insert ON public.unit_condition_history
FOR INSERT TO authenticated
WITH CHECK (
  public.fn_is_active_user()
  AND public.fn_current_user_role() IN ('Super Admin', 'Admin Operasional', 'PIC Asesmen & Lapangan')
);

-- 5.8 media_assets & bantuan_media
DROP POLICY IF EXISTS pol_media_assets_select ON public.media_assets;
CREATE POLICY pol_media_assets_select ON public.media_assets
FOR SELECT TO authenticated
USING (public.fn_is_active_user());

DROP POLICY IF EXISTS pol_media_assets_insert ON public.media_assets;
CREATE POLICY pol_media_assets_insert ON public.media_assets
FOR INSERT TO authenticated
WITH CHECK (
  public.fn_is_active_user()
  AND public.fn_current_user_role() IN ('Super Admin', 'Admin Operasional', 'PIC Asesmen & Lapangan')
);

DROP POLICY IF EXISTS pol_media_assets_update ON public.media_assets;
CREATE POLICY pol_media_assets_update ON public.media_assets
FOR UPDATE TO authenticated
USING (
  public.fn_is_active_user()
  AND public.fn_current_user_role() IN ('Super Admin', 'Admin Operasional', 'PIC Asesmen & Lapangan')
)
WITH CHECK (
  public.fn_is_active_user()
  AND public.fn_current_user_role() IN ('Super Admin', 'Admin Operasional', 'PIC Asesmen & Lapangan')
);

DROP POLICY IF EXISTS pol_bantuan_media_select ON public.bantuan_media;
CREATE POLICY pol_bantuan_media_select ON public.bantuan_media
FOR SELECT TO authenticated
USING (public.fn_is_active_user());

DROP POLICY IF EXISTS pol_bantuan_media_insert ON public.bantuan_media;
CREATE POLICY pol_bantuan_media_insert ON public.bantuan_media
FOR INSERT TO authenticated
WITH CHECK (
  public.fn_is_active_user()
  AND public.fn_current_user_role() IN ('Super Admin', 'Admin Operasional', 'PIC Asesmen & Lapangan')
);

-- 5.9 bantuan_activity_logs, jadwal_survei_monitoring & anomali_distribusi
DROP POLICY IF EXISTS pol_activity_logs_select ON public.bantuan_activity_logs;
CREATE POLICY pol_activity_logs_select ON public.bantuan_activity_logs
FOR SELECT TO authenticated
USING (public.fn_is_active_user());

DROP POLICY IF EXISTS pol_activity_logs_insert ON public.bantuan_activity_logs;
CREATE POLICY pol_activity_logs_insert ON public.bantuan_activity_logs
FOR INSERT TO authenticated
WITH CHECK (
  public.fn_is_active_user()
  AND public.fn_current_user_role() IN ('Super Admin', 'Admin Operasional', 'PIC Asesmen & Lapangan')
);

DROP POLICY IF EXISTS pol_jadwal_select ON public.jadwal_survei_monitoring;
CREATE POLICY pol_jadwal_select ON public.jadwal_survei_monitoring
FOR SELECT TO authenticated
USING (
  public.fn_is_active_user()
  AND (
    public.fn_current_user_role() <> 'PIC Asesmen & Lapangan'
    OR petugas_lapangan_id IS NULL
    OR petugas_lapangan_id = auth.uid()
  )
);

DROP POLICY IF EXISTS pol_jadwal_insert ON public.jadwal_survei_monitoring;
CREATE POLICY pol_jadwal_insert ON public.jadwal_survei_monitoring
FOR INSERT TO authenticated
WITH CHECK (
  public.fn_is_active_user()
  AND public.fn_current_user_role() IN ('Super Admin', 'Admin Operasional')
);

DROP POLICY IF EXISTS pol_jadwal_update ON public.jadwal_survei_monitoring;
CREATE POLICY pol_jadwal_update ON public.jadwal_survei_monitoring
FOR UPDATE TO authenticated
USING (
  public.fn_is_active_user()
  AND (
    public.fn_current_user_role() IN ('Super Admin', 'Admin Operasional')
    OR (
      public.fn_current_user_role() = 'PIC Asesmen & Lapangan'
      AND (petugas_lapangan_id IS NULL OR petugas_lapangan_id = auth.uid())
    )
  )
)
WITH CHECK (
  public.fn_is_active_user()
  AND (
    public.fn_current_user_role() IN ('Super Admin', 'Admin Operasional')
    OR (
      public.fn_current_user_role() = 'PIC Asesmen & Lapangan'
      AND (petugas_lapangan_id IS NULL OR petugas_lapangan_id = auth.uid())
    )
  )
);

DROP POLICY IF EXISTS pol_jadwal_delete ON public.jadwal_survei_monitoring;
CREATE POLICY pol_jadwal_delete ON public.jadwal_survei_monitoring
FOR DELETE TO authenticated
USING (
  public.fn_is_active_user()
  AND public.fn_current_user_role() = 'Super Admin'
);

DROP POLICY IF EXISTS pol_anomali_select ON public.anomali_distribusi;
CREATE POLICY pol_anomali_select ON public.anomali_distribusi
FOR SELECT TO authenticated
USING (public.fn_is_active_user());

DROP POLICY IF EXISTS pol_anomali_write ON public.anomali_distribusi;
CREATE POLICY pol_anomali_write ON public.anomali_distribusi
FOR ALL TO authenticated
USING (
  public.fn_is_active_user()
  AND public.fn_current_user_role() IN ('Super Admin', 'Admin Operasional', 'PIC Asesmen & Lapangan')
)
WITH CHECK (
  public.fn_is_active_user()
  AND public.fn_current_user_role() IN ('Super Admin', 'Admin Operasional', 'PIC Asesmen & Lapangan')
);

-- 5.10 artikel_berita (Published visible to anon/authenticated; write restricted)
DROP POLICY IF EXISTS pol_artikel_public_select ON public.artikel_berita;
CREATE POLICY pol_artikel_public_select ON public.artikel_berita
FOR SELECT TO anon, authenticated
USING (
  status_publikasi = 'Published'
  OR (
    auth.uid() IS NOT NULL
    AND public.fn_is_active_user()
  )
);

DROP POLICY IF EXISTS pol_artikel_write ON public.artikel_berita;
CREATE POLICY pol_artikel_write ON public.artikel_berita
FOR ALL TO authenticated
USING (
  public.fn_is_active_user()
  AND public.fn_current_user_role() IN ('Super Admin', 'Admin Operasional')
)
WITH CHECK (
  public.fn_is_active_user()
  AND public.fn_current_user_role() IN ('Super Admin', 'Admin Operasional')
);

-- 5.11 system_configs (Internal table: authenticated active users read; Super Admin write)
DROP POLICY IF EXISTS pol_system_configs_select ON public.system_configs;
CREATE POLICY pol_system_configs_select ON public.system_configs
FOR SELECT TO authenticated
USING (public.fn_is_active_user());

DROP POLICY IF EXISTS pol_system_configs_write ON public.system_configs;
CREATE POLICY pol_system_configs_write ON public.system_configs
FOR ALL TO authenticated
USING (
  public.fn_is_active_user()
  AND public.fn_current_user_role() = 'Super Admin'
)
WITH CHECK (
  public.fn_is_active_user()
  AND public.fn_current_user_role() = 'Super Admin'
);

-- 5.12 system_audit_logs (WORM Append-only; readable only by Super Admin & Auditor)
DROP POLICY IF EXISTS pol_audit_logs_select ON public.system_audit_logs;
CREATE POLICY pol_audit_logs_select ON public.system_audit_logs
FOR SELECT TO authenticated
USING (
  public.fn_is_active_user()
  AND public.fn_current_user_role() IN ('Super Admin', 'Auditor')
);

DROP POLICY IF EXISTS pol_audit_logs_insert ON public.system_audit_logs;
CREATE POLICY pol_audit_logs_insert ON public.system_audit_logs
FOR INSERT TO authenticated
WITH CHECK (public.fn_is_active_user());

-- =============================================================================
-- 6. SUPABASE STORAGE BUCKET (`epml-evidence`) & STORAGE OBJECT RLS POLICIES
-- =============================================================================

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'epml-evidence',
  'epml-evidence',
  false, -- Private bucket; accessed securely via Signed URLs
  15728640, -- 15 MB per file
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'application/pdf', 'video/mp4']
)
ON CONFLICT (id) DO UPDATE SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS pol_storage_epml_evidence_select ON storage.objects;
CREATE POLICY pol_storage_epml_evidence_select ON storage.objects
FOR SELECT TO authenticated
USING (
  bucket_id = 'epml-evidence'
  AND public.fn_is_active_user()
);

DROP POLICY IF EXISTS pol_storage_epml_evidence_insert ON storage.objects;
CREATE POLICY pol_storage_epml_evidence_insert ON storage.objects
FOR INSERT TO authenticated
WITH CHECK (
  bucket_id = 'epml-evidence'
  AND public.fn_is_active_user()
  AND public.fn_current_user_role() IN ('Super Admin', 'Admin Operasional', 'PIC Asesmen & Lapangan')
);

DROP POLICY IF EXISTS pol_storage_epml_evidence_update ON storage.objects;
CREATE POLICY pol_storage_epml_evidence_update ON storage.objects
FOR UPDATE TO authenticated
USING (
  bucket_id = 'epml-evidence'
  AND public.fn_is_active_user()
  AND public.fn_current_user_role() IN ('Super Admin', 'Admin Operasional', 'PIC Asesmen & Lapangan')
)
WITH CHECK (
  bucket_id = 'epml-evidence'
  AND public.fn_is_active_user()
  AND public.fn_current_user_role() IN ('Super Admin', 'Admin Operasional', 'PIC Asesmen & Lapangan')
);

DROP POLICY IF EXISTS pol_storage_epml_evidence_delete ON storage.objects;
CREATE POLICY pol_storage_epml_evidence_delete ON storage.objects
FOR DELETE TO authenticated
USING (
  bucket_id = 'epml-evidence'
  AND public.fn_is_active_user()
  AND public.fn_current_user_role() = 'Super Admin'
);

-- =============================================================================
-- 7. DYNAMIC AUDIT LOG TRIGGER ATTACHMENT (ALIGNED WITH 0001 system_audit_logs)
-- =============================================================================

CREATE OR REPLACE FUNCTION public.fn_capture_audit_log()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_record_id TEXT;
  v_actor_name TEXT;
  v_actor_role TEXT;
BEGIN
  v_actor_role := COALESCE(public.fn_current_user_role()::text, 'System');
  SELECT COALESCE(username, email, 'system') INTO v_actor_name
  FROM public.user_profiles
  WHERE id = auth.uid();
  v_actor_name := COALESCE(v_actor_name, 'system');

  IF TG_OP = 'DELETE' THEN
    v_record_id := COALESCE(to_jsonb(OLD)->>'id', to_jsonb(OLD)->>'kode_wilayah', 'unknown');
    INSERT INTO public.system_audit_logs (
      username, role, performed_by, ip_address, aksi, target, detail, status, old_data, new_data
    ) VALUES (
      v_actor_name, v_actor_role, auth.uid(), 'supabase-rls',
      TG_OP || '_' || upper(TG_TABLE_NAME),
      TG_TABLE_NAME || ':' || v_record_id,
      format('Hapus data pada tabel %s (ID: %s)', TG_TABLE_NAME, v_record_id),
      'WARNING', to_jsonb(OLD), NULL
    );
    RETURN OLD;
  ELSIF TG_OP = 'UPDATE' THEN
    v_record_id := COALESCE(to_jsonb(NEW)->>'id', to_jsonb(NEW)->>'kode_wilayah', 'unknown');
    INSERT INTO public.system_audit_logs (
      username, role, performed_by, ip_address, aksi, target, detail, status, old_data, new_data
    ) VALUES (
      v_actor_name, v_actor_role, auth.uid(), 'supabase-rls',
      TG_OP || '_' || upper(TG_TABLE_NAME),
      TG_TABLE_NAME || ':' || v_record_id,
      format('Pembaruan data pada tabel %s (ID: %s)', TG_TABLE_NAME, v_record_id),
      'SUCCESS', to_jsonb(OLD), to_jsonb(NEW)
    );
    RETURN NEW;
  ELSIF TG_OP = 'INSERT' THEN
    v_record_id := COALESCE(to_jsonb(NEW)->>'id', to_jsonb(NEW)->>'kode_wilayah', 'unknown');
    INSERT INTO public.system_audit_logs (
      username, role, performed_by, ip_address, aksi, target, detail, status, old_data, new_data
    ) VALUES (
      v_actor_name, v_actor_role, auth.uid(), 'supabase-rls',
      TG_OP || '_' || upper(TG_TABLE_NAME),
      TG_TABLE_NAME || ':' || v_record_id,
      format('Penambahan data baru pada tabel %s (ID: %s)', TG_TABLE_NAME, v_record_id),
      'SUCCESS', NULL, to_jsonb(NEW)
    );
    RETURN NEW;
  END IF;
  RETURN NULL;
END;
$$;

DO $$
DECLARE
  t TEXT;
  v_trig_name TEXT;
  v_tables TEXT[] := ARRAY[
    'user_profiles',
    'user_invitations',
    'master_wilayah',
    'map_custom_regions',
    'vendors',
    'vendor_contracts',
    'bantuan',
    'bantuan_items',
    'bantuan_unit_satuan',
    'unit_qr_aliases',
    'media_assets',
    'bantuan_media',
    'jadwal_survei_monitoring',
    'anomali_distribusi',
    'artikel_berita',
    'system_configs'
  ];
BEGIN
  FOREACH t IN ARRAY v_tables LOOP
    IF EXISTS (
      SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = t
    ) THEN
      v_trig_name := 'trg_audit_' || t;
      EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', v_trig_name, t);
      EXECUTE format(
        'CREATE TRIGGER %I AFTER INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.fn_capture_audit_log()',
        v_trig_name,
        t
      );
    END IF;
  END LOOP;
END;
$$;

-- =============================================================================
-- 8. SEED DATA: DEFAULT SYSTEM CONFIG (`MAIN_CONFIG`) & 38 KAB/KOTA JAWA TIMUR
-- =============================================================================

INSERT INTO public.system_configs (
  id, hero_title, hero_subtitle, contact_email, contact_phone, office_address
) VALUES (
  'MAIN_CONFIG',
  'Master Data & Monitoring EPML Provinsi Jawa Timur',
  'Sistem Pengelolaan & Monitoring Program Sosial Bank Indonesia (PSBI) secara Transparan, Akuntabel, dan Terintegrasi.',
  'epml.jatim@bi.go.id',
  '(031) 5321001',
  'Jl. Pahlawan No.105, Krembangan Sel., Kec. Krembangan, Surabaya, Jawa Timur 60175'
) ON CONFLICT (id) DO NOTHING;

INSERT INTO public.master_wilayah (kode_wilayah, nama_wilayah, tipe_wilayah, is_wilayah_kerja, latitude, longitude)
VALUES
  ('3578', 'Kota Surabaya', 'Kota', true, -7.2575, 112.7521),
  ('3515', 'Kabupaten Sidoarjo', 'Kabupaten', true, -7.4478, 112.7183),
  ('3525', 'Kabupaten Gresik', 'Kabupaten', true, -7.1566, 112.6555),
  ('3526', 'Kabupaten Bangkalan', 'Kabupaten', true, -7.0455, 112.7351),
  ('3527', 'Kabupaten Sampang', 'Kabupaten', true, -7.1872, 113.2394),
  ('3528', 'Kabupaten Pamekasan', 'Kabupaten', true, -7.1568, 113.4746),
  ('3529', 'Kabupaten Sumenep', 'Kabupaten', true, -7.0167, 113.8667),
  ('3516', 'Kabupaten Mojokerto', 'Kabupaten', true, -7.5500, 112.5000),
  ('3576', 'Kota Mojokerto', 'Kota', true, -7.4722, 112.4336),
  ('3517', 'Kabupaten Jombang', 'Kabupaten', true, -7.5459, 112.2331),
  ('3524', 'Kabupaten Lamongan', 'Kabupaten', true, -7.1167, 112.4167),
  ('3522', 'Kabupaten Bojonegoro', 'Kabupaten', true, -7.1502, 111.8817),
  ('3523', 'Kabupaten Tuban', 'Kabupaten', true, -6.8976, 112.0649),
  ('3573', 'Kota Malang', 'Kota', false, -7.9666, 112.6326),
  ('3507', 'Kabupaten Malang', 'Kabupaten', false, -8.1333, 112.6000),
  ('3579', 'Kota Batu', 'Kota', false, -7.8671, 112.5239),
  ('3514', 'Kabupaten Pasuruan', 'Kabupaten', false, -7.7333, 112.8333),
  ('3575', 'Kota Pasuruan', 'Kota', false, -7.6453, 112.9075),
  ('3513', 'Kabupaten Probolinggo', 'Kabupaten', false, -7.8667, 113.3167),
  ('3574', 'Kota Probolinggo', 'Kota', false, -7.7543, 113.2159),
  ('3571', 'Kota Kediri', 'Kota', false, -7.8166, 112.0114),
  ('3506', 'Kabupaten Kediri', 'Kabupaten', false, -7.8333, 112.1667),
  ('3518', 'Kabupaten Nganjuk', 'Kabupaten', false, -7.6000, 111.9000),
  ('3505', 'Kabupaten Blitar', 'Kabupaten', false, -8.1333, 112.2500),
  ('3572', 'Kota Blitar', 'Kota', false, -8.0983, 112.1681),
  ('3504', 'Kabupaten Tulungagung', 'Kabupaten', false, -8.0657, 111.9026),
  ('3503', 'Kabupaten Trenggalek', 'Kabupaten', false, -8.0500, 111.7167),
  ('3577', 'Kota Madiun', 'Kota', false, -7.6298, 111.5239),
  ('3519', 'Kabupaten Madiun', 'Kabupaten', false, -7.6167, 111.6500),
  ('3521', 'Kabupaten Ngawi', 'Kabupaten', false, -7.4044, 111.4461),
  ('3520', 'Kabupaten Magetan', 'Kabupaten', false, -7.6500, 111.3333),
  ('3502', 'Kabupaten Ponorogo', 'Kabupaten', false, -7.8686, 111.4620),
  ('3501', 'Kabupaten Pacitan', 'Kabupaten', false, -8.1956, 111.1053),
  ('3509', 'Kabupaten Jember', 'Kabupaten', false, -8.1724, 113.7003),
  ('3510', 'Kabupaten Banyuwangi', 'Kabupaten', false, -8.2192, 114.3691),
  ('3511', 'Kabupaten Bondowoso', 'Kabupaten', false, -7.9135, 113.8214),
  ('3512', 'Kabupaten Situbondo', 'Kabupaten', false, -7.7062, 114.0098),
  ('3508', 'Kabupaten Lumajang', 'Kabupaten', false, -8.1335, 113.2248)
ON CONFLICT (kode_wilayah) DO NOTHING;

COMMIT;
