-- ============================================================================
-- WAHDAH INSPIRASI ZAKAT (WIZ) BANGKA BELITUNG
-- Migration: Single Source of Truth RPC for Public Impact & Beneficiaries
-- File: 20261227_public_impact_summary_rpc.sql
-- Date: 2026-12-27
-- ============================================================================
-- Tujuan:
-- - Menyediakan 1 RPC agregat publik (`public_impact_summary`) yang aman
--   (tanpa mengekspos PII donatur/mustahik individual maupun tabel org_*).
-- - Memastikan Beranda (`/`), Laporan Transparansi (`/laporan`), dan Admin
--   membaca angka `total_beneficiaries`, `activity_count`, dan `total_disbursed`
--   secara konsisten per `fiscal_year` dan `branch_code` (termasuk konsolidasi).
-- - Menjaga data 2026 tetap terpisah dari 2027.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.public_impact_summary(
    p_fiscal_year int DEFAULT 2027,
    p_branch_code text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_year int := COALESCE(p_fiscal_year, 2027);
    v_branch text := upper(trim(COALESCE(p_branch_code, 'ALL')));
    v_norm_branch text;
    v_total_beneficiaries bigint := 0;
    v_activity_count int := 0;
    v_total_disbursed numeric := 0;
    v_total_donations numeric := 0;
    v_donor_count int := 0;
    v_by_unit jsonb := '{}'::jsonb;
    v_by_month jsonb := '[]'::jsonb;
    v_by_program jsonb := '[]'::jsonb;
BEGIN
    IF v_branch IN ('', 'ALL', 'SEMUA', 'KONSOLIDASI') THEN
        v_norm_branch := 'ALL';
    ELSIF v_branch LIKE '%SUNGAILIAT%' OR v_branch = 'SGL' THEN
        v_norm_branch := 'SUNGAILIAT';
    ELSE
        v_norm_branch := 'PKP';
    END IF;

    -- 1. Agregat Penyaluran & Penerima Manfaat (disbursements)
    WITH filtered_disb AS (
        SELECT
            COALESCE(NULLIF(trim(regexp_replace(COALESCE(NULLIF(trim(d.program_name_snapshot), ''), d.program), '\s+IU$', '', 'i')), ''), '-') AS clean_program,
            COALESCE(NULLIF(trim(d.beneficiaries_unit), ''), 'Jiwa') AS unit,
            GREATEST(0, COALESCE(d.beneficiaries_count, 0))::bigint AS ben_count,
            COALESCE(d.amount, 0)::numeric AS amount,
            to_char(COALESCE(d.tanggal_penyaluran, d.disbursed_at, d.created_at), 'YYYY-MM') AS ym
        FROM public.disbursements d
        WHERE COALESCE(
            d.fiscal_year,
            EXTRACT(YEAR FROM COALESCE(d.tanggal_penyaluran, d.disbursed_at, d.created_at))::int
        ) = v_year
        AND (
            v_norm_branch = 'ALL'
            OR (v_norm_branch = 'SUNGAILIAT' AND lower(COALESCE(d.wilayah, '')) LIKE '%sungailiat%')
            OR (v_norm_branch = 'PKP' AND lower(COALESCE(d.wilayah, 'pangkalpinang')) NOT LIKE '%sungailiat%')
        )
    )
    SELECT
        COALESCE(SUM(ben_count), 0)::bigint,
        COUNT(*) FILTER (WHERE ben_count > 0)::int,
        COALESCE(SUM(amount), 0)::numeric
    INTO v_total_beneficiaries, v_activity_count, v_total_disbursed
    FROM filtered_disb;

    -- 2. Rincian per Satuan (by_unit)
    WITH filtered_disb AS (
        SELECT
            COALESCE(NULLIF(trim(d.beneficiaries_unit), ''), 'Jiwa') AS unit,
            GREATEST(0, COALESCE(d.beneficiaries_count, 0))::bigint AS ben_count
        FROM public.disbursements d
        WHERE COALESCE(
            d.fiscal_year,
            EXTRACT(YEAR FROM COALESCE(d.tanggal_penyaluran, d.disbursed_at, d.created_at))::int
        ) = v_year
        AND (
            v_norm_branch = 'ALL'
            OR (v_norm_branch = 'SUNGAILIAT' AND lower(COALESCE(d.wilayah, '')) LIKE '%sungailiat%')
            OR (v_norm_branch = 'PKP' AND lower(COALESCE(d.wilayah, 'pangkalpinang')) NOT LIKE '%sungailiat%')
        )
        AND COALESCE(d.beneficiaries_count, 0) > 0
    ),
    unit_agg AS (
        SELECT unit, SUM(ben_count)::bigint AS total
        FROM filtered_disb
        GROUP BY unit
    )
    SELECT COALESCE(jsonb_object_agg(unit, total), '{}'::jsonb)
    INTO v_by_unit
    FROM unit_agg;

    -- 3. Rincian Bulanan Jan-Des (by_month)
    WITH months AS (
        SELECT to_char(make_date(v_year, m, 1), 'YYYY-MM') AS month_key
        FROM generate_series(1, 12) AS m
    ),
    filtered_disb AS (
        SELECT
            to_char(COALESCE(d.tanggal_penyaluran, d.disbursed_at, d.created_at), 'YYYY-MM') AS ym,
            GREATEST(0, COALESCE(d.beneficiaries_count, 0))::bigint AS ben_count,
            COALESCE(d.amount, 0)::numeric AS amount
        FROM public.disbursements d
        WHERE COALESCE(
            d.fiscal_year,
            EXTRACT(YEAR FROM COALESCE(d.tanggal_penyaluran, d.disbursed_at, d.created_at))::int
        ) = v_year
        AND (
            v_norm_branch = 'ALL'
            OR (v_norm_branch = 'SUNGAILIAT' AND lower(COALESCE(d.wilayah, '')) LIKE '%sungailiat%')
            OR (v_norm_branch = 'PKP' AND lower(COALESCE(d.wilayah, 'pangkalpinang')) NOT LIKE '%sungailiat%')
        )
        AND COALESCE(d.beneficiaries_count, 0) > 0
    ),
    monthly_agg AS (
        SELECT
            m.month_key AS month,
            COUNT(fd.ym)::int AS activities,
            COALESCE(SUM(fd.ben_count), 0)::bigint AS beneficiaries,
            COALESCE(SUM(fd.amount), 0)::numeric AS amount
        FROM months m
        LEFT JOIN filtered_disb fd ON fd.ym = m.month_key
        GROUP BY m.month_key
        ORDER BY m.month_key ASC
    )
    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_object(
                'month', month,
                'activities', activities,
                'beneficiaries', beneficiaries,
                'amount', amount
            )
            ORDER BY month ASC
        ),
        '[]'::jsonb
    )
    INTO v_by_month
    FROM monthly_agg;

    -- 4. Rincian per Program (by_program)
    WITH filtered_disb AS (
        SELECT
            COALESCE(NULLIF(trim(regexp_replace(COALESCE(NULLIF(trim(d.program_name_snapshot), ''), d.program), '\s+IU$', '', 'i')), ''), '-') AS clean_program,
            COALESCE(NULLIF(trim(d.beneficiaries_unit), ''), 'Jiwa') AS unit,
            GREATEST(0, COALESCE(d.beneficiaries_count, 0))::bigint AS ben_count,
            COALESCE(d.amount, 0)::numeric AS amount
        FROM public.disbursements d
        WHERE COALESCE(
            d.fiscal_year,
            EXTRACT(YEAR FROM COALESCE(d.tanggal_penyaluran, d.disbursed_at, d.created_at))::int
        ) = v_year
        AND (
            v_norm_branch = 'ALL'
            OR (v_norm_branch = 'SUNGAILIAT' AND lower(COALESCE(d.wilayah, '')) LIKE '%sungailiat%')
            OR (v_norm_branch = 'PKP' AND lower(COALESCE(d.wilayah, 'pangkalpinang')) NOT LIKE '%sungailiat%')
        )
        AND COALESCE(d.beneficiaries_count, 0) > 0
    ),
    prog_agg AS (
        SELECT
            clean_program AS program,
            unit,
            COUNT(*)::int AS activities,
            COALESCE(SUM(ben_count), 0)::bigint AS beneficiaries,
            COALESCE(SUM(amount), 0)::numeric AS amount
        FROM filtered_disb
        GROUP BY clean_program, unit
        ORDER BY beneficiaries DESC, amount DESC
    )
    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_object(
                'program', program,
                'unit', unit,
                'activities', activities,
                'beneficiaries', beneficiaries,
                'amount', amount
            )
        ),
        '[]'::jsonb
    )
    INTO v_by_program
    FROM prog_agg;

    -- 5. Agregat Donasi Terverifikasi (donations) per tahun & wilayah
    SELECT
        COALESCE(SUM(COALESCE(dn.amount, 0)), 0)::numeric,
        COUNT(*)::int
    INTO v_total_donations, v_donor_count
    FROM public.donations dn
    WHERE dn.status = 'verified'
    AND COALESCE(
        dn.fiscal_year,
        EXTRACT(YEAR FROM COALESCE(dn.tanggal_transaksi, dn.created_at))::int
    ) = v_year
    AND (
        v_norm_branch = 'ALL'
        OR (v_norm_branch = 'SUNGAILIAT' AND lower(COALESCE(dn.wilayah, '')) LIKE '%sungailiat%')
        OR (v_norm_branch = 'PKP' AND lower(COALESCE(dn.wilayah, 'pangkalpinang')) NOT LIKE '%sungailiat%')
    );

    RETURN jsonb_build_object(
        'fiscal_year', v_year,
        'branch_code', v_norm_branch,
        'total_beneficiaries', v_total_beneficiaries,
        'activity_count', v_activity_count,
        'total_disbursed', v_total_disbursed,
        'total_donations', v_total_donations,
        'donor_count', v_donor_count,
        'by_unit', v_by_unit,
        'by_month', v_by_month,
        'by_program', v_by_program
    );
END;
$$;

REVOKE ALL ON FUNCTION public.public_impact_summary(int, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.public_impact_summary(int, text) TO anon, authenticated;
