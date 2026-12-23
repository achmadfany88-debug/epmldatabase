-- =============================================================================
-- MIGRATION: 202612230001_epml_menu_based_rls.sql
-- PROJECT  : EPML v2.1/v2.2 — Kantor Perwakilan Bank Indonesia Provinsi Jawa Timur
-- PURPOSE  : Align Row-Level Security (RLS) policies and PIC column-guard triggers
--            with authoritative `public.user_profiles.allowed_menus` configured
--            by Super Admin in the Manajemen Akun dashboard.
--
-- BEHAVIOR :
--   - Super Admin             : Full access (except WORM audit log immutability
--                               & self-demotion/self-delete guards).
--   - Admin Operasional       : Read/Write/Upload sesuai menu yang dicentang
--                               Super Admin pada `allowed_menus`.
--   - PIC Asesmen & Lapangan  : Read/Write/Upload penuh pada modul yang dicentang
--                               Super Admin (mis. REKAP, KALENDER, VENDOR,
--                               ARTIKEL, MAP, QR, MONITORING, EDIT_DASHBOARD,
--                               CONFIG). Jika REKAP/KALENDER TIDAK dicentang,
--                               pembatasan kolom lapangan tetap berlaku ketat.
--   - Auditor & Viewer        : Tetap Read-Only untuk keamanan audit.
--   - user_profiles / invites : Tetap khusus Super Admin (anti-eskalasi).
--   - system_audit_logs       : Tetap WORM append-only.
-- =============================================================================

BEGIN;

-- =============================================================================
-- 1. MENU-AWARE SECURITY DEFINER HELPERS
-- =============================================================================

CREATE OR REPLACE FUNCTION public.fn_has_menu(p_menu TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
STABLE
AS $$
DECLARE
  v_role public.epml_user_role;
  v_active BOOLEAN;
  v_menus TEXT[];
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN false;
  END IF;

  SELECT role, is_active, allowed_menus
  INTO v_role, v_active, v_menus
  FROM public.user_profiles
  WHERE id = auth.uid();

  IF NOT COALESCE(v_active, false) THEN
    RETURN false;
  END IF;

  IF v_role = 'Super Admin'::public.epml_user_role THEN
    RETURN true;
  END IF;

  RETURN COALESCE(p_menu = ANY(COALESCE(v_menus, ARRAY[]::TEXT[])), false);
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_can_write_menu(p_menu TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
STABLE
AS $$
DECLARE
  v_role public.epml_user_role;
  v_active BOOLEAN;
  v_menus TEXT[];
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN false;
  END IF;

  SELECT role, is_active, allowed_menus
  INTO v_role, v_active, v_menus
  FROM public.user_profiles
  WHERE id = auth.uid();

  IF NOT COALESCE(v_active, false) THEN
    RETURN false;
  END IF;

  IF v_role = 'Super Admin'::public.epml_user_role THEN
    RETURN true;
  END IF;

  -- Auditor & Viewer remain strictly Read-Only
  IF v_role IN ('Auditor'::public.epml_user_role, 'Viewer'::public.epml_user_role) THEN
    RETURN false;
  END IF;

  RETURN COALESCE(p_menu = ANY(COALESCE(v_menus, ARRAY[]::TEXT[])), false);
END;
$$;

REVOKE ALL ON FUNCTION public.fn_has_menu(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_has_menu(TEXT) TO authenticated;
REVOKE ALL ON FUNCTION public.fn_can_write_menu(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_can_write_menu(TEXT) TO authenticated;

-- =============================================================================
-- 2. MENU-AWARE COLUMN-GUARD TRIGGERS FOR PIC ASESMEN & LAPANGAN
--    Strict column allowlist stays active when REKAP / KALENDER is NOT granted.
-- =============================================================================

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

  IF v_caller_role = 'PIC Asesmen & Lapangan'::public.epml_user_role
     AND NOT public.fn_can_write_menu('REKAP') THEN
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
      RAISE EXCEPTION 'PENOLAKAN KEAMANAN (ALLOWLIST): Akun tanpa hak akses menu REKAP hanya diizinkan memperbarui kondisi fisik, catatan lapangan, status tahap/asesmen, koordinat, dan dokumentasi.';
    END IF;
  END IF;

  NEW.updated_by := COALESCE(auth.uid(), NEW.updated_by);
  NEW.updated_at := timezone('utc'::text, now());
  RETURN NEW;
END;
$$;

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

  IF v_caller_role = 'PIC Asesmen & Lapangan'::public.epml_user_role
     AND NOT public.fn_can_write_menu('REKAP') THEN
    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.legacy_unit_id IS DISTINCT FROM OLD.legacy_unit_id
       OR NEW.bantuan_id IS DISTINCT FROM OLD.bantuan_id
       OR NEW.item_id IS DISTINCT FROM OLD.item_id
       OR NEW.unit_number IS DISTINCT FROM OLD.unit_number
       OR NEW.global_unit_index IS DISTINCT FROM OLD.global_unit_index
       OR NEW.kode_qr_unit IS DISTINCT FROM OLD.kode_qr_unit
       OR NEW.nama_unit IS DISTINCT FROM OLD.nama_unit
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'PENOLAKAN KEAMANAN (ALLOWLIST): Akun tanpa hak akses menu REKAP tidak diizinkan mengubah identitas unit, nomor urut, kode QR unit, atau nama unit.';
    END IF;
  END IF;

  NEW.diverifikasi_oleh := COALESCE(auth.uid(), NEW.diverifikasi_oleh);
  NEW.tanggal_verifikasi_lapangan := timezone('utc'::text, now());
  NEW.updated_at := timezone('utc'::text, now());
  RETURN NEW;
END;
$$;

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

  IF v_caller_role = 'PIC Asesmen & Lapangan'::public.epml_user_role
     AND NOT public.fn_can_write_menu('KALENDER') THEN
    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.legacy_id IS DISTINCT FROM OLD.legacy_id
       OR NEW.bantuan_id IS DISTINCT FROM OLD.bantuan_id
       OR NEW.nama_penerima IS DISTINCT FROM OLD.nama_penerima
       OR NEW.kabupaten_kota IS DISTINCT FROM OLD.kabupaten_kota
       OR NEW.jenis_kegiatan IS DISTINCT FROM OLD.jenis_kegiatan
       OR NEW.petugas_lapangan_id IS DISTINCT FROM OLD.petugas_lapangan_id
       OR NEW.created_by IS DISTINCT FROM OLD.created_by THEN
      RAISE EXCEPTION 'PENOLAKAN KEAMANAN (ALLOWLIST): Akun tanpa hak akses menu KALENDER hanya diizinkan memperbarui status jadwal, catatan agenda, dan hasil temuan survei/monitoring.';
    END IF;
  END IF;

  NEW.updated_at := timezone('utc'::text, now());
  RETURN NEW;
END;
$$;

-- =============================================================================
-- 3. MENU-ALIGNED RLS POLICIES
-- =============================================================================

-- 3.1 master_wilayah & map_custom_regions (Menu: MAP)
DROP POLICY IF EXISTS pol_master_wilayah_write ON public.master_wilayah;
DROP POLICY IF EXISTS pol_master_wilayah_insert ON public.master_wilayah;
DROP POLICY IF EXISTS pol_master_wilayah_update ON public.master_wilayah;
DROP POLICY IF EXISTS pol_master_wilayah_delete ON public.master_wilayah;

CREATE POLICY pol_master_wilayah_insert ON public.master_wilayah
FOR INSERT TO authenticated
WITH CHECK (public.fn_can_write_menu('MAP'));

CREATE POLICY pol_master_wilayah_update ON public.master_wilayah
FOR UPDATE TO authenticated
USING (public.fn_can_write_menu('MAP'))
WITH CHECK (public.fn_can_write_menu('MAP'));

CREATE POLICY pol_master_wilayah_delete ON public.master_wilayah
FOR DELETE TO authenticated
USING (
  public.fn_is_active_user()
  AND public.fn_current_user_role() = 'Super Admin'
);

DROP POLICY IF EXISTS pol_map_custom_regions_write ON public.map_custom_regions;
DROP POLICY IF EXISTS pol_map_custom_regions_insert ON public.map_custom_regions;
DROP POLICY IF EXISTS pol_map_custom_regions_update ON public.map_custom_regions;
DROP POLICY IF EXISTS pol_map_custom_regions_delete ON public.map_custom_regions;

CREATE POLICY pol_map_custom_regions_insert ON public.map_custom_regions
FOR INSERT TO authenticated
WITH CHECK (public.fn_can_write_menu('MAP'));

CREATE POLICY pol_map_custom_regions_update ON public.map_custom_regions
FOR UPDATE TO authenticated
USING (public.fn_can_write_menu('MAP'))
WITH CHECK (public.fn_can_write_menu('MAP'));

CREATE POLICY pol_map_custom_regions_delete ON public.map_custom_regions
FOR DELETE TO authenticated
USING (public.fn_can_write_menu('MAP'));

-- 3.2 vendors & vendor_contracts (Menu: VENDOR)
DROP POLICY IF EXISTS pol_vendors_insert ON public.vendors;
CREATE POLICY pol_vendors_insert ON public.vendors
FOR INSERT TO authenticated
WITH CHECK (public.fn_can_write_menu('VENDOR'));

DROP POLICY IF EXISTS pol_vendors_update ON public.vendors;
CREATE POLICY pol_vendors_update ON public.vendors
FOR UPDATE TO authenticated
USING (public.fn_can_write_menu('VENDOR'))
WITH CHECK (public.fn_can_write_menu('VENDOR'));

DROP POLICY IF EXISTS pol_vendor_contracts_write ON public.vendor_contracts;
DROP POLICY IF EXISTS pol_vendor_contracts_insert ON public.vendor_contracts;
DROP POLICY IF EXISTS pol_vendor_contracts_update ON public.vendor_contracts;
DROP POLICY IF EXISTS pol_vendor_contracts_delete ON public.vendor_contracts;

CREATE POLICY pol_vendor_contracts_insert ON public.vendor_contracts
FOR INSERT TO authenticated
WITH CHECK (public.fn_can_write_menu('VENDOR'));

CREATE POLICY pol_vendor_contracts_update ON public.vendor_contracts
FOR UPDATE TO authenticated
USING (public.fn_can_write_menu('VENDOR'))
WITH CHECK (public.fn_can_write_menu('VENDOR'));

CREATE POLICY pol_vendor_contracts_delete ON public.vendor_contracts
FOR DELETE TO authenticated
USING (
  public.fn_is_active_user()
  AND public.fn_current_user_role() = 'Super Admin'
);

-- 3.3 bantuan (Menus: REKAP, MONITORING, QR, ANALYTICS, MAP, KALENDER)
DROP POLICY IF EXISTS pol_bantuan_select ON public.bantuan;
CREATE POLICY pol_bantuan_select ON public.bantuan
FOR SELECT TO authenticated
USING (
  public.fn_is_active_user()
  AND (
    public.fn_current_user_role() <> 'PIC Asesmen & Lapangan'
    OR public.fn_has_menu('REKAP')
    OR public.fn_has_menu('MONITORING')
    OR public.fn_has_menu('QR')
    OR public.fn_has_menu('ANALYTICS')
    OR public.fn_has_menu('MAP')
    OR public.fn_has_menu('KALENDER')
    OR assigned_pic_id IS NULL
    OR assigned_pic_id = auth.uid()
  )
);

DROP POLICY IF EXISTS pol_bantuan_insert ON public.bantuan;
CREATE POLICY pol_bantuan_insert ON public.bantuan
FOR INSERT TO authenticated
WITH CHECK (public.fn_can_write_menu('REKAP'));

DROP POLICY IF EXISTS pol_bantuan_update ON public.bantuan;
CREATE POLICY pol_bantuan_update ON public.bantuan
FOR UPDATE TO authenticated
USING (
  public.fn_can_write_menu('REKAP')
  OR public.fn_can_write_menu('MONITORING')
  OR public.fn_can_write_menu('QR')
  OR (
    public.fn_is_active_user()
    AND public.fn_current_user_role() = 'PIC Asesmen & Lapangan'
    AND (assigned_pic_id IS NULL OR assigned_pic_id = auth.uid())
  )
)
WITH CHECK (
  public.fn_can_write_menu('REKAP')
  OR public.fn_can_write_menu('MONITORING')
  OR public.fn_can_write_menu('QR')
  OR (
    public.fn_is_active_user()
    AND public.fn_current_user_role() = 'PIC Asesmen & Lapangan'
    AND (assigned_pic_id IS NULL OR assigned_pic_id = auth.uid())
  )
);

-- 3.4 bantuan_items (Menu: REKAP)
DROP POLICY IF EXISTS pol_bantuan_items_write ON public.bantuan_items;
DROP POLICY IF EXISTS pol_bantuan_items_insert ON public.bantuan_items;
DROP POLICY IF EXISTS pol_bantuan_items_update ON public.bantuan_items;
DROP POLICY IF EXISTS pol_bantuan_items_delete ON public.bantuan_items;

CREATE POLICY pol_bantuan_items_insert ON public.bantuan_items
FOR INSERT TO authenticated
WITH CHECK (public.fn_can_write_menu('REKAP'));

CREATE POLICY pol_bantuan_items_update ON public.bantuan_items
FOR UPDATE TO authenticated
USING (public.fn_can_write_menu('REKAP'))
WITH CHECK (public.fn_can_write_menu('REKAP'));

CREATE POLICY pol_bantuan_items_delete ON public.bantuan_items
FOR DELETE TO authenticated
USING (
  public.fn_is_active_user()
  AND public.fn_current_user_role() = 'Super Admin'
);

-- 3.5 bantuan_unit_satuan, unit_qr_aliases & unit_condition_history (Menus: REKAP, QR, MONITORING)
DROP POLICY IF EXISTS pol_unit_satuan_insert ON public.bantuan_unit_satuan;
CREATE POLICY pol_unit_satuan_insert ON public.bantuan_unit_satuan
FOR INSERT TO authenticated
WITH CHECK (
  public.fn_can_write_menu('REKAP')
  OR public.fn_can_write_menu('QR')
);

DROP POLICY IF EXISTS pol_unit_satuan_update ON public.bantuan_unit_satuan;
CREATE POLICY pol_unit_satuan_update ON public.bantuan_unit_satuan
FOR UPDATE TO authenticated
USING (
  public.fn_can_write_menu('REKAP')
  OR public.fn_can_write_menu('QR')
  OR public.fn_can_write_menu('MONITORING')
)
WITH CHECK (
  public.fn_can_write_menu('REKAP')
  OR public.fn_can_write_menu('QR')
  OR public.fn_can_write_menu('MONITORING')
);

DROP POLICY IF EXISTS pol_unit_qr_aliases_write ON public.unit_qr_aliases;
DROP POLICY IF EXISTS pol_unit_qr_aliases_insert ON public.unit_qr_aliases;
DROP POLICY IF EXISTS pol_unit_qr_aliases_update ON public.unit_qr_aliases;
DROP POLICY IF EXISTS pol_unit_qr_aliases_delete ON public.unit_qr_aliases;

CREATE POLICY pol_unit_qr_aliases_insert ON public.unit_qr_aliases
FOR INSERT TO authenticated
WITH CHECK (
  public.fn_can_write_menu('REKAP')
  OR public.fn_can_write_menu('QR')
);

CREATE POLICY pol_unit_qr_aliases_update ON public.unit_qr_aliases
FOR UPDATE TO authenticated
USING (
  public.fn_can_write_menu('REKAP')
  OR public.fn_can_write_menu('QR')
)
WITH CHECK (
  public.fn_can_write_menu('REKAP')
  OR public.fn_can_write_menu('QR')
);

CREATE POLICY pol_unit_qr_aliases_delete ON public.unit_qr_aliases
FOR DELETE TO authenticated
USING (
  public.fn_is_active_user()
  AND public.fn_current_user_role() = 'Super Admin'
);

DROP POLICY IF EXISTS pol_unit_condition_history_insert ON public.unit_condition_history;
CREATE POLICY pol_unit_condition_history_insert ON public.unit_condition_history
FOR INSERT TO authenticated
WITH CHECK (
  public.fn_can_write_menu('REKAP')
  OR public.fn_can_write_menu('QR')
  OR public.fn_can_write_menu('MONITORING')
);

-- 3.6 media_assets & bantuan_media (Menus: REKAP, QR, MONITORING, ARTIKEL, EDIT_DASHBOARD)
DROP POLICY IF EXISTS pol_media_assets_insert ON public.media_assets;
CREATE POLICY pol_media_assets_insert ON public.media_assets
FOR INSERT TO authenticated
WITH CHECK (
  public.fn_can_write_menu('REKAP')
  OR public.fn_can_write_menu('QR')
  OR public.fn_can_write_menu('MONITORING')
  OR public.fn_can_write_menu('ARTIKEL')
  OR public.fn_can_write_menu('EDIT_DASHBOARD')
);

DROP POLICY IF EXISTS pol_media_assets_update ON public.media_assets;
CREATE POLICY pol_media_assets_update ON public.media_assets
FOR UPDATE TO authenticated
USING (
  public.fn_can_write_menu('REKAP')
  OR public.fn_can_write_menu('QR')
  OR public.fn_can_write_menu('MONITORING')
  OR public.fn_can_write_menu('ARTIKEL')
  OR public.fn_can_write_menu('EDIT_DASHBOARD')
)
WITH CHECK (
  public.fn_can_write_menu('REKAP')
  OR public.fn_can_write_menu('QR')
  OR public.fn_can_write_menu('MONITORING')
  OR public.fn_can_write_menu('ARTIKEL')
  OR public.fn_can_write_menu('EDIT_DASHBOARD')
);

DROP POLICY IF EXISTS pol_bantuan_media_insert ON public.bantuan_media;
CREATE POLICY pol_bantuan_media_insert ON public.bantuan_media
FOR INSERT TO authenticated
WITH CHECK (
  public.fn_can_write_menu('REKAP')
  OR public.fn_can_write_menu('QR')
  OR public.fn_can_write_menu('MONITORING')
  OR public.fn_can_write_menu('ARTIKEL')
  OR public.fn_can_write_menu('EDIT_DASHBOARD')
);

-- 3.7 bantuan_activity_logs, jadwal_survei_monitoring & anomali_distribusi
DROP POLICY IF EXISTS pol_activity_logs_insert ON public.bantuan_activity_logs;
CREATE POLICY pol_activity_logs_insert ON public.bantuan_activity_logs
FOR INSERT TO authenticated
WITH CHECK (
  public.fn_can_write_menu('REKAP')
  OR public.fn_can_write_menu('QR')
  OR public.fn_can_write_menu('MONITORING')
  OR public.fn_can_write_menu('KALENDER')
);

DROP POLICY IF EXISTS pol_jadwal_select ON public.jadwal_survei_monitoring;
CREATE POLICY pol_jadwal_select ON public.jadwal_survei_monitoring
FOR SELECT TO authenticated
USING (
  public.fn_is_active_user()
  AND (
    public.fn_current_user_role() <> 'PIC Asesmen & Lapangan'
    OR public.fn_has_menu('KALENDER')
    OR public.fn_has_menu('MONITORING')
    OR public.fn_has_menu('ANALYTICS')
    OR petugas_lapangan_id IS NULL
    OR petugas_lapangan_id = auth.uid()
  )
);

DROP POLICY IF EXISTS pol_jadwal_insert ON public.jadwal_survei_monitoring;
CREATE POLICY pol_jadwal_insert ON public.jadwal_survei_monitoring
FOR INSERT TO authenticated
WITH CHECK (
  public.fn_can_write_menu('KALENDER')
  OR public.fn_can_write_menu('REKAP')
);

DROP POLICY IF EXISTS pol_jadwal_update ON public.jadwal_survei_monitoring;
CREATE POLICY pol_jadwal_update ON public.jadwal_survei_monitoring
FOR UPDATE TO authenticated
USING (
  public.fn_can_write_menu('KALENDER')
  OR public.fn_can_write_menu('MONITORING')
  OR (
    public.fn_is_active_user()
    AND public.fn_current_user_role() = 'PIC Asesmen & Lapangan'
    AND (petugas_lapangan_id IS NULL OR petugas_lapangan_id = auth.uid())
  )
)
WITH CHECK (
  public.fn_can_write_menu('KALENDER')
  OR public.fn_can_write_menu('MONITORING')
  OR (
    public.fn_is_active_user()
    AND public.fn_current_user_role() = 'PIC Asesmen & Lapangan'
    AND (petugas_lapangan_id IS NULL OR petugas_lapangan_id = auth.uid())
  )
);

DROP POLICY IF EXISTS pol_jadwal_delete ON public.jadwal_survei_monitoring;
CREATE POLICY pol_jadwal_delete ON public.jadwal_survei_monitoring
FOR DELETE TO authenticated
USING (
  public.fn_can_write_menu('KALENDER')
  OR (public.fn_is_active_user() AND public.fn_current_user_role() = 'Super Admin')
);

DROP POLICY IF EXISTS pol_anomali_write ON public.anomali_distribusi;
DROP POLICY IF EXISTS pol_anomali_insert ON public.anomali_distribusi;
DROP POLICY IF EXISTS pol_anomali_update ON public.anomali_distribusi;
DROP POLICY IF EXISTS pol_anomali_delete ON public.anomali_distribusi;

CREATE POLICY pol_anomali_insert ON public.anomali_distribusi
FOR INSERT TO authenticated
WITH CHECK (
  public.fn_can_write_menu('REKAP')
  OR public.fn_can_write_menu('MONITORING')
  OR public.fn_can_write_menu('QR')
);

CREATE POLICY pol_anomali_update ON public.anomali_distribusi
FOR UPDATE TO authenticated
USING (
  public.fn_can_write_menu('REKAP')
  OR public.fn_can_write_menu('MONITORING')
  OR public.fn_can_write_menu('QR')
)
WITH CHECK (
  public.fn_can_write_menu('REKAP')
  OR public.fn_can_write_menu('MONITORING')
  OR public.fn_can_write_menu('QR')
);

CREATE POLICY pol_anomali_delete ON public.anomali_distribusi
FOR DELETE TO authenticated
USING (
  public.fn_is_active_user()
  AND public.fn_current_user_role() = 'Super Admin'
);

-- 3.8 artikel_berita (Menu: ARTIKEL)
DROP POLICY IF EXISTS pol_artikel_write ON public.artikel_berita;
DROP POLICY IF EXISTS pol_artikel_insert ON public.artikel_berita;
DROP POLICY IF EXISTS pol_artikel_update ON public.artikel_berita;
DROP POLICY IF EXISTS pol_artikel_delete ON public.artikel_berita;

CREATE POLICY pol_artikel_insert ON public.artikel_berita
FOR INSERT TO authenticated
WITH CHECK (public.fn_can_write_menu('ARTIKEL'));

CREATE POLICY pol_artikel_update ON public.artikel_berita
FOR UPDATE TO authenticated
USING (public.fn_can_write_menu('ARTIKEL'))
WITH CHECK (public.fn_can_write_menu('ARTIKEL'));

CREATE POLICY pol_artikel_delete ON public.artikel_berita
FOR DELETE TO authenticated
USING (public.fn_can_write_menu('ARTIKEL'));

-- 3.9 system_configs (Menus: EDIT_DASHBOARD, CONFIG)
DROP POLICY IF EXISTS pol_system_configs_write ON public.system_configs;
DROP POLICY IF EXISTS pol_system_configs_insert ON public.system_configs;
DROP POLICY IF EXISTS pol_system_configs_update ON public.system_configs;

CREATE POLICY pol_system_configs_insert ON public.system_configs
FOR INSERT TO authenticated
WITH CHECK (
  public.fn_can_write_menu('EDIT_DASHBOARD')
  OR public.fn_can_write_menu('CONFIG')
);

CREATE POLICY pol_system_configs_update ON public.system_configs
FOR UPDATE TO authenticated
USING (
  public.fn_can_write_menu('EDIT_DASHBOARD')
  OR public.fn_can_write_menu('CONFIG')
)
WITH CHECK (
  public.fn_can_write_menu('EDIT_DASHBOARD')
  OR public.fn_can_write_menu('CONFIG')
);

-- 3.10 system_audit_logs (WORM append-only; readable by Super Admin, Auditor, or AUDIT menu)
DROP POLICY IF EXISTS pol_audit_logs_select ON public.system_audit_logs;
CREATE POLICY pol_audit_logs_select ON public.system_audit_logs
FOR SELECT TO authenticated
USING (
  public.fn_is_active_user()
  AND (
    public.fn_current_user_role() IN ('Super Admin', 'Auditor')
    OR public.fn_has_menu('AUDIT')
  )
);

-- 3.11 Supabase Storage `epml-evidence` (Menus: REKAP, QR, MONITORING, ARTIKEL, EDIT_DASHBOARD)
DROP POLICY IF EXISTS pol_storage_epml_evidence_insert ON storage.objects;
CREATE POLICY pol_storage_epml_evidence_insert ON storage.objects
FOR INSERT TO authenticated
WITH CHECK (
  bucket_id = 'epml-evidence'
  AND (
    public.fn_can_write_menu('REKAP')
    OR public.fn_can_write_menu('QR')
    OR public.fn_can_write_menu('MONITORING')
    OR public.fn_can_write_menu('ARTIKEL')
    OR public.fn_can_write_menu('EDIT_DASHBOARD')
  )
);

DROP POLICY IF EXISTS pol_storage_epml_evidence_update ON storage.objects;
CREATE POLICY pol_storage_epml_evidence_update ON storage.objects
FOR UPDATE TO authenticated
USING (
  bucket_id = 'epml-evidence'
  AND (
    public.fn_can_write_menu('REKAP')
    OR public.fn_can_write_menu('QR')
    OR public.fn_can_write_menu('MONITORING')
    OR public.fn_can_write_menu('ARTIKEL')
    OR public.fn_can_write_menu('EDIT_DASHBOARD')
  )
)
WITH CHECK (
  bucket_id = 'epml-evidence'
  AND (
    public.fn_can_write_menu('REKAP')
    OR public.fn_can_write_menu('QR')
    OR public.fn_can_write_menu('MONITORING')
    OR public.fn_can_write_menu('ARTIKEL')
    OR public.fn_can_write_menu('EDIT_DASHBOARD')
  )
);

COMMIT;
