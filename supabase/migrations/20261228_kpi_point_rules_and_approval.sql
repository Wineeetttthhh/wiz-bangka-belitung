-- ============================================================================
-- WAHDAH INSPIRASI ZAKAT (WIZ) BANGKA BELITUNG
-- Migration: KPI Point Rules, Verification Workflow (PENDING/APPROVED/REJECTED) & Audit Logs
-- File: 20261228_kpi_point_rules_and_approval.sql
-- Date: 2026-12-28
-- ============================================================================
-- Pengaman Sistem Lama:
-- - TIDAK mengubah tabel `program_allocations`, `allocation_rules`, `donations`,
--   `disbursements`, `public_impact_summary`, maupun arsip KPI 2026
--   (`site_settings.kpi_mitra` / `master_bundle.kpi_mitra`).
-- - Semua tabel KPI baru terisolasi dan aman secara RLS.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ── 0. Pastikan helper role admin tersedia (idempotent) ──────────────────────
CREATE OR REPLACE FUNCTION public.is_allocation_admin()
RETURNS boolean
LANGUAGE sql
STABLE
AS $$
    SELECT
        auth.role() = 'service_role'
        OR COALESCE(
            lower(auth.jwt() ->> 'user_role'),
            lower(auth.jwt() -> 'app_metadata' ->> 'role'),
            lower(auth.jwt() -> 'user_metadata' ->> 'role'),
            ''
        ) IN ('admin', 'manager', 'super_admin');
$$;

-- ── 1. Tabel Master Aturan Poin KPI (public.kpi_point_rules) ─────────────────
CREATE TABLE IF NOT EXISTS public.kpi_point_rules (
    code text PRIMARY KEY CHECK (code ~ '^[A-Z0-9_]+$'),
    label text NOT NULL CHECK (char_length(trim(label)) > 0),
    description text,
    default_points int NOT NULL DEFAULT 0 CHECK (default_points >= 0 AND default_points <= 500),
    is_dynamic boolean NOT NULL DEFAULT false,
    suggested_min_points int CHECK (suggested_min_points IS NULL OR suggested_min_points >= 0),
    suggested_max_points int CHECK (suggested_max_points IS NULL OR suggested_max_points >= 0),
    requires_label boolean NOT NULL DEFAULT false,
    requires_evidence boolean NOT NULL DEFAULT false,
    is_trial boolean NOT NULL DEFAULT true,
    trial_month text DEFAULT '2027-01',
    sort_order int NOT NULL DEFAULT 0,
    is_active boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at timestamptz NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE OR REPLACE FUNCTION public.set_kpi_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    NEW.updated_at := timezone('utc'::text, now());
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_kpi_point_rules_updated_at ON public.kpi_point_rules;
CREATE TRIGGER trg_kpi_point_rules_updated_at
    BEFORE UPDATE ON public.kpi_point_rules
    FOR EACH ROW
    EXECUTE FUNCTION public.set_kpi_updated_at();

-- ── 2. Tabel Pengajuan Aktivitas KPI (public.kpi_entries) ────────────────────
CREATE TABLE IF NOT EXISTS public.kpi_entries (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    mitra_id text NOT NULL CHECK (char_length(trim(mitra_id)) > 0),
    periode_bulan text NOT NULL CHECK (periode_bulan ~ '^\d{4}-(0[1-9]|1[0-2])$'),
    activity_date date NOT NULL DEFAULT CURRENT_DATE,
    rule_code text NOT NULL REFERENCES public.kpi_point_rules(code),
    qty int NOT NULL DEFAULT 1 CHECK (qty >= 1 AND qty <= 999),
    unit_points_snapshot int NOT NULL DEFAULT 0 CHECK (unit_points_snapshot >= 0),
    requested_points int NOT NULL CHECK (requested_points > 0),
    approved_points int NOT NULL DEFAULT 0 CHECK (approved_points >= 0),
    custom_label text,
    evidence_note text,
    status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
    review_note text,
    submitted_by text NOT NULL,
    reviewed_by text,
    reviewed_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at timestamptz NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE INDEX IF NOT EXISTS idx_kpi_entries_period_status
    ON public.kpi_entries (periode_bulan, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_kpi_entries_mitra_period
    ON public.kpi_entries (mitra_id, periode_bulan);

DROP TRIGGER IF EXISTS trg_kpi_entries_updated_at ON public.kpi_entries;
CREATE TRIGGER trg_kpi_entries_updated_at
    BEFORE UPDATE ON public.kpi_entries
    FOR EACH ROW
    EXECUTE FUNCTION public.set_kpi_updated_at();

-- ── 3. Tabel Audit Log KPI Append-Only (public.kpi_audit_logs) ───────────────
CREATE TABLE IF NOT EXISTS public.kpi_audit_logs (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    event_type text NOT NULL CHECK (
        event_type IN (
            'RULE_SEED',
            'RULE_UPDATE',
            'ENTRY_SUBMIT',
            'ENTRY_APPROVE',
            'ENTRY_APPROVE_ADJUST',
            'ENTRY_REJECT',
            'CUSTOM_APPROVE',
            'CUSTOM_APPROVE_ADJUST',
            'CUSTOM_REJECT'
        )
    ),
    rule_code text,
    entry_id uuid REFERENCES public.kpi_entries(id) ON DELETE SET NULL,
    old_payload jsonb,
    new_payload jsonb,
    reason text,
    changed_by text NOT NULL,
    changed_at timestamptz NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE INDEX IF NOT EXISTS idx_kpi_audit_logs_recent
    ON public.kpi_audit_logs (changed_at DESC);

CREATE INDEX IF NOT EXISTS idx_kpi_audit_logs_rule
    ON public.kpi_audit_logs (rule_code, changed_at DESC);

-- ── 4. Seed Awal Baseline Uji Coba 1 Bulan (non-destruktif) ─────────────────
DO $$
DECLARE
    v_inserted int := 0;
BEGIN
    WITH seeded AS (
        INSERT INTO public.kpi_point_rules (
            code, label, description, default_points, is_dynamic,
            suggested_min_points, suggested_max_points,
            requires_label, requires_evidence, is_trial, trial_month, sort_order, is_active
        ) VALUES
            ('MEETING',        'Rapat',             'Kehadiran rapat koordinasi rutin & evaluasi tim',                       10, false, NULL, NULL, false, false, true, '2027-01', 1, true),
            ('DATA_INPUT',     'Penginputan',       'Penginputan data donatur, transaksi, dan pencatatan harian',            10, false, NULL, NULL, false, false, true, '2027-01', 2, true),
            ('ADMINISTRATION', 'Administrasi',      'Tugas administrasi, surat-menyurat, arsip, dan pelaporan berkala',      15, false, NULL, NULL, false, false, true, '2027-01', 3, true),
            ('FLYER_DESIGN',   'Desain Flyer',      'Pembuatan materi visual/flyer dakwah, program, dan kampanye',           30, false, NULL, NULL, false, false, true, '2027-01', 4, true),
            ('VIDEO_DOC',      'Video Dokumentasi', 'Liputan dan editing video dokumentasi kegiatan/penyaluran',             45, false, NULL, NULL, false, false, true, '2027-01', 5, true),
            ('FIELD_VISIT',    'Turun Lapangan',    'Survei mustahik, distribusi bantuan, dan aksi penyaluran lapangan',     50, false, NULL, NULL, false, false, true, '2027-01', 6, true),
            ('CUSTOM',         'Custom',            'Aktivitas khusus di luar standar (saran 5-40 poin, wajib label & bukti)', 0, true, 5, 40, true, true, true, '2027-01', 7, true)
        ON CONFLICT (code) DO NOTHING
        RETURNING code
    )
    SELECT COUNT(*) INTO v_inserted FROM seeded;

    IF v_inserted > 0 THEN
        INSERT INTO public.kpi_audit_logs (
            event_type, rule_code, old_payload, new_payload, reason, changed_by
        ) VALUES (
            'RULE_SEED',
            NULL,
            NULL,
            jsonb_build_object(
                'MEETING', 10,
                'DATA_INPUT', 10,
                'ADMINISTRATION', 15,
                'FLYER_DESIGN', 30,
                'VIDEO_DOC', 45,
                'FIELD_VISIT', 50,
                'CUSTOM', jsonb_build_object('suggested_min', 5, 'suggested_max', 40)
            ),
            'Seed baseline uji coba 1 bulan konfigurasi master poin KPI',
            'system-migration'
        );
    END IF;
END $$;

-- ── 5. View Rekap Bulanan KPI Disetujui (DATA_INPUT & ADMINISTRATION terpisah)
CREATE OR REPLACE VIEW public.v_kpi_monthly_approved_summary AS
SELECT
    e.periode_bulan,
    e.mitra_id,
    COALESCE(SUM(e.approved_points) FILTER (WHERE e.status = 'APPROVED'), 0)::int AS approved_points_total,
    COUNT(*) FILTER (WHERE e.status = 'APPROVED')::int AS approved_entries_count,
    COUNT(*) FILTER (WHERE e.status = 'PENDING')::int AS pending_entries_count,
    COALESCE(SUM(e.requested_points) FILTER (WHERE e.status = 'PENDING'), 0)::int AS pending_points_total,
    COUNT(*) FILTER (WHERE e.status = 'REJECTED')::int AS rejected_entries_count,
    COALESCE(SUM(e.qty) FILTER (WHERE e.status = 'APPROVED' AND e.rule_code = 'MEETING'), 0)::int AS qty_meeting,
    COALESCE(SUM(e.approved_points) FILTER (WHERE e.status = 'APPROVED' AND e.rule_code = 'MEETING'), 0)::int AS pts_meeting,
    COALESCE(SUM(e.qty) FILTER (WHERE e.status = 'APPROVED' AND e.rule_code = 'DATA_INPUT'), 0)::int AS qty_data_input,
    COALESCE(SUM(e.approved_points) FILTER (WHERE e.status = 'APPROVED' AND e.rule_code = 'DATA_INPUT'), 0)::int AS pts_data_input,
    COALESCE(SUM(e.qty) FILTER (WHERE e.status = 'APPROVED' AND e.rule_code = 'ADMINISTRATION'), 0)::int AS qty_administration,
    COALESCE(SUM(e.approved_points) FILTER (WHERE e.status = 'APPROVED' AND e.rule_code = 'ADMINISTRATION'), 0)::int AS pts_administration,
    COALESCE(SUM(e.qty) FILTER (WHERE e.status = 'APPROVED' AND e.rule_code = 'FLYER_DESIGN'), 0)::int AS qty_flyer_design,
    COALESCE(SUM(e.approved_points) FILTER (WHERE e.status = 'APPROVED' AND e.rule_code = 'FLYER_DESIGN'), 0)::int AS pts_flyer_design,
    COALESCE(SUM(e.qty) FILTER (WHERE e.status = 'APPROVED' AND e.rule_code = 'VIDEO_DOC'), 0)::int AS qty_video_doc,
    COALESCE(SUM(e.approved_points) FILTER (WHERE e.status = 'APPROVED' AND e.rule_code = 'VIDEO_DOC'), 0)::int AS pts_video_doc,
    COALESCE(SUM(e.qty) FILTER (WHERE e.status = 'APPROVED' AND e.rule_code = 'FIELD_VISIT'), 0)::int AS qty_field_visit,
    COALESCE(SUM(e.approved_points) FILTER (WHERE e.status = 'APPROVED' AND e.rule_code = 'FIELD_VISIT'), 0)::int AS pts_field_visit,
    COALESCE(SUM(e.qty) FILTER (WHERE e.status = 'APPROVED' AND e.rule_code = 'CUSTOM'), 0)::int AS qty_custom,
    COALESCE(SUM(e.approved_points) FILTER (WHERE e.status = 'APPROVED' AND e.rule_code = 'CUSTOM'), 0)::int AS pts_custom
FROM public.kpi_entries e
GROUP BY e.periode_bulan, e.mitra_id;

-- ── 6. RPC: Update Master Aturan Poin KPI + Audit Log ────────────────────────
CREATE OR REPLACE FUNCTION public.mutate_kpi_point_rule(
    p_code text,
    p_default_points int,
    p_label text DEFAULT NULL,
    p_description text DEFAULT NULL,
    p_suggested_min_points int DEFAULT NULL,
    p_suggested_max_points int DEFAULT NULL,
    p_is_active boolean DEFAULT NULL,
    p_reason text DEFAULT NULL,
    p_changed_by text DEFAULT NULL
)
RETURNS public.kpi_point_rules
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_old public.kpi_point_rules;
    v_new public.kpi_point_rules;
    v_actor text := COALESCE(NULLIF(trim(p_changed_by), ''), auth.uid()::text, 'admin');
    v_reason text := NULLIF(trim(COALESCE(p_reason, '')), '');
BEGIN
    IF NOT public.is_allocation_admin() THEN
        RAISE EXCEPTION 'Akses ditolak: hanya admin/manager yang dapat mengubah aturan poin KPI.' USING ERRCODE = '42501';
    END IF;

    IF v_reason IS NULL THEN
        RAISE EXCEPTION 'Alasan perubahan aturan poin KPI wajib diisi.' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_old FROM public.kpi_point_rules WHERE code = upper(trim(p_code));
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Aturan KPI dengan kode % tidak ditemukan.', p_code USING ERRCODE = 'P0002';
    END IF;

    IF NOT v_old.is_dynamic AND (p_default_points IS NULL OR p_default_points < 0 OR p_default_points > 500) THEN
        RAISE EXCEPTION 'Poin default harus berada di rentang 0-500.' USING ERRCODE = '22023';
    END IF;

    UPDATE public.kpi_point_rules
    SET
        default_points = CASE WHEN v_old.is_dynamic THEN 0 ELSE COALESCE(p_default_points, v_old.default_points) END,
        label = COALESCE(NULLIF(trim(p_label), ''), v_old.label),
        description = COALESCE(p_description, v_old.description),
        suggested_min_points = COALESCE(p_suggested_min_points, v_old.suggested_min_points),
        suggested_max_points = COALESCE(p_suggested_max_points, v_old.suggested_max_points),
        is_active = COALESCE(p_is_active, v_old.is_active)
    WHERE code = v_old.code
    RETURNING * INTO v_new;

    INSERT INTO public.kpi_audit_logs (
        event_type, rule_code, old_payload, new_payload, reason, changed_by
    ) VALUES (
        'RULE_UPDATE',
        v_new.code,
        to_jsonb(v_old),
        to_jsonb(v_new),
        v_reason,
        v_actor
    );

    RETURN v_new;
END;
$$;

-- ── 7. RPC: Submit Pengajuan Aktivitas KPI (selalu status awal PENDING) ──────
CREATE OR REPLACE FUNCTION public.submit_kpi_entry(
    p_mitra_id text,
    p_periode_bulan text,
    p_activity_date date,
    p_rule_code text,
    p_qty int DEFAULT 1,
    p_custom_points int DEFAULT NULL,
    p_custom_label text DEFAULT NULL,
    p_evidence_note text DEFAULT NULL,
    p_submitted_by text DEFAULT NULL
)
RETURNS public.kpi_entries
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_rule public.kpi_point_rules;
    v_entry public.kpi_entries;
    v_qty int;
    v_unit_pts int;
    v_req_pts int;
    v_label text := NULLIF(trim(COALESCE(p_custom_label, '')), '');
    v_evidence text := NULLIF(trim(COALESCE(p_evidence_note, '')), '');
    v_actor text := COALESCE(NULLIF(trim(p_submitted_by), ''), auth.uid()::text, 'admin');
BEGIN
    IF NOT public.is_allocation_admin() THEN
        RAISE EXCEPTION 'Akses ditolak: hanya admin/manager yang dapat mengajukan aktivitas KPI.' USING ERRCODE = '42501';
    END IF;

    IF NULLIF(trim(COALESCE(p_mitra_id, '')), '') IS NULL THEN
        RAISE EXCEPTION 'Mitra/pengurus wajib dipilih.' USING ERRCODE = '22023';
    END IF;

    IF p_periode_bulan IS NULL OR p_periode_bulan !~ '^\d{4}-(0[1-9]|1[0-2])$' THEN
        RAISE EXCEPTION 'Format periode_bulan harus YYYY-MM.' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_rule
    FROM public.kpi_point_rules
    WHERE code = upper(trim(p_rule_code)) AND is_active = true;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Jenis aktivitas KPI % tidak ditemukan atau tidak aktif.', p_rule_code USING ERRCODE = 'P0002';
    END IF;

    IF v_rule.is_dynamic THEN
        IF v_rule.requires_label AND v_label IS NULL THEN
            RAISE EXCEPTION 'Untuk aktivitas CUSTOM, custom_label wajib diisi.' USING ERRCODE = '22023';
        END IF;
        IF v_rule.requires_evidence AND v_evidence IS NULL THEN
            RAISE EXCEPTION 'Untuk aktivitas CUSTOM, alasan/catatan bukti wajib diisi.' USING ERRCODE = '22023';
        END IF;
        IF p_custom_points IS NULL OR p_custom_points <= 0 THEN
            RAISE EXCEPTION 'Untuk aktivitas CUSTOM, poin pengajuan wajib lebih besar dari 0.' USING ERRCODE = '22023';
        END IF;
        v_qty := 1;
        v_unit_pts := p_custom_points;
        v_req_pts := p_custom_points;
    ELSE
        v_qty := GREATEST(1, COALESCE(p_qty, 1));
        v_unit_pts := v_rule.default_points;
        v_req_pts := v_qty * v_unit_pts;
    END IF;

    INSERT INTO public.kpi_entries (
        mitra_id, periode_bulan, activity_date, rule_code, qty,
        unit_points_snapshot, requested_points, approved_points,
        custom_label, evidence_note, status, submitted_by
    ) VALUES (
        trim(p_mitra_id),
        p_periode_bulan,
        COALESCE(p_activity_date, CURRENT_DATE),
        v_rule.code,
        v_qty,
        v_unit_pts,
        v_req_pts,
        0,
        v_label,
        v_evidence,
        'PENDING',
        v_actor
    )
    RETURNING * INTO v_entry;

    INSERT INTO public.kpi_audit_logs (
        event_type, rule_code, entry_id, old_payload, new_payload, reason, changed_by
    ) VALUES (
        'ENTRY_SUBMIT',
        v_entry.rule_code,
        v_entry.id,
        NULL,
        to_jsonb(v_entry),
        COALESCE(v_evidence, 'Pengajuan aktivitas KPI baru (status PENDING)'),
        v_actor
    );

    RETURN v_entry;
END;
$$;

-- ── 8. RPC: Verifikasi Admin (APPROVE / APPROVE_ADJUST / REJECT) + Audit Log ─
CREATE OR REPLACE FUNCTION public.review_kpi_entry(
    p_entry_id uuid,
    p_decision text,
    p_adjusted_points int DEFAULT NULL,
    p_review_note text DEFAULT NULL,
    p_reviewed_by text DEFAULT NULL
)
RETURNS public.kpi_entries
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_old public.kpi_entries;
    v_new public.kpi_entries;
    v_dec text := upper(trim(COALESCE(p_decision, '')));
    v_note text := NULLIF(trim(COALESCE(p_review_note, '')), '');
    v_actor text := COALESCE(NULLIF(trim(p_reviewed_by), ''), auth.uid()::text, 'admin');
    v_new_status text;
    v_new_pts int;
    v_event text;
BEGIN
    IF NOT public.is_allocation_admin() THEN
        RAISE EXCEPTION 'Akses ditolak: hanya admin/manager yang dapat memverifikasi KPI.' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO v_old FROM public.kpi_entries WHERE id = p_entry_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Pengajuan KPI % tidak ditemukan.', p_entry_id USING ERRCODE = 'P0002';
    END IF;

    IF v_dec = 'APPROVE' THEN
        v_new_status := 'APPROVED';
        v_new_pts := v_old.requested_points;
        v_event := CASE WHEN v_old.rule_code = 'CUSTOM' THEN 'CUSTOM_APPROVE' ELSE 'ENTRY_APPROVE' END;
    ELSIF v_dec = 'APPROVE_ADJUST' THEN
        IF p_adjusted_points IS NULL OR p_adjusted_points <= 0 THEN
            RAISE EXCEPTION 'Untuk Approve & Adjust, poin penyesuaian wajib lebih besar dari 0.' USING ERRCODE = '22023';
        END IF;
        IF v_note IS NULL THEN
            RAISE EXCEPTION 'Untuk Approve & Adjust, catatan alasan penyesuaian wajib diisi.' USING ERRCODE = '22023';
        END IF;
        v_new_status := 'APPROVED';
        v_new_pts := p_adjusted_points;
        v_event := CASE WHEN v_old.rule_code = 'CUSTOM' THEN 'CUSTOM_APPROVE_ADJUST' ELSE 'ENTRY_APPROVE_ADJUST' END;
    ELSIF v_dec = 'REJECT' THEN
        IF v_note IS NULL THEN
            RAISE EXCEPTION 'Untuk Reject, catatan alasan penolakan wajib diisi.' USING ERRCODE = '22023';
        END IF;
        v_new_status := 'REJECTED';
        v_new_pts := 0;
        v_event := CASE WHEN v_old.rule_code = 'CUSTOM' THEN 'CUSTOM_REJECT' ELSE 'ENTRY_REJECT' END;
    ELSE
        RAISE EXCEPTION 'Keputusan review tidak valid: %. Gunakan APPROVE, APPROVE_ADJUST, atau REJECT.', p_decision USING ERRCODE = '22023';
    END IF;

    UPDATE public.kpi_entries
    SET
        status = v_new_status,
        approved_points = v_new_pts,
        review_note = COALESCE(v_note, v_old.review_note),
        reviewed_by = v_actor,
        reviewed_at = timezone('utc'::text, now())
    WHERE id = v_old.id
    RETURNING * INTO v_new;

    INSERT INTO public.kpi_audit_logs (
        event_type, rule_code, entry_id, old_payload, new_payload, reason, changed_by
    ) VALUES (
        v_event,
        v_new.rule_code,
        v_new.id,
        to_jsonb(v_old),
        to_jsonb(v_new),
        COALESCE(v_note, CASE WHEN v_dec = 'APPROVE' THEN 'Disetujui sesuai pengajuan' ELSE NULL END),
        v_actor
    );

    RETURN v_new;
END;
$$;

-- ── 9. Row Level Security (RLS) & Grants ─────────────────────────────────────
ALTER TABLE public.kpi_point_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.kpi_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.kpi_audit_logs ENABLE ROW LEVEL SECURITY;

-- kpi_point_rules: baca aktif untuk publik/authenticated; tulis hanya admin
DROP POLICY IF EXISTS "kpi_point_rules_read_active" ON public.kpi_point_rules;
CREATE POLICY "kpi_point_rules_read_active"
    ON public.kpi_point_rules FOR SELECT
    USING (is_active = true OR public.is_allocation_admin());

DROP POLICY IF EXISTS "kpi_point_rules_admin_insert" ON public.kpi_point_rules;
CREATE POLICY "kpi_point_rules_admin_insert"
    ON public.kpi_point_rules FOR INSERT
    WITH CHECK (public.is_allocation_admin());

DROP POLICY IF EXISTS "kpi_point_rules_admin_update" ON public.kpi_point_rules;
CREATE POLICY "kpi_point_rules_admin_update"
    ON public.kpi_point_rules FOR UPDATE
    USING (public.is_allocation_admin())
    WITH CHECK (public.is_allocation_admin());

DROP POLICY IF EXISTS "kpi_point_rules_admin_delete" ON public.kpi_point_rules;
CREATE POLICY "kpi_point_rules_admin_delete"
    ON public.kpi_point_rules FOR DELETE
    USING (public.is_allocation_admin());

-- kpi_entries: hanya admin/manager/service_role
DROP POLICY IF EXISTS "kpi_entries_admin_select" ON public.kpi_entries;
CREATE POLICY "kpi_entries_admin_select"
    ON public.kpi_entries FOR SELECT
    USING (public.is_allocation_admin());

DROP POLICY IF EXISTS "kpi_entries_admin_insert" ON public.kpi_entries;
CREATE POLICY "kpi_entries_admin_insert"
    ON public.kpi_entries FOR INSERT
    WITH CHECK (public.is_allocation_admin());

DROP POLICY IF EXISTS "kpi_entries_admin_update" ON public.kpi_entries;
CREATE POLICY "kpi_entries_admin_update"
    ON public.kpi_entries FOR UPDATE
    USING (public.is_allocation_admin())
    WITH CHECK (public.is_allocation_admin());

DROP POLICY IF EXISTS "kpi_entries_admin_delete" ON public.kpi_entries;
CREATE POLICY "kpi_entries_admin_delete"
    ON public.kpi_entries FOR DELETE
    USING (public.is_allocation_admin());

-- kpi_audit_logs: append-only, hanya admin/manager/service_role
DROP POLICY IF EXISTS "kpi_audit_logs_admin_select" ON public.kpi_audit_logs;
CREATE POLICY "kpi_audit_logs_admin_select"
    ON public.kpi_audit_logs FOR SELECT
    USING (public.is_allocation_admin());

DROP POLICY IF EXISTS "kpi_audit_logs_admin_insert" ON public.kpi_audit_logs;
CREATE POLICY "kpi_audit_logs_admin_insert"
    ON public.kpi_audit_logs FOR INSERT
    WITH CHECK (public.is_allocation_admin());

-- Grants eksplisit
GRANT SELECT ON public.kpi_point_rules TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.kpi_entries TO authenticated;
GRANT SELECT, INSERT ON public.kpi_audit_logs TO authenticated;
REVOKE ALL ON public.v_kpi_monthly_approved_summary FROM PUBLIC, anon;
GRANT SELECT ON public.v_kpi_monthly_approved_summary TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.mutate_kpi_point_rule(text, int, text, text, int, int, boolean, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.submit_kpi_entry(text, text, date, text, int, int, text, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.review_kpi_entry(uuid, text, int, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mutate_kpi_point_rule(text, int, text, text, int, int, boolean, text, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.submit_kpi_entry(text, text, date, text, int, int, text, text, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.review_kpi_entry(uuid, text, int, text, text) TO authenticated, service_role;
