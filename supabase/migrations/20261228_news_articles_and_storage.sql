-- ============================================================================
-- WAHDAH INSPIRASI ZAKAT (WIZ) BANGKA BELITUNG
-- Migration: Modul Berita & Kegiatan (news_articles + Supabase Storage news-media)
-- File: 20261228_news_articles_and_storage.sql
-- Date: 2026-12-28
-- ============================================================================
-- Pengaman Sistem Lama:
-- - TIDAK mengubah tabel `program_allocations`, `allocation_rules`, `donations`,
--   `disbursements`, `public_impact_summary`, `kpi_*`, modul privat `org_*`,
--   maupun tabel historis `public.news`.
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

-- ── 1. Bucket Supabase Storage: news-media (public read, admin write/delete) ─
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
    'news-media',
    'news-media',
    true,
    5242880, -- 5 MB max per file
    ARRAY['image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE SET
    public = true,
    file_size_limit = 5242880,
    allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp'];

-- Policies on storage.objects for bucket 'news-media'
DROP POLICY IF EXISTS "news_media_public_read" ON storage.objects;
CREATE POLICY "news_media_public_read"
    ON storage.objects FOR SELECT
    USING (bucket_id = 'news-media');

DROP POLICY IF EXISTS "news_media_admin_insert" ON storage.objects;
CREATE POLICY "news_media_admin_insert"
    ON storage.objects FOR INSERT
    WITH CHECK (bucket_id = 'news-media' AND public.is_allocation_admin());

DROP POLICY IF EXISTS "news_media_admin_update" ON storage.objects;
CREATE POLICY "news_media_admin_update"
    ON storage.objects FOR UPDATE
    USING (bucket_id = 'news-media' AND public.is_allocation_admin())
    WITH CHECK (bucket_id = 'news-media' AND public.is_allocation_admin());

DROP POLICY IF EXISTS "news_media_admin_delete" ON storage.objects;
CREATE POLICY "news_media_admin_delete"
    ON storage.objects FOR DELETE
    USING (bucket_id = 'news-media' AND public.is_allocation_admin());

-- ── 2. Tabel public.news_articles ────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.news_articles (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    title text NOT NULL CHECK (char_length(trim(title)) > 0),
    slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'),
    excerpt text,
    content text NOT NULL CHECK (char_length(trim(content)) > 0),
    cover_image_url text,
    gallery_urls jsonb NOT NULL DEFAULT '[]'::jsonb,
    branch_code text NOT NULL DEFAULT 'BABEL' CHECK (branch_code IN ('PKP', 'SUNGAILIAT', 'BABEL')),
    category text NOT NULL DEFAULT 'Kegiatan & Penyaluran',
    status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'PUBLISHED')),
    author text NOT NULL DEFAULT 'Admin WIZ Babel',
    related_program_slug text,
    event_date date NOT NULL DEFAULT CURRENT_DATE,
    published_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT timezone('utc'::text, now()),
    updated_at timestamptz NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE INDEX IF NOT EXISTS idx_news_articles_public_list
    ON public.news_articles (status, published_at DESC NULLS LAST, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_news_articles_branch_cat
    ON public.news_articles (branch_code, category, status);

CREATE INDEX IF NOT EXISTS idx_news_articles_slug
    ON public.news_articles (slug);

-- Trigger updated_at & auto published_at saat PUBLISHED
CREATE OR REPLACE FUNCTION public.set_news_articles_timestamps()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    NEW.updated_at := timezone('utc'::text, now());
    IF NEW.status = 'PUBLISHED' AND NEW.published_at IS NULL THEN
        NEW.published_at := timezone('utc'::text, now());
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_news_articles_timestamps ON public.news_articles;
CREATE TRIGGER trg_news_articles_timestamps
    BEFORE INSERT OR UPDATE ON public.news_articles
    FOR EACH ROW
    EXECUTE FUNCTION public.set_news_articles_timestamps();

-- ── 3. Row Level Security (RLS) & Grants ─────────────────────────────────────
ALTER TABLE public.news_articles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "news_articles_public_read_published" ON public.news_articles;
CREATE POLICY "news_articles_public_read_published"
    ON public.news_articles FOR SELECT
    USING (status = 'PUBLISHED' OR public.is_allocation_admin());

DROP POLICY IF EXISTS "news_articles_admin_insert" ON public.news_articles;
CREATE POLICY "news_articles_admin_insert"
    ON public.news_articles FOR INSERT
    WITH CHECK (public.is_allocation_admin());

DROP POLICY IF EXISTS "news_articles_admin_update" ON public.news_articles;
CREATE POLICY "news_articles_admin_update"
    ON public.news_articles FOR UPDATE
    USING (public.is_allocation_admin())
    WITH CHECK (public.is_allocation_admin());

DROP POLICY IF EXISTS "news_articles_admin_delete" ON public.news_articles;
CREATE POLICY "news_articles_admin_delete"
    ON public.news_articles FOR DELETE
    USING (public.is_allocation_admin());

GRANT SELECT ON public.news_articles TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.news_articles TO authenticated, service_role;
