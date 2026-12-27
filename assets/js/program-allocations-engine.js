/**
 * ============================================================================
 * WAHDAH INSPIRASI ZAKAT (WIZ) BANGKA BELITUNG
 * Strict Browser Engine for Hierarchical Program Utama & Sub-Program
 * Mirrors: src/lib/program-allocations.ts
 *
 * ATURAN PERSISTENSI:
 * - TIDAK ADA fallback yang menimpa data DB dengan nilai default/hardcode saat refresh/login ulang.
 * - Setiap aksi Create / Update / Status Change / Archive / Delete WAJIB menunggu
 *   respons sukses Supabase (error === null), lalu refetch data terbaru dari DB.
 * - Jika DB / RLS menolak mutasi (401/403/42501/404/network), lempar Error eksplisit!
 * ============================================================================
 */
(function (root) {
    'use strict';

    const PARENT_PROGRAMS = [
        { key: 'DAKWAH',      label: 'Dakwah & Pembinaan',     allocationCategoryKey: 'BERKAH_HIDAYAH', legacyPillarName: 'Berkah Hidayah', badge: 'bg-emerald-50 border-emerald-200 text-emerald-900', dot: 'bg-emerald-600', sortOrder: 1 },
        { key: 'PENDIDIKAN',  label: 'Pendidikan',             allocationCategoryKey: 'BERKAH_JUARA',   legacyPillarName: 'Berkah Juara',   badge: 'bg-blue-50 border-blue-200 text-blue-900',          dot: 'bg-blue-600',    sortOrder: 2 },
        { key: 'SOSIAL',      label: 'Sosial & Kemanusiaan',   allocationCategoryKey: 'BERKAH_PEDULI',  legacyPillarName: 'Berkah Peduli',  badge: 'bg-amber-50 border-amber-200 text-amber-900',       dot: 'bg-amber-600',   sortOrder: 3 },
        { key: 'EKONOMI',     label: 'Ekonomi & Pemberdayaan', allocationCategoryKey: 'BERKAH_MANDIRI', legacyPillarName: 'Berkah Mandiri', badge: 'bg-purple-50 border-purple-200 text-purple-900',    dot: 'bg-purple-600',  sortOrder: 4 },
        { key: 'KESEHATAN',   label: 'Kesehatan',              allocationCategoryKey: 'BERKAH_SEHAT',   legacyPillarName: 'Berkah Sehat',   badge: 'bg-rose-50 border-rose-200 text-rose-900',          dot: 'bg-rose-600',    sortOrder: 5 },
        { key: 'OPERASIONAL', label: 'Operasional',            allocationCategoryKey: 'OPERATIONAL',    legacyPillarName: 'Operasional',    badge: 'bg-slate-50 border-slate-200 text-slate-900',       dot: 'bg-slate-600',   sortOrder: 6 },
        { key: 'SAVING',      label: 'Dana Saving',            allocationCategoryKey: 'SAVING',         legacyPillarName: 'Dana Saving',    badge: 'bg-teal-50 border-teal-200 text-teal-900',          dot: 'bg-teal-600',    sortOrder: 7 }
    ];

    const PARENT_META_MAP = {};
    PARENT_PROGRAMS.forEach(p => { PARENT_META_MAP[p.key] = p; });

    const _memoryCache = new Map(); // key: `${fiscalYear}:${branchCode}` -> { rows, fetchedAt }

    function cacheKey(fiscalYear, branchCode) {
        return `${Number(fiscalYear)}:${String(branchCode || 'PKP').toUpperCase()}`;
    }

    function invalidateCache(fiscalYear, branchCode) {
        if (fiscalYear && branchCode) {
            _memoryCache.delete(cacheKey(fiscalYear, branchCode));
        } else {
            _memoryCache.clear();
        }
    }

    function formatExplicitDbError(errRaw, actionLabel) {
        const raw = typeof errRaw === 'string'
            ? errRaw
            : (errRaw && errRaw.message ? errRaw.message : JSON.stringify(errRaw || 'Unknown error'));
        if (raw.includes('42501') || raw.toLowerCase().includes('insufficient_privilege') || raw.toLowerCase().includes('row-level security')) {
            return `Akses ditolak oleh RLS Supabase saat ${actionLabel}. Pastikan akun admin memiliki role admin/manager di Supabase Auth (JWT) atau SUPABASE_SERVICE_ROLE_KEY valid di server. Detail: ${raw}`;
        }
        if (raw.includes('PGRST205') || raw.includes('404') || raw.toLowerCase().includes('could not find the table')) {
            return `Tabel Supabase 'program_allocations' belum dibuat. Jalankan file migrasi supabase/migrations/20261227_program_allocations_hierarchy.sql di SQL Editor Supabase terlebih dahulu.`;
        }
        return `Gagal ${actionLabel} di Supabase: ${raw}`;
    }

    function stripIuSuffix(name) {
        return String(name == null ? '' : name).trim().replace(/\s+IU$/i, '').trim();
    }

    function normalizeProgramBranchCode(wilayah) {
        const raw = String(wilayah || '').trim().toLowerCase();
        if (raw.includes('sungailiat') || raw === 'sgl') return 'SUNGAILIAT';
        return 'PKP';
    }

    function mapPillarAliasToParentKey(alias) {
        const raw = String(alias || '').trim().toLowerCase();
        if (!raw) return null;
        if (raw.includes('hidayah') || raw.includes('dakwah')) return 'DAKWAH';
        if (raw.includes('juara') || raw.includes('pendidikan') || raw.includes('beasiswa')) return 'PENDIDIKAN';
        if (raw.includes('peduli') || raw.includes('sosial') || raw.includes('kemanusiaan')) return 'SOSIAL';
        if (raw.includes('mandiri') || raw.includes('ekonomi') || raw.includes('pemberdayaan')) return 'EKONOMI';
        if (raw.includes('sehat') || raw.includes('kesehatan')) return 'KESEHATAN';
        if (raw.includes('operasional') || raw.includes('operational')) return 'OPERASIONAL';
        if (raw.includes('saving') || raw.includes('cadangan')) return 'SAVING';
        return null;
    }

    function extractFiscalYearFromDate(dateValue) {
        if (dateValue instanceof Date && !Number.isNaN(dateValue.getTime())) {
            return dateValue.getFullYear();
        }
        const str = String(dateValue || '').trim();
        const m = str.match(/^(\d{4})/);
        if (m) return Number(m[1]);
        return Math.max(new Date().getFullYear(), 2027);
    }

    /**
     * Ambil daftar dropdown program AKTIF langsung dari Supabase `program_allocations`.
     * TIDAK ADA fallback array hardcode lama!
     * Hanya mengembalikan baris dengan `is_active = true` dan `status = 'ACTIVE'`.
     */
    async function fetchActiveDropdownPrograms(params) {
        const p = params || {};
        const branchCode = normalizeProgramBranchCode(p.branch || p.branchCode || p.wilayah);
        const parentKey = mapPillarAliasToParentKey(p.pillar || p.parentKey || p.parent_key);
        const requestedYear = p.fiscalYear
            ? Number(p.fiscalYear)
            : extractFiscalYearFromDate(p.date || p.transactionDate);
        let fiscalYear = requestedYear;

        if (!parentKey) {
            return { data: [], branchCode, parentKey: null, fiscalYear, requestedYear, error: null };
        }

        const filterActive = (rows) => (rows || []).filter(
            r => r && r.parent_key === parentKey && r.is_active !== false && r.status === 'ACTIVE'
        ).map(r => ({
            ...r,
            program_name: stripIuSuffix(r.program_name),
            raw_program_name: r.program_name
        })).sort((a, b) => {
            const od = (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0);
            return od !== 0 ? od : String(a.program_name || '').localeCompare(String(b.program_name || ''));
        });

        // 1. Coba tahun sesuai tanggal transaksi (untuk input baru, tahun >= 2027 atau tahun aktif dashboard)
        let res = await fetchPrograms(fiscalYear, branchCode, { force: Boolean(p.force) });
        if (res.error) {
            return { data: [], branchCode, parentKey, fiscalYear, requestedYear, error: res.error };
        }

        let activeRows = filterActive(res.data);

        // 2. Jika tanggal masih akhir 2026 (arsip 2026 berstatus COMPLETED), otomatis muat program AKTIF tahun buku 2027
        //    agar input baru akhir Desember 2026 untuk pembukaan 2027 tetap memakai daftar program aktif terbaru
        //    tanpa memunculkan arsip 2026.
        if (activeRows.length === 0 && fiscalYear < 2027) {
            const activeYear = 2027;
            const res2027 = await fetchPrograms(activeYear, branchCode, { force: Boolean(p.force) });
            if (!res2027.error) {
                const active2027 = filterActive(res2027.data);
                if (active2027.length > 0) {
                    activeRows = active2027;
                    fiscalYear = activeYear;
                }
            }
        }

        return {
            data: activeRows,
            branchCode,
            parentKey,
            fiscalYear,
            requestedYear,
            usedActiveYearFallback: fiscalYear !== requestedYear,
            error: null
        };
    }

    function filterAllocatableSubPrograms(items) {
        return (Array.isArray(items) ? items : []).filter(
            it => it && it.is_active !== false && it.status === 'ACTIVE' && Number(it.percentage) > 0
        );
    }

    function summarizeParentSubPrograms(parentKey, items) {
        const matching = (Array.isArray(items) ? items : []).filter(
            it => it && it.parent_key === parentKey && it.is_active !== false
        );
        const activeItems = matching.filter(it => it.status === 'ACTIVE');
        const pausedItems = matching.filter(it => it.status === 'PAUSED_STOPPED');
        const completedItems = matching.filter(it => it.status === 'COMPLETED');

        const activeTotalBps = activeItems.reduce(
            (sum, it) => sum + Math.round((Number(it.percentage) || 0) * 100),
            0
        );
        const activeTotalPercent = Number((activeTotalBps / 100).toFixed(2));
        const isBalanced = activeTotalBps === 10000;

        return {
            parent_key: parentKey,
            activeTotalPercent,
            activeTotalBps,
            isBalanced,
            warningMessage: isBalanced
                ? null
                : `Total sub-program ACTIVE: ${activeTotalPercent.toFixed(2)}% (belum 100.00%). Warning non-blocking — penyimpanan tetap diizinkan.`,
            activeCount: activeItems.length,
            pausedCount: pausedItems.length,
            completedCount: completedItems.length
        };
    }

    function allocateParentAmountToSubPrograms(parentAmountIdr, items) {
        const amount = Math.max(0, Math.round(Number(parentAmountIdr) || 0));
        const allocatable = filterAllocatableSubPrograms(items).slice().sort((a, b) => {
            const od = (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0);
            return od !== 0 ? od : String(a.program_name || '').localeCompare(String(b.program_name || ''));
        });
        if (allocatable.length === 0 || amount === 0) return [];

        const totalBps = allocatable.reduce((s, it) => s + Math.round(Number(it.percentage) * 100), 0);
        if (totalBps <= 0) return [];

        const lines = allocatable.map(it => {
            const pctBps = Math.round(Number(it.percentage) * 100);
            return {
                id: it.id,
                program_name: it.program_name,
                percentage: Number((pctBps / 100).toFixed(2)),
                sort_order: Number(it.sort_order) || 0,
                amount_idr: Math.floor((amount * pctBps) / totalBps),
                rounding_adjustment: 0
            };
        });

        const sumBase = lines.reduce((acc, l) => acc + l.amount_idr, 0);
        const rem = amount - sumBase;
        if (rem > 0) {
            let bestIdx = 0;
            for (let i = 1; i < lines.length; i++) {
                if (lines[i].percentage > lines[bestIdx].percentage) bestIdx = i;
            }
            lines[bestIdx].rounding_adjustment = rem;
            lines[bestIdx].amount_idr += rem;
        }
        return lines;
    }

    /**
     * Ambil program_allocations langsung dari Supabase (NO hardcoded fallback overwrite!)
     */
    async function fetchPrograms(fiscalYear, branchCode, options) {
        const opts = options || {};
        const yr = Number(fiscalYear) || 2027;
        const br = String(branchCode || 'PKP').toUpperCase() === 'SUNGAILIAT' ? 'SUNGAILIAT' : 'PKP';
        const ck = cacheKey(yr, br);

        if (!opts.force && _memoryCache.has(ck)) {
            return { data: _memoryCache.get(ck).rows, source: 'memory_cache', error: null };
        }

        if (!root.wizSupabase || !root.wizSupabase.isConfigured()) {
            return { data: null, source: 'error', error: 'Supabase belum dikonfigurasi.' };
        }

        const res = await root.wizSupabase.select('program_allocations', {
            select: '*',
            filter: `fiscal_year=eq.${yr}&branch_code=eq.${br}&is_active=eq.true`,
            order: 'parent_key.asc,sort_order.asc,program_name.asc'
        });

        if (res && !res.error && Array.isArray(res.data)) {
            _memoryCache.set(ck, { rows: res.data, fetchedAt: Date.now() });
            return { data: res.data, source: 'supabase', error: null };
        }

        return {
            data: null,
            source: 'error',
            error: formatExplicitDbError(res && res.error ? res.error : 'Respons kosong', 'membaca daftar program')
        };
    }

    async function fetchAuditLogs(fiscalYear, branchCode) {
        const yr = Number(fiscalYear) || 2027;
        const br = String(branchCode || 'PKP').toUpperCase() === 'SUNGAILIAT' ? 'SUNGAILIAT' : 'PKP';

        if (!root.wizSupabase || !root.wizSupabase.isConfigured()) {
            return { data: [], error: 'Supabase belum dikonfigurasi.' };
        }

        const res = await root.wizSupabase.select('program_audit_logs', {
            select: '*',
            filter: `fiscal_year=eq.${yr}&branch_code=eq.${br}`,
            order: 'changed_at.desc',
            limit: 50
        });

        if (res && !res.error && Array.isArray(res.data)) {
            return { data: res.data, error: null };
        }
        return { data: [], error: res && res.error ? String(res.error) : null };
    }

    /**
     * Mutasi strict ke Supabase melalui RPC atomik `mutate_program_allocation`
     * (atau server endpoint `/api/program-allocations` jika tersedia).
     * Wajib menunggu `error === null` lalu invalidate cache & refetch!
     */
    async function mutate(action, payload, reason, changedBy) {
        const act = String(action || '').toUpperCase();
        const yr = Number((payload && payload.fiscal_year) || 2027);
        const br = String((payload && payload.branch_code) || 'PKP').toUpperCase() === 'SUNGAILIAT' ? 'SUNGAILIAT' : 'PKP';
        const actor = String(changedBy || (typeof sessionStorage !== 'undefined' && sessionStorage.getItem('wiz_admin_user')) || 'Admin');

        let rpcData = null;
        let rpcError = null;

        // 1. Coba endpoint server Vercel terlebih dahulu (agar bisa memakai service_role key server-side jika ada)
        try {
            const apiRes = await fetch('/api/program-allocations', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action: act, payload, reason: reason || null, changed_by: actor })
            });
            const apiJson = await apiRes.json().catch(() => null);
            if (apiRes.ok && apiJson && apiJson.error === null) {
                rpcData = apiJson.data;
                rpcError = null;
            } else if (apiJson && apiJson.error) {
                rpcError = apiJson.error.message || JSON.stringify(apiJson.error);
            } else if (!apiRes.ok) {
                rpcError = `HTTP ${apiRes.status}`;
            }
        } catch (e) {
            // Fallback ke panggilan langsung Supabase RPC jika API lokal tidak aktif
            rpcError = e.message || String(e);
        }

        // 2. Jika endpoint API gagal karena jaringan/404 route lokal, coba RPC langsung ke Supabase
        if (rpcData === null && root.wizSupabase && root.wizSupabase.isConfigured()) {
            const directRes = await root.wizSupabase.rpc('mutate_program_allocation', {
                p_action: act,
                p_payload: payload,
                p_reason: reason || null,
                p_changed_by: actor
            });
            if (directRes && !directRes.error) {
                rpcData = directRes.data;
                rpcError = null;
            } else if (directRes && directRes.error) {
                rpcError = directRes.error;
            }
        }

        if (rpcError !== null) {
            throw new Error(formatExplicitDbError(rpcError, `menyimpan perubahan (${act})`));
        }

        // Invalidate cache & refetch fresh data dari Supabase sebelum kembali sukses
        invalidateCache(yr, br);
        const refetched = await fetchPrograms(yr, br, { force: true });
        if (refetched.error) {
            throw new Error(`Perubahan terkirim, tetapi gagal memuat ulang data terbaru dari DB: ${refetched.error}`);
        }

        if (typeof root.dispatchEvent === 'function' && typeof CustomEvent !== 'undefined') {
            root.dispatchEvent(new CustomEvent('wiz-program-allocations-changed', {
                detail: { fiscalYear: yr, branchCode: br, action: act, record: rpcData }
            }));
        }

        return { record: rpcData, rows: refetched.data, error: null };
    }

    root.wizProgramAllocations = {
        PARENT_PROGRAMS,
        PARENT_META_MAP,
        stripIuSuffix,
        normalizeProgramBranchCode,
        mapPillarAliasToParentKey,
        extractFiscalYearFromDate,
        invalidateCache,
        fetchActiveDropdownPrograms,
        filterAllocatableSubPrograms,
        summarizeParentSubPrograms,
        allocateParentAmountToSubPrograms,
        fetchPrograms,
        fetchAuditLogs,
        mutate
    };
})(typeof window !== 'undefined' ? window : globalThis);
