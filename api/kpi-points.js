/**
 * ============================================================================
 * WAHDAH INSPIRASI ZAKAT (WIZ) BANGKA BELITUNG
 * Vercel Serverless API: /api/kpi-points
 * Master Aturan KPI, Pengajuan PENDING, Verifikasi (Approve / Adjust / Reject) & Audit Log
 * Mengikuti pola keamanan & error eksplisit api/program-allocations.js
 * ============================================================================
 */

const SUPABASE_RAW_URL = process.env.SUPABASE_URL || 'https://dbyqvtfqgutqiuglcsmd.supabase.co';
const SUPABASE_URL = SUPABASE_RAW_URL.endsWith('/rest/v1')
    ? SUPABASE_RAW_URL.replace(/\/$/, '')
    : `${SUPABASE_RAW_URL.replace(/\/$/, '')}/rest/v1`;
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY || process.env.SUPABASE_KEY || 'sb_publishable__d2nTNNx6bCo2wyfJNNJ-w_ISKmXmkx';
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';

function buildHeaders(useServiceRole, authHeader) {
    const headers = {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        'Cache-Control': 'no-cache, no-store, must-revalidate'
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

export default async function handler(req, res) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');

    if (req.method === 'OPTIONS') return res.status(200).end();

    const authHeader = req.headers['authorization'] || '';
    const hasCallerJwt = /^Bearer\s+eyJ/i.test(authHeader);

    if (req.method === 'GET') {
        const periodeBulan = req.query?.periode_bulan ? String(req.query.periode_bulan).trim() : null;
        const includeAudit = req.query?.audit === '1';

        const readRulesHeaders = buildHeaders(false, authHeader);
        const privHeaders = hasCallerJwt
            ? buildHeaders(false, authHeader)
            : buildHeaders(Boolean(SUPABASE_SERVICE_KEY), authHeader);

        try {
            const rulesRes = await fetch(
                `${SUPABASE_URL}/kpi_point_rules?select=*&order=sort_order.asc,code.asc`,
                { headers: readRulesHeaders }
            );
            if (!rulesRes.ok) {
                const errText = await rulesRes.text();
                return res.status(rulesRes.status).json({
                    data: null,
                    error: { status: rulesRes.status, message: `Gagal membaca kpi_point_rules: ${errText}` }
                });
            }
            const rules = await rulesRes.json();

            const entryFilter = periodeBulan && /^\d{4}-(0[1-9]|1[0-2])$/.test(periodeBulan)
                ? `&periode_bulan=eq.${encodeURIComponent(periodeBulan)}`
                : '';

            const [entriesRes, summaryRes] = await Promise.all([
                fetch(`${SUPABASE_URL}/kpi_entries?select=*${entryFilter}&order=created_at.desc&limit=200`, { headers: privHeaders }),
                fetch(`${SUPABASE_URL}/v_kpi_monthly_approved_summary?select=*${entryFilter}`, { headers: privHeaders })
            ]);

            let entries = [];
            let summary = [];
            let privError = null;

            if (!entriesRes.ok) {
                const txt = await entriesRes.text();
                privError = `Gagal membaca kpi_entries (HTTP ${entriesRes.status}): ${txt}`;
            } else {
                entries = await entriesRes.json();
            }

            if (!summaryRes.ok) {
                const txt = await summaryRes.text();
                privError = privError || `Gagal membaca v_kpi_monthly_approved_summary (HTTP ${summaryRes.status}): ${txt}`;
            } else {
                summary = await summaryRes.json();
            }

            let auditLogs = null;
            if (includeAudit) {
                const aRes = await fetch(
                    `${SUPABASE_URL}/kpi_audit_logs?select=*&order=changed_at.desc&limit=50`,
                    { headers: privHeaders }
                );
                if (aRes.ok) auditLogs = await aRes.json();
            }

            if (privError) {
                return res.status(hasCallerJwt || SUPABASE_SERVICE_KEY ? 500 : 403).json({
                    rules,
                    entries: [],
                    summary: [],
                    audit_logs: auditLogs,
                    error: { message: privError }
                });
            }

            return res.status(200).json({
                rules,
                entries,
                summary,
                audit_logs: auditLogs,
                error: null
            });
        } catch (err) {
            return res.status(500).json({
                data: null,
                error: { status: 500, message: err?.message || 'Internal error reading KPI data' }
            });
        }
    }

    if (req.method === 'POST') {
        const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
        const { action, payload } = body;

        if (!action || !payload) {
            return res.status(400).json({
                data: null,
                error: { status: 400, message: 'Parameter action dan payload wajib diisi.' }
            });
        }

        const headers = hasCallerJwt
            ? buildHeaders(false, authHeader)
            : buildHeaders(Boolean(SUPABASE_SERVICE_KEY), authHeader);

        let rpcName = null;
        let rpcBody = null;

        if (action === 'submit_entry') {
            rpcName = 'submit_kpi_entry';
            rpcBody = {
                p_mitra_id: payload.mitra_id,
                p_periode_bulan: payload.periode_bulan,
                p_activity_date: payload.activity_date || null,
                p_rule_code: payload.rule_code,
                p_qty: Number(payload.qty) || 1,
                p_custom_points: payload.custom_points !== undefined && payload.custom_points !== null && payload.custom_points !== ''
                    ? Number(payload.custom_points)
                    : null,
                p_custom_label: payload.custom_label || null,
                p_evidence_note: payload.evidence_note || null,
                p_submitted_by: payload.submitted_by || 'admin'
            };
        } else if (action === 'review_entry') {
            rpcName = 'review_kpi_entry';
            rpcBody = {
                p_entry_id: payload.entry_id,
                p_decision: payload.decision,
                p_adjusted_points: payload.adjusted_points !== undefined && payload.adjusted_points !== null && payload.adjusted_points !== ''
                    ? Number(payload.adjusted_points)
                    : null,
                p_review_note: payload.review_note || null,
                p_reviewed_by: payload.reviewed_by || 'admin'
            };
        } else if (action === 'update_rule') {
            rpcName = 'mutate_kpi_point_rule';
            rpcBody = {
                p_code: payload.code,
                p_default_points: payload.default_points !== undefined && payload.default_points !== null
                    ? Number(payload.default_points)
                    : null,
                p_label: payload.label || null,
                p_description: payload.description !== undefined ? payload.description : null,
                p_suggested_min_points: payload.suggested_min_points !== undefined && payload.suggested_min_points !== null && payload.suggested_min_points !== ''
                    ? Number(payload.suggested_min_points)
                    : null,
                p_suggested_max_points: payload.suggested_max_points !== undefined && payload.suggested_max_points !== null && payload.suggested_max_points !== ''
                    ? Number(payload.suggested_max_points)
                    : null,
                p_is_active: payload.is_active !== undefined ? Boolean(payload.is_active) : null,
                p_reason: payload.reason || null,
                p_changed_by: payload.changed_by || 'admin'
            };
        } else {
            return res.status(400).json({
                data: null,
                error: { status: 400, message: `Action tidak dikenal: ${action}` }
            });
        }

        try {
            const rpcRes = await fetch(`${SUPABASE_URL}/rpc/${rpcName}`, {
                method: 'POST',
                headers,
                body: JSON.stringify(rpcBody)
            });
            const text = await rpcRes.text();
            let parsed = null;
            try { parsed = text ? JSON.parse(text) : null; } catch (_) {}

            if (!rpcRes.ok) {
                const msg = (parsed && (parsed.message || parsed.error)) ? (parsed.message || parsed.error) : (text || `HTTP ${rpcRes.status}`);
                return res.status(rpcRes.status).json({
                    data: null,
                    error: { status: rpcRes.status, message: msg }
                });
            }

            // Auto-approve saat input dilakukan langsung oleh Admin (tidak perlu kerja dua kali)
            let finalData = parsed;
            if (action === 'submit_entry' && finalData && finalData.id && finalData.status === 'PENDING' && payload.auto_approve !== false) {
                const approveRes = await fetch(`${SUPABASE_URL}/rpc/review_kpi_entry`, {
                    method: 'POST',
                    headers,
                    body: JSON.stringify({
                        p_entry_id: finalData.id,
                        p_decision: 'APPROVE',
                        p_adjusted_points: null,
                        p_review_note: 'Langsung disetujui saat diinput Admin',
                        p_reviewed_by: payload.submitted_by || 'admin'
                    })
                });
                const approveText = await approveRes.text();
                let approveParsed = null;
                try { approveParsed = approveText ? JSON.parse(approveText) : null; } catch (_) {}
                if (!approveRes.ok) {
                    const aMsg = (approveParsed && (approveParsed.message || approveParsed.error))
                        ? (approveParsed.message || approveParsed.error)
                        : (approveText || `HTTP ${approveRes.status}`);
                    return res.status(approveRes.status).json({
                        data: finalData,
                        error: { status: approveRes.status, message: `KPI tersimpan sebagai PENDING, namun gagal auto-approve: ${aMsg}` }
                    });
                }
                finalData = approveParsed || finalData;
            }

            return res.status(200).json({ data: finalData, error: null });
        } catch (err) {
            return res.status(500).json({
                data: null,
                error: { status: 500, message: err?.message || `Internal error calling ${rpcName}` }
            });
        }
    }

    return res.status(405).json({ data: null, error: { message: 'Method not allowed' } });
}
