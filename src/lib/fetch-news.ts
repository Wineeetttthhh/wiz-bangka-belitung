/**
 * fetchNews — Server-side Supabase fetch helper (Single Source of Truth)
 * Primary table: `public.news_articles` (status = 'PUBLISHED' for public)
 * Read-only fallback to legacy `public.news` only when looking up old IDs.
 * Always bypasses cache to ensure fresh data from Supabase.
 */

const SUPABASE_RAW_URL = (process.env.SUPABASE_URL || process.env.PUBLIC_SUPABASE_URL || 'https://dbyqvtfqgutqiuglcsmd.supabase.co').replace(/\/$/, '');
const SUPABASE_URL = SUPABASE_RAW_URL.replace(/\/rest\/v1$/, '');
const SUPABASE_KEY = process.env.SUPABASE_ANON_KEY || process.env.PUBLIC_SUPABASE_ANON_KEY || 'sb_publishable__d2nTNNx6bCo2wyfJNNJ-w_ISKmXmkx';

const BASE_HEADERS = {
    'apikey': SUPABASE_KEY,
    'Authorization': `Bearer ${SUPABASE_KEY}`,
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store, no-cache, must-revalidate',
    'Pragma': 'no-cache'
};

export type NewsBranchCode = 'PKP' | 'SUNGAILIAT' | 'BABEL';

export interface SupabaseNewsArticleRow {
    id: string;
    title: string;
    slug: string;
    excerpt: string | null;
    content: string | null;
    cover_image_url: string | null;
    gallery_urls: string[] | null;
    branch_code: NewsBranchCode | null;
    category: string | null;
    status: string | null;
    author: string | null;
    related_program_slug: string | null;
    event_date: string | null;
    published_at: string | null;
    created_at: string;
    updated_at: string | null;
}

export interface SupabaseNewsRow {
    id: string;
    title: string;
    category: string | null;
    content: string | null;
    image_url: string | null;
    gallery: string[] | null;
    event_date: string | null;
    status: string | null;
    author: string | null;
    created_at: string;
    updated_at: string | null;
}

export interface NewsItem {
    id: string;
    slug: string;
    title: string;
    excerpt: string;
    category: string;
    branchCode: NewsBranchCode;
    branch_code: NewsBranchCode;
    content: string;
    imageUrl: string;
    image_url: string;
    cover_image_url: string;
    gallery: string[];
    gallery_urls: string[];
    relatedProgramSlug: string | null;
    eventDate: string;
    event_date: string;
    publishedAt: string | null;
    published_at: string | null;
    status: string;
    author: string;
    createdAt: string;
    created_at: string;
    updatedAt: string;
    updated_at: string;
}

export function slugifyNews(str: string): string {
    return String(str || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9\s-]/g, '')
        .trim()
        .replace(/[\s_-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 90) || 'berita';
}

function makeExcerpt(content: string, excerpt?: string | null): string {
    const c = String(excerpt || '').trim();
    if (c) return c;
    const stripped = String(content || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
    if (stripped.length <= 160) return stripped;
    return stripped.slice(0, 157).trimEnd() + '...';
}

function mapArticleRow(row: SupabaseNewsArticleRow): NewsItem {
    const gallery = Array.isArray(row.gallery_urls) ? row.gallery_urls.filter((u): u is string => typeof u === 'string' && Boolean(u.trim())) : [];
    const img = (row.cover_image_url || gallery[0] || '/assets/images/foto-utama-wiz.jpg').trim();
    const branch: NewsBranchCode = (row.branch_code === 'PKP' || row.branch_code === 'SUNGAILIAT') ? row.branch_code : 'BABEL';
    const content = row.content || '';
    return {
        id: String(row.id),
        slug: row.slug || slugifyNews(row.title) || String(row.id),
        title: row.title || '',
        excerpt: makeExcerpt(content, row.excerpt),
        category: row.category || 'Kegiatan & Penyaluran',
        branchCode: branch,
        branch_code: branch,
        content,
        imageUrl: img,
        image_url: img,
        cover_image_url: img,
        gallery,
        gallery_urls: gallery,
        relatedProgramSlug: row.related_program_slug || null,
        eventDate: row.event_date || row.published_at || row.created_at,
        event_date: row.event_date || row.published_at || row.created_at,
        publishedAt: row.published_at || row.created_at,
        published_at: row.published_at || row.created_at,
        status: String(row.status || 'PUBLISHED').toUpperCase(),
        author: row.author || 'Admin WIZ Babel',
        createdAt: row.created_at,
        created_at: row.created_at,
        updatedAt: row.updated_at || row.created_at,
        updated_at: row.updated_at || row.created_at,
    };
}

function mapLegacyRow(row: SupabaseNewsRow): NewsItem {
    const gallery = Array.isArray(row.gallery) ? row.gallery.filter(Boolean) : [];
    const img = (row.image_url || gallery[0] || '/assets/images/foto-utama-wiz.jpg').trim();
    const content = row.content || '';
    return {
        id: String(row.id),
        slug: String(row.id),
        title: row.title || '',
        excerpt: makeExcerpt(content),
        category: row.category || 'Kegiatan & Penyaluran',
        branchCode: 'BABEL',
        branch_code: 'BABEL',
        content,
        imageUrl: img,
        image_url: img,
        cover_image_url: img,
        gallery,
        gallery_urls: gallery,
        relatedProgramSlug: null,
        eventDate: row.event_date || row.created_at,
        event_date: row.event_date || row.created_at,
        publishedAt: row.created_at,
        published_at: row.created_at,
        status: String(row.status || 'published').toUpperCase(),
        author: row.author || 'Admin WIZ Babel',
        createdAt: row.created_at,
        created_at: row.created_at,
        updatedAt: row.updated_at || row.created_at,
        updated_at: row.updated_at || row.created_at,
    };
}

export interface FetchNewsFilter {
    includeDrafts?: boolean;
    branchCode?: string | null;
    category?: string | null;
    limit?: number;
}

/**
 * Fetch published news articles directly from Supabase `news_articles` (no cache).
 */
export async function fetchAllNews(
    includeDraftsOrFilter: boolean | FetchNewsFilter = false
): Promise<NewsItem[]> {
    const filter: FetchNewsFilter = typeof includeDraftsOrFilter === 'boolean'
        ? { includeDrafts: includeDraftsOrFilter }
        : (includeDraftsOrFilter || {});

    const params: string[] = ['select=*', 'order=published_at.desc.nullslast,created_at.desc'];
    if (!filter.includeDrafts) params.push('status=eq.PUBLISHED');
    if (filter.branchCode && ['PKP', 'SUNGAILIAT', 'BABEL'].includes(filter.branchCode.toUpperCase())) {
        params.push(`branch_code=eq.${encodeURIComponent(filter.branchCode.toUpperCase())}`);
    }
    if (filter.category && filter.category !== 'Semua') {
        params.push(`category=eq.${encodeURIComponent(filter.category)}`);
    }
    if (filter.limit && filter.limit > 0) {
        params.push(`limit=${Math.floor(filter.limit)}`);
    }

    try {
        const res = await fetch(`${SUPABASE_URL}/rest/v1/news_articles?${params.join('&')}`, {
            method: 'GET',
            headers: BASE_HEADERS,
            cache: 'no-store'
        });
        if (!res.ok) {
            console.error('[fetch-news] news_articles query failed:', res.status);
            return [];
        }
        const rows: SupabaseNewsArticleRow[] = await res.json();
        return Array.isArray(rows) ? rows.map(mapArticleRow) : [];
    } catch (err) {
        console.error('[fetch-news] news_articles fetch exception:', err);
        return [];
    }
}

/**
 * Fetch a single news article by slug (primary), then UUID id, then legacy `news` table (read-only).
 */
export async function fetchNewsBySlugOrId(slugOrId: string): Promise<{ item: NewsItem | null; matchedByLegacyId: boolean }> {
    const clean = String(slugOrId || '').trim();
    if (!clean) return { item: null, matchedByLegacyId: false };
    const encoded = encodeURIComponent(clean);

    // 1. Primary lookup by slug in news_articles
    try {
        const res = await fetch(`${SUPABASE_URL}/rest/v1/news_articles?slug=eq.${encoded}&status=eq.PUBLISHED&select=*&limit=1`, {
            method: 'GET',
            headers: BASE_HEADERS,
            cache: 'no-store'
        });
        if (res.ok) {
            const rows: SupabaseNewsArticleRow[] = await res.json();
            if (Array.isArray(rows) && rows.length > 0) {
                return { item: mapArticleRow(rows[0]), matchedByLegacyId: false };
            }
        }
    } catch (_) {}

    // 2. Fallback lookup by UUID id in news_articles (for old links)
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(clean)) {
        try {
            const res = await fetch(`${SUPABASE_URL}/rest/v1/news_articles?id=eq.${encoded}&status=eq.PUBLISHED&select=*&limit=1`, {
                method: 'GET',
                headers: BASE_HEADERS,
                cache: 'no-store'
            });
            if (res.ok) {
                const rows: SupabaseNewsArticleRow[] = await res.json();
                if (Array.isArray(rows) && rows.length > 0) {
                    return { item: mapArticleRow(rows[0]), matchedByLegacyId: true };
                }
            }
        } catch (_) {}
    }

    // 3. Read-only fallback to legacy `public.news` table
    try {
        const fbRes = await fetch(`${SUPABASE_URL}/rest/v1/news?id=eq.${encoded}&select=*&limit=1`, {
            method: 'GET',
            headers: BASE_HEADERS,
            cache: 'no-store'
        });
        if (fbRes.ok) {
            const fbRows: SupabaseNewsRow[] = await fbRes.json();
            if (Array.isArray(fbRows) && fbRows.length > 0) {
                return { item: mapLegacyRow(fbRows[0]), matchedByLegacyId: false };
            }
        }
    } catch (_) {}

    return { item: null, matchedByLegacyId: false };
}

export async function fetchNewsById(idOrSlug: string): Promise<NewsItem | null> {
    const { item } = await fetchNewsBySlugOrId(idOrSlug);
    return item;
}
