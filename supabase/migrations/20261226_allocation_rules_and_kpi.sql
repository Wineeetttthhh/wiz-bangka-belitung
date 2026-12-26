-- ============================================================================
-- WAHDAH INSPIRASI ZAKAT (WIZ) BANGKA BELITUNG
-- Migration: Konfigurasi Alokasi Infak Umum Berbasis Periode/Tahun & KPI
-- Date: 2026-12-26
-- ============================================================================
-- Catatan:
-- 1. Jika tabel legacy `public.allocation_rules` (skema lama berbasis wilayah+jsonb)
--    sudah ada, tabel tersebut diamankan menjadi `public.allocation_rules_legacy`
--    agar konfigurasi sub-alokasi program lama tidak hilang.
-- 2. Skema baru menyimpan snapshot persentase berbasis (fiscal_year, branch_scope,
--    effective_from) dan TIDAK mengubah transaksi lama secara surut.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ── 0. Amankan tabel legacy jika masih menggunakan skema lama ────────────────
DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'allocation_rules'
          AND column_name = 'wilayah'
    ) AND NOT EXISTS (
        SELECT 1
        FROM information_schema.tables
        WHERE table_schema = 'public'
          AND table_name = 'allocation_rules_legacy'
    ) THEN
        ALTER TABLE public.allocation_rules RENAME TO allocation_rules_legacy;
    END IF;
END $$;

-- ── 1. Helper Role Check untuk RLS Admin / Manager ───────────────────────────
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

-- ── 2. Tabel: allocation_rules ───────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.allocation_rules (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    fiscal_year int NOT NULL CHECK (fiscal_year BETWEEN 2020 AND 2100),
    branch_scope text NOT NULL CHECK (branch_scope IN ('GLOBAL', 'PKP', 'SUNGAILIAT')),
    effective_from date NOT NULL,
    is_active boolean NOT NULL DEFAULT true,
    notes text,
    created_at timestamptz NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at timestamptz NOT NULL DEFAULT timezone('utc'::text, now()),
    CONSTRAINT allocation_rules_unique_scope_year_date
        UNIQUE (fiscal_year, branch_scope, effective_from)
);

CREATE INDEX IF NOT EXISTS idx_allocation_rules_lookup
    ON public.allocation_rules (branch_scope, fiscal_year, effective_from DESC)
    WHERE is_active = true;

-- Trigger updated_at otomatis
CREATE OR REPLACE FUNCTION public.set_allocation_rules_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    NEW.updated_at := timezone('utc'::text, now());
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_allocation_rules_updated_at ON public.allocation_rules;
CREATE TRIGGER trg_allocation_rules_updated_at
    BEFORE UPDATE ON public.allocation_rules
    FOR EACH ROW
    EXECUTE FUNCTION public.set_allocation_rules_updated_at();

-- ── 3. Tabel: allocation_rule_items ──────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.allocation_rule_items (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    rule_id uuid NOT NULL REFERENCES public.allocation_rules(id) ON DELETE CASCADE,
    category_key text NOT NULL CHECK (
        category_key IN (
            'OPERATIONAL',
            'BERKAH_HIDAYAH',
            'BERKAH_JUARA',
            'BERKAH_PEDULI',
            'BERKAH_MANDIRI',
            'BERKAH_SEHAT',
            'SAVING'
        )
    ),
    percentage numeric(5,2) NOT NULL CHECK (percentage >= 0 AND percentage <= 100),
    sort_order int NOT NULL DEFAULT 0,
    CONSTRAINT allocation_rule_items_unique_category UNIQUE (rule_id, category_key)
);

CREATE INDEX IF NOT EXISTS idx_allocation_rule_items_rule_id
    ON public.allocation_rule_items (rule_id, sort_order);

-- ── 4. Tabel: allocation_audit_logs (append-only) ────────────────────────────
CREATE TABLE IF NOT EXISTS public.allocation_audit_logs (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    rule_id uuid REFERENCES public.allocation_rules(id) ON DELETE SET NULL,
    branch_scope text NOT NULL CHECK (branch_scope IN ('GLOBAL', 'PKP', 'SUNGAILIAT')),
    fiscal_year int NOT NULL,
    old_payload jsonb,
    new_payload jsonb NOT NULL,
    reason text NOT NULL CHECK (char_length(trim(reason)) > 0),
    changed_by text NOT NULL,
    changed_at timestamptz NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE INDEX IF NOT EXISTS idx_allocation_audit_logs_recent
    ON public.allocation_audit_logs (changed_at DESC);

CREATE INDEX IF NOT EXISTS idx_allocation_audit_logs_scope_year
    ON public.allocation_audit_logs (branch_scope, fiscal_year, changed_at DESC);

-- ── 5. Validasi Server-Side: Total Persentase WAJIB = 100.00% ────────────────
CREATE OR REPLACE FUNCTION public.validate_allocation_rule_total()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    v_rule_id uuid;
    v_total numeric(8,2);
    v_count int;
BEGIN
    v_rule_id := COALESCE(NEW.rule_id, OLD.rule_id);

    -- Lewati jika parent rule sudah dihapus (ON DELETE CASCADE)
    IF NOT EXISTS (SELECT 1 FROM public.allocation_rules WHERE id = v_rule_id) THEN
        RETURN NULL;
    END IF;

    SELECT COALESCE(SUM(percentage), 0), COUNT(*)
    INTO v_total, v_count
    FROM public.allocation_rule_items
    WHERE rule_id = v_rule_id;

    IF v_count > 0 AND v_total <> 100.00 THEN
        RAISE EXCEPTION
            'Total persentase alokasi untuk rule_id % wajib sama dengan 100.00 persen (saat ini: % persen)',
            v_rule_id, v_total
            USING ERRCODE = 'check_violation';
    END IF;

    RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_validate_allocation_rule_total ON public.allocation_rule_items;
CREATE CONSTRAINT TRIGGER trg_validate_allocation_rule_total
    AFTER INSERT OR UPDATE OR DELETE ON public.allocation_rule_items
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW
    EXECUTE FUNCTION public.validate_allocation_rule_total();

-- ── 6. Kolom Snapshot Non-Retroaktif pada Transaksi Baru ─────────────────────
ALTER TABLE public.donations
    ADD COLUMN IF NOT EXISTS allocation_rule_id uuid REFERENCES public.allocation_rules(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS allocation_snapshot jsonb;

-- ── 7. RPC Atomik Simpan Aturan + Audit Log + Validasi Server-Side ───────────
CREATE OR REPLACE FUNCTION public.save_allocation_rule_with_audit(
    p_fiscal_year int,
    p_branch_scope text,
    p_effective_from date,
    p_is_active boolean,
    p_notes text,
    p_items jsonb,
    p_reason text,
    p_changed_by text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
    v_rule_id uuid;
    v_old_payload jsonb := NULL;
    v_new_payload jsonb;
    v_total numeric(8,2) := 0;
    v_count int := 0;
    v_item jsonb;
    v_key text;
    v_pct numeric(5,2);
    v_sort int;
    v_actor text;
BEGIN
    IF NOT public.is_allocation_admin() THEN
        RAISE EXCEPTION 'Akses ditolak: hanya role admin/manager yang dapat mengubah aturan alokasi.'
            USING ERRCODE = 'insufficient_privilege';
    END IF;

    IF p_branch_scope NOT IN ('GLOBAL', 'PKP', 'SUNGAILIAT') THEN
        RAISE EXCEPTION 'branch_scope tidak valid: %', p_branch_scope
            USING ERRCODE = 'invalid_parameter_value';
    END IF;

    IF p_reason IS NULL OR char_length(trim(p_reason)) < 3 THEN
        RAISE EXCEPTION 'Alasan perubahan (reason) wajib diisi minimal 3 karakter.'
            USING ERRCODE = 'invalid_parameter_value';
    END IF;

    IF jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
        RAISE EXCEPTION 'Daftar item alokasi wajib berupa array non-kosong.'
            USING ERRCODE = 'invalid_parameter_value';
    END IF;

    -- Validasi server-side total persentase sebelum menulis
    FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
    LOOP
        v_key := upper(trim(COALESCE(v_item ->> 'category_key', '')));
        IF v_key NOT IN (
            'OPERATIONAL', 'BERKAH_HIDAYAH', 'BERKAH_JUARA',
            'BERKAH_PEDULI', 'BERKAH_MANDIRI', 'BERKAH_SEHAT', 'SAVING'
        ) THEN
            RAISE EXCEPTION 'category_key tidak valid: %', v_key
                USING ERRCODE = 'invalid_parameter_value';
        END IF;

        v_pct := ROUND(COALESCE((v_item ->> 'percentage')::numeric, -1), 2);
        IF v_pct < 0 OR v_pct > 100 THEN
            RAISE EXCEPTION 'Persentase untuk % tidak valid: %', v_key, v_pct
                USING ERRCODE = 'invalid_parameter_value';
        END IF;

        v_total := v_total + v_pct;
        v_count := v_count + 1;
    END LOOP;

    IF v_total <> 100.00 THEN
        RAISE EXCEPTION 'Total persentase wajib tepat 100.00 persen (saat ini: % persen)', v_total
            USING ERRCODE = 'check_violation';
    END IF;

    v_actor := COALESCE(NULLIF(trim(p_changed_by), ''), auth.uid()::text, 'admin');

    -- Ambil snapshot lama jika rule (year, scope, effective_from) sudah ada
    SELECT id INTO v_rule_id
    FROM public.allocation_rules
    WHERE fiscal_year = p_fiscal_year
      AND branch_scope = p_branch_scope
      AND effective_from = p_effective_from;

    IF v_rule_id IS NOT NULL THEN
        SELECT jsonb_build_object(
            'id', r.id,
            'fiscal_year', r.fiscal_year,
            'branch_scope', r.branch_scope,
            'effective_from', r.effective_from,
            'is_active', r.is_active,
            'notes', r.notes,
            'items', COALESCE((
                SELECT jsonb_agg(
                    jsonb_build_object(
                        'category_key', i.category_key,
                        'percentage', i.percentage,
                        'sort_order', i.sort_order
                    ) ORDER BY i.sort_order, i.category_key
                )
                FROM public.allocation_rule_items i
                WHERE i.rule_id = r.id
            ), '[]'::jsonb)
        )
        INTO v_old_payload
        FROM public.allocation_rules r
        WHERE r.id = v_rule_id;

        UPDATE public.allocation_rules
        SET is_active = COALESCE(p_is_active, true),
            notes = p_notes,
            updated_at = timezone('utc'::text, now())
        WHERE id = v_rule_id;

        DELETE FROM public.allocation_rule_items WHERE rule_id = v_rule_id;
    ELSE
        INSERT INTO public.allocation_rules (
            fiscal_year, branch_scope, effective_from, is_active, notes
        ) VALUES (
            p_fiscal_year, p_branch_scope, p_effective_from, COALESCE(p_is_active, true), p_notes
        )
        RETURNING id INTO v_rule_id;
    END IF;

    -- Masukkan ulang item alokasi
    v_sort := 0;
    FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
    LOOP
        v_sort := v_sort + 1;
        INSERT INTO public.allocation_rule_items (
            rule_id, category_key, percentage, sort_order
        ) VALUES (
            v_rule_id,
            upper(trim(v_item ->> 'category_key')),
            ROUND((v_item ->> 'percentage')::numeric, 2),
            COALESCE((v_item ->> 'sort_order')::int, v_sort)
        );
    END LOOP;

    -- Ambil payload baru untuk audit log
    SELECT jsonb_build_object(
        'id', r.id,
        'fiscal_year', r.fiscal_year,
        'branch_scope', r.branch_scope,
        'effective_from', r.effective_from,
        'is_active', r.is_active,
        'notes', r.notes,
        'items', COALESCE((
            SELECT jsonb_agg(
                jsonb_build_object(
                    'category_key', i.category_key,
                    'percentage', i.percentage,
                    'sort_order', i.sort_order
                ) ORDER BY i.sort_order, i.category_key
            )
            FROM public.allocation_rule_items i
            WHERE i.rule_id = r.id
        ), '[]'::jsonb)
    )
    INTO v_new_payload
    FROM public.allocation_rules r
    WHERE r.id = v_rule_id;

    INSERT INTO public.allocation_audit_logs (
        rule_id, branch_scope, fiscal_year, old_payload, new_payload, reason, changed_by
    ) VALUES (
        v_rule_id, p_branch_scope, p_fiscal_year, v_old_payload, v_new_payload, trim(p_reason), v_actor
    );

    RETURN v_new_payload;
END;
$$;

-- ── 8. View Publik: Aturan Aktif beserta Item Terurut ────────────────────────
CREATE OR REPLACE VIEW public.v_active_allocation_rules AS
SELECT
    r.id,
    r.fiscal_year,
    r.branch_scope,
    r.effective_from,
    r.is_active,
    r.notes,
    r.updated_at,
    COALESCE((
        SELECT jsonb_agg(
            jsonb_build_object(
                'id', i.id,
                'category_key', i.category_key,
                'percentage', i.percentage,
                'sort_order', i.sort_order
            ) ORDER BY i.sort_order, i.category_key
        )
        FROM public.allocation_rule_items i
        WHERE i.rule_id = r.id
    ), '[]'::jsonb) AS items
FROM public.allocation_rules r
WHERE r.is_active = true
ORDER BY r.fiscal_year DESC, r.branch_scope ASC, r.effective_from DESC;

-- ── 9. Row Level Security (RLS) ──────────────────────────────────────────────
ALTER TABLE public.allocation_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.allocation_rule_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.allocation_audit_logs ENABLE ROW LEVEL SECURITY;

-- allocation_rules policies
DROP POLICY IF EXISTS "allocation_rules_public_read_active" ON public.allocation_rules;
CREATE POLICY "allocation_rules_public_read_active"
    ON public.allocation_rules
    FOR SELECT
    TO anon, authenticated
    USING (is_active = true OR public.is_allocation_admin());

DROP POLICY IF EXISTS "allocation_rules_admin_insert" ON public.allocation_rules;
CREATE POLICY "allocation_rules_admin_insert"
    ON public.allocation_rules
    FOR INSERT
    TO authenticated, service_role
    WITH CHECK (public.is_allocation_admin());

DROP POLICY IF EXISTS "allocation_rules_admin_update" ON public.allocation_rules;
CREATE POLICY "allocation_rules_admin_update"
    ON public.allocation_rules
    FOR UPDATE
    TO authenticated, service_role
    USING (public.is_allocation_admin())
    WITH CHECK (public.is_allocation_admin());

DROP POLICY IF EXISTS "allocation_rules_admin_delete" ON public.allocation_rules;
CREATE POLICY "allocation_rules_admin_delete"
    ON public.allocation_rules
    FOR DELETE
    TO authenticated, service_role
    USING (public.is_allocation_admin());

-- allocation_rule_items policies
DROP POLICY IF EXISTS "allocation_rule_items_public_read_active" ON public.allocation_rule_items;
CREATE POLICY "allocation_rule_items_public_read_active"
    ON public.allocation_rule_items
    FOR SELECT
    TO anon, authenticated
    USING (
        EXISTS (
            SELECT 1
            FROM public.allocation_rules r
            WHERE r.id = allocation_rule_items.rule_id
              AND (r.is_active = true OR public.is_allocation_admin())
        )
    );

DROP POLICY IF EXISTS "allocation_rule_items_admin_insert" ON public.allocation_rule_items;
CREATE POLICY "allocation_rule_items_admin_insert"
    ON public.allocation_rule_items
    FOR INSERT
    TO authenticated, service_role
    WITH CHECK (public.is_allocation_admin());

DROP POLICY IF EXISTS "allocation_rule_items_admin_update" ON public.allocation_rule_items;
CREATE POLICY "allocation_rule_items_admin_update"
    ON public.allocation_rule_items
    FOR UPDATE
    TO authenticated, service_role
    USING (public.is_allocation_admin())
    WITH CHECK (public.is_allocation_admin());

DROP POLICY IF EXISTS "allocation_rule_items_admin_delete" ON public.allocation_rule_items;
CREATE POLICY "allocation_rule_items_admin_delete"
    ON public.allocation_rule_items
    FOR DELETE
    TO authenticated, service_role
    USING (public.is_allocation_admin());

-- allocation_audit_logs policies (append-only, hanya admin/manager)
DROP POLICY IF EXISTS "allocation_audit_logs_admin_read" ON public.allocation_audit_logs;
CREATE POLICY "allocation_audit_logs_admin_read"
    ON public.allocation_audit_logs
    FOR SELECT
    TO authenticated, service_role
    USING (public.is_allocation_admin());

DROP POLICY IF EXISTS "allocation_audit_logs_admin_insert" ON public.allocation_audit_logs;
CREATE POLICY "allocation_audit_logs_admin_insert"
    ON public.allocation_audit_logs
    FOR INSERT
    TO authenticated, service_role
    WITH CHECK (public.is_allocation_admin());

-- Grants view publik
GRANT SELECT ON public.v_active_allocation_rules TO anon, authenticated;

-- ── 10. Seed Awal: Aturan GLOBAL Tahun 2027 (Total = 100.00%) ────────────────
DO $$
DECLARE
    v_rule_id uuid;
    v_exists boolean;
BEGIN
    SELECT id INTO v_rule_id
    FROM public.allocation_rules
    WHERE fiscal_year = 2027
      AND branch_scope = 'GLOBAL'
      AND effective_from = DATE '2027-01-01';

    v_exists := v_rule_id IS NOT NULL;

    IF NOT v_exists THEN
        INSERT INTO public.allocation_rules (
            fiscal_year, branch_scope, effective_from, is_active, notes
        ) VALUES (
            2027,
            'GLOBAL',
            DATE '2027-01-01',
            true,
            'Seed awal aturan alokasi Infak Umum WIZ Bangka Belitung tahun buku 2027 (total 100.00%).'
        )
        RETURNING id INTO v_rule_id;

        INSERT INTO public.allocation_rule_items (rule_id, category_key, percentage, sort_order)
        VALUES
            (v_rule_id, 'OPERATIONAL',    20.00, 1),
            (v_rule_id, 'BERKAH_HIDAYAH', 24.00, 2),
            (v_rule_id, 'BERKAH_JUARA',   24.00, 3),
            (v_rule_id, 'BERKAH_PEDULI',  18.00, 4),
            (v_rule_id, 'BERKAH_MANDIRI',  5.00, 5),
            (v_rule_id, 'BERKAH_SEHAT',    5.00, 6),
            (v_rule_id, 'SAVING',          4.00, 7);

        INSERT INTO public.allocation_audit_logs (
            rule_id, branch_scope, fiscal_year, old_payload, new_payload, reason, changed_by
        ) VALUES (
            v_rule_id,
            'GLOBAL',
            2027,
            NULL,
            jsonb_build_object(
                'id', v_rule_id,
                'fiscal_year', 2027,
                'branch_scope', 'GLOBAL',
                'effective_from', '2027-01-01',
                'is_active', true,
                'items', jsonb_build_array(
                    jsonb_build_object('category_key', 'OPERATIONAL', 'percentage', 20.00, 'sort_order', 1),
                    jsonb_build_object('category_key', 'BERKAH_HIDAYAH', 'percentage', 24.00, 'sort_order', 2),
                    jsonb_build_object('category_key', 'BERKAH_JUARA', 'percentage', 24.00, 'sort_order', 3),
                    jsonb_build_object('category_key', 'BERKAH_PEDULI', 'percentage', 18.00, 'sort_order', 4),
                    jsonb_build_object('category_key', 'BERKAH_MANDIRI', 'percentage', 5.00, 'sort_order', 5),
                    jsonb_build_object('category_key', 'BERKAH_SEHAT', 'percentage', 5.00, 'sort_order', 6),
                    jsonb_build_object('category_key', 'SAVING', 'percentage', 4.00, 'sort_order', 7)
                )
            ),
            'Initial seed konfigurasi alokasi Infak Umum tahun 2027',
            'system-migration'
        );
    END IF;
END $$;
