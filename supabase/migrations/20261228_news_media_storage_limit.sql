-- ============================================================================
-- WAHDAH INSPIRASI ZAKAT (WIZ) BANGKA BELITUNG
-- Migration (Optional Hardening): Batasi ukuran file news-media & blokir base64
-- File: 20261228_news_media_storage_limit.sql
-- Date: 2026-12-28
-- ============================================================================
-- Aman dijalankan berulang (idempotent) dan TIDAK menyentuh program_allocations,
-- transaksi keuangan, arsip 2026, kpi_*, site_settings, maupun modul org_*.
-- ============================================================================

-- 1. Turunkan batas upload bucket `news-media` dari 5 MB -> 600 KB (614400 bytes)
--    Klien otomatis mengompres setiap foto ke <= 180 KB JPEG (~5.500 foto / 1 GB).
UPDATE storage.buckets
SET
    file_size_limit = 614400,
    allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp']
WHERE id = 'news-media';

-- 2. Blokir penyimpanan data:image (base64) di kolom cover_image_url agar tabel
--    PostgreSQL tidak membengkak lagi (NOT VALID agar baris lama tidak mengganggu).
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'chk_news_articles_no_base64_cover'
    ) THEN
        ALTER TABLE public.news_articles
            ADD CONSTRAINT chk_news_articles_no_base64_cover
            CHECK (cover_image_url IS NULL OR cover_image_url !~* '^data:image/')
            NOT VALID;
    END IF;
END
$$;
