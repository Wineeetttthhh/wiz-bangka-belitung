/**
 * ============================================================================
 * WAHDAH INSPIRASI ZAKAT (WIZ) BANGKA BELITUNG
 * Browser Allocation Rules Engine & Deterministic Rounding Helper
 * Mirrors: src/lib/allocation.ts
 * ============================================================================
 */
(function (root) {
    'use strict';

    const ALLOCATION_CATEGORIES = [
        { key: 'OPERATIONAL',    label: 'Operasional Amil',         shortLabel: 'Operasional',    color: '#475569', bg: 'bg-slate-50 border-slate-200 text-slate-900',       dot: 'bg-slate-600',   legacyName: 'Operasional',    sort_order: 1 },
        { key: 'BERKAH_HIDAYAH', label: 'Berkah Hidayah (Dakwah)',  shortLabel: 'Berkah Hidayah', color: '#047857', bg: 'bg-emerald-50 border-emerald-200 text-emerald-900', dot: 'bg-emerald-600', legacyName: 'Berkah Hidayah', sort_order: 2 },
        { key: 'BERKAH_JUARA',   label: 'Berkah Juara (Pendidikan)',shortLabel: 'Berkah Juara',   color: '#1d4ed8', bg: 'bg-blue-50 border-blue-200 text-blue-900',          dot: 'bg-blue-600',    legacyName: 'Berkah Juara',   sort_order: 3 },
        { key: 'BERKAH_PEDULI',  label: 'Berkah Peduli (Sosial)',   shortLabel: 'Berkah Peduli',  color: '#d97706', bg: 'bg-amber-50 border-amber-200 text-amber-900',       dot: 'bg-amber-600',   legacyName: 'Berkah Peduli',  sort_order: 4 },
        { key: 'BERKAH_MANDIRI', label: 'Berkah Mandiri (Ekonomi)', shortLabel: 'Berkah Mandiri', color: '#7e22ce', bg: 'bg-purple-50 border-purple-200 text-purple-900',    dot: 'bg-purple-600',  legacyName: 'Berkah Mandiri', sort_order: 5 },
        { key: 'BERKAH_SEHAT',   label: 'Berkah Sehat (Kesehatan)', shortLabel: 'Berkah Sehat',   color: '#be123c', bg: 'bg-rose-50 border-rose-200 text-rose-900',          dot: 'bg-rose-600',    legacyName: 'Berkah Sehat',   sort_order: 6 },
        { key: 'SAVING',         label: 'Dana Saving / Cadangan',   shortLabel: 'Dana Saving',    color: '#0f766e', bg: 'bg-teal-50 border-teal-200 text-teal-900',          dot: 'bg-teal-600',    legacyName: 'Dana Saving',    sort_order: 7 }
    ];

    const CATEGORY_META_MAP = {};
    const ALLOWED_KEYS = new Set();
    ALLOCATION_CATEGORIES.forEach(c => {
        CATEGORY_META_MAP[c.key] = c;
        ALLOWED_KEYS.add(c.key);
    });

    const DEFAULT_2027_GLOBAL_RULE = {
        id: 'seed-2027-global',
        fiscal_year: 2027,
        branch_scope: 'GLOBAL',
        effective_from: '2027-01-01',
        is_active: true,
        notes: 'Seed awal aturan alokasi Infak Umum WIZ Bangka Belitung tahun buku 2027 (total 100.00%).',
        items: [
            { category_key: 'OPERATIONAL',    percentage: 20, sort_order: 1 },
            { category_key: 'BERKAH_HIDAYAH', percentage: 24, sort_order: 2 },
            { category_key: 'BERKAH_JUARA',   percentage: 24, sort_order: 3 },
            { category_key: 'BERKAH_PEDULI',  percentage: 18, sort_order: 4 },
            { category_key: 'BERKAH_MANDIRI', percentage: 5,  sort_order: 5 },
            { category_key: 'BERKAH_SEHAT',   percentage: 5,  sort_order: 6 },
            { category_key: 'SAVING',         percentage: 4,  sort_order: 7 }
        ]
    };

    const STORAGE_KEY_RULES = 'wiz_period_allocation_rules_v1';
    const STORAGE_KEY_AUDIT = 'wiz_allocation_audit_logs_v1';

    function percentToBasisPoints(percent) {
        return Math.round(Number(percent) * 100);
    }

    function normalizeBranchScope(wilayah) {
        const raw = String(wilayah || '').trim().toLowerCase();
        if (!raw || raw === 'semua' || raw === 'global' || raw === 'konsolidasi' || raw === 'wilayah') {
            return 'GLOBAL';
        }
        if (raw.includes('sungailiat') || raw === 'sgl') return 'SUNGAILIAT';
        if (raw.includes('pangkalpinang') || raw === 'pkp') return 'PKP';
        return 'GLOBAL';
    }

    function toIsoDate(value) {
        if (value instanceof Date) {
            const y = value.getFullYear();
            const m = String(value.getMonth() + 1).padStart(2, '0');
            const d = String(value.getDate()).padStart(2, '0');
            return `${y}-${m}-${d}`;
        }
        const str = String(value || '').trim();
        if (/^\d{4}-\d{2}$/.test(str)) return `${str}-01`;
        if (/^\d{4}-\d{2}-\d{2}/.test(str)) return str.slice(0, 10);
        if (/^\d{4}$/.test(str)) return `${str}-01-01`;
        const parsed = new Date(str);
        if (!Number.isNaN(parsed.getTime())) return toIsoDate(parsed);
        return '2027-01-01';
    }

    function validateAllocationItems(items) {
        const errors = [];
        if (!Array.isArray(items) || items.length === 0) {
            return { valid: false, totalPercent: 0, totalBasisPoints: 0, errors: ['Daftar pos alokasi tidak boleh kosong.'], message: 'INVALID — Daftar pos alokasi kosong.' };
        }

        const seen = new Set();
        let totalBps = 0;

        for (let i = 0; i < items.length; i++) {
            const item = items[i];
            const key = String((item && (item.category_key || item.key)) || '').trim().toUpperCase();
            if (!ALLOWED_KEYS.has(key)) {
                errors.push(`Kategori tidak valid: ${key || '(kosong)'}`);
                continue;
            }
            if (seen.has(key)) {
                errors.push(`Kategori duplikat: ${key}`);
                continue;
            }
            seen.add(key);

            const pct = Number(item.percentage !== undefined ? item.percentage : item.percent);
            if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
                errors.push(`Persentase ${key} harus antara 0% dan 100%.`);
                continue;
            }
            const bps = percentToBasisPoints(pct);
            if (Math.abs(pct * 100 - bps) > 1e-6) {
                errors.push(`Persentase ${key} (${pct}%) maksimal 2 angka desimal.`);
            }
            totalBps += bps;
        }

        if (totalBps !== 10000) {
            const diffPct = ((totalBps - 10000) / 100).toFixed(2);
            errors.push(`Total persentase wajib tepat 100.00% (saat ini ${(totalBps / 100).toFixed(2)}%, selisih ${totalBps > 10000 ? '+' : ''}${diffPct}%).`);
        }

        const totalPercent = Number((totalBps / 100).toFixed(2));
        const valid = errors.length === 0 && totalBps === 10000;
        return {
            valid,
            totalPercent,
            totalBasisPoints: totalBps,
            errors,
            message: valid ? 'VALID — Total alokasi tepat 100.00%' : `INVALID — ${errors.join(' ')}`
        };
    }

    function allocateMonthlyInfak(amountIdr, items, options) {
        const opts = options || {};
        const rawAmount = Number(amountIdr);
        if (!Number.isFinite(rawAmount) || rawAmount < 0) {
            throw new Error(`Nominal Infak Umum tidak valid: ${amountIdr}`);
        }
        const validation = validateAllocationItems(items);
        if (!validation.valid) {
            throw new Error(`Aturan alokasi tidak valid: ${validation.message}`);
        }

        const totalAmount = Math.round(rawAmount);
        const ordered = items.slice().sort((a, b) => {
            const od = (a.sort_order || 0) - (b.sort_order || 0);
            if (od !== 0) return od;
            return String(a.category_key).localeCompare(String(b.category_key));
        });

        const lines = ordered.map(item => {
            const key = String(item.category_key).toUpperCase();
            const pctBps = percentToBasisPoints(item.percentage !== undefined ? item.percentage : item.percent);
            const exact = (totalAmount * pctBps) / 10000;
            const base = Math.floor((totalAmount * pctBps) / 10000);
            const meta = CATEGORY_META_MAP[key];
            return {
                category_key: key,
                label: meta ? meta.label : key,
                percentage: Number((pctBps / 100).toFixed(2)),
                sort_order: item.sort_order || 0,
                exact_amount: exact,
                base_amount: base,
                rounding_adjustment: 0,
                amount_idr: base
            };
        });

        const sumBase = lines.reduce((acc, l) => acc + l.base_amount, 0);
        const remainder = totalAmount - sumBase;
        let remainderTarget = null;

        if (remainder !== 0 && lines.length > 0) {
            const strategy = opts.remainderStrategy || 'SAVING';
            let targetIdx = -1;
            if (strategy === 'SAVING') {
                targetIdx = lines.findIndex(l => l.category_key === 'SAVING');
            }
            if (targetIdx === -1) {
                let bestIdx = 0;
                for (let i = 1; i < lines.length; i++) {
                    const curr = lines[i];
                    const best = lines[bestIdx];
                    if (curr.percentage > best.percentage) {
                        bestIdx = i;
                    } else if (curr.percentage === best.percentage) {
                        if (curr.sort_order < best.sort_order) {
                            bestIdx = i;
                        } else if (curr.sort_order === best.sort_order && curr.category_key.localeCompare(best.category_key) < 0) {
                            bestIdx = i;
                        }
                    }
                }
                targetIdx = bestIdx;
            }
            lines[targetIdx].rounding_adjustment = remainder;
            lines[targetIdx].amount_idr += remainder;
            remainderTarget = lines[targetIdx].category_key;
        }

        return {
            total_amount_idr: totalAmount,
            allocated_total_idr: lines.reduce((acc, l) => acc + l.amount_idr, 0),
            remainder_idr: remainder,
            remainder_target: remainderTarget,
            lines
        };
    }

    function resolveEffectiveRule(rules, params) {
        const p = params || {};
        const scope = normalizeBranchScope(p.branchScope);
        const targetDate = toIsoDate(p.date || new Date());

        const active = (Array.isArray(rules) ? rules : []).filter(
            r => r && r.is_active !== false && Array.isArray(r.items) && validateAllocationItems(r.items).valid
        );

        const pickLatest = (list) => {
            const eligible = list.filter(r => toIsoDate(r.effective_from) <= targetDate);
            if (!eligible.length) return null;
            eligible.sort((a, b) => {
                const cmp = toIsoDate(b.effective_from).localeCompare(toIsoDate(a.effective_from));
                if (cmp !== 0) return cmp;
                return (Number(b.fiscal_year) || 0) - (Number(a.fiscal_year) || 0);
            });
            return eligible[0];
        };

        if (scope !== 'GLOBAL') {
            const branchRule = pickLatest(active.filter(r => r.branch_scope === scope));
            if (branchRule) return branchRule;
        }
        const globalRule = pickLatest(active.filter(r => r.branch_scope === 'GLOBAL'));
        if (globalRule) return globalRule;
        return JSON.parse(JSON.stringify(DEFAULT_2027_GLOBAL_RULE));
    }

    function getOperationalTargetPercent(rules, params) {
        const requestedScope = normalizeBranchScope(params && params.branchScope);
        const rule = resolveEffectiveRule(rules, params);
        const opItem = (rule.items || []).find(i => i.category_key === 'OPERATIONAL');
        return {
            percent: opItem ? Number(opItem.percentage) : 0,
            fiscalYear: Number(rule.fiscal_year) || 2027,
            branchScope: requestedScope,
            sourceScope: rule.branch_scope || 'GLOBAL',
            effectiveFrom: toIsoDate(rule.effective_from),
            ruleId: rule.id || null
        };
    }

    function getDefaultMitraRate(date) {
        const iso = toIsoDate(date || new Date());
        return iso >= '2027-01-01' ? 10 : 6;
    }

    function splitOperationalPool(input) {
        const inp = input || {};
        const totalOpsIdr = Math.max(0, Math.round(Number(inp.totalOpsIdr) || 0));
        const targetOpsPercent = inp.targetOpsPercent !== undefined ? Number(inp.targetOpsPercent) : 20;
        const mitraFixedPercent = inp.mitraFixedPercent !== undefined
            ? Number(inp.mitraFixedPercent)
            : getDefaultMitraRate(inp.date);
        const kpiPoolPercent = Math.max(0, Number((targetOpsPercent - mitraFixedPercent).toFixed(2)));
        const mitraFixedFeeIdr = inp.mitraFixedFeeIdr !== undefined
            ? Math.max(0, Math.round(Number(inp.mitraFixedFeeIdr) || 0))
            : (targetOpsPercent > 0 ? Math.round((totalOpsIdr * mitraFixedPercent) / targetOpsPercent) : 0);
        const kpiPoolIdr = Math.max(0, totalOpsIdr - mitraFixedFeeIdr);
        return { totalOpsIdr, targetOpsPercent, mitraFixedPercent, mitraFixedFeeIdr, kpiPoolPercent, kpiPoolIdr };
    }

    function computeOperationalKpiMetrics(input) {
        const targetPercent = Number(input && input.targetPercent) || 0;
        const actualIncomeIdr = Math.max(0, Math.round(Number(input && input.actualIncomeIdr) || 0));
        const actualOperationalIdr = Math.max(0, Math.round(Number(input && input.actualOperationalIdr) || 0));
        const targetBudgetIdr = Math.round((actualIncomeIdr * percentToBasisPoints(targetPercent)) / 10000);
        const actualPercent = actualIncomeIdr > 0 ? Number(((actualOperationalIdr / actualIncomeIdr) * 100).toFixed(2)) : 0;
        const varianceIdr = actualOperationalIdr - targetBudgetIdr;
        const variancePercent = Number((actualPercent - targetPercent).toFixed(2));
        let status = 'NO_INCOME';
        if (actualIncomeIdr > 0) {
            status = actualOperationalIdr <= targetBudgetIdr ? 'UNDER_OR_ON_TARGET' : 'OVER_TARGET';
        }
        return { targetPercent, targetBudgetIdr, actualIncomeIdr, actualOperationalIdr, actualPercent, varianceIdr, variancePercent, status };
    }

    // ─── LocalStorage Cache + Supabase Cloud Sync ────────────────────────────
    function loadLocalRules() {
        try {
            const raw = root.localStorage ? root.localStorage.getItem(STORAGE_KEY_RULES) : null;
            const parsed = raw ? JSON.parse(raw) : null;
            if (Array.isArray(parsed) && parsed.length > 0) return parsed;
        } catch (e) {}
        return [JSON.parse(JSON.stringify(DEFAULT_2027_GLOBAL_RULE))];
    }

    function saveLocalRules(rules) {
        try {
            if (root.localStorage) root.localStorage.setItem(STORAGE_KEY_RULES, JSON.stringify(rules));
        } catch (e) {}
    }

    function loadLocalAuditLogs() {
        try {
            const raw = root.localStorage ? root.localStorage.getItem(STORAGE_KEY_AUDIT) : null;
            const parsed = raw ? JSON.parse(raw) : null;
            if (Array.isArray(parsed)) return parsed;
        } catch (e) {}
        return [];
    }

    function saveLocalAuditLogs(logs) {
        try {
            if (root.localStorage) root.localStorage.setItem(STORAGE_KEY_AUDIT, JSON.stringify(logs));
        } catch (e) {}
    }

    async function fetchRulesFromCloud() {
        if (!root.wizSupabase || !root.wizSupabase.isConfigured()) {
            return { rules: loadLocalRules(), source: 'local' };
        }

        // 1. Coba tabel skema baru: allocation_rules + allocation_rule_items
        try {
            const rRes = await root.wizSupabase.select('allocation_rules', {
                select: 'id,fiscal_year,branch_scope,effective_from,is_active,notes,created_at,updated_at',
                order: 'fiscal_year.desc,effective_from.desc'
            });
            if (rRes && !rRes.error && Array.isArray(rRes.data) && rRes.data.length > 0) {
                const iRes = await root.wizSupabase.select('allocation_rule_items', {
                    select: 'id,rule_id,category_key,percentage,sort_order',
                    order: 'sort_order.asc'
                });
                const itemsByRule = {};
                if (iRes && !iRes.error && Array.isArray(iRes.data)) {
                    iRes.data.forEach(it => {
                        if (!itemsByRule[it.rule_id]) itemsByRule[it.rule_id] = [];
                        itemsByRule[it.rule_id].push({
                            id: it.id,
                            rule_id: it.rule_id,
                            category_key: it.category_key,
                            percentage: Number(it.percentage),
                            sort_order: Number(it.sort_order) || 0
                        });
                    });
                }
                const mapped = rRes.data.map(r => ({
                    id: r.id,
                    fiscal_year: Number(r.fiscal_year),
                    branch_scope: r.branch_scope,
                    effective_from: toIsoDate(r.effective_from),
                    is_active: Boolean(r.is_active),
                    notes: r.notes || null,
                    created_at: r.created_at,
                    updated_at: r.updated_at,
                    items: (itemsByRule[r.id] || []).sort((a, b) => a.sort_order - b.sort_order)
                })).filter(r => r.items.length > 0);

                if (mapped.length > 0) {
                    saveLocalRules(mapped);
                    return { rules: mapped, source: 'supabase_tables' };
                }
            }
        } catch (e) {}

        // 2. Fallback: site_settings key 'period_allocation_rules'
        try {
            const ssRes = await root.wizSupabase.select('site_settings', {
                filter: 'key=eq.period_allocation_rules'
            });
            if (ssRes && !ssRes.error && Array.isArray(ssRes.data) && ssRes.data[0] && Array.isArray(ssRes.data[0].value) && ssRes.data[0].value.length > 0) {
                saveLocalRules(ssRes.data[0].value);
                return { rules: ssRes.data[0].value, source: 'site_settings' };
            }
        } catch (e) {}

        return { rules: loadLocalRules(), source: 'local_seed' };
    }

    async function fetchAuditLogsFromCloud() {
        if (!root.wizSupabase || !root.wizSupabase.isConfigured()) {
            return { logs: loadLocalAuditLogs(), source: 'local' };
        }
        try {
            const res = await root.wizSupabase.select('allocation_audit_logs', {
                order: 'changed_at.desc',
                limit: 100
            });
            if (res && !res.error && Array.isArray(res.data)) {
                saveLocalAuditLogs(res.data);
                return { logs: res.data, source: 'supabase_tables' };
            }
        } catch (e) {}

        try {
            const ssRes = await root.wizSupabase.select('site_settings', {
                filter: 'key=eq.allocation_audit_logs'
            });
            if (ssRes && !ssRes.error && Array.isArray(ssRes.data) && ssRes.data[0] && Array.isArray(ssRes.data[0].value)) {
                saveLocalAuditLogs(ssRes.data[0].value);
                return { logs: ssRes.data[0].value, source: 'site_settings' };
            }
        } catch (e) {}

        return { logs: loadLocalAuditLogs(), source: 'local' };
    }

    async function saveRuleWithAudit(payload) {
        const fiscalYear = Number(payload.fiscal_year);
        const branchScope = normalizeBranchScope(payload.branch_scope);
        const effectiveFrom = toIsoDate(payload.effective_from);
        const isActive = payload.is_active !== false;
        const notes = payload.notes ? String(payload.notes).trim() : null;
        const reason = String(payload.reason || '').trim();
        const changedBy = String(payload.changed_by || 'Admin').trim();

        if (!Number.isInteger(fiscalYear) || fiscalYear < 2020 || fiscalYear > 2100) {
            throw new Error('Tahun buku (fiscal_year) tidak valid.');
        }
        if (reason.length < 3) {
            throw new Error('Alasan perubahan (reason) wajib diisi minimal 3 karakter.');
        }

        const normalizedItems = (payload.items || []).map((it, idx) => ({
            category_key: String(it.category_key || '').trim().toUpperCase(),
            percentage: Number(Number(it.percentage).toFixed(2)),
            sort_order: Number(it.sort_order) || (idx + 1)
        }));

        const validation = validateAllocationItems(normalizedItems);
        if (!validation.valid) {
            throw new Error(validation.message);
        }

        // Ambil aturan eksisting untuk old_payload
        const localRules = loadLocalRules();
        const existingIdx = localRules.findIndex(
            r => Number(r.fiscal_year) === fiscalYear &&
                 r.branch_scope === branchScope &&
                 toIsoDate(r.effective_from) === effectiveFrom
        );
        const oldRule = existingIdx >= 0 ? JSON.parse(JSON.stringify(localRules[existingIdx])) : null;
        const nowIso = new Date().toISOString();
        const ruleId = (oldRule && oldRule.id && !String(oldRule.id).startsWith('seed-'))
            ? oldRule.id
            : (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `rule-${Date.now()}`);

        let savedRule = {
            id: ruleId,
            fiscal_year: fiscalYear,
            branch_scope: branchScope,
            effective_from: effectiveFrom,
            is_active: isActive,
            notes,
            items: normalizedItems,
            updated_at: nowIso
        };

        let cloudMode = 'local_only';

        // 1. Coba RPC atomik server-side di Supabase (jika migrasi sudah dijalankan)
        if (root.wizSupabase && root.wizSupabase.isConfigured()) {
            const rpcRes = await root.wizSupabase.rpc('save_allocation_rule_with_audit', {
                p_fiscal_year: fiscalYear,
                p_branch_scope: branchScope,
                p_effective_from: effectiveFrom,
                p_is_active: isActive,
                p_notes: notes,
                p_items: normalizedItems,
                p_reason: reason,
                p_changed_by: changedBy
            });

            if (rpcRes && !rpcRes.error && rpcRes.data) {
                savedRule = {
                    ...savedRule,
                    ...rpcRes.data,
                    effective_from: toIsoDate(rpcRes.data.effective_from || effectiveFrom),
                    items: Array.isArray(rpcRes.data.items) ? rpcRes.data.items : normalizedItems
                };
                cloudMode = 'supabase_rpc';
            } else {
                // 2. Fallback ke site_settings bila migrasi SQL belum dieksekusi di cloud
                cloudMode = 'site_settings_fallback';
                savedRule.cloudWarning = rpcRes && rpcRes.error ? String(rpcRes.error) : null;
            }
        }

        // Update local cache
        const updatedRules = loadLocalRules();
        const matchIdx = updatedRules.findIndex(
            r => Number(r.fiscal_year) === fiscalYear &&
                 r.branch_scope === branchScope &&
                 toIsoDate(r.effective_from) === effectiveFrom
        );
        if (matchIdx >= 0) {
            updatedRules[matchIdx] = savedRule;
        } else {
            updatedRules.unshift(savedRule);
        }
        saveLocalRules(updatedRules);

        const auditEntry = {
            id: (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `audit-${Date.now()}`),
            rule_id: savedRule.id,
            branch_scope: branchScope,
            fiscal_year: fiscalYear,
            old_payload: oldRule,
            new_payload: savedRule,
            reason,
            changed_by: changedBy,
            changed_at: nowIso
        };

        const logs = loadLocalAuditLogs();
        if (cloudMode !== 'supabase_rpc') {
            logs.unshift(auditEntry);
            saveLocalAuditLogs(logs.slice(0, 200));

            if (root.wizSupabase && root.wizSupabase.isConfigured()) {
                await root.wizSupabase.upsert('site_settings', {
                    key: 'period_allocation_rules',
                    value: updatedRules,
                    updated_at: nowIso
                }).catch(() => {});
                await root.wizSupabase.upsert('site_settings', {
                    key: 'allocation_audit_logs',
                    value: logs.slice(0, 200),
                    updated_at: nowIso
                }).catch(() => {});
            }
        } else {
            await fetchAuditLogsFromCloud().catch(() => {});
        }

        if (typeof root.dispatchEvent === 'function' && typeof CustomEvent !== 'undefined') {
            root.dispatchEvent(new CustomEvent('wiz-allocation-rules-changed', { detail: { rule: savedRule, audit: auditEntry } }));
        }

        return { rule: savedRule, audit: auditEntry, cloudMode };
    }

    root.wizAllocationEngine = {
        ALLOCATION_CATEGORIES,
        CATEGORY_META_MAP,
        DEFAULT_2027_GLOBAL_RULE,
        STORAGE_KEY_RULES,
        STORAGE_KEY_AUDIT,
        normalizeBranchScope,
        percentToBasisPoints,
        toIsoDate,
        validateAllocationItems,
        allocateMonthlyInfak,
        resolveEffectiveRule,
        getOperationalTargetPercent,
        getDefaultMitraRate,
        splitOperationalPool,
        computeOperationalKpiMetrics,
        loadLocalRules,
        saveLocalRules,
        loadLocalAuditLogs,
        fetchRulesFromCloud,
        fetchAuditLogsFromCloud,
        saveRuleWithAudit
    };
})(typeof window !== 'undefined' ? window : globalThis);
