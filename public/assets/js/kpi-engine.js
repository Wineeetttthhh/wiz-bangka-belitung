/**
 * ============================================================================
 * WAHDAH INSPIRASI ZAKAT (WIZ) BANGKA BELITUNG
 * Browser Engine: KPI Point Rules, PENDING Submissions, Verification & Audit Trail
 *
 * Isolasi Sistem Lama:
 * - Berlaku mulai periode >= '2027-01' (baseline uji coba 1 bulan).
 * - Arsip KPI 2026 ('<= 2026-12') tetap memakai data lama site_settings.kpi_mitra.
 * - Tidak menyentuh program_allocations, donasi, pengeluaran, maupun PUB.
 * ============================================================================
 */
(function (root) {
    'use strict';

    const DEFAULT_TRIAL_RULES = [
        { code: 'MEETING',        label: 'Rapat',             default_points: 10, is_dynamic: false, suggested_min_points: null, suggested_max_points: null, requires_label: false, requires_evidence: false, sort_order: 1, is_active: true },
        { code: 'DATA_INPUT',     label: 'Penginputan',       default_points: 10, is_dynamic: false, suggested_min_points: null, suggested_max_points: null, requires_label: false, requires_evidence: false, sort_order: 2, is_active: true },
        { code: 'ADMINISTRATION', label: 'Administrasi',      default_points: 15, is_dynamic: false, suggested_min_points: null, suggested_max_points: null, requires_label: false, requires_evidence: false, sort_order: 3, is_active: true },
        { code: 'FLYER_DESIGN',   label: 'Desain Flyer',      default_points: 30, is_dynamic: false, suggested_min_points: null, suggested_max_points: null, requires_label: false, requires_evidence: false, sort_order: 4, is_active: true },
        { code: 'VIDEO_DOC',      label: 'Video Dokumentasi', default_points: 45, is_dynamic: false, suggested_min_points: null, suggested_max_points: null, requires_label: false, requires_evidence: false, sort_order: 5, is_active: true },
        { code: 'FIELD_VISIT',    label: 'Turun Lapangan',    default_points: 50, is_dynamic: false, suggested_min_points: null, suggested_max_points: null, requires_label: false, requires_evidence: false, sort_order: 6, is_active: true },
        { code: 'CUSTOM',         label: 'Custom',            default_points: 0,  is_dynamic: true,  suggested_min_points: 5,    suggested_max_points: 40,   requires_label: true,  requires_evidence: true,  sort_order: 7, is_active: true }
    ];

    const state = {
        rules: [],
        rulesLoaded: false,
        byPeriod: new Map(), // key: 'YYYY-MM' -> { entries, summary, auditLogs, error, fetchedAt }
        lastError: null
    };

    function isTrialPeriod(periodeBulan) {
        return String(periodeBulan || '').trim() >= '2027-01';
    }

    function getRules() {
        return state.rules.length > 0 ? state.rules : DEFAULT_TRIAL_RULES;
    }

    function getRuleByCode(code) {
        const clean = String(code || '').trim().toUpperCase();
        return getRules().find(r => r.code === clean) || null;
    }

    function getPeriodState(periodeBulan) {
        return state.byPeriod.get(String(periodeBulan || '').trim()) || null;
    }

    function getApprovedSummaryForMitra(mitraId, periodeBulan) {
        const pKey = String(periodeBulan || '').trim();
        if (!isTrialPeriod(pKey)) return null;
        const ps = state.byPeriod.get(pKey);
        if (!ps || !Array.isArray(ps.summary)) return null;
        const mKey = String(mitraId || '').trim().toLowerCase();
        return ps.summary.find(s => String(s.mitra_id || '').trim().toLowerCase() === mKey) || null;
    }

    function getApprovedTotalGlobalPoints(periodeBulan) {
        const pKey = String(periodeBulan || '').trim();
        if (!isTrialPeriod(pKey)) return null;
        const ps = state.byPeriod.get(pKey);
        if (!ps || !Array.isArray(ps.summary)) return null;
        return ps.summary.reduce((sum, s) => sum + (Number(s.approved_points_total) || 0), 0);
    }

    function formatBreakdown(summaryRow) {
        if (!summaryRow) return 'Belum ada poin APPROVED';
        const parts = [];
        if (Number(summaryRow.qty_meeting) > 0) parts.push(`Rapat: ${summaryRow.qty_meeting}x`);
        if (Number(summaryRow.qty_data_input) > 0) parts.push(`Penginputan: ${summaryRow.qty_data_input}x`);
        if (Number(summaryRow.qty_administration) > 0) parts.push(`Administrasi: ${summaryRow.qty_administration}x`);
        if (Number(summaryRow.qty_flyer_design) > 0) parts.push(`Flyer: ${summaryRow.qty_flyer_design}x`);
        if (Number(summaryRow.qty_video_doc) > 0) parts.push(`Video: ${summaryRow.qty_video_doc}x`);
        if (Number(summaryRow.qty_field_visit) > 0) parts.push(`Lapangan: ${summaryRow.qty_field_visit}x`);
        if (Number(summaryRow.pts_custom) > 0) parts.push(`Custom: ${summaryRow.pts_custom}pt`);
        return parts.length > 0 ? parts.join(', ') : 'Belum ada poin APPROVED';
    }

    function formatDbError(errRaw, actionLabel) {
        const msg = typeof errRaw === 'string'
            ? errRaw
            : (errRaw && errRaw.message ? errRaw.message : JSON.stringify(errRaw || 'Unknown error'));
        if (msg.includes('PGRST205') || msg.includes('404') || msg.toLowerCase().includes('could not find the table')) {
            return `Tabel KPI baru belum dibuat di Supabase. Jalankan migrasi supabase/migrations/20261228_kpi_point_rules_and_approval.sql di SQL Editor Supabase terlebih dahulu.`;
        }
        return `Gagal ${actionLabel}: ${msg}`;
    }

    async function fetchPeriodData(periodeBulan, opts = {}) {
        const pKey = String(periodeBulan || '').trim();
        const includeAudit = Boolean(opts.includeAudit);
        const query = [];
        if (/^\d{4}-(0[1-9]|1[0-2])$/.test(pKey)) query.push(`periode_bulan=${encodeURIComponent(pKey)}`);
        if (includeAudit) query.push('audit=1');

        try {
            const resp = await fetch(`/api/kpi-points${query.length ? '?' + query.join('&') : ''}`, {
                cache: 'no-store'
            });
            const ct = resp.headers.get('content-type') || '';
            if (!ct.includes('application/json')) {
                throw new Error(`Endpoint /api/kpi-points mengembalikan HTTP ${resp.status} (bukan JSON).`);
            }
            const json = await resp.json();

            if (Array.isArray(json.rules) && json.rules.length > 0) {
                state.rules = json.rules;
                state.rulesLoaded = true;
            }

            if (!resp.ok || json.error) {
                const errMsg = formatDbError(json.error || `HTTP ${resp.status}`, 'memuat data KPI');
                state.lastError = errMsg;
                state.byPeriod.set(pKey, {
                    entries: [],
                    summary: [],
                    auditLogs: json.audit_logs || [],
                    error: errMsg,
                    fetchedAt: Date.now()
                });
                return { rules: getRules(), entries: [], summary: [], auditLogs: json.audit_logs || [], error: errMsg };
            }

            state.lastError = null;
            const record = {
                entries: Array.isArray(json.entries) ? json.entries : [],
                summary: Array.isArray(json.summary) ? json.summary : [],
                auditLogs: Array.isArray(json.audit_logs) ? json.audit_logs : [],
                error: null,
                fetchedAt: Date.now()
            };
            state.byPeriod.set(pKey, record);
            return { rules: getRules(), ...record };
        } catch (err) {
            const errMsg = formatDbError(err, 'memuat data KPI');
            state.lastError = errMsg;
            return { rules: getRules(), entries: [], summary: [], auditLogs: [], error: errMsg };
        }
    }

    async function callMutation(action, payload, actionLabel) {
        const resp = await fetch('/api/kpi-points', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action, payload })
        });
        const ct = resp.headers.get('content-type') || '';
        const json = ct.includes('application/json') ? await resp.json() : null;
        if (!resp.ok || !json || json.error) {
            throw new Error(formatDbError((json && json.error) || `HTTP ${resp.status}`, actionLabel));
        }
        return json.data;
    }

    async function submitEntry(payload) {
        const rule = getRuleByCode(payload.rule_code);
        if (!rule) throw new Error('Jenis aktivitas KPI wajib dipilih.');
        if (!payload.mitra_id) throw new Error('Mitra / pengurus wajib dipilih.');
        if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(payload.periode_bulan || ''))) {
            throw new Error('Periode bulan wajib berformat YYYY-MM.');
        }

        let warning = null;
        if (rule.is_dynamic) {
            const label = String(payload.custom_label || '').trim();
            const evidence = String(payload.evidence_note || '').trim();
            const pts = Number(payload.custom_points) || 0;
            if (!label) throw new Error('Nama / label aktivitas CUSTOM wajib diisi.');
            if (!evidence) throw new Error('Alasan / catatan bukti aktivitas CUSTOM wajib diisi.');
            if (pts <= 0) throw new Error('Poin aktivitas CUSTOM harus lebih besar dari 0.');
            const min = Number(rule.suggested_min_points ?? 5);
            const max = Number(rule.suggested_max_points ?? 40);
            if (pts < min || pts > max) {
                warning = `Catatan: poin ${pts} berada di luar rentang saran (${min}-${max} poin) dan tetap diajukan sebagai PENDING untuk ditinjau admin.`;
            }
        }

        const saved = await callMutation('submit_entry', payload, 'mengajukan aktivitas KPI');
        await fetchPeriodData(payload.periode_bulan, { includeAudit: true });
        return { entry: saved, warning };
    }

    async function reviewEntry({ entryId, periodeBulan, decision, adjustedPoints, reviewNote, reviewedBy }) {
        if (!entryId) throw new Error('ID pengajuan KPI tidak valid.');
        if ((decision === 'APPROVE_ADJUST' || decision === 'REJECT') && !String(reviewNote || '').trim()) {
            throw new Error('Catatan verifikasi wajib diisi untuk Approve & Adjust atau Reject.');
        }
        if (decision === 'APPROVE_ADJUST' && (!(Number(adjustedPoints) > 0))) {
            throw new Error('Poin hasil penyesuaian harus lebih besar dari 0.');
        }
        const saved = await callMutation('review_entry', {
            entry_id: entryId,
            decision,
            adjusted_points: decision === 'APPROVE_ADJUST' ? Number(adjustedPoints) : null,
            review_note: reviewNote || null,
            reviewed_by: reviewedBy || 'admin'
        }, 'memverifikasi pengajuan KPI');

        if (periodeBulan) {
            await fetchPeriodData(periodeBulan, { includeAudit: true });
        }
        return saved;
    }

    async function updateRule(payload, periodeBulan) {
        if (!payload.code) throw new Error('Kode aturan KPI tidak valid.');
        if (!String(payload.reason || '').trim()) {
            throw new Error('Alasan perubahan aturan poin KPI wajib diisi.');
        }
        const saved = await callMutation('update_rule', payload, 'memperbarui aturan poin KPI');
        await fetchPeriodData(periodeBulan || '', { includeAudit: true });
        return saved;
    }

    root.wizKpiEngine = {
        DEFAULT_TRIAL_RULES,
        isTrialPeriod,
        getRules,
        getRuleByCode,
        getPeriodState,
        getApprovedSummaryForMitra,
        getApprovedTotalGlobalPoints,
        formatBreakdown,
        fetchPeriodData,
        submitEntry,
        reviewEntry,
        updateRule
    };
})(typeof window !== 'undefined' ? window : globalThis);
