-- ============================================================================
-- WAHDAH INSPIRASI ZAKAT (WIZ) BANGKA BELITUNG
-- Reset Data Pemasukan & Pengeluaran untuk Pembukaan Tahun Buku 2027
-- ============================================================================
-- PERINGATAN:
-- Pastikan Anda sudah mem-backup data 2026 sebelum menjalankan script ini.
-- Script ini HANYA mengosongkan transaksi keuangan:
--   - public.donations
--   - public.disbursements
--   - public.referral_payouts
--   - array donations / disbursements / referral_payouts & baselines di master_bundle
-- Script ini TIDAK menghapus:
--   - allocation_rules, allocation_rule_items, allocation_audit_logs
--   - programs, news, custom_quotes, photo_bank, referrals, site_settings, site_images
-- ============================================================================

BEGIN;

-- 1. Kosongkan tabel transaksi pemasukan, pengeluaran, dan pencairan fee
TRUNCATE TABLE public.donations;
TRUNCATE TABLE public.disbursements;
TRUNCATE TABLE public.referral_payouts;

-- 2. Reset cache bundle di site_settings agar tidak memunculkan kembali data lama
UPDATE public.site_settings
SET value = jsonb_set(
        jsonb_set(
            jsonb_set(
                jsonb_set(
                    value,
                    '{donations}', '[]'::jsonb, true
                ),
                '{disbursements}', '[]'::jsonb, true
            ),
            '{referral_payouts}', '[]'::jsonb, true
        ),
        '{baselines}', '{"baseMasuk": 0, "baseTersalurkan": 0, "baseDonatur": 0}'::jsonb, true
    ),
    updated_at = timezone('utc'::text, now())
WHERE key = 'master_bundle';

-- 3. Catat aktivitas pembukaan tahun buku 2027
INSERT INTO public.activity_logs (id, action, user_name, details, metadata, created_at)
VALUES (
    'reset-2027-opening-' || extract(epoch from now())::bigint::text,
    'opening_balance_reset',
    'Super Admin',
    'Data pemasukan (donations), pengeluaran (disbursements), dan payout dikosongkan untuk pembukaan tahun buku 2027.',
    '{"fiscal_year": 2027, "cleared_tables": ["donations", "disbursements", "referral_payouts"]}'::jsonb,
    timezone('utc'::text, now())
);

COMMIT;
