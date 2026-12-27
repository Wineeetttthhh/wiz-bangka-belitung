-- ============================================================================
-- WAHDAH INSPIRASI ZAKAT (WIZ) BANGKA BELITUNG
-- Migration: Hapus akhiran kode "IU" (2027+) & Tambah Jumlah Penerima Manfaat
-- File: 20261227_remove_iu_suffix_and_beneficiaries.sql
-- Date: 2026-12-27
-- ============================================================================
-- Catatan:
-- - Akhiran "IU" hanya kode spreadsheet ("Infak Umum"), sehingga dibersihkan
--   dari nama program tahun buku >= 2027 (arsip 2026 tetap utuh).
-- - Menambahkan kolom jumlah penerima manfaat & satuannya pada `disbursements`
--   beserta view laporan bulanan/tahunan `v_beneficiaries_monthly_report`.
-- ============================================================================

-- 1. Bersihkan akhiran " IU" pada program_allocations (khusus fiscal_year >= 2027)
UPDATE public.program_allocations
SET program_name = trim(regexp_replace(program_name, '\s+IU$', '', 'i')),
    updated_at = timezone('utc'::text, now())
WHERE fiscal_year >= 2027
  AND program_name ~* '\s+IU$';

-- 2. Tambah kolom Jumlah Penerima Manfaat pada public.disbursements
ALTER TABLE public.disbursements
    ADD COLUMN IF NOT EXISTS beneficiaries_count int NOT NULL DEFAULT 0 CHECK (beneficiaries_count >= 0),
    ADD COLUMN IF NOT EXISTS beneficiaries_unit text NOT NULL DEFAULT 'Jiwa';

CREATE INDEX IF NOT EXISTS idx_disbursements_beneficiaries_period
    ON public.disbursements (fiscal_year, wilayah, tanggal_penyaluran DESC);

-- 3. View Laporan Bulanan & Tahunan Penerima Manfaat WIZ Babel
CREATE OR REPLACE VIEW public.v_beneficiaries_monthly_report AS
SELECT
    COALESCE(d.fiscal_year, EXTRACT(YEAR FROM COALESCE(d.tanggal_penyaluran, d.disbursed_at, d.created_at))::int) AS fiscal_year,
    to_char(COALESCE(d.tanggal_penyaluran, d.disbursed_at, d.created_at), 'YYYY-MM') AS period_month,
    COALESCE(d.wilayah, 'Pangkalpinang') AS wilayah,
    COALESCE(NULLIF(trim(d.program_name_snapshot), ''), d.program) AS program,
    COALESCE(NULLIF(trim(d.beneficiaries_unit), ''), 'Jiwa') AS beneficiaries_unit,
    COUNT(*)::int AS total_activities,
    COALESCE(SUM(d.beneficiaries_count), 0)::bigint AS total_beneficiaries,
    COALESCE(SUM(d.amount), 0)::numeric AS total_disbursed_idr
FROM public.disbursements d
WHERE COALESCE(d.beneficiaries_count, 0) > 0
GROUP BY 1, 2, 3, 4, 5
ORDER BY 2 DESC, 3 ASC, 7 DESC;

GRANT SELECT ON public.v_beneficiaries_monthly_report TO anon, authenticated;
