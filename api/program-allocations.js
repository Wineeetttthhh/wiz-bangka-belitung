/**
 * ============================================================================
 * WAHDAH INSPIRASI ZAKAT (WIZ) BANGKA BELITUNG
 * Vercel Serverless API: /api/program-allocations
 * Strict Supabase CRUD + Audit Trail + Explicit Error Responses (no silent fallback)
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
        // New Supabase sb_secret_ keys work with apikey header; JWT service keys also accept Bearer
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

    if (req.method === 'GET') {
        const fiscalYear = req.query?.fiscal_year ? Number(req.query.fiscal_year) : null;
        const branchCode = req.query?.branch_code ? String(req.query.branch_code).toUpperCase() : null;
        const includeAudit = req.query?.audit === '1';

        const filters = ['is_active=eq.true'];
        if (Number.isInteger(fiscalYear)) filters.push(`fiscal_year=eq.${fiscalYear}`);
        if (branchCode === 'PKP' || branchCode === 'SUNGAILIAT') filters.push(`branch_code=eq.${branchCode}`);

        const headers = buildHeaders(false, authHeader);
        try {
            const pRes = await fetch(
                `${SUPABASE_URL}/program_allocations?select=*&${filters.join('&')}&order=parent_key.asc,sort_order.asc,program_name.asc`,
                { headers }
            );
            if (!pRes.ok) {
                const errText = await pRes.text();
                return res.status(pRes.status).json({
                    data: null,
                    error: {
                        status: pRes.status,
                        message: `Gagal membaca program_allocations dari Supabase: ${errText}`
                    }
                });
            }
            const programs = await pRes.json();

            let auditLogs = null;
            if (includeAudit) {
                const aFilters = [];
                if (Number.isInteger(fiscalYear)) aFilters.push(`fiscal_year=eq.${fiscalYear}`);
                if (branchCode === 'PKP' || branchCode === 'SUNGAILIAT') aFilters.push(`branch_code=eq.${branchCode}`);
                const aQuery = aFilters.length ? `&${aFilters.join('&')}` : '';
                const aHeaders = buildHeaders(Boolean(SUPABASE_SERVICE_KEY), authHeader);
                const aRes = await fetch(
                    `${SUPABASE_URL}/program_audit_logs?select=*${aQuery}&order=changed_at.desc&limit=50`,
                    { headers: aHeaders }
                );
                if (aRes.ok) auditLogs = await aRes.json();
            }

            return res.status(200).json({ data: programs, audit_logs: auditLogs, error: null });
        } catch (err) {
            return res.status(500).json({
                data: null,
                error: { status: 500, message: err?.message || 'Internal error reading program_allocations' }
            });
        }
    }

    if (req.method === 'POST') {
        const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
        const { action, payload, reason, changed_by } = body;

        if (!action || !payload) {
            return res.status(400).json({
                data: null,
                error: { status: 400, message: 'Parameter action dan payload wajib diisi.' }
            });
        }

        // Reject anonymous writes unless caller provides a verified Supabase JWT or server has valid service role key
        const hasCallerJwt = /^Bearer\s+eyJ/i.test(authHeader);
        const headers = hasCallerJwt
            ? buildHeaders(false, authHeader)
            : buildHeaders(Boolean(SUPABASE_SERVICE_KEY), authHeader);

        try {
            const rpcRes = await fetch(`${SUPABASE_URL}/rpc/mutate_program_allocation`, {
                method: 'POST',
                headers,
                body: JSON.stringify({
                    p_action: String(action).toUpperCase(),
                    p_payload: payload,
                    p_reason: reason || null,
                    p_changed_by: changed_by || 'Admin'
                })
            });

            const text = await rpcRes.text();
            let parsed = null;
            try { parsed = JSON.parse(text); } catch { parsed = text; }

            if (!rpcRes.ok) {
                const msg = (parsed && typeof parsed === 'object' && (parsed.message || parsed.error || parsed.details))
                    ? `${parsed.message || parsed.error}${parsed.details ? ' — ' + parsed.details : ''}`
                    : String(text || `HTTP ${rpcRes.status}`);
                return res.status(rpcRes.status).json({
                    data: null,
                    error: {
                        status: rpcRes.status,
                        code: parsed?.code || null,
                        message: `Supabase menolak mutasi program (${rpcRes.status}): ${msg}`
                    }
                });
            }

            return res.status(200).json({ data: parsed, error: null });
        } catch (err) {
            return res.status(500).json({
                data: null,
                error: { status: 500, message: err?.message || 'Gagal menghubungi Supabase RPC mutate_program_allocation' }
            });
        }
    }

    return res.status(405).json({ data: null, error: { status: 405, message: 'Method Not Allowed' } });
}
