-- ============================================================================
-- WAHDAH INSPIRASI ZAKAT (WIZ) BANGKA BELITUNG
-- Migration: Monthly Accountability Summary in public_impact_summary RPC
-- File: 20261227_monthly_accountability_summary.sql
-- Date: 2026-12-27
-- ============================================================================
-- Tujuan:
-- - Memperluas RPC `public.public_impact_summary(p_fiscal_year, p_branch_code)`
--   secara backward-compatible (semua field lama tetap ada untuk /, /laporan,
--   dan /api/public-impact).
-- - Menambahkan:
--   1) `unique_donor_count` (deduplikasi sama seperti wizStore.finance.getTotalDonatur)
--   2) `monthly_accountability` (12 bulan JAN-DES murni berbasis kalender WIB):
--      donors_count, funds_in, funds_out (SEMUA pengeluaran, termasuk
--      beneficiaries_count = 0), remaining_balance (funds_in - funds_out),
--      beneficiaries_count, activities_count
--   3) `pre_year_opening` (Opsi A: transaksi dengan fiscal_year = p_fiscal_year
--      namun tanggal kalender < p_fiscal_year-01-01, mis. pembukaan buku
--      2026-12-27 untuk tahun buku 2027) agar angka JAN-DES tetap murni dan
--      tidak tercampur saldo awal/carryover.
-- - Keamanan: hanya mengembalikan agregat angka (tanpa PII donatur/mustahik,
--   tanpa menyentuh tabel org_*, program_allocations, maupun arsip 2026).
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
    v_year_start text := lpad(v_year::text, 4, '0') || '-01';
    v_branch text := upper(trim(COALESCE(p_branch_code, 'ALL')));
    v_norm_branch text;
    v_total_beneficiaries bigint := 0;
    v_activity_count int := 0;
    v_total_disbursed numeric := 0;
    v_total_donations numeric := 0;
    v_donor_count int := 0;
    v_unique_donor_count int := 0;
    v_by_unit jsonb := '{}'::jsonb;
    v_by_month jsonb := '[]'::jsonb;
    v_by_program jsonb := '[]'::jsonb;
    v_monthly_accountability jsonb := '[]'::jsonb;
    v_pre_year_opening jsonb := '{}'::jsonb;
BEGIN
    IF v_branch IN ('', 'ALL', 'SEMUA', 'KONSOLIDASI') THEN
        v_norm_branch := 'ALL';
    ELSIF v_branch LIKE '%SUNGAILIAT%' OR v_branch = 'SGL' THEN
        v_norm_branch := 'SUNGAILIAT';
    ELSE
        v_norm_branch := 'PKP';
    END IF;

    -- 1. Agregat Total Penyaluran & Penerima Manfaat (disbursements)
    WITH filtered_disb AS (
        SELECT
            GREATEST(0, COALESCE(d.beneficiaries_count, 0))::bigint AS ben_count,
            COALESCE(d.amount, 0)::numeric AS amount
        FROM public.disbursements d
        WHERE COALESCE(
            d.fiscal_year,
            EXTRACT(YEAR FROM (COALESCE(d.tanggal_penyaluran, d.disbursed_at, d.created_at) AT TIME ZONE 'Asia/Jakarta'))::int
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
            EXTRACT(YEAR FROM (COALESCE(d.tanggal_penyaluran, d.disbursed_at, d.created_at) AT TIME ZONE 'Asia/Jakarta'))::int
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

    -- 3. Rincian Bulanan Penerima Manfaat (by_month — kompatibel dengan /laporan)
    WITH months AS (
        SELECT to_char(make_date(v_year, m, 1), 'YYYY-MM') AS month_key
        FROM generate_series(1, 12) AS m
    ),
    filtered_disb AS (
        SELECT
            to_char((COALESCE(d.tanggal_penyaluran, d.disbursed_at, d.created_at) AT TIME ZONE 'Asia/Jakarta'), 'YYYY-MM') AS ym,
            GREATEST(0, COALESCE(d.beneficiaries_count, 0))::bigint AS ben_count,
            COALESCE(d.amount, 0)::numeric AS amount
        FROM public.disbursements d
        WHERE COALESCE(
            d.fiscal_year,
            EXTRACT(YEAR FROM (COALESCE(d.tanggal_penyaluran, d.disbursed_at, d.created_at) AT TIME ZONE 'Asia/Jakarta'))::int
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
            EXTRACT(YEAR FROM (COALESCE(d.tanggal_penyaluran, d.disbursed_at, d.created_at) AT TIME ZONE 'Asia/Jakarta'))::int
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

    -- 5. Agregat Total Donasi Terverifikasi & Donatur Unik (selaras wizStore.finance.getTotalDonatur)
    WITH filtered_don AS (
        SELECT
            COALESCE(dn.amount, 0)::numeric AS amount,
            CASE
                WHEN lower(trim(COALESCE(dn.donor_name, ''))) IN ('', '-', '.', 'hamba allah', 'hamba_allah', 'hambaallah', 'anonim', 'anonymous', 'tanpa nama')
                THEN 'hamba_allah_' || dn.id::text
                WHEN regexp_replace(COALESCE(dn.donor_phone, ''), '[^0-9]', '', 'g') <> ''
                THEN 'named_' || lower(trim(dn.donor_name)) || '_' || regexp_replace(COALESCE(dn.donor_phone, ''), '[^0-9]', '', 'g')
                ELSE 'named_' || lower(trim(dn.donor_name)) || '_' || dn.id::text
            END AS donor_key
        FROM public.donations dn
        WHERE dn.status = 'verified'
        AND COALESCE(
            dn.fiscal_year,
            EXTRACT(YEAR FROM (COALESCE(dn.tanggal_transaksi, dn.created_at) AT TIME ZONE 'Asia/Jakarta'))::int
        ) = v_year
        AND (
            v_norm_branch = 'ALL'
            OR (v_norm_branch = 'SUNGAILIAT' AND lower(COALESCE(dn.wilayah, '')) LIKE '%sungailiat%')
            OR (v_norm_branch = 'PKP' AND lower(COALESCE(dn.wilayah, 'pangkalpinang')) NOT LIKE '%sungailiat%')
        )
    )
    SELECT
        COALESCE(SUM(amount), 0)::numeric,
        COUNT(*)::int,
        COUNT(DISTINCT donor_key)::int
    INTO v_total_donations, v_donor_count, v_unique_donor_count
    FROM filtered_don;

    -- 6. Ringkasan Bulanan Akuntabilitas & Acuan Media (JAN-DES murni berbasis tanggal WIB)
    WITH months AS (
        SELECT to_char(make_date(v_year, m, 1), 'YYYY-MM') AS month_key
        FROM generate_series(1, 12) AS m
    ),
    don_monthly AS (
        SELECT
            to_char((COALESCE(dn.tanggal_transaksi, dn.created_at) AT TIME ZONE 'Asia/Jakarta'), 'YYYY-MM') AS ym,
            COALESCE(SUM(COALESCE(dn.amount, 0)), 0)::numeric AS funds_in,
            COUNT(DISTINCT CASE
                WHEN lower(trim(COALESCE(dn.donor_name, ''))) IN ('', '-', '.', 'hamba allah', 'hamba_allah', 'hambaallah', 'anonim', 'anonymous', 'tanpa nama')
                THEN 'hamba_allah_' || dn.id::text
                WHEN regexp_replace(COALESCE(dn.donor_phone, ''), '[^0-9]', '', 'g') <> ''
                THEN 'named_' || lower(trim(dn.donor_name)) || '_' || regexp_replace(COALESCE(dn.donor_phone, ''), '[^0-9]', '', 'g')
                ELSE 'named_' || lower(trim(dn.donor_name)) || '_' || dn.id::text
            END)::int AS donors_count
        FROM public.donations dn
        WHERE dn.status = 'verified'
        AND COALESCE(
            dn.fiscal_year,
            EXTRACT(YEAR FROM (COALESCE(dn.tanggal_transaksi, dn.created_at) AT TIME ZONE 'Asia/Jakarta'))::int
        ) = v_year
        AND (
            v_norm_branch = 'ALL'
            OR (v_norm_branch = 'SUNGAILIAT' AND lower(COALESCE(dn.wilayah, '')) LIKE '%sungailiat%')
            OR (v_norm_branch = 'PKP' AND lower(COALESCE(dn.wilayah, 'pangkalpinang')) NOT LIKE '%sungailiat%')
        )
        GROUP BY 1
    ),
    disb_monthly AS (
        SELECT
            to_char((COALESCE(d.tanggal_penyaluran, d.disbursed_at, d.created_at) AT TIME ZONE 'Asia/Jakarta'), 'YYYY-MM') AS ym,
            COALESCE(SUM(COALESCE(d.amount, 0)), 0)::numeric AS funds_out,
            COALESCE(SUM(GREATEST(0, COALESCE(d.beneficiaries_count, 0))), 0)::bigint AS beneficiaries_count,
            COUNT(*) FILTER (WHERE GREATEST(0, COALESCE(d.beneficiaries_count, 0)) > 0)::int AS activities_count
        FROM public.disbursements d
        WHERE COALESCE(
            d.fiscal_year,
            EXTRACT(YEAR FROM (COALESCE(d.tanggal_penyaluran, d.disbursed_at, d.created_at) AT TIME ZONE 'Asia/Jakarta'))::int
        ) = v_year
        AND (
            v_norm_branch = 'ALL'
            OR (v_norm_branch = 'SUNGAILIAT' AND lower(COALESCE(d.wilayah, '')) LIKE '%sungailiat%')
            OR (v_norm_branch = 'PKP' AND lower(COALESCE(d.wilayah, 'pangkalpinang')) NOT LIKE '%sungailiat%')
        )
        GROUP BY 1
    )
    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_object(
                'month', m.month_key,
                'donors_count', COALESCE(dm.donors_count, 0),
                'funds_in', COALESCE(dm.funds_in, 0),
                'funds_out', COALESCE(xm.funds_out, 0),
                'remaining_balance', COALESCE(dm.funds_in, 0) - COALESCE(xm.funds_out, 0),
                'beneficiaries_count', COALESCE(xm.beneficiaries_count, 0),
                'activities_count', COALESCE(xm.activities_count, 0)
            )
            ORDER BY m.month_key ASC
        ),
        '[]'::jsonb
    )
    INTO v_monthly_accountability
    FROM months m
    LEFT JOIN don_monthly dm ON dm.ym = m.month_key
    LEFT JOIN disb_monthly xm ON xm.ym = m.month_key;

    -- 7. Pembukaan Buku / Pra-Januari (Opsi A: fiscal_year = v_year, namun tanggal WIB < v_year-01-01)
    WITH pre_don AS (
        SELECT
            COALESCE(SUM(COALESCE(dn.amount, 0)), 0)::numeric AS funds_in,
            COUNT(*)::int AS tx_count,
            COUNT(DISTINCT CASE
                WHEN lower(trim(COALESCE(dn.donor_name, ''))) IN ('', '-', '.', 'hamba allah', 'hamba_allah', 'hambaallah', 'anonim', 'anonymous', 'tanpa nama')
                THEN 'hamba_allah_' || dn.id::text
                WHEN regexp_replace(COALESCE(dn.donor_phone, ''), '[^0-9]', '', 'g') <> ''
                THEN 'named_' || lower(trim(dn.donor_name)) || '_' || regexp_replace(COALESCE(dn.donor_phone, ''), '[^0-9]', '', 'g')
                ELSE 'named_' || lower(trim(dn.donor_name)) || '_' || dn.id::text
            END)::int AS donors_count,
            MIN((COALESCE(dn.tanggal_transaksi, dn.created_at) AT TIME ZONE 'Asia/Jakarta')::date) AS min_date,
            MAX((COALESCE(dn.tanggal_transaksi, dn.created_at) AT TIME ZONE 'Asia/Jakarta')::date) AS max_date
        FROM public.donations dn
        WHERE dn.status = 'verified'
        AND COALESCE(
            dn.fiscal_year,
            EXTRACT(YEAR FROM (COALESCE(dn.tanggal_transaksi, dn.created_at) AT TIME ZONE 'Asia/Jakarta'))::int
        ) = v_year
        AND to_char((COALESCE(dn.tanggal_transaksi, dn.created_at) AT TIME ZONE 'Asia/Jakarta'), 'YYYY-MM') < v_year_start
        AND (
            v_norm_branch = 'ALL'
            OR (v_norm_branch = 'SUNGAILIAT' AND lower(COALESCE(dn.wilayah, '')) LIKE '%sungailiat%')
            OR (v_norm_branch = 'PKP' AND lower(COALESCE(dn.wilayah, 'pangkalpinang')) NOT LIKE '%sungailiat%')
        )
    ),
    pre_disb AS (
        SELECT
            COALESCE(SUM(COALESCE(d.amount, 0)), 0)::numeric AS funds_out,
            COUNT(*)::int AS tx_count,
            COALESCE(SUM(GREATEST(0, COALESCE(d.beneficiaries_count, 0))), 0)::bigint AS beneficiaries_count,
            COUNT(*) FILTER (WHERE GREATEST(0, COALESCE(d.beneficiaries_count, 0)) > 0)::int AS activities_count,
            MIN((COALESCE(d.tanggal_penyaluran, d.disbursed_at, d.created_at) AT TIME ZONE 'Asia/Jakarta')::date) AS min_date,
            MAX((COALESCE(d.tanggal_penyaluran, d.disbursed_at, d.created_at) AT TIME ZONE 'Asia/Jakarta')::date) AS max_date
        FROM public.disbursements d
        WHERE COALESCE(
            d.fiscal_year,
            EXTRACT(YEAR FROM (COALESCE(d.tanggal_penyaluran, d.disbursed_at, d.created_at) AT TIME ZONE 'Asia/Jakarta'))::int
        ) = v_year
        AND to_char((COALESCE(d.tanggal_penyaluran, d.disbursed_at, d.created_at) AT TIME ZONE 'Asia/Jakarta'), 'YYYY-MM') < v_year_start
        AND (
            v_norm_branch = 'ALL'
            OR (v_norm_branch = 'SUNGAILIAT' AND lower(COALESCE(d.wilayah, '')) LIKE '%sungailiat%')
            OR (v_norm_branch = 'PKP' AND lower(COALESCE(d.wilayah, 'pangkalpinang')) NOT LIKE '%sungailiat%')
        )
    )
    SELECT jsonb_build_object(
        'donors_count', COALESCE(pd.donors_count, 0),
        'donation_tx_count', COALESCE(pd.tx_count, 0),
        'disbursement_tx_count', COALESCE(px.tx_count, 0),
        'funds_in', COALESCE(pd.funds_in, 0),
        'funds_out', COALESCE(px.funds_out, 0),
        'remaining_balance', COALESCE(pd.funds_in, 0) - COALESCE(px.funds_out, 0),
        'beneficiaries_count', COALESCE(px.beneficiaries_count, 0),
        'activities_count', COALESCE(px.activities_count, 0),
        'earliest_date', LEAST(pd.min_date, px.min_date),
        'latest_date', GREATEST(pd.max_date, px.max_date)
    )
    INTO v_pre_year_opening
    FROM pre_don pd, pre_disb px;

    RETURN jsonb_build_object(
        'fiscal_year', v_year,
        'branch_code', v_norm_branch,
        'total_beneficiaries', v_total_beneficiaries,
        'activity_count', v_activity_count,
        'total_disbursed', v_total_disbursed,
        'total_donations', v_total_donations,
        'donor_count', v_donor_count,
        'unique_donor_count', v_unique_donor_count,
        'by_unit', v_by_unit,
        'by_month', v_by_month,
        'by_program', v_by_program,
        'monthly_accountability', v_monthly_accountability,
        'pre_year_opening', v_pre_year_opening
    );
END;
$$;

REVOKE ALL ON FUNCTION public.public_impact_summary(int, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.public_impact_summary(int, text) TO anon, authenticated;
