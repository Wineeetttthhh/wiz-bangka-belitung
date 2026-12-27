-- ============================================================================
-- WAHDAH INSPIRASI ZAKAT (WIZ) BANGKA BELITUNG
-- Migration: Foreign Key program_id + Snapshot Nama & Tahun Buku pada Transaksi
-- File: 20261227_transaction_program_snapshots.sql
-- Date: 2026-12-27
-- ============================================================================
-- Tujuan:
-- - Menyimpan referensi `program_id` (FK -> public.program_allocations.id)
-- - Menyimpan snapshot `program_name_snapshot` & `fiscal_year` agar laporan
--   PUB / audit tetap akurat meskipun nama program diubah di masa mendatang.
-- - Aman & non-destruktif terhadap seluruh data historis 2026.
-- ============================================================================

-- 1. Kolom pada public.donations
ALTER TABLE public.donations
    ADD COLUMN IF NOT EXISTS program_id uuid REFERENCES public.program_allocations(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS program_name_snapshot text,
    ADD COLUMN IF NOT EXISTS fiscal_year int;

CREATE INDEX IF NOT EXISTS idx_donations_program_id
    ON public.donations (program_id)
    WHERE program_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_donations_fiscal_year
    ON public.donations (fiscal_year)
    WHERE fiscal_year IS NOT NULL;

-- 2. Kolom pada public.disbursements
ALTER TABLE public.disbursements
    ADD COLUMN IF NOT EXISTS program_id uuid REFERENCES public.program_allocations(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS program_name_snapshot text,
    ADD COLUMN IF NOT EXISTS fiscal_year int;

CREATE INDEX IF NOT EXISTS idx_disbursements_program_id
    ON public.disbursements (program_id)
    WHERE program_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_disbursements_fiscal_year
    ON public.disbursements (fiscal_year)
    WHERE fiscal_year IS NOT NULL;

-- 3. Backfill aman (hanya mengisi kolom yang masih NULL, tidak mengubah nama lama)
UPDATE public.donations
SET program_name_snapshot = COALESCE(NULLIF(trim(program_spesifik), ''), NULLIF(trim(program), '')),
    fiscal_year = EXTRACT(YEAR FROM COALESCE(tanggal_transaksi, created_at, now()))::int
WHERE program_name_snapshot IS NULL OR fiscal_year IS NULL;

UPDATE public.disbursements
SET program_name_snapshot = NULLIF(trim(program), ''),
    fiscal_year = EXTRACT(YEAR FROM COALESCE(tanggal_penyaluran, disbursed_at, created_at, now()))::int
WHERE program_name_snapshot IS NULL OR fiscal_year IS NULL;
