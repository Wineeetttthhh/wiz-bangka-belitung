/**
 * ============================================================================
 * WAHDAH INSPIRASI ZAKAT (WIZ) BANGKA BELITUNG
 * Browser Engine: Modul Berita & Kegiatan Anti-Freeze
 * - Kompresi gambar sisi klien (lebar maks 1600px, JPEG/WebP)
 * - Upload terpisah ke bucket Supabase Storage `news-media` via XHR + progress bar
 * - Lock anti double-submit + timeout + pesan error eksplisit + refetch sebelum toast
 * ============================================================================
 */
(function (root) {
    'use strict';

    const ALLOWED_MIME = ['image/jpeg', 'image/png', 'image/webp'];
    const MAX_RAW_BYTES = 15 * 1024 * 1024; // 15 MB input raw sebelum kompresi
    const MAX_UPLOAD_BYTES = 600 * 1024; // 600 KB batas server/bucket agar penyimpanan Supabase tetap hemat
    const TARGET_OG_BYTES = 180 * 1024; // Target <= 180 KB JPEG (tajam di web/WA, ~5.500 foto per 1 GB)
    const MAX_WIDTH = 1600;
    const UPLOAD_TIMEOUT_MS = 25000;
    const SAVE_TIMEOUT_MS = 15000;

    let _isUploading = false;
    let _isSubmitting = false;

    function slugify(str) {
        return String(str || '')
            .toLowerCase()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/[^a-z0-9\s-]/g, '')
            .trim()
            .replace(/[\s_-]+/g, '-')
            .replace(/^-+|-+$/g, '')
            .slice(0, 90);
    }

    function formatError(errRaw, actionLabel) {
        const msg = typeof errRaw === 'string'
            ? errRaw
            : (errRaw && errRaw.message ? errRaw.message : JSON.stringify(errRaw || 'Unknown error'));
        if (msg.includes('PGRST205') || msg.includes('404') || msg.toLowerCase().includes('news_articles')) {
            if (msg.toLowerCase().includes('could not find') || msg.includes('404') || msg.includes('PGRST205')) {
                return `Tabel Supabase 'news_articles' atau bucket 'news-media' belum dibuat. Jalankan migrasi supabase/migrations/20261228_news_articles_and_storage.sql di SQL Editor Supabase terlebih dahulu.`;
            }
        }
        return `Gagal ${actionLabel}: ${msg}`;
    }

    function compressToDataUrl(file, maxWidth = MAX_WIDTH, quality = 0.84) {
        return new Promise((resolve, reject) => {
            if (!file) return reject(new Error('File gambar tidak ditemukan.'));
            if (!ALLOWED_MIME.includes(file.type)) {
                return reject(new Error(`Format file tidak didukung (${file.type || 'tidak dikenal'}). Gunakan JPG, PNG, atau WebP.`));
            }
            if (file.size > MAX_RAW_BYTES) {
                return reject(new Error(`Ukuran file mentah (${(file.size / 1024 / 1024).toFixed(1)} MB) terlalu besar (maks 15 MB).`));
            }

            const reader = new FileReader();
            reader.onerror = () => reject(new Error('Gagal membaca file gambar di browser.'));
            reader.onload = (ev) => {
                const img = new Image();
                img.onerror = () => reject(new Error('Gambar rusak atau tidak bisa diproses browser.'));
                img.onload = () => {
                    try {
                        let w = img.naturalWidth || img.width;
                        let h = img.naturalHeight || img.height;
                        if (w > maxWidth) {
                            h = Math.round((h * maxWidth) / w);
                            w = maxWidth;
                        }
                        const canvas = document.createElement('canvas');
                        canvas.width = w;
                        canvas.height = h;
                        const ctx = canvas.getContext('2d');
                        ctx.drawImage(img, 0, 0, w, h);

                        // Gunakan JPEG & kompres progresif hingga <= 180 KB agar hemat kuota Supabase & ramah preview WA
                        const outputMime = 'image/jpeg';
                        const steps = [
                            { maxW: maxWidth, q: 0.80 },
                            { maxW: maxWidth, q: 0.72 },
                            { maxW: maxWidth, q: 0.64 },
                            { maxW: Math.min(maxWidth, 1200), q: 0.70 },
                            { maxW: Math.min(maxWidth, 1200), q: 0.60 },
                            { maxW: Math.min(maxWidth, 1000), q: 0.56 },
                            { maxW: Math.min(maxWidth, 900), q: 0.52 }
                        ];
                        let dataUrl = '';
                        let estBytes = Infinity;
                        let outW = w;
                        let outH = h;
                        for (const step of steps) {
                            const scaleW = img.naturalWidth || img.width;
                            const scaleH = img.naturalHeight || img.height;
                            let curW = scaleW;
                            let curH = scaleH;
                            if (curW > step.maxW) {
                                curH = Math.round((curH * step.maxW) / curW);
                                curW = step.maxW;
                            }
                            if (canvas.width !== curW || canvas.height !== curH) {
                                canvas.width = curW;
                                canvas.height = curH;
                                ctx.drawImage(img, 0, 0, curW, curH);
                            }
                            dataUrl = canvas.toDataURL(outputMime, step.q);
                            estBytes = Math.round((dataUrl.length - dataUrl.indexOf(',') - 1) * 0.75);
                            outW = curW;
                            outH = curH;
                            if (estBytes <= TARGET_OG_BYTES) break;
                        }
                        if (estBytes > MAX_UPLOAD_BYTES) {
                            return reject(new Error(`Hasil kompresi masih ${(estBytes / 1024).toFixed(0)} KB (> ${Math.round(MAX_UPLOAD_BYTES / 1024)} KB). Pilih gambar dengan dimensi lebih kecil.`));
                        }
                        resolve({ dataUrl, mimeType: 'image/jpeg', width: outW, height: outH, sizeBytes: estBytes });
                    } catch (err) {
                        reject(new Error('Gagal mengompresi gambar: ' + (err?.message || err)));
                    }
                };
                img.src = ev.target.result;
            };
            reader.readAsDataURL(file);
        });
    }

    function uploadMediaWithProgress(file, onProgress) {
        if (_isUploading) {
            return Promise.reject(new Error('Upload foto lain sedang berlangsung. Tunggu hingga selesai.'));
        }
        _isUploading = true;

        return new Promise(async (resolve, reject) => {
            try {
                if (typeof onProgress === 'function') onProgress(10, 'Mengompresi gambar (maks 1600px)...');
                const compressed = await compressToDataUrl(file, MAX_WIDTH, 0.84);

                if (typeof onProgress === 'function') onProgress(30, `Mengunggah ${(compressed.sizeBytes / 1024).toFixed(0)} KB ke news-media...`);

                const xhr = new XMLHttpRequest();
                xhr.open('POST', '/api/news-articles', true);
                xhr.setRequestHeader('Content-Type', 'application/json');
                xhr.timeout = UPLOAD_TIMEOUT_MS;

                xhr.upload.onprogress = (ev) => {
                    if (ev.lengthComputable && typeof onProgress === 'function') {
                        const pct = Math.min(92, 30 + Math.round((ev.loaded / ev.total) * 62));
                        onProgress(pct, `Mengunggah foto... ${pct}%`);
                    }
                };

                xhr.ontimeout = () => {
                    _isUploading = false;
                    reject(new Error('Upload timeout (>25 detik). Periksa koneksi lalu coba lagi.'));
                };

                xhr.onerror = () => {
                    _isUploading = false;
                    reject(new Error('Koneksi jaringan terputus saat mengunggah foto.'));
                };

                xhr.onload = () => {
                    _isUploading = false;
                    let json = null;
                    try { json = JSON.parse(xhr.responseText || '{}'); } catch (_) {}
                    if (xhr.status >= 200 && xhr.status < 300 && json && json.data && json.data.url) {
                        if (typeof onProgress === 'function') onProgress(100, 'Upload selesai');
                        resolve({
                            url: json.data.url,
                            path: json.data.path,
                            width: compressed.width,
                            height: compressed.height,
                            sizeBytes: json.data.size_bytes || compressed.sizeBytes,
                            mimeType: json.data.mime_type || compressed.mimeType
                        });
                    } else {
                        const errMsg = formatError((json && json.error) || `HTTP ${xhr.status}`, 'mengunggah foto');
                        reject(new Error(errMsg));
                    }
                };

                xhr.send(JSON.stringify({
                    action: 'upload_media',
                    payload: {
                        imageData: compressed.dataUrl,
                        fileName: file.name || 'cover.jpg',
                        mimeType: compressed.mimeType
                    }
                }));
            } catch (err) {
                _isUploading = false;
                reject(err);
            }
        });
    }

    async function fetchArticles(opts = {}) {
        const params = [];
        params.push(`status=${encodeURIComponent(opts.status || 'ALL')}`);
        if (opts.branch_code && opts.branch_code !== 'ALL') params.push(`branch_code=${encodeURIComponent(opts.branch_code)}`);
        if (opts.category && opts.category !== 'Semua') params.push(`category=${encodeURIComponent(opts.category)}`);

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), SAVE_TIMEOUT_MS);
        try {
            const resp = await fetch(`/api/news-articles?${params.join('&')}&_t=${Date.now()}`, {
                cache: 'no-store',
                signal: controller.signal
            });
            const ct = resp.headers.get('content-type') || '';
            const json = ct.includes('application/json') ? await resp.json() : null;
            if (!resp.ok || !json || json.error) {
                return { data: [], error: formatError((json && json.error) || `HTTP ${resp.status}`, 'memuat daftar berita') };
            }
            return { data: Array.isArray(json.data) ? json.data : [], error: null };
        } catch (err) {
            return { data: [], error: formatError(err?.name === 'AbortError' ? 'Timeout memuat daftar berita.' : err, 'memuat daftar berita') };
        } finally {
            clearTimeout(timer);
        }
    }

    async function saveArticle(payload) {
        if (_isSubmitting) {
            throw new Error('Penyimpanan sedang berjalan, mohon tunggu...');
        }
        if (_isUploading) {
            throw new Error('Foto masih dalam proses upload. Tunggu hingga upload selesai lalu klik Simpan.');
        }

        const title = String(payload?.title || '').trim();
        const content = String(payload?.content || '').trim();
        if (!title) throw new Error('Judul berita wajib diisi.');
        if (!content) throw new Error('Isi berita lengkap wajib diisi.');
        if (String(payload?.cover_image_url || '').startsWith('data:image')) {
            throw new Error('Foto belum diunggah ke server. Klik tombol "Upload Foto" terlebih dahulu.');
        }

        _isSubmitting = true;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), SAVE_TIMEOUT_MS);
        try {
            const resp = await fetch('/api/news-articles', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action: 'save', payload }),
                signal: controller.signal
            });
            const ct = resp.headers.get('content-type') || '';
            const json = ct.includes('application/json') ? await resp.json() : null;
            if (!resp.ok || !json || json.error || !json.data) {
                throw new Error(formatError((json && json.error) || `HTTP ${resp.status}`, 'menyimpan berita'));
            }
            return json.data;
        } catch (err) {
            if (err && err.name === 'AbortError') {
                throw new Error('Timeout saat menyimpan berita (>15 detik). Silakan periksa daftar berita sebelum mengulang.');
            }
            throw err;
        } finally {
            clearTimeout(timer);
            _isSubmitting = false;
        }
    }

    async function deleteArticle(id) {
        if (_isSubmitting) throw new Error('Operasi lain sedang berlangsung.');
        _isSubmitting = true;
        try {
            const resp = await fetch('/api/news-articles', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action: 'delete', payload: { id } })
            });
            const json = await resp.json();
            if (!resp.ok || json.error) {
                throw new Error(formatError(json.error || `HTTP ${resp.status}`, 'menghapus berita'));
            }
            return json.data || { deleted: true, id };
        } finally {
            _isSubmitting = false;
        }
    }

    async function deleteMedia(url) {
        if (!url || String(url).startsWith('data:image')) return { deleted: false };
        try {
            const resp = await fetch('/api/news-articles', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action: 'delete_media', payload: { url } })
            });
            const json = await resp.json().catch(() => ({}));
            return json && json.data ? json.data : { deleted: false };
        } catch (_) {
            return { deleted: false };
        }
    }

    async function getStorageStats() {
        try {
            const resp = await fetch('/api/news-articles', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action: 'storage_stats', payload: {} })
            });
            const json = await resp.json().catch(() => ({}));
            if (!resp.ok || json.error) {
                return { data: null, error: formatError((json && json.error) || `HTTP ${resp.status}`, 'memuat statistik storage') };
            }
            return { data: json.data, error: null };
        } catch (err) {
            return { data: null, error: formatError(err, 'memuat statistik storage') };
        }
    }

    async function cleanupOrphans(graceHours = 24) {
        const resp = await fetch('/api/news-articles', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'cleanup_orphans', payload: { grace_hours: graceHours } })
        });
        const json = await resp.json().catch(() => ({}));
        if (!resp.ok || json.error) {
            throw new Error(formatError((json && json.error) || `HTTP ${resp.status}`, 'membersihkan file tidak terpakai'));
        }
        return json.data;
    }

    root.wizNewsEngine = {
        ALLOWED_MIME,
        MAX_RAW_BYTES,
        MAX_UPLOAD_BYTES,
        TARGET_OG_BYTES,
        MAX_WIDTH,
        slugify,
        compressToDataUrl,
        uploadMediaWithProgress,
        fetchArticles,
        saveArticle,
        deleteArticle,
        deleteMedia,
        getStorageStats,
        cleanupOrphans,
        isBusy: () => _isUploading || _isSubmitting
    };
})(typeof window !== 'undefined' ? window : globalThis);
