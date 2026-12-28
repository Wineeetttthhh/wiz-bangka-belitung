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
const MAX_UPLOAD_BYTES = 600 * 1024; // 600 KB hard ceiling (klien kompres ke <= 180 KB JPEG)
const STORAGE_BUDGET_BYTES = 100 * 1024 * 1024; // Target alokasi aman 100 MB untuk foto berita di dalam kuota 1 GB Supabase
const REQUEST_TIMEOUT_MS = 15000;
const FALLBACK_COVER_URL = 'https://www.wizbangkabelitung.or.id/assets/images/foto-utama-wiz.jpg';
const NEWS_MEDIA_PUBLIC_PREFIX = `${SUPABASE_STORAGE_BASE}/storage/v1/object/public/news-media/`;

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

function buildStorageHeaders(hasCallerJwt, authHeader, extra = {}) {
    const headers = { ...extra };
    if (hasCallerJwt) {
        headers['apikey'] = SUPABASE_ANON_KEY;
        headers['Authorization'] = authHeader;
    } else if (SUPABASE_SERVICE_KEY) {
        headers['apikey'] = SUPABASE_SERVICE_KEY;
        if (!SUPABASE_SERVICE_KEY.startsWith('sb_secret_')) {
            headers['Authorization'] = `Bearer ${SUPABASE_SERVICE_KEY}`;
        }
    } else {
        return null;
    }
    return headers;
}

function extractNewsMediaPath(url) {
    const raw = String(url || '').trim();
    if (!raw || !raw.startsWith(NEWS_MEDIA_PUBLIC_PREFIX)) return null;
    const withoutQuery = raw.slice(NEWS_MEDIA_PUBLIC_PREFIX.length).split('?')[0].split('#')[0];
    let decoded = withoutQuery;
    try { decoded = decodeURIComponent(withoutQuery); } catch (_) {}
    if (!decoded || decoded.includes('..') || decoded.startsWith('/')) return null;
    return decoded;
}

function collectArticleMediaPaths(row) {
    const out = new Set();
    if (!row) return out;
    const coverPath = extractNewsMediaPath(row.cover_image_url);
    if (coverPath) out.add(coverPath);
    if (Array.isArray(row.gallery_urls)) {
        for (const u of row.gallery_urls) {
            const gp = extractNewsMediaPath(u);
            if (gp) out.add(gp);
        }
    }
    return out;
}

async function fetchAllReferencedMediaPaths(headers) {
    try {
        const resp = await fetchWithTimeout(
            `${SUPABASE_REST_URL}/news_articles?select=cover_image_url,gallery_urls&limit=5000`,
            { headers }
        );
        if (!resp.ok) return null; // Fail-safe: null berarti batal hapus agar tidak salah hapus
        const rows = await resp.json();
        if (!Array.isArray(rows)) return null;
        const set = new Set();
        for (const r of rows) {
            for (const p of collectArticleMediaPaths(r)) {
                set.add(p);
            }
        }
        return set;
    } catch (_) {
        return null;
    }
}

async function deleteNewsMediaPaths(paths, storageHeaders) {
    const unique = Array.from(new Set((paths || []).filter(Boolean)));
    if (unique.length === 0 || !storageHeaders) return { deleted: [], failed: [] };
    const deleted = [];
    const failed = [];
    for (const objectPath of unique) {
        try {
            const encodedPath = objectPath.split('/').map(seg => encodeURIComponent(seg)).join('/');
            const delRes = await fetchWithTimeout(
                `${SUPABASE_STORAGE_BASE}/storage/v1/object/news-media/${encodedPath}`,
                { method: 'DELETE', headers: storageHeaders },
                10000
            );
            if (delRes.ok || delRes.status === 404) {
                deleted.push(objectPath);
            } else {
                failed.push(objectPath);
            }
        } catch (_) {
            failed.push(objectPath);
        }
    }
    return { deleted, failed };
}

async function listAllNewsMediaFiles(storageHeaders) {
    const files = [];
    const listPrefix = async (prefix) => {
        const resp = await fetchWithTimeout(
            `${SUPABASE_STORAGE_BASE}/storage/v1/object/list/news-media`,
            {
                method: 'POST',
                headers: { ...storageHeaders, 'Content-Type': 'application/json' },
                body: JSON.stringify({ prefix, limit: 1000, sortBy: { column: 'name', order: 'asc' } })
            },
            15000
        );
        if (!resp.ok) {
            const txt = await resp.text();
            throw new Error(`Gagal membaca daftar file news-media: ${txt || `HTTP ${resp.status}`}`);
        }
        const entries = await resp.json();
        return Array.isArray(entries) ? entries : [];
    };

    const queue = [''];
    const visited = new Set();
    let iterations = 0;
    while (queue.length > 0 && iterations < 60) {
        iterations++;
        const prefix = queue.shift();
        if (visited.has(prefix)) continue;
        visited.add(prefix);

        const entries = await listPrefix(prefix);
        for (const item of entries) {
            if (!item || !item.name || item.name === '.emptyFolderPlaceholder') continue;
            const fullPath = prefix ? `${prefix}/${item.name}` : item.name;
            if (item.id === null || item.id === undefined) {
                queue.push(fullPath);
            } else {
                const sizeBytes = Number((item.metadata && item.metadata.size) || 0);
                files.push({
                    path: fullPath,
                    sizeBytes: Number.isFinite(sizeBytes) ? sizeBytes : 0,
                    updatedAt: item.updated_at || item.created_at || null
                });
            }
        }
    }
    return files;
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
                    error: { message: `Ukuran file (${(buffer.length / 1024).toFixed(0)} KB) melebihi batas maksimal ${Math.round(MAX_UPLOAD_BYTES / 1024)} KB. Kompres gambar terlebih dahulu.` }
                });
            }

            const ext = resolvedMime === 'image/png' ? 'png' : (resolvedMime === 'image/webp' ? 'webp' : 'jpg');
            const safePrefix = slugify(String(fileName || 'cover').replace(/\.[^.]+$/, '')).slice(0, 40) || 'cover';
            const objectPath = `${new Date().toISOString().slice(0, 7)}/${safePrefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.${ext}`;

            const storageHeaders = buildStorageHeaders(hasCallerJwt, authHeader, {
                'Content-Type': resolvedMime,
                'x-upsert': 'false',
                'Cache-Control': '31536000'
            });
            if (!storageHeaders) {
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
                .slice(0, 4);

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
                let previousMediaPaths = new Set();
                if (editId) {
                    const prevRes = await fetchWithTimeout(
                        `${SUPABASE_REST_URL}/news_articles?id=eq.${encodeURIComponent(editId)}&select=cover_image_url,gallery_urls&limit=1`,
                        { headers: writeHeaders }
                    );
                    if (prevRes.ok) {
                        const prevRows = await prevRes.json();
                        if (Array.isArray(prevRows) && prevRows[0]) {
                            previousMediaPaths = collectArticleMediaPaths(prevRows[0]);
                        }
                    }
                }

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

                // Otomatis hapus file lama di `news-media` yang diganti/dilepas saat edit
                let deletedMediaCount = 0;
                const storageHeaders = buildStorageHeaders(hasCallerJwt, authHeader);
                if (editId && previousMediaPaths.size > 0 && storageHeaders) {
                    const newPaths = collectArticleMediaPaths(savedRow || record);
                    const removed = Array.from(previousMediaPaths).filter(mp => !newPaths.has(mp));
                    if (removed.length > 0) {
                        const referenced = await fetchAllReferencedMediaPaths(writeHeaders);
                        if (referenced) {
                            const safeToDelete = removed.filter(mp => !referenced.has(mp));
                            const delInfo = await deleteNewsMediaPaths(safeToDelete, storageHeaders);
                            deletedMediaCount = delInfo.deleted.length;
                        }
                    }
                }

                return res.status(200).json({ data: savedRow, meta: { deleted_media_count: deletedMediaCount }, error: null });
            } catch (err) {
                const isAbort = err && err.name === 'AbortError';
                return res.status(isAbort ? 504 : 500).json({
                    data: null,
                    error: { message: isAbort ? 'Timeout saat menyimpan berita ke Supabase.' : (err?.message || 'Gagal menyimpan berita.') }
                });
            }
        }

        // ── 3. Hapus Berita + Auto-Cleanup File `news-media` ────────────────
        if (action === 'delete') {
            const id = String(payload?.id || '').trim();
            if (!id) {
                return res.status(400).json({ data: null, error: { message: 'ID berita wajib diisi.' } });
            }
            try {
                let oldMediaPaths = new Set();
                const prevRes = await fetchWithTimeout(
                    `${SUPABASE_REST_URL}/news_articles?id=eq.${encodeURIComponent(id)}&select=cover_image_url,gallery_urls&limit=1`,
                    { headers: writeHeaders }
                );
                if (prevRes.ok) {
                    const prevRows = await prevRes.json();
                    if (Array.isArray(prevRows) && prevRows[0]) {
                        oldMediaPaths = collectArticleMediaPaths(prevRows[0]);
                    }
                }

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

                let deletedMediaCount = 0;
                const storageHeaders = buildStorageHeaders(hasCallerJwt, authHeader);
                if (oldMediaPaths.size > 0 && storageHeaders) {
                    const referenced = await fetchAllReferencedMediaPaths(writeHeaders);
                    if (referenced) {
                        const safeToDelete = Array.from(oldMediaPaths).filter(mp => !referenced.has(mp));
                        const delInfo = await deleteNewsMediaPaths(safeToDelete, storageHeaders);
                        deletedMediaCount = delInfo.deleted.length;
                    }
                }

                return res.status(200).json({ data: { deleted: true, id, deleted_media_count: deletedMediaCount }, error: null });
            } catch (err) {
                return res.status(500).json({ data: null, error: { message: err?.message || 'Gagal menghapus berita.' } });
            }
        }

        // ── 4. Hapus 1 File Media Sementara (belum tersimpan di berita) ─────
        if (action === 'delete_media') {
            const storageHeaders = buildStorageHeaders(hasCallerJwt, authHeader);
            if (!storageHeaders) {
                return res.status(401).json({ data: null, error: { message: 'Akses ditolak: konfigurasi server untuk hapus media belum tersedia.' } });
            }
            const targetPath = extractNewsMediaPath(payload?.url || '');
            if (!targetPath) {
                return res.status(200).json({ data: { deleted: false, reason: 'not_news_media' }, error: null });
            }
            const referenced = await fetchAllReferencedMediaPaths(writeHeaders);
            if (!referenced) {
                return res.status(500).json({ data: null, error: { message: 'Gagal memverifikasi referensi berita; penghapusan dibatalkan demi keamanan.' } });
            }
            if (referenced.has(targetPath)) {
                return res.status(200).json({ data: { deleted: false, reason: 'still_referenced' }, error: null });
            }
            const delInfo = await deleteNewsMediaPaths([targetPath], storageHeaders);
            return res.status(200).json({ data: { deleted: delInfo.deleted.length > 0, path: targetPath }, error: null });
        }

        // ── 5. Statistik Penyimpanan Bucket `news-media` ────────────────────
        if (action === 'storage_stats') {
            const storageHeaders = buildStorageHeaders(hasCallerJwt, authHeader);
            if (!storageHeaders) {
                return res.status(401).json({ data: null, error: { message: 'SUPABASE_SERVICE_ROLE_KEY belum dikonfigurasi untuk membaca statistik storage.' } });
            }
            try {
                const [files, referenced] = await Promise.all([
                    listAllNewsMediaFiles(storageHeaders),
                    fetchAllReferencedMediaPaths(writeHeaders)
                ]);
                if (!referenced) {
                    return res.status(500).json({ data: null, error: { message: 'Gagal membaca referensi berita dari news_articles.' } });
                }
                const totalBytes = files.reduce((s, f) => s + f.sizeBytes, 0);
                const orphans = files.filter(f => !referenced.has(f.path));
                const orphanBytes = orphans.reduce((s, f) => s + f.sizeBytes, 0);
                return res.status(200).json({
                    data: {
                        file_count: files.length,
                        total_bytes: totalBytes,
                        active_count: files.length - orphans.length,
                        orphan_count: orphans.length,
                        orphan_bytes: orphanBytes,
                        budget_bytes: STORAGE_BUDGET_BYTES,
                        usage_percent: Number(((totalBytes / STORAGE_BUDGET_BYTES) * 100).toFixed(2))
                    },
                    error: null
                });
            } catch (err) {
                return res.status(500).json({ data: null, error: { message: err?.message || 'Gagal menghitung statistik news-media.' } });
            }
        }

        // ── 6. Bersihkan File Yatim (tidak dipakai berita mana pun) ─────────
        if (action === 'cleanup_orphans') {
            const storageHeaders = buildStorageHeaders(hasCallerJwt, authHeader);
            if (!storageHeaders) {
                return res.status(401).json({ data: null, error: { message: 'SUPABASE_SERVICE_ROLE_KEY belum dikonfigurasi untuk membersihkan storage.' } });
            }
            const graceRaw = Number(payload?.grace_hours);
            const graceHours = Number.isFinite(graceRaw) ? Math.max(0, Math.min(720, graceRaw)) : 24;
            const cutoffMs = Date.now() - graceHours * 3600 * 1000;
            try {
                const [files, referenced] = await Promise.all([
                    listAllNewsMediaFiles(storageHeaders),
                    fetchAllReferencedMediaPaths(writeHeaders)
                ]);
                if (!referenced) {
                    return res.status(500).json({ data: null, error: { message: 'Gagal memverifikasi referensi berita; pembersihan dibatalkan demi keamanan.' } });
                }
                const candidates = files.filter(f => {
                    if (referenced.has(f.path)) return false;
                    if (graceHours <= 0) return true;
                    const ts = f.updatedAt ? Date.parse(f.updatedAt) : 0;
                    return !ts || ts <= cutoffMs;
                });
                const delInfo = await deleteNewsMediaPaths(candidates.map(c => c.path), storageHeaders);
                const deletedSet = new Set(delInfo.deleted);
                const freedBytes = candidates.filter(c => deletedSet.has(c.path)).reduce((s, c) => s + c.sizeBytes, 0);
                return res.status(200).json({
                    data: {
                        deleted_count: delInfo.deleted.length,
                        failed_count: delInfo.failed.length,
                        freed_bytes: freedBytes,
                        grace_hours: graceHours
                    },
                    error: null
                });
            } catch (err) {
                return res.status(500).json({ data: null, error: { message: err?.message || 'Gagal membersihkan file yatim news-media.' } });
            }
        }

        return res.status(400).json({ data: null, error: { message: `Action tidak dikenal: ${action}` } });
    }

    return res.status(405).json({ data: null, error: { message: 'Method not allowed' } });
}
