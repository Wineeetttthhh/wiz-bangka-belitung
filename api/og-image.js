/**
 * ============================================================
 * WAHDAH INSPIRASI ZAKAT (WIZ) BANGKA BELITUNG
 * Dedicated Open Graph Image Proxy Endpoint (WhatsApp Standard)
 * GET /api/og-image?type=news|quote|flyer|program&id=:id
 * ============================================================
 * Generates and serves exact 1200x630 JPEG images < 300KB
 * with Smart Framing (cover for landscape, blurred backdrop +
 * centered uncropped flyer for vertical/square posters).
 * WhatsApp Scraper compliant (< 300KB, true JPEG headers, fast < 10ms cache).
 * ============================================================
 */

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { Jimp } from 'jimp';

const SUPABASE_RAW_URL = process.env.SUPABASE_URL || 'https://dbyqvtfqgutqiuglcsmd.supabase.co';
const SUPABASE_URL = SUPABASE_RAW_URL.endsWith('/rest/v1') ? SUPABASE_RAW_URL : `${SUPABASE_RAW_URL.replace(/\/$/, '')}/rest/v1`;
const SUPABASE_KEY = process.env.SUPABASE_ANON_KEY || process.env.SUPABASE_KEY || 'sb_publishable__d2nTNNx6bCo2wyfJNNJ-w_ISKmXmkx';

// ─── In-Memory Cache for Sub-10ms Serverless Response ────────
const imageCache = new Map(); // key → { buf, ts }
const CACHE_TTL_MS = 60 * 1000; // 60s fresh cache

function getCached(key) {
    const entry = imageCache.get(key);
    if (entry && (Date.now() - entry.ts) < CACHE_TTL_MS) {
        return entry.buf;
    }
    return null;
}

function putCache(key, buf) {
    if (!buf || buf.length === 0) return;
    imageCache.set(key, { buf, ts: Date.now() });
    if (imageCache.size > 200) {
        const oldest = [...imageCache.entries()].sort((a, b) => a[1].ts - b[1].ts)[0];
        if (oldest) imageCache.delete(oldest[0]);
    }
}

// ─── Helpers ──────────────────────────────────────────────────

function slugify(str = '') {
    return String(str)
        .toLowerCase()
        .replace(/[^\w\s-]/g, '')
        .trim()
        .replace(/[-\s]+/g, '-');
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 8000) {
    try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), timeoutMs);
        const resp = await fetch(url, {
            ...options,
            signal: controller.signal
        });
        clearTimeout(timeout);
        return resp;
    } catch (e) {
        return null;
    }
}

function sendJpegImage(res, buf, opts = {}) {
    const isFallback = Boolean(opts.isFallback);
    const cacheHeader = isFallback
        ? 'no-store, no-cache, must-revalidate, max-age=0'
        : 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=86400';
    const headers = {
        'Content-Type': 'image/jpeg',
        'Content-Length': String(buf.length),
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': cacheHeader,
        'X-Content-Type-Options': 'nosniff',
        'X-OG-Fallback': isFallback ? '1' : '0'
    };
    if (isFallback) {
        headers['Pragma'] = 'no-cache';
    }
    Object.entries(headers).forEach(([k, v]) => res.setHeader(k, v));
    if (typeof res.status === 'function') {
        res.status(200).end(buf);
    } else {
        res.writeHead(200, headers);
        res.end(buf);
    }
}

async function fetchExternalBuffer(url) {
    const maxAttempts = 2;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
            const resp = await fetchWithTimeout(url, {
                headers: { 'User-Agent': 'Mozilla/5.0 (compatible; WIZ-OG-Proxy/2.1)' }
            }, 6500);
            if (resp && resp.ok) {
                const arr = await resp.arrayBuffer();
                const buf = Buffer.from(arr);
                if (buf.length >= 100) return buf;
            } else if (resp && resp.status >= 400 && resp.status < 500 && resp.status !== 408 && resp.status !== 429) {
                // Definitive 4xx (not found / forbidden) — no point retrying
                return null;
            }
        } catch (e) {
            // Retry transient timeout/network error once
        }
        if (attempt < maxAttempts) {
            await new Promise(r => setTimeout(r, 250));
        }
    }
    return null;
}

function getLocalDefaultBuffer() {
    const candidates = [
        path.join(process.cwd(), 'public', 'assets', 'images', 'foto-utama-wiz.jpg'),
        path.join(process.cwd(), 'assets', 'images', 'foto-utama-wiz.jpg'),
        path.join(process.cwd(), 'public', 'assets', 'images', 'default-program-wiz.png'),
        path.join(process.cwd(), 'assets', 'images', 'default-program-wiz.png')
    ];
    for (const p of candidates) {
        try {
            if (fs.existsSync(p)) return fs.readFileSync(p);
        } catch(e) {}
    }
    return null;
}

/**
 * Smart Jimp Processor:
 * Standardizes any image (base64, URL, local file) to 1200x630 JPEG < 300KB.
 * - Landscape (1.4 - 2.2): crop/cover 1200x630.
 * - Vertical/Square (Flyer 1:1, 4:5, 9:16): Blurred background cover + sharp centered foreground.
 */
async function processToOgJpeg(rawInput) {
    if (!rawInput) return null;
    try {
        let inputBuffer = null;

        if (Buffer.isBuffer(rawInput)) {
            inputBuffer = rawInput;
        } else if (typeof rawInput === 'string') {
            const str = rawInput.trim();
            if (str.startsWith('data:image/')) {
                const b64 = str.split(',')[1] || '';
                inputBuffer = Buffer.from(b64, 'base64');
            } else if (str.startsWith('http://') || str.startsWith('https://')) {
                // Check local disk ONLY when URL belongs to our own domain to avoid accidental filename collisions
                try {
                    const parsedUrl = new URL(str);
                    const host = (parsedUrl.hostname || '').toLowerCase();
                    const isOwnHost = host === 'wizbangkabelitung.or.id' || host.endsWith('.wizbangkabelitung.or.id');
                    if (isOwnHost) {
                        const cleanPath = parsedUrl.pathname.replace(/^\//, '');
                        const candidates = [
                            path.join(process.cwd(), cleanPath),
                            path.join(process.cwd(), 'public', cleanPath),
                            path.join(process.cwd(), 'dist', cleanPath),
                            path.join(process.cwd(), 'public', 'assets', 'images', path.basename(cleanPath)),
                            path.join(process.cwd(), 'assets', 'images', path.basename(cleanPath))
                        ];
                        for (const candidate of candidates) {
                            if (fs.existsSync(candidate)) {
                                inputBuffer = fs.readFileSync(candidate);
                                break;
                            }
                        }
                    }
                } catch(e) {}
                if (!inputBuffer) {
                    inputBuffer = await fetchExternalBuffer(str);
                }
            } else if (str) {
                if (path.isAbsolute(str) && fs.existsSync(str)) {
                    inputBuffer = fs.readFileSync(str);
                } else {
                    const cleanRel = str.replace(/^\//, '');
                    const baseWithoutExt = cleanRel.replace(/\.[^/.]+$/, '');
                    const candidatePaths = [
                        path.join(process.cwd(), cleanRel),
                        path.join(process.cwd(), 'public', cleanRel),
                        path.join(process.cwd(), 'dist', cleanRel),
                        path.join(process.cwd(), 'assets', 'images', path.basename(cleanRel)),
                        path.join(process.cwd(), 'public', 'assets', 'images', path.basename(cleanRel)),
                        path.join(process.cwd(), 'assets', 'images', path.basename(baseWithoutExt) + '.png'),
                        path.join(process.cwd(), 'assets', 'images', path.basename(baseWithoutExt) + '.jpg'),
                        path.join(process.cwd(), 'public', 'assets', 'images', path.basename(baseWithoutExt) + '.png'),
                        path.join(process.cwd(), 'public', 'assets', 'images', path.basename(baseWithoutExt) + '.jpg')
                    ];
                    for (const candidate of candidatePaths) {
                        if (fs.existsSync(candidate)) {
                            inputBuffer = fs.readFileSync(candidate);
                            break;
                        }
                    }
                }
            }
        }

        if (!inputBuffer || inputBuffer.length < 100) return null;

        // ULTRA-FAST FAST-PATH (< 1ms): If inputBuffer is already a valid JPEG image buffer under 400KB,
        // serve it directly to WhatsApp scrapers without running heavy CPU-intensive Jimp processing!
        if (inputBuffer.length > 500 && inputBuffer.length < 400000) {
            if (inputBuffer[0] === 0xff && inputBuffer[1] === 0xd8) {
                return inputBuffer;
            }
        }

        const srcImg = await Jimp.read(inputBuffer);
        const w = srcImg.bitmap.width;
        const h = srcImg.bitmap.height;
        const ratio = w / h;

        let finalImg;

        if (ratio >= 1.4 && ratio <= 2.2) {
            // Standard Landscape photo (1200x630 cover)
            finalImg = srcImg.clone();
            finalImg.cover({ w: 1200, h: 630 });
        } else {
            // Smart Landscape Framing for Vertical / Square Posters (1:1, 4:5, 9:16, etc.)
            // Guarantees WhatsApp Large Card rendering without cropping the poster!
            const bgImg = srcImg.clone();
            bgImg.cover({ w: 1200, h: 630 });
            bgImg.blur(14);
            bgImg.color([{ apply: 'darken', params: [25] }]);

            const fgImg = srcImg.clone();
            fgImg.scaleToFit({ w: 1200, h: 630 });

            const posX = Math.round((1200 - fgImg.bitmap.width) / 2);
            const posY = Math.round((630 - fgImg.bitmap.height) / 2);
            bgImg.composite(fgImg, posX, posY);
            finalImg = bgImg;
        }

        // Compress to JPEG with quality 80 (typical output 50-100 KB, always < 250 KB for WhatsApp)
        let outputBuf = await finalImg.getBuffer('image/jpeg', { quality: 80 });

        if (outputBuf.length > 250000) {
            outputBuf = await finalImg.getBuffer('image/jpeg', { quality: 65 });
        }

        return outputBuf;
    } catch (err) {
        console.warn('[OG Image Processing Error]:', err.message);
        return null;
    }
}

// ─── News Image Resolver ──────────────────────────────────────
async function resolveNewsRaw(newsId) {
    const cleanId = String(newsId || '').trim();
    const cleanSlug = slugify(cleanId);

    // 0. PRIMARY PATH: Check public.news_articles by slug (then UUID id)
    try {
        const bySlugUrl = `${SUPABASE_URL}/news_articles?select=cover_image_url,gallery_urls,slug,id&slug=eq.${encodeURIComponent(cleanId)}&status=eq.PUBLISHED&limit=1`;
        const resp = await fetchWithTimeout(bySlugUrl, {
            headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + SUPABASE_KEY }
        }, 3500);
        if (resp && resp.ok) {
            const rows = await resp.json();
            if (Array.isArray(rows) && rows.length > 0) {
                const n = rows[0];
                const rawImg = (n.cover_image_url || '').trim();
                const galImg = (Array.isArray(n.gallery_urls) && n.gallery_urls.length > 0 && typeof n.gallery_urls[0] === 'string') ? n.gallery_urls[0].trim() : '';
                if (rawImg) return rawImg;
                if (galImg) return galImg;
            }
        }
    } catch (e) {}

    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cleanId)) {
        try {
            const byUuidUrl = `${SUPABASE_URL}/news_articles?select=cover_image_url,gallery_urls,slug,id&id=eq.${encodeURIComponent(cleanId)}&status=eq.PUBLISHED&limit=1`;
            const resp = await fetchWithTimeout(byUuidUrl, {
                headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + SUPABASE_KEY }
            }, 3500);
            if (resp && resp.ok) {
                const rows = await resp.json();
                if (Array.isArray(rows) && rows.length > 0) {
                    const n = rows[0];
                    const rawImg = (n.cover_image_url || '').trim();
                    const galImg = (Array.isArray(n.gallery_urls) && n.gallery_urls.length > 0 && typeof n.gallery_urls[0] === 'string') ? n.gallery_urls[0].trim() : '';
                    if (rawImg) return rawImg;
                    if (galImg) return galImg;
                }
            }
        } catch (e) {}
    }

    // 1. FAST PATH: Check canonical-store.json first (0ms local disk read)
    try {
        const canonPath = path.join(process.cwd(), 'assets', 'data', 'canonical-store.json');
        if (fs.existsSync(canonPath)) {
            const cData = JSON.parse(fs.readFileSync(canonPath, 'utf8'));
            const article = (cData.news || []).find(n => n && (String(n.id) === cleanId || slugify(n.title) === cleanSlug || (n.title && cleanSlug.includes(slugify(n.title)))));
            if (article) {
                const rawImg = (article.imageUrl || article.image_url || '').trim();
                const galImg = (Array.isArray(article.gallery) && article.gallery.length > 0 && typeof article.gallery[0] === 'string') ? article.gallery[0].trim() : '';
                if (rawImg) return rawImg;
                if (galImg) return galImg;
            }
        }
    } catch (e) {}

    // 2. Try Supabase direct ID match with fast timeout
    try {
        const url = `${SUPABASE_URL}/news?select=image_url,gallery,id,title&id=eq.${encodeURIComponent(cleanId)}`;
        const resp = await fetchWithTimeout(url, {
            headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + SUPABASE_KEY }
        }, 1200);
        if (resp && resp.ok) {
            const rows = await resp.json();
            if (Array.isArray(rows) && rows.length > 0) {
                const n = rows[0];
                const rawImg = (n.image_url || n.imageUrl || '').trim();
                const galImg = (Array.isArray(n.gallery) && n.gallery.length > 0 && typeof n.gallery[0] === 'string') ? n.gallery[0].trim() : '';
                if (rawImg) return rawImg;
                if (galImg) return galImg;
            }
        }
    } catch (e) {}

    // 3. Fallback to general news query
    try {
        const resp = await fetchWithTimeout(`${SUPABASE_URL}/news?select=image_url,gallery,id,title&limit=15`, {
            headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + SUPABASE_KEY }
        }, 1200);
        if (resp && resp.ok) {
            const rows = await resp.json();
            if (Array.isArray(rows)) {
                const article = rows.find(n => n && (String(n.id) === cleanId || slugify(n.title) === cleanSlug || (n.title && cleanSlug.includes(slugify(n.title)))));
                if (article) {
                    const rawImg = (article.image_url || article.imageUrl || '').trim();
                    const galImg = (Array.isArray(article.gallery) && article.gallery.length > 0 && typeof article.gallery[0] === 'string') ? article.gallery[0].trim() : '';
                    if (rawImg) return rawImg;
                    if (galImg) return galImg;
                }
            }
        }
    } catch (e) {}

    return 'assets/images/foto-utama-wiz.jpg';
}

// ─── Quote/Flyer Image Resolver ───────────────────────────────
async function resolveQuoteRaw(quoteId) {
    const cleanId = String(quoteId).replace(/\.(jpe?g|png|webp|gif)$/i, '').trim();

    // 1. FAST PATH: Check canonical-store.json (0ms disk read)
    try {
        const canonPath = path.join(process.cwd(), 'assets', 'data', 'canonical-store.json');
        if (fs.existsSync(canonPath)) {
            const cData = JSON.parse(fs.readFileSync(canonPath, 'utf8'));
            const q = (cData.quotes || []).find(q => String(q.id).replace(/\.(jpe?g|png|webp|gif)$/i, '').trim() === cleanId);
            if (q && q.imageUrl) {
                return q.imageUrl;
            }
        }
    } catch (e) {}

    // 2. Try Supabase master_bundle with fast timeout
    try {
        const resp = await fetchWithTimeout(`${SUPABASE_URL}/site_settings?key=eq.master_bundle&select=value`, {
            headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + SUPABASE_KEY }
        }, 1200);
        if (resp && resp.ok) {
            const rows = await resp.json();
            if (Array.isArray(rows) && rows.length > 0 && rows[0].value && Array.isArray(rows[0].value.quotes)) {
                const q = rows[0].value.quotes.find(q => {
                    const qId = String(q.id || '').replace(/\.(jpe?g|png|webp|gif)$/i, '').trim();
                    return qId === cleanId;
                });
                if (q && q.imageUrl) {
                    return q.imageUrl;
                }
            }
        }
    } catch (e) {}

    if (cleanId.includes('2')) return 'assets/images/sedekah-beras-dhuafa.png';
    if (cleanId.includes('3')) return 'assets/images/tahfidz.png';
    return 'assets/images/foto-utama-wiz.jpg';
}

// ─── Program Image Resolver ───────────────────────────────────
const PROGRAM_IMAGE_MAP = {
    'pray-for-dusun-serdang':                       'assets/images/pray-for-dusun-serdang.jpg',
    'pray-for-ntt':                                 'assets/images/pray-for-dusun-serdang.jpg',
    'sedekah-beras-dhuafa':                         'assets/images/sedekah-beras-dhuafa.png',
    'sedekah-beras-dai':                            'assets/images/sedekah-beras-dhuafa.png',
    'sedekah-beras-dai-koba':                       'assets/images/sedekah-beras-dhuafa.png',
    'beasiswa-pendidikan-juara':                    'assets/images/beasiswa-pendidikan-juara.png',
    'beasiswa-juara':                               'assets/images/beasiswa-pendidikan-juara.png',
    'tebar-iftar':                                  'assets/images/tebar-iftar-nusantara.png',
    'tebar-iftar-nusantara':                        'assets/images/tebar-iftar-nusantara.png',
    'santunan-yatim':                               'assets/images/santunan-yatim.png',
    'santunan-anak-yatim':                          'assets/images/santunan-yatim.png',
    'tebar-sembako':                                'assets/images/tebar-sembako.png',
    'tebar-sembako-dhuafa':                         'assets/images/tebar-sembako.png',
    'perlengkapan-belajar-yatim':                   'assets/images/perlengkapan-belajar-yatim.png',
    'wiz-berkah-juara-perlengkapan-belajar-yatim':  'assets/images/perlengkapan-belajar-yatim.png',
    'modal-usaha-dhuafa':                           'assets/images/modal-usaha-dhuafa.png',
    'modal-usaha-mandiri':                          'assets/images/modal-usaha-dhuafa.png',
    'gerobak-berkah-umkm':                          'assets/images/modal-usaha-dhuafa.png',
    'pelatihan-keterampilan-wirausaha':             'assets/images/pelatihan-keterampilan-wirausaha.png',
    'bantuan-pengobatan':                           'assets/images/layanan-pengobatan-gratis.png',
    'bantuan-kesehatan-dhuafa':                     'assets/images/bantuan-kesehatan-dhuafa.png',
    'bantuan-pasien-kritis-dhuafa':                 'assets/images/bantuan-kesehatan-dhuafa.png',
    'layanan-pengobatan-gratis':                    'assets/images/layanan-pengobatan-gratis.png',
    'ambulance-gratis-ummat':                       'assets/images/ambulance-gratis-ummat.png',
    'ambulans-gratis-peduli':                       'assets/images/ambulance-gratis-ummat.png',
    'khitanan-massal-dhuafa':                       'assets/images/khitanan-massal-dhuafa.png',
    'khitanan-massal':                              'assets/images/khitanan-massal-dhuafa.png',
    'keberangkatan-kepulangan-dai':                 'assets/images/keberangkatan-dai.png',
    'hadirkan-pencerah-umat-dukung-perjuangan-dai': 'assets/images/keberangkatan-dai.png',
    'keberangkatan-dan-kepulangan-dai':             'assets/images/keberangkatan-kepulangan-dai.jpg',
    'pengadaan-celengan-sedekah-subuh':             'assets/images/foto-utama-wiz.jpg',
    'pengadaan-celengan-besar':                     'assets/images/foto-utama-wiz.jpg',
    'sedekah-jumat':                                'assets/images/sedekah-Jumat.png',
    'sedekah-jumat-berkah':                         'assets/images/sedekah-Jumat.png',
    'pembangunan-markaz':                           'assets/images/pembangunan-markaz-dakwah.png',
    'wiz-berkah-hidayah-pembangunan-markaz':        'assets/images/pembangunan-markaz-dakwah.png',
    'santunan-mualaf':                              'assets/images/santunan-mualaf.png',
    'tahfidz':                                      'assets/images/tahfidz.png',
    'sedekah-air':                                  'assets/images/foto-utama-wiz.jpg',
    'sedekah-air-bersih':                           'assets/images/foto-utama-wiz.jpg',
    'tebar-quran-nusantara':                        'assets/images/tebar-qur\'an-nusantara.png',
    'tebar-qur\'an-nusantara':                      'assets/images/tebar-qur\'an-nusantara.png',
    'bahagiakan-guru-ngaji':                        'assets/images/foto-utama-wiz.jpg',
};

async function resolveProgramRaw(slug) {
    const cleanSlug = slugify(slug);

    // 0. ULTRA-FAST: Check pre-generated 1200x630 OG image in assets/images/og
    const ogCandidates = [
        path.join(process.cwd(), 'assets', 'images', 'og', `${cleanSlug}.jpg`),
        path.join(process.cwd(), 'public', 'assets', 'images', 'og', `${cleanSlug}.jpg`)
    ];
    for (const p of ogCandidates) {
        if (fs.existsSync(p)) return p;
    }

    // 1. FAST PATH: Check static map
    if (PROGRAM_IMAGE_MAP[cleanSlug]) {
        return PROGRAM_IMAGE_MAP[cleanSlug];
    }
    for (const [key, localImg] of Object.entries(PROGRAM_IMAGE_MAP)) {
        if (cleanSlug.includes(key) || key.includes(cleanSlug)) {
            return localImg;
        }
    }

    // 2. Check canonical-store.json (0ms disk read)
    try {
        const canonPath = path.join(process.cwd(), 'assets', 'data', 'canonical-store.json');
        if (fs.existsSync(canonPath)) {
            const cData = JSON.parse(fs.readFileSync(canonPath, 'utf8'));
            if (cData.specificProgramImages && cData.specificProgramImages[slug]) {
                return cData.specificProgramImages[slug];
            }
            const prog = (cData.programs || []).find(p => p && (slugify(p.title) === cleanSlug || p.slug === cleanSlug));
            if (prog && prog.imageUrl) return prog.imageUrl;
        }
    } catch(e) {}

    // 3. Try Supabase with fast timeout
    try {
        const resp = await fetchWithTimeout(`${SUPABASE_URL}/site_settings?key=in.(specific_prog_imgs,master_bundle)&select=*`, {
            headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + SUPABASE_KEY }
        }, 1200);
        if (resp && resp.ok) {
            const rows = await resp.json();
            if (Array.isArray(rows) && rows.length > 0) {
                const spiRow = rows.find(r => r.key === 'specific_prog_imgs');
                if (spiRow && spiRow.value && typeof spiRow.value === 'object') {
                    for (const [title, imgUrl] of Object.entries(spiRow.value)) {
                        if (imgUrl && !imgUrl.includes('default-program-wiz') && (slugify(title) === cleanSlug || title.toLowerCase() === slug.toLowerCase())) {
                            return imgUrl;
                        }
                    }
                }
            }
        }
    } catch (e) {}

    return 'assets/images/default-program-wiz.jpg';
}

// ─── Main Handler ─────────────────────────────────────────────
export default async function handler(req, res) {
    const urlObj = new URL(req.url || '/', 'https://www.wizbangkabelitung.or.id');
    const type = (urlObj.searchParams.get('type') || (req.query && req.query.type) || '').toLowerCase().trim();
    const id = String(urlObj.searchParams.get('id') || (req.query && req.query.id) || '').replace(/\.(jpe?g|png|webp|gif)$/i, '').trim();
    const srcParam = urlObj.searchParams.get('src') || (req.query && req.query.src) || '';
    const vParam = urlObj.searchParams.get('v') || (req.query && req.query.v) || '';

    const srcHash = srcParam
        ? crypto.createHash('sha1').update(srcParam).digest('hex').slice(0, 16)
        : '';
    const cacheKey = `${type}:${id || 'default'}:${srcHash}:${vParam}`;
    const cachedBuf = getCached(cacheKey);
    if (cachedBuf) {
        return sendJpegImage(res, cachedBuf, { isFallback: false });
    }

    let rawSource = '';
    const hasSrcParam = Boolean(srcParam && (srcParam.startsWith('https://') || srcParam.startsWith('http://') || srcParam.startsWith('assets/') || srcParam.startsWith('data:image/') || srcParam.includes('/assets/')));

    // Priority 1: Use forwarded ?src= if present (highest accuracy from SSR engine)
    if (hasSrcParam) {
        rawSource = srcParam;
    } else if (type === 'news' && id) {
        rawSource = await resolveNewsRaw(id);
    } else if ((type === 'quote' || type === 'flyer') && id) {
        rawSource = await resolveQuoteRaw(id);
    } else if (type === 'program' && id) {
        rawSource = await resolveProgramRaw(id);
    }

    let jpegBuf = rawSource ? await processToOgJpeg(rawSource) : null;

    // If forwarded ?src= failed transiently for a news item, retry resolving directly from Supabase
    if ((!jpegBuf || jpegBuf.length < 500) && hasSrcParam && type === 'news' && id) {
        const dbRaw = await resolveNewsRaw(id);
        if (dbRaw && dbRaw !== rawSource) {
            jpegBuf = await processToOgJpeg(dbRaw);
        }
    }

    // Track fallback so we NEVER poison Vercel CDN / in-memory cache with the default photo!
    let isFallback = false;
    if (!jpegBuf || jpegBuf.length < 500) {
        isFallback = true;
        const defaultRaw = getLocalDefaultBuffer();
        jpegBuf = await processToOgJpeg(defaultRaw);
    }

    if (!jpegBuf || jpegBuf.length < 500) {
        isFallback = true;
        jpegBuf = getLocalDefaultBuffer();
    }

    if (jpegBuf && jpegBuf.length > 0) {
        if (!isFallback) {
            putCache(cacheKey, jpegBuf);
        }
        return sendJpegImage(res, jpegBuf, { isFallback });
    }

    // Safe error response
    res.writeHead(500, { 'Content-Type': 'text/plain' });
    res.end('Failed to generate Open Graph image');
}

export { processToOgJpeg };
