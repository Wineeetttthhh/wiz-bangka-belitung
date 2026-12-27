-- ============================================================================
-- WAHDAH INSPIRASI ZAKAT (WIZ) BANGKA BELITUNG
-- Migration: Hierarki Program Utama & Sub-Program Multi-Tahun & Multi-Wilayah
-- File: 20261227_program_allocations_hierarchy.sql
-- Date: 2026-12-27
-- ============================================================================
-- Catatan Penting:
-- 1. TIDAK mengubah atau menghapus data historis/program tahun 2026.
--    Jika `public.allocation_rules_legacy` tersedia, sub-program lama disalin
--    secara non-destruktif sebagai arsip `fiscal_year = 2026`.
-- 2. Total persentase sub-program per Program Utama TIDAK diblokir oleh trigger
--    (warning non-blocking di UI jika != 100%).
-- 3. RLS ketat: publik/authenticated hanya READ data relevan; INSERT/UPDATE/DELETE
--    dan akses `program_audit_logs` hanya untuk role admin/manager/super_admin
--    atau `service_role`.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ── 0. Pastikan helper role check tersedia ───────────────────────────────────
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

-- ── 1. Tabel: public.program_allocations ─────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.program_allocations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    fiscal_year int NOT NULL CHECK (fiscal_year BETWEEN 2020 AND 2100),
    branch_code text NOT NULL CHECK (branch_code IN ('PKP', 'SUNGAILIAT')),
    parent_key text NOT NULL CHECK (
        parent_key IN (
            'DAKWAH',
            'PENDIDIKAN',
            'SOSIAL',
            'EKONOMI',
            'KESEHATAN',
            'OPERASIONAL',
            'SAVING'
        )
    ),
    parent_label text NOT NULL,
    program_name text NOT NULL CHECK (char_length(trim(program_name)) > 0),
    percentage numeric(6,2) NOT NULL DEFAULT 0 CHECK (percentage >= 0 AND percentage <= 100),
    status text NOT NULL DEFAULT 'ACTIVE' CHECK (
        status IN ('ACTIVE', 'PAUSED_STOPPED', 'COMPLETED')
    ),
    effective_from date NOT NULL DEFAULT DATE '2027-01-01',
    sort_order int NOT NULL DEFAULT 0,
    is_active boolean NOT NULL DEFAULT true,
    notes text,
    archived_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at timestamptz NOT NULL DEFAULT timezone('utc'::text, now())
);

-- Unik per (fiscal_year, branch_code, parent_key, lower(program_name)) untuk record aktif (belum diarsip)
CREATE UNIQUE INDEX IF NOT EXISTS uq_program_allocations_active_name
    ON public.program_allocations (fiscal_year, branch_code, parent_key, lower(trim(program_name)))
    WHERE is_active = true;

CREATE INDEX IF NOT EXISTS idx_program_allocations_lookup
    ON public.program_allocations (fiscal_year, branch_code, parent_key, sort_order)
    WHERE is_active = true;

CREATE INDEX IF NOT EXISTS idx_program_allocations_allocatable
    ON public.program_allocations (fiscal_year, branch_code, parent_key)
    WHERE is_active = true AND status = 'ACTIVE' AND percentage > 0;

-- Trigger updated_at otomatis
CREATE OR REPLACE FUNCTION public.set_program_allocations_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    NEW.updated_at := timezone('utc'::text, now());
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_program_allocations_updated_at ON public.program_allocations;
CREATE TRIGGER trg_program_allocations_updated_at
    BEFORE UPDATE ON public.program_allocations
    FOR EACH ROW
    EXECUTE FUNCTION public.set_program_allocations_updated_at();

-- ── 2. Tabel: public.program_audit_logs (append-only) ────────────────────────
CREATE TABLE IF NOT EXISTS public.program_audit_logs (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    program_id uuid REFERENCES public.program_allocations(id) ON DELETE SET NULL,
    branch_code text NOT NULL CHECK (branch_code IN ('PKP', 'SUNGAILIAT')),
    fiscal_year int NOT NULL,
    action_type text NOT NULL CHECK (
        action_type IN ('CREATE', 'UPDATE', 'STATUS_CHANGE', 'ARCHIVE', 'DELETE', 'SEED')
    ),
    old_payload jsonb,
    new_payload jsonb,
    reason text,
    changed_by text NOT NULL,
    changed_at timestamptz NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE INDEX IF NOT EXISTS idx_program_audit_logs_recent
    ON public.program_audit_logs (changed_at DESC);

CREATE INDEX IF NOT EXISTS idx_program_audit_logs_scope_year
    ON public.program_audit_logs (branch_code, fiscal_year, changed_at DESC);

-- ── 3. View Ringkasan Non-Blocking per Program Utama ─────────────────────────
CREATE OR REPLACE VIEW public.v_program_allocation_summary AS
SELECT
    fiscal_year,
    branch_code,
    parent_key,
    MAX(parent_label) AS parent_label,
    COUNT(*) FILTER (WHERE is_active = true) AS total_programs,
    COUNT(*) FILTER (WHERE is_active = true AND status = 'ACTIVE') AS active_programs,
    COUNT(*) FILTER (WHERE is_active = true AND status = 'PAUSED_STOPPED') AS paused_programs,
    COUNT(*) FILTER (WHERE is_active = true AND status = 'COMPLETED') AS completed_programs,
    COALESCE(SUM(percentage) FILTER (WHERE is_active = true AND status = 'ACTIVE'), 0)::numeric(8,2) AS active_total_percentage,
    (COALESCE(SUM(percentage) FILTER (WHERE is_active = true AND status = 'ACTIVE'), 0) = 100.00) AS is_balanced
FROM public.program_allocations
GROUP BY fiscal_year, branch_code, parent_key
ORDER BY fiscal_year DESC, branch_code ASC, parent_key ASC;

-- ── 4. RPC Atomik Mutasi Program + Audit Trail + Soft-Delete Aman ────────────
CREATE OR REPLACE FUNCTION public.mutate_program_allocation(
    p_action text,
    p_payload jsonb,
    p_reason text DEFAULT NULL,
    p_changed_by text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
    v_action text := upper(trim(COALESCE(p_action, '')));
    v_id uuid;
    v_old public.program_allocations%ROWTYPE;
    v_new public.program_allocations%ROWTYPE;
    v_old_json jsonb := NULL;
    v_new_json jsonb := NULL;
    v_actor text := COALESCE(NULLIF(trim(p_changed_by), ''), auth.uid()::text, 'admin');
    v_has_history boolean := false;
    v_status text;
    v_pct numeric(6,2);
    v_branch text;
    v_year int;
    v_parent_key text;
    v_parent_label text;
    v_prog_name text;
BEGIN
    IF NOT public.is_allocation_admin() THEN
        RAISE EXCEPTION 'Akses ditolak (RLS): hanya role admin/manager yang dapat mengubah konfigurasi program.'
            USING ERRCODE = 'insufficient_privilege';
    END IF;

    IF v_action = 'CREATE' THEN
        v_year := COALESCE((p_payload ->> 'fiscal_year')::int, 2027);
        v_branch := upper(trim(COALESCE(p_payload ->> 'branch_code', 'PKP')));
        v_parent_key := upper(trim(COALESCE(p_payload ->> 'parent_key', '')));
        v_parent_label := trim(COALESCE(p_payload ->> 'parent_label', v_parent_key));
        v_prog_name := trim(COALESCE(p_payload ->> 'program_name', ''));
        v_status := upper(trim(COALESCE(p_payload ->> 'status', 'ACTIVE')));
        v_pct := ROUND(COALESCE((p_payload ->> 'percentage')::numeric, 0), 2);

        IF v_status IN ('PAUSED_STOPPED', 'COMPLETED') THEN
            v_pct := 0;
        END IF;

        IF v_prog_name = '' THEN
            RAISE EXCEPTION 'Nama program wajib diisi.' USING ERRCODE = 'invalid_parameter_value';
        END IF;

        INSERT INTO public.program_allocations (
            fiscal_year, branch_code, parent_key, parent_label, program_name,
            percentage, status, effective_from, sort_order, is_active, notes
        ) VALUES (
            v_year,
            v_branch,
            v_parent_key,
            v_parent_label,
            v_prog_name,
            v_pct,
            v_status,
            COALESCE((p_payload ->> 'effective_from')::date, make_date(v_year, 1, 1)),
            COALESCE((p_payload ->> 'sort_order')::int, 99),
            true,
            NULLIF(trim(COALESCE(p_payload ->> 'notes', '')), '')
        )
        RETURNING * INTO v_new;

        v_new_json := to_jsonb(v_new);
        INSERT INTO public.program_audit_logs (
            program_id, branch_code, fiscal_year, action_type, old_payload, new_payload, reason, changed_by
        ) VALUES (
            v_new.id, v_new.branch_code, v_new.fiscal_year, 'CREATE', NULL, v_new_json, COALESCE(p_reason, 'Tambah program baru'), v_actor
        );
        RETURN v_new_json;
    END IF;

    -- Semua aksi selain CREATE membutuhkan id
    v_id := NULLIF(trim(COALESCE(p_payload ->> 'id', '')), '')::uuid;
    IF v_id IS NULL THEN
        RAISE EXCEPTION 'ID program wajib diisi untuk aksi %.', v_action USING ERRCODE = 'invalid_parameter_value';
    END IF;

    SELECT * INTO v_old FROM public.program_allocations WHERE id = v_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Program dengan ID % tidak ditemukan.', v_id USING ERRCODE = 'no_data_found';
    END IF;
    v_old_json := to_jsonb(v_old);

    IF v_action = 'UPDATE' THEN
        v_status := upper(trim(COALESCE(p_payload ->> 'status', v_old.status)));
        v_pct := ROUND(COALESCE((p_payload ->> 'percentage')::numeric, v_old.percentage), 2);
        IF v_status IN ('PAUSED_STOPPED', 'COMPLETED') THEN
            v_pct := 0;
        END IF;

        UPDATE public.program_allocations
        SET program_name = COALESCE(NULLIF(trim(p_payload ->> 'program_name'), ''), program_name),
            percentage = v_pct,
            status = v_status,
            effective_from = COALESCE((p_payload ->> 'effective_from')::date, effective_from),
            sort_order = COALESCE((p_payload ->> 'sort_order')::int, sort_order),
            notes = CASE WHEN p_payload ? 'notes' THEN NULLIF(trim(COALESCE(p_payload ->> 'notes', '')), '') ELSE notes END,
            updated_at = timezone('utc'::text, now())
        WHERE id = v_id
        RETURNING * INTO v_new;

        v_new_json := to_jsonb(v_new);
        INSERT INTO public.program_audit_logs (
            program_id, branch_code, fiscal_year, action_type, old_payload, new_payload, reason, changed_by
        ) VALUES (
            v_new.id, v_new.branch_code, v_new.fiscal_year, 'UPDATE', v_old_json, v_new_json, COALESCE(p_reason, 'Perbarui data/persentase program'), v_actor
        );
        RETURN v_new_json;

    ELSIF v_action = 'STATUS_CHANGE' THEN
        v_status := upper(trim(COALESCE(p_payload ->> 'status', 'ACTIVE')));
        IF v_status NOT IN ('ACTIVE', 'PAUSED_STOPPED', 'COMPLETED') THEN
            RAISE EXCEPTION 'Status tidak valid: %', v_status USING ERRCODE = 'invalid_parameter_value';
        END IF;

        -- Otomatis set percentage = 0 saat PAUSED_STOPPED atau COMPLETED
        v_pct := CASE
            WHEN v_status IN ('PAUSED_STOPPED', 'COMPLETED') THEN 0
            ELSE ROUND(COALESCE((p_payload ->> 'percentage')::numeric, v_old.percentage), 2)
        END;

        UPDATE public.program_allocations
        SET status = v_status,
            percentage = v_pct,
            effective_from = COALESCE((p_payload ->> 'effective_from')::date, effective_from),
            notes = CASE WHEN p_payload ? 'notes' THEN NULLIF(trim(COALESCE(p_payload ->> 'notes', '')), '') ELSE notes END,
            updated_at = timezone('utc'::text, now())
        WHERE id = v_id
        RETURNING * INTO v_new;

        v_new_json := to_jsonb(v_new);
        INSERT INTO public.program_audit_logs (
            program_id, branch_code, fiscal_year, action_type, old_payload, new_payload, reason, changed_by
        ) VALUES (
            v_new.id, v_new.branch_code, v_new.fiscal_year, 'STATUS_CHANGE', v_old_json, v_new_json, COALESCE(p_reason, 'Ubah status program menjadi ' || v_status), v_actor
        );
        RETURN v_new_json;

    ELSIF v_action IN ('ARCHIVE', 'DELETE') THEN
        -- Cek apakah program pernah dipakai di transaksi donations / disbursements
        SELECT EXISTS (
            SELECT 1 FROM public.donations d
            WHERE lower(trim(COALESCE(d.program_spesifik, d.program, ''))) = lower(trim(v_old.program_name))
        ) OR EXISTS (
            SELECT 1 FROM public.disbursements db
            WHERE lower(trim(COALESCE(db.program, ''))) = lower(trim(v_old.program_name))
        ) INTO v_has_history;

        IF v_action = 'ARCHIVE' OR v_has_history THEN
            UPDATE public.program_allocations
            SET is_active = false,
                status = 'PAUSED_STOPPED',
                percentage = 0,
                archived_at = timezone('utc'::text, now()),
                updated_at = timezone('utc'::text, now())
            WHERE id = v_id
            RETURNING * INTO v_new;

            v_new_json := to_jsonb(v_new);
            INSERT INTO public.program_audit_logs (
                program_id, branch_code, fiscal_year, action_type, old_payload, new_payload, reason, changed_by
            ) VALUES (
                v_new.id, v_new.branch_code, v_new.fiscal_year, 'ARCHIVE', v_old_json, v_new_json,
                COALESCE(p_reason, CASE WHEN v_has_history THEN 'Soft-delete otomatis (program memiliki riwayat transaksi)' ELSE 'Arsip program' END),
                v_actor
            );
            RETURN v_new_json;
        ELSE
            DELETE FROM public.program_allocations WHERE id = v_id;
            INSERT INTO public.program_audit_logs (
                program_id, branch_code, fiscal_year, action_type, old_payload, new_payload, reason, changed_by
            ) VALUES (
                NULL, v_old.branch_code, v_old.fiscal_year, 'DELETE', v_old_json, NULL,
                COALESCE(p_reason, 'Hapus program (belum memiliki riwayat transaksi)'),
                v_actor
            );
            RETURN jsonb_build_object('deleted', true, 'id', v_id, 'soft_deleted', false);
        END IF;
    ELSE
        RAISE EXCEPTION 'Aksi tidak dikenali: %', v_action USING ERRCODE = 'invalid_parameter_value';
    END IF;
END;
$$;

-- ── 5. Row Level Security (RLS) & Explicit Grants ────────────────────────────
ALTER TABLE public.program_allocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.program_audit_logs ENABLE ROW LEVEL SECURITY;

GRANT SELECT ON public.program_allocations TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.program_allocations TO authenticated, service_role;
GRANT SELECT, INSERT ON public.program_audit_logs TO authenticated, service_role;
GRANT SELECT ON public.v_program_allocation_summary TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mutate_program_allocation(text, jsonb, text, text) TO authenticated, service_role;

DROP POLICY IF EXISTS "program_allocations_read_relevant" ON public.program_allocations;
CREATE POLICY "program_allocations_read_relevant"
    ON public.program_allocations
    FOR SELECT
    TO anon, authenticated
    USING (is_active = true OR public.is_allocation_admin());

DROP POLICY IF EXISTS "program_allocations_admin_insert" ON public.program_allocations;
CREATE POLICY "program_allocations_admin_insert"
    ON public.program_allocations
    FOR INSERT
    TO authenticated, service_role
    WITH CHECK (public.is_allocation_admin());

DROP POLICY IF EXISTS "program_allocations_admin_update" ON public.program_allocations;
CREATE POLICY "program_allocations_admin_update"
    ON public.program_allocations
    FOR UPDATE
    TO authenticated, service_role
    USING (public.is_allocation_admin())
    WITH CHECK (public.is_allocation_admin());

DROP POLICY IF EXISTS "program_allocations_admin_delete" ON public.program_allocations;
CREATE POLICY "program_allocations_admin_delete"
    ON public.program_allocations
    FOR DELETE
    TO authenticated, service_role
    USING (public.is_allocation_admin());

DROP POLICY IF EXISTS "program_audit_logs_admin_read" ON public.program_audit_logs;
CREATE POLICY "program_audit_logs_admin_read"
    ON public.program_audit_logs
    FOR SELECT
    TO authenticated, service_role
    USING (public.is_allocation_admin());

DROP POLICY IF EXISTS "program_audit_logs_admin_insert" ON public.program_audit_logs;
CREATE POLICY "program_audit_logs_admin_insert"
    ON public.program_audit_logs
    FOR INSERT
    TO authenticated, service_role
    WITH CHECK (public.is_allocation_admin());

-- ── 6. Arsip Non-Destruktif Program 2026 dari allocation_rules_legacy ────────
DO $$
DECLARE
    v_leg record;
    v_branch text;
    v_pillar text;
    v_parent_key text;
    v_parent_label text;
    v_item jsonb;
    v_idx int;
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.tables
        WHERE table_schema = 'public' AND table_name = 'allocation_rules_legacy'
    ) THEN
        FOR v_leg IN SELECT wilayah, data FROM public.allocation_rules_legacy
        LOOP
            v_branch := CASE WHEN lower(v_leg.wilayah) LIKE '%sungailiat%' THEN 'SUNGAILIAT' ELSE 'PKP' END;
            IF v_leg.data IS NOT NULL AND jsonb_typeof(v_leg.data -> 'subAllocation') = 'object' THEN
                FOR v_pillar IN SELECT jsonb_object_keys(v_leg.data -> 'subAllocation')
                LOOP
                    CASE v_pillar
                        WHEN 'Berkah Hidayah' THEN v_parent_key := 'DAKWAH';     v_parent_label := 'Dakwah & Pembinaan';
                        WHEN 'Berkah Juara'   THEN v_parent_key := 'PENDIDIKAN'; v_parent_label := 'Pendidikan';
                        WHEN 'Berkah Peduli'  THEN v_parent_key := 'SOSIAL';     v_parent_label := 'Sosial & Kemanusiaan';
                        WHEN 'Berkah Mandiri' THEN v_parent_key := 'EKONOMI';    v_parent_label := 'Ekonomi & Pemberdayaan';
                        WHEN 'Berkah Sehat'   THEN v_parent_key := 'KESEHATAN';  v_parent_label := 'Kesehatan';
                        ELSE v_parent_key := 'DAKWAH'; v_parent_label := v_pillar;
                    END CASE;

                    v_idx := 0;
                    IF jsonb_typeof(v_leg.data -> 'subAllocation' -> v_pillar -> 'items') = 'array' THEN
                        FOR v_item IN SELECT * FROM jsonb_array_elements(v_leg.data -> 'subAllocation' -> v_pillar -> 'items')
                        LOOP
                            v_idx := v_idx + 1;
                            INSERT INTO public.program_allocations (
                                fiscal_year, branch_code, parent_key, parent_label, program_name,
                                percentage, status, effective_from, sort_order, is_active, notes
                            ) VALUES (
                                2026,
                                v_branch,
                                v_parent_key,
                                v_parent_label,
                                trim(COALESCE(v_item ->> 'key', 'Program 2026')),
                                ROUND(COALESCE((v_item ->> 'percent')::numeric, 0), 2),
                                'COMPLETED',
                                DATE '2026-01-01',
                                v_idx,
                                true,
                                'Arsip historis otomatis dari allocation_rules_legacy (2026)'
                            )
                            ON CONFLICT DO NOTHING;
                        END LOOP;
                    END IF;
                END LOOP;
            END IF;
        END LOOP;
    END IF;
END $$;

-- ── 7. Seed Awal 2027 (PKP & SUNGAILIAT) — Tanpa Kajian Bulanan Pengurus IU ──
DO $$
DECLARE
    v_branch text;
    v_branches text[] := ARRAY['PKP', 'SUNGAILIAT'];
BEGIN
    FOREACH v_branch IN ARRAY v_branches
    LOOP
        INSERT INTO public.program_allocations (
            fiscal_year, branch_code, parent_key, parent_label, program_name,
            percentage, status, effective_from, sort_order, is_active, notes
        ) VALUES
            -- DAKWAH (16 item = 100%, tanpa Kajian Bulanan Pengurus IU)
            (2027, v_branch, 'DAKWAH', 'Dakwah & Pembinaan', 'Pembangunan Markaz IU',                        10.00, 'ACTIVE', DATE '2027-01-01',  1, true, 'Seed awal 2027'),
            (2027, v_branch, 'DAKWAH', 'Dakwah & Pembinaan', 'Pengadaan dan perbaikan kendaraan IU',            5.00, 'ACTIVE', DATE '2027-01-01',  2, true, 'Seed awal 2027'),
            (2027, v_branch, 'DAKWAH', 'Dakwah & Pembinaan', 'Pengadaan celengan Besar IU',                     5.00, 'ACTIVE', DATE '2027-01-01',  3, true, 'Seed awal 2027'),
            (2027, v_branch, 'DAKWAH', 'Dakwah & Pembinaan', 'Dai Qur''an IU',                                 10.00, 'ACTIVE', DATE '2027-01-01',  4, true, 'Seed awal 2027'),
            (2027, v_branch, 'DAKWAH', 'Dakwah & Pembinaan', 'Sedekah Beras Dai IU',                           10.00, 'ACTIVE', DATE '2027-01-01',  5, true, 'Seed awal 2027'),
            (2027, v_branch, 'DAKWAH', 'Dakwah & Pembinaan', 'Tebar Qur''an Nusantara IU',                      5.00, 'ACTIVE', DATE '2027-01-01',  6, true, 'Seed awal 2027'),
            (2027, v_branch, 'DAKWAH', 'Dakwah & Pembinaan', 'Keberangkatan dan Kepulangan Dai IU',             5.00, 'ACTIVE', DATE '2027-01-01',  7, true, 'Seed awal 2027'),
            (2027, v_branch, 'DAKWAH', 'Dakwah & Pembinaan', 'Kantor DPW WI Babel dan WIZ IU',                 10.00, 'ACTIVE', DATE '2027-01-01',  8, true, 'Seed awal 2027'),
            (2027, v_branch, 'DAKWAH', 'Dakwah & Pembinaan', 'Mukerwil/Mukernas/Muktamar IU',                   5.00, 'ACTIVE', DATE '2027-01-01',  9, true, 'Seed awal 2027'),
            (2027, v_branch, 'DAKWAH', 'Dakwah & Pembinaan', 'Diklat Kepemimpinan IU',                          5.00, 'ACTIVE', DATE '2027-01-01', 10, true, 'Seed awal 2027'),
            (2027, v_branch, 'DAKWAH', 'Dakwah & Pembinaan', 'Tabligh Akbar Dzulhijjah IU',                     5.00, 'ACTIVE', DATE '2027-01-01', 11, true, 'Seed awal 2027'),
            (2027, v_branch, 'DAKWAH', 'Dakwah & Pembinaan', 'Tabligh Akbar Penataran Seputar Ramadan IU',      5.00, 'ACTIVE', DATE '2027-01-01', 12, true, 'Seed awal 2027'),
            (2027, v_branch, 'DAKWAH', 'Dakwah & Pembinaan', 'Qur''an Weekend IU',                              5.00, 'ACTIVE', DATE '2027-01-01', 13, true, 'Seed awal 2027'),
            (2027, v_branch, 'DAKWAH', 'Dakwah & Pembinaan', 'Pelatihan Guru Dirosa IU',                        5.00, 'ACTIVE', DATE '2027-01-01', 14, true, 'Seed awal 2027'),
            (2027, v_branch, 'DAKWAH', 'Dakwah & Pembinaan', 'Pelatihan Imam dan Khatib IU',                    5.00, 'ACTIVE', DATE '2027-01-01', 15, true, 'Seed awal 2027'),
            (2027, v_branch, 'DAKWAH', 'Dakwah & Pembinaan', 'Pelatihan Volunteer Media Dakwah IU',             5.00, 'ACTIVE', DATE '2027-01-01', 16, true, 'Seed awal 2027'),
            -- PENDIDIKAN (100%)
            (2027, v_branch, 'PENDIDIKAN', 'Pendidikan', 'Beasiswa IU',                                       100.00, 'ACTIVE', DATE '2027-01-01',  1, true, 'Seed awal 2027'),
            -- SOSIAL (100%)
            (2027, v_branch, 'SOSIAL', 'Sosial & Kemanusiaan', 'Buka Puasa Sunnah Senin Kamis IU',             20.00, 'ACTIVE', DATE '2027-01-01',  1, true, 'Seed awal 2027'),
            (2027, v_branch, 'SOSIAL', 'Sosial & Kemanusiaan', 'Sedekah Beras Dhuafa IU',                      20.00, 'ACTIVE', DATE '2027-01-01',  2, true, 'Seed awal 2027'),
            (2027, v_branch, 'SOSIAL', 'Sosial & Kemanusiaan', 'Santunan Yatim IU',                            40.00, 'ACTIVE', DATE '2027-01-01',  3, true, 'Seed awal 2027'),
            (2027, v_branch, 'SOSIAL', 'Sosial & Kemanusiaan', 'Tebar Iftar Nusantara IU',                     20.00, 'ACTIVE', DATE '2027-01-01',  4, true, 'Seed awal 2027'),
            -- EKONOMI (100%)
            (2027, v_branch, 'EKONOMI', 'Ekonomi & Pemberdayaan', 'Bina Usaha Mikro IU',                      100.00, 'ACTIVE', DATE '2027-01-01',  1, true, 'Seed awal 2027'),
            -- KESEHATAN (100%)
            (2027, v_branch, 'KESEHATAN', 'Kesehatan', 'Bantuan Kesehatan Masyarakat Dhuafa IU',              100.00, 'ACTIVE', DATE '2027-01-01',  1, true, 'Seed awal 2027'),
            -- OPERASIONAL (100%)
            (2027, v_branch, 'OPERASIONAL', 'Operasional', 'Operasional',                                     100.00, 'ACTIVE', DATE '2027-01-01',  1, true, 'Seed awal 2027'),
            -- SAVING (100% mengikuti aturan/pos aktif)
            (2027, v_branch, 'SAVING', 'Dana Saving', 'Dana Saving',                                          100.00, 'ACTIVE', DATE '2027-01-01',  1, true, 'Mengikuti aturan/pos SAVING aktif')
        ON CONFLICT DO NOTHING;

        -- Catat seed awal ke audit log hanya jika belum ada entri SEED untuk (branch, 2027)
        IF NOT EXISTS (
            SELECT 1 FROM public.program_audit_logs
            WHERE branch_code = v_branch AND fiscal_year = 2027 AND action_type = 'SEED'
        ) THEN
            INSERT INTO public.program_audit_logs (
                program_id, branch_code, fiscal_year, action_type, old_payload, new_payload, reason, changed_by
            ) VALUES (
                NULL,
                v_branch,
                2027,
                'SEED',
                NULL,
                jsonb_build_object('branch_code', v_branch, 'fiscal_year', 2027, 'total_seeded_programs', 25),
                'Seed awal hierarki Program Utama & Sub-Program tahun buku 2027',
                'system-migration'
            );
        END IF;
    END LOOP;
END $$;
