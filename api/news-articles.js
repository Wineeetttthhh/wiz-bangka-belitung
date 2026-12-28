/**
 * ============================================================================
 * WAHDAH INSPIRASI ZAKAT (WIZ) BANGKA BELITUNG
 * Vercel Serverless API: /api/news-articles
 * - Upload foto terpisah ke Supabase Storage bucket `news-media` (anti-freeze)
 * - CRUD berita `public.news_articles` dengan slug unik otomatis & validasi
 * - Header compatible untuk key Supabase lama (JWT) & baru (sb_secret_*)
 * ============================================================================
 */

const SUPABASE_RAW_URL = (process.env.SUPABASE_URL || process.env.PUBLIC_SUPABASE_URL || 'https://dbyqvtfqgutqiuglcsmd.supabase.co').replace(/\/$/, '');
const SUPABASE_REST_URL = SUPABASE_RAW_URL.endsWith('/rest/v1') ? SUPABASE_RAW_URL : `${SUPABASE_RAW_URL}/rest/v1`;
const SUPABASE_STORAGE_BASE = SUPABASE_RAW_URL.replace(/\/rest\/v1$/, '');
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY || process.env.PUBLIC_SUPABASE_ANON_KEY || process.env.SUPABASE_KEY || 'sb_publishable__d2nTNNx6bCo2wyfJNNJ-w_ISKmXmkx';
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';

const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB
const REQUEST_TIMEOUT_MS = 15000;
const FALLBACK_COVER_URL = 'https://www.wizbangkabelitung.or.id/assets/images/foto-utama-wiz.jpg';

function buildHeaders(useServiceRole, authHeader, extra = {}) {
    const headers = {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        'Cache-Control': 'no-cache, no-store, must-revalidate',
        ...extra
    };
    if (useServiceRole && SUPABASE_SERVICE_KEY) {
        headers['apikey'] = SUPABASE_SERVICE_KEY;
        if (!SUPABASE_SERVICE_KEY.startsWith('sb_secret_')) {
            headers['Authorization'] = `Bearer ${SUPABASE_SERVICE_KEY}`;
        }
    } else {
        headers['apikey'] = SUPABASE_ANON_KEY;
        headers['Authorization'] = authHeader || `Bearer ${SUPABASE_ANON_KEY}`;
    }
    return headers;
}

function slugify(str) {
    return String(str || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9\s-]/g, '')
        .trim()
        .replace(/[\s_-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 90) || `berita-${Date.now()}`;
}

function makeExcerpt(content, customExcerpt) {
    const clean = String(customExcerpt || '').trim();
    if (clean) return clean.slice(0, 260);
    const stripped = String(content || '')
        .replace(/<[^>]*>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    if (stripped.length <= 160) return stripped;
    return stripped.slice(0, 157).trimEnd() + '...';
}

async function fetchWithTimeout(url, options = {}, timeoutMs = REQUEST_TIMEOUT_MS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        return await fetch(url, { ...options, signal: controller.signal });
    } finally {
        clearTimeout(timer);
    }
}

async function resolveUniqueSlug(baseSlug, excludeId, headers) {
    const res = await fetchWithTimeout(
        `${SUPABASE_REST_URL}/news_articles?select=id,slug&slug=like.${encodeURIComponent(baseSlug)}*`,
        { headers }
    );
    if (!res.ok) return baseSlug;
    const rows = await res.json();
    if (!Array.isArray(rows) || rows.length === 0) return baseSlug;
    const taken = new Set(
        rows
            .filter(r => !excludeId || String(r.id) !== String(excludeId))
            .map(r => String(r.slug))
    );
    if (!taken.has(baseSlug)) return baseSlug;
    let i = 2;
    while (taken.has(`${baseSlug}-${i}`) && i < 200) i++;
    return `${baseSlug}-${i}`;
}

export default async function handler(req, res) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');

    if (req.method === 'OPTIONS') return res.status(200).end();

    const authHeader = req.headers['authorization'] || '';
    const hasCallerJwt = /^Bearer\s+eyJ/i.test(authHeader);

    if (req.method === 'GET') {
        const statusParam = String(req.query?.status || 'PUBLISHED').toUpperCase();
        const branchParam = String(req.query?.branch_code || '').toUpperCase();
        const categoryParam = String(req.query?.category || '').trim();
        const slugParam = String(req.query?.slug || '').trim();

        const useService = statusParam === 'ALL' && !hasCallerJwt && Boolean(SUPABASE_SERVICE_KEY);
        const headers = buildHeaders(useService, authHeader);

        const filters = [];
        if (slugParam) {
            filters.push(`slug=eq.${encodeURIComponent(slugParam)}`);
        }
        if (statusParam === 'PUBLISHED' || statusParam === 'DRAFT') {
            filters.push(`status=eq.${statusParam}`);
        }
        if (branchParam === 'PKP' || branchParam === 'SUNGAILIAT' || branchParam === 'BABEL') {
            filters.push(`branch_code=eq.${branchParam}`);
        }
        if (categoryParam && categoryParam !== 'Semua') {
            filters.push(`category=eq.${encodeURIComponent(categoryParam)}`);
        }

        const qs = filters.length ? `&${filters.join('&')}` : '';
        try {
            const resp = await fetchWithTimeout(
                `${SUPABASE_REST_URL}/news_articles?select=*${qs}&order=published_at.desc.nullslast,created_at.desc&limit=100`,
                { headers }
            );
            const text = await resp.text();
            let parsed = null;
            try { parsed = text ? JSON.parse(text) : null; } catch (_) {}
            if (!resp.ok) {
                const msg = (parsed && (parsed.message || parsed.error)) ? (parsed.message || parsed.error) : (text || `HTTP ${resp.status}`);
                return res.status(resp.status).json({ data: null, error: { status: resp.status, message: msg } });
            }
            return res.status(200).json({ data: parsed || [], error: null });
        } catch (err) {
            const isAbort = err && err.name === 'AbortError';
            return res.status(isAbort ? 504 : 500).json({
                data: null,
                error: { message: isAbort ? 'Timeout membaca data berita dari Supabase.' : (err?.message || 'Gagal membaca berita.') }
            });
        }
    }

    if (req.method === 'POST') {
        let body = req.body;
        if (typeof body === 'string') {
            try { body = JSON.parse(body); } catch (_) { body = {}; }
        }
        const { action, payload } = body || {};
        if (!action) {
            return res.status(400).json({ data: null, error: { message: 'Parameter action wajib diisi.' } });
        }

        const writeHeaders = hasCallerJwt
            ? buildHeaders(false, authHeader)
            : buildHeaders(Boolean(SUPABASE_SERVICE_KEY), authHeader);

        // ── 1. Upload Foto Terpisah ke Supabase Storage bucket `news-media` ──
        if (action === 'upload_media') {
            const { imageData, fileName, mimeType } = payload || {};
            if (!imageData || typeof imageData !== 'string') {
                return res.status(400).json({ data: null, error: { message: 'Data gambar tidak valid.' } });
            }

            let resolvedMime = String(mimeType || '').toLowerCase();
            let base64Body = imageData;
            const match = imageData.match(/^data:([a-zA-Z0-9]+\/[a-zA-Z0-9-.+]+);base64,(.+)$/);
            if (match) {
                resolvedMime = match[1].toLowerCase();
                base64Body = match[2];
            }

            if (!ALLOWED_MIME.has(resolvedMime)) {
                return res.status(400).json({
                    data: null,
                    error: { message: `Format gambar tidak didukung (${resolvedMime || 'unknown'}). Gunakan JPG, PNG, atau WebP.` }
                });
            }

            const buffer = Buffer.from(base64Body, 'base64');
            if (!buffer || buffer.length === 0) {
                return res.status(400).json({ data: null, error: { message: 'Buffer gambar kosong.' } });
            }
            if (buffer.length > MAX_UPLOAD_BYTES) {
                return res.status(413).json({
                    data: null,
                    error: { message: `Ukuran file (${(buffer.length / 1024 / 1024).toFixed(2)} MB) melebihi batas maksimal 5 MB.` }
                });
            }

            const ext = resolvedMime === 'image/png' ? 'png' : (resolvedMime === 'image/webp' ? 'webp' : 'jpg');
            const safePrefix = slugify(String(fileName || 'cover').replace(/\.[^.]+$/, '')).slice(0, 40) || 'cover';
            const objectPath = `${new Date().toISOString().slice(0, 7)}/${safePrefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.${ext}`;

            const storageHeaders = {
                'Content-Type': resolvedMime,
                'x-upsert': 'false',
                'Cache-Control': '31536000'
            };
            if (hasCallerJwt) {
                storageHeaders['apikey'] = SUPABASE_ANON_KEY;
                storageHeaders['Authorization'] = authHeader;
            } else if (SUPABASE_SERVICE_KEY) {
                storageHeaders['apikey'] = SUPABASE_SERVICE_KEY;
                if (!SUPABASE_SERVICE_KEY.startsWith('sb_secret_')) {
                    storageHeaders['Authorization'] = `Bearer ${SUPABASE_SERVICE_KEY}`;
                }
            } else {
                return res.status(500).json({
                    data: null,
                    error: { message: 'SUPABASE_SERVICE_ROLE_KEY belum dikonfigurasi di server Vercel untuk upload ke bucket news-media.' }
                });
            }

            try {
                const upRes = await fetchWithTimeout(
                    `${SUPABASE_STORAGE_BASE}/storage/v1/object/news-media/${objectPath}`,
                    {
                        method: 'POST',
                        headers: storageHeaders,
                        body: buffer
                    },
                    20000
                );
                const upText = await upRes.text();
                if (!upRes.ok) {
                    return res.status(upRes.status).json({
                        data: null,
                        error: { status: upRes.status, message: `Gagal upload ke bucket news-media: ${upText || `HTTP ${upRes.status}`}` }
                    });
                }
                const publicUrl = `${SUPABASE_STORAGE_BASE}/storage/v1/object/public/news-media/${objectPath}`;
                return res.status(200).json({
                    data: { url: publicUrl, path: objectPath, size_bytes: buffer.length, mime_type: resolvedMime },
                    error: null
                });
            } catch (err) {
                const isAbort = err && err.name === 'AbortError';
                return res.status(isAbort ? 504 : 500).json({
                    data: null,
                    error: { message: isAbort ? 'Upload timeout (>20 detik). Coba kompres ulang atau cek koneksi.' : (err?.message || 'Gagal upload gambar.') }
                });
            }
        }

        // ── 2. Simpan / Update Berita (news_articles) ────────────────────────
        if (action === 'save') {
            const p = payload || {};
            const title = String(p.title || '').trim();
            const content = String(p.content || '').trim();
            const status = String(p.status || 'DRAFT').toUpperCase() === 'PUBLISHED' ? 'PUBLISHED' : 'DRAFT';
            const branchCode = ['PKP', 'SUNGAILIAT', 'BABEL'].includes(String(p.branch_code || '').toUpperCase())
                ? String(p.branch_code).toUpperCase()
                : 'BABEL';

            if (!title) {
                return res.status(400).json({ data: null, error: { message: 'Judul berita wajib diisi.' } });
            }
            if (!content) {
                return res.status(400).json({ data: null, error: { message: 'Isi berita wajib diisi.' } });
            }

            let coverUrl = String(p.cover_image_url || '').trim();
            if (coverUrl.startsWith('data:image')) {
                return res.status(400).json({
                    data: null,
                    error: { message: 'Foto cover masih berupa file lokal (base64). Klik tombol "Upload Foto" terlebih dahulu sebelum menyimpan berita.' }
                });
            }
            if (status === 'PUBLISHED' && !coverUrl) {
                coverUrl = FALLBACK_COVER_URL;
            }

            const rawGallery = Array.isArray(p.gallery_urls) ? p.gallery_urls : [];
            const galleryUrls = rawGallery
                .map(u => String(u || '').trim())
                .filter(u => u && !u.startsWith('data:image'))
                .slice(0, 6);

            const editId = p.id ? String(p.id).trim() : null;
            const requestedSlug = slugify(p.slug || title);
            const finalSlug = await resolveUniqueSlug(requestedSlug, editId, writeHeaders);
            const excerpt = makeExcerpt(content, p.excerpt);
            const nowIso = new Date().toISOString();

            const record = {
                title,
                slug: finalSlug,
                excerpt,
                content,
                cover_image_url: coverUrl || null,
                gallery_urls: galleryUrls,
                branch_code: branchCode,
                category: String(p.category || 'Kegiatan & Penyaluran').trim() || 'Kegiatan & Penyaluran',
                status,
                author: String(p.author || 'Admin WIZ Babel').trim() || 'Admin WIZ Babel',
                related_program_slug: p.related_program_slug ? String(p.related_program_slug).trim() : null,
                event_date: p.event_date ? String(p.event_date).slice(0, 10) : nowIso.slice(0, 10),
                updated_at: nowIso
            };
            if (status === 'PUBLISHED') {
                record.published_at = p.published_at || nowIso;
            }

            try {
                let saveRes;
                if (editId) {
                    saveRes = await fetchWithTimeout(
                        `${SUPABASE_REST_URL}/news_articles?id=eq.${encodeURIComponent(editId)}`,
                        {
                            method: 'PATCH',
                            headers: { ...writeHeaders, 'Prefer': 'return=representation' },
                            body: JSON.stringify(record)
                        }
                    );
                } else {
                    saveRes = await fetchWithTimeout(
                        `${SUPABASE_REST_URL}/news_articles`,
                        {
                            method: 'POST',
                            headers: { ...writeHeaders, 'Prefer': 'return=representation' },
                            body: JSON.stringify(record)
                        }
                    );
                }

                const saveText = await saveRes.text();
                let parsed = null;
                try { parsed = saveText ? JSON.parse(saveText) : null; } catch (_) {}
                if (!saveRes.ok) {
                    const msg = (parsed && (parsed.message || parsed.error)) ? (parsed.message || parsed.error) : (saveText || `HTTP ${saveRes.status}`);
                    return res.status(saveRes.status).json({ data: null, error: { status: saveRes.status, message: msg } });
                }
                const savedRow = Array.isArray(parsed) ? parsed[0] : parsed;
                return res.status(200).json({ data: savedRow, error: null });
            } catch (err) {
                const isAbort = err && err.name === 'AbortError';
                return res.status(isAbort ? 504 : 500).json({
                    data: null,
                    error: { message: isAbort ? 'Timeout saat menyimpan berita ke Supabase.' : (err?.message || 'Gagal menyimpan berita.') }
                });
            }
        }

        // ── 3. Hapus Berita (news_articles) ──────────────────────────────────
        if (action === 'delete') {
            const id = String(payload?.id || '').trim();
            if (!id) {
                return res.status(400).json({ data: null, error: { message: 'ID berita wajib diisi.' } });
            }
            try {
                const delRes = await fetchWithTimeout(
                    `${SUPABASE_REST_URL}/news_articles?id=eq.${encodeURIComponent(id)}`,
                    { method: 'DELETE', headers: writeHeaders }
                );
                if (!delRes.ok) {
                    const errText = await delRes.text();
                    return res.status(delRes.status).json({
                        data: null,
                        error: { status: delRes.status, message: `Gagal menghapus berita: ${errText || `HTTP ${delRes.status}`}` }
                    });
                }
                return res.status(200).json({ data: { deleted: true, id }, error: null });
            } catch (err) {
                return res.status(500).json({ data: null, error: { message: err?.message || 'Gagal menghapus berita.' } });
            }
        }

        return res.status(400).json({ data: null, error: { message: `Action tidak dikenal: ${action}` } });
    }

    return res.status(405).json({ data: null, error: { message: 'Method not allowed' } });
}
