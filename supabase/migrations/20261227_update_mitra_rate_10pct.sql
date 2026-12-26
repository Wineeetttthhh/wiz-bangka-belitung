-- ============================================================================
-- WAHDAH INSPIRASI ZAKAT (WIZ) BANGKA BELITUNG
-- Migration: Penyesuaian Hak Fix Mitra menjadi 10% (2027+)
-- Alokasi Operasional 20% = 10% Hak Fix Mitra + 10% Pool Pengurus Aktif (KPI)
-- ============================================================================

ALTER TABLE public.referrals
    ALTER COLUMN default_rate SET DEFAULT 10;

UPDATE public.referrals
SET default_rate = 10,
    updated_at = timezone('utc'::text, now())
WHERE default_rate = 6;
