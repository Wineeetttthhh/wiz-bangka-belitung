/**
 * ============================================================================
 * WAHDAH INSPIRASI ZAKAT (WIZ) BANGKA BELITUNG
 * Allocation Rules Engine, Deterministic Monthly Rounding & KPI Helpers
 * ============================================================================
 */

export type BranchScope = 'GLOBAL' | 'PKP' | 'SUNGAILIAT';

export type AllocationCategoryKey =
    | 'OPERATIONAL'
    | 'BERKAH_HIDAYAH'
    | 'BERKAH_JUARA'
    | 'BERKAH_PEDULI'
    | 'BERKAH_MANDIRI'
    | 'BERKAH_SEHAT'
    | 'SAVING';

export interface AllocationRuleItem {
    id?: string;
    rule_id?: string;
    category_key: AllocationCategoryKey;
    percentage: number;
    sort_order: number;
}

export interface AllocationRule {
    id?: string;
    fiscal_year: number;
    branch_scope: BranchScope;
    effective_from: string; // YYYY-MM-DD
    is_active: boolean;
    notes?: string | null;
    items: AllocationRuleItem[];
    created_at?: string;
    updated_at?: string;
}

export interface AllocationValidationResult {
    valid: boolean;
    totalPercent: number;
    totalBasisPoints: number;
    errors: string[];
    message: string;
}

export interface MonthlyAllocationLine {
    category_key: AllocationCategoryKey;
    label: string;
    percentage: number;
    sort_order: number;
    exact_amount: number;
    base_amount: number;
    rounding_adjustment: number;
    amount_idr: number;
}

export interface MonthlyAllocationResult {
    total_amount_idr: number;
    allocated_total_idr: number;
    remainder_idr: number;
    remainder_target: AllocationCategoryKey | null;
    lines: MonthlyAllocationLine[];
}

export interface AllocationCategoryMeta {
    key: AllocationCategoryKey;
    label: string;
    shortLabel: string;
    color: string;
    badgeClass: string;
    dotClass: string;
    isOperational?: boolean;
    isSaving?: boolean;
    legacyName?: string;
}

export const ALLOCATION_CATEGORIES: readonly AllocationCategoryMeta[] = [
    {
        key: 'OPERATIONAL',
        label: 'Operasional Amil',
        shortLabel: 'Operasional',
        color: '#475569',
        badgeClass: 'bg-slate-50 border-slate-200 text-slate-900',
        dotClass: 'bg-slate-600',
        isOperational: true,
        legacyName: 'Operasional',
    },
    {
        key: 'BERKAH_HIDAYAH',
        label: 'Berkah Hidayah (Dakwah)',
        shortLabel: 'Berkah Hidayah',
        color: '#047857',
        badgeClass: 'bg-emerald-50 border-emerald-200 text-emerald-900',
        dotClass: 'bg-emerald-600',
        legacyName: 'Berkah Hidayah',
    },
    {
        key: 'BERKAH_JUARA',
        label: 'Berkah Juara (Pendidikan)',
        shortLabel: 'Berkah Juara',
        color: '#1d4ed8',
        badgeClass: 'bg-blue-50 border-blue-200 text-blue-900',
        dotClass: 'bg-blue-600',
        legacyName: 'Berkah Juara',
    },
    {
        key: 'BERKAH_PEDULI',
        label: 'Berkah Peduli (Sosial)',
        shortLabel: 'Berkah Peduli',
        color: '#d97706',
        badgeClass: 'bg-amber-50 border-amber-200 text-amber-900',
        dotClass: 'bg-amber-600',
        legacyName: 'Berkah Peduli',
    },
    {
        key: 'BERKAH_MANDIRI',
        label: 'Berkah Mandiri (Ekonomi)',
        shortLabel: 'Berkah Mandiri',
        color: '#7e22ce',
        badgeClass: 'bg-purple-50 border-purple-200 text-purple-900',
        dotClass: 'bg-purple-600',
        legacyName: 'Berkah Mandiri',
    },
    {
        key: 'BERKAH_SEHAT',
        label: 'Berkah Sehat (Kesehatan)',
        shortLabel: 'Berkah Sehat',
        color: '#be123c',
        badgeClass: 'bg-rose-50 border-rose-200 text-rose-900',
        dotClass: 'bg-rose-600',
        legacyName: 'Berkah Sehat',
    },
    {
        key: 'SAVING',
        label: 'Dana Saving / Cadangan',
        shortLabel: 'Dana Saving',
        color: '#0f766e',
        badgeClass: 'bg-teal-50 border-teal-200 text-teal-900',
        dotClass: 'bg-teal-600',
        isSaving: true,
        legacyName: 'Dana Saving',
    },
] as const;

export const ALLOWED_CATEGORY_KEYS = new Set<AllocationCategoryKey>(
    ALLOCATION_CATEGORIES.map((c) => c.key)
);

export const CATEGORY_META_MAP: Record<AllocationCategoryKey, AllocationCategoryMeta> =
    Object.fromEntries(ALLOCATION_CATEGORIES.map((c) => [c.key, c])) as Record<
        AllocationCategoryKey,
        AllocationCategoryMeta
    >;

/**
 * Seed awal aturan alokasi GLOBAL tahun buku 2027 (total = 100.00%).
 */
export const DEFAULT_2027_GLOBAL_RULE: AllocationRule = {
    id: 'seed-2027-global',
    fiscal_year: 2027,
    branch_scope: 'GLOBAL',
    effective_from: '2027-01-01',
    is_active: true,
    notes: 'Seed awal aturan alokasi Infak Umum WIZ Bangka Belitung tahun buku 2027 (total 100.00%).',
    items: [
        { category_key: 'OPERATIONAL', percentage: 20, sort_order: 1 },
        { category_key: 'BERKAH_HIDAYAH', percentage: 24, sort_order: 2 },
        { category_key: 'BERKAH_JUARA', percentage: 24, sort_order: 3 },
        { category_key: 'BERKAH_PEDULI', percentage: 18, sort_order: 4 },
        { category_key: 'BERKAH_MANDIRI', percentage: 5, sort_order: 5 },
        { category_key: 'BERKAH_SEHAT', percentage: 5, sort_order: 6 },
        { category_key: 'SAVING', percentage: 4, sort_order: 7 },
    ],
};

/**
 * Normalisasi nama wilayah UI menjadi branch_scope database.
 */
export function normalizeBranchScope(wilayah?: string | null): BranchScope {
    const raw = String(wilayah ?? '').trim().toLowerCase();
    if (!raw || raw === 'semua' || raw === 'global' || raw === 'konsolidasi' || raw === 'wilayah') {
        return 'GLOBAL';
    }
    if (raw.includes('sungailiat') || raw === 'sgl') {
        return 'SUNGAILIAT';
    }
    if (raw.includes('pangkalpinang') || raw === 'pkp') {
        return 'PKP';
    }
    return 'GLOBAL';
}

/**
 * Konversi persentase ke basis points (1% = 100 bps, 100.00% = 10000 bps)
 * untuk menghindari floating-point drift.
 */
export function percentToBasisPoints(percent: number): number {
    return Math.round(Number(percent) * 100);
}

/**
 * Validasi aturan alokasi:
 * - item wajib ada dan tidak boleh kosong
 * - category_key harus valid & tidak duplikat
 * - percentage berada di rentang 0..100 dengan presisi maksimal 2 desimal
 * - total persentase WAJIB sama dengan tepat 100.00% (10000 bps)
 */
export function validateAllocationItems(items: AllocationRuleItem[]): AllocationValidationResult {
    const errors: string[] = [];

    if (!Array.isArray(items) || items.length === 0) {
        return {
            valid: false,
            totalPercent: 0,
            totalBasisPoints: 0,
            errors: ['Daftar pos alokasi tidak boleh kosong.'],
            message: 'INVALID — Daftar pos alokasi kosong.',
        };
    }

    const seen = new Set<string>();
    let totalBps = 0;

    for (const item of items) {
        const key = String(item?.category_key ?? '').trim().toUpperCase() as AllocationCategoryKey;
        if (!ALLOWED_CATEGORY_KEYS.has(key)) {
            errors.push(`Kategori tidak valid: ${key || '(kosong)'}`);
            continue;
        }
        if (seen.has(key)) {
            errors.push(`Kategori duplikat: ${key}`);
            continue;
        }
        seen.add(key);

        const pct = Number(item?.percentage);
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
        errors.push(
            `Total persentase wajib tepat 100.00% (saat ini ${(totalBps / 100).toFixed(2)}%, selisih ${
                totalBps > 10000 ? '+' : ''
            }${diffPct}%).`
        );
    }

    const totalPercent = Number((totalBps / 100).toFixed(2));
    const valid = errors.length === 0 && totalBps === 10000;

    return {
        valid,
        totalPercent,
        totalBasisPoints: totalBps,
        errors,
        message: valid
            ? 'VALID — Total alokasi tepat 100.00%'
            : `INVALID — ${errors.join(' ')}`,
    };
}

export interface AllocateOptions {
    /**
     * Pos penerima selisih pembulatan rupiah agar total alokasi selalu
     * sama persis dengan amountIdr.
     * Default: 'SAVING' jika tersedia, fallback ke pos terbesar.
     */
    remainderStrategy?: 'SAVING' | 'LARGEST';
}

/**
 * Hitung alokasi Infak Umum bulanan berbasis realisasi kas dengan
 * pembulatan rupiah deterministik.
 *
 * Strategi:
 * 1. Konversi amountIdr ke rupiah bulat (`Math.round`).
 * 2. Hitung setiap pos menggunakan `Math.floor((amount * pctBps) / 10000)`.
 * 3. Alokasikan selisih pembulatan (`amount - sumFloor`) secara deterministik
 *    ke `SAVING` (default bila ada) atau ke pos berpersentase terbesar
 *    (tie-break: `sort_order` terkecil, lalu urutan abjad `category_key`).
 * 4. Jamin invariant: sum(lines.amount_idr) === total_amount_idr.
 */
export function allocateMonthlyInfak(
    amountIdr: number,
    items: AllocationRuleItem[],
    options: AllocateOptions = {}
): MonthlyAllocationResult {
    const rawAmount = Number(amountIdr);
    if (!Number.isFinite(rawAmount) || rawAmount < 0) {
        throw new Error(`Nominal Infak Umum tidak valid: ${amountIdr}`);
    }

    const validation = validateAllocationItems(items);
    if (!validation.valid) {
        throw new Error(`Aturan alokasi tidak valid: ${validation.message}`);
    }

    const totalAmount = Math.round(rawAmount);
    const orderedItems = [...items].sort((a, b) => {
        const orderDiff = (a.sort_order ?? 0) - (b.sort_order ?? 0);
        return orderDiff !== 0 ? orderDiff : a.category_key.localeCompare(b.category_key);
    });

    const lines: MonthlyAllocationLine[] = orderedItems.map((item) => {
        const pctBps = percentToBasisPoints(item.percentage);
        const exactAmount = (totalAmount * pctBps) / 10000;
        const baseAmount = Math.floor((totalAmount * pctBps) / 10000);
        const meta = CATEGORY_META_MAP[item.category_key];

        return {
            category_key: item.category_key,
            label: meta ? meta.label : item.category_key,
            percentage: Number((pctBps / 100).toFixed(2)),
            sort_order: item.sort_order ?? 0,
            exact_amount: exactAmount,
            base_amount: baseAmount,
            rounding_adjustment: 0,
            amount_idr: baseAmount,
        };
    });

    const sumBase = lines.reduce((acc, line) => acc + line.base_amount, 0);
    const remainder = totalAmount - sumBase;
    let remainderTarget: AllocationCategoryKey | null = null;

    if (remainder !== 0 && lines.length > 0) {
        const strategy = options.remainderStrategy ?? 'SAVING';
        let targetIndex = -1;

        if (strategy === 'SAVING') {
            targetIndex = lines.findIndex((l) => l.category_key === 'SAVING');
        }

        if (targetIndex === -1) {
            // Pilih pos terbesar (tie-break deterministik: sort_order lalu category_key)
            let bestIdx = 0;
            for (let i = 1; i < lines.length; i++) {
                const curr = lines[i];
                const best = lines[bestIdx];
                if (curr.percentage > best.percentage) {
                    bestIdx = i;
                } else if (curr.percentage === best.percentage) {
                    if (curr.sort_order < best.sort_order) {
                        bestIdx = i;
                    } else if (
                        curr.sort_order === best.sort_order &&
                        curr.category_key.localeCompare(best.category_key) < 0
                    ) {
                        bestIdx = i;
                    }
                }
            }
            targetIndex = bestIdx;
        }

        lines[targetIndex].rounding_adjustment = remainder;
        lines[targetIndex].amount_idr += remainder;
        remainderTarget = lines[targetIndex].category_key;
    }

    const allocatedTotal = lines.reduce((acc, line) => acc + line.amount_idr, 0);

    return {
        total_amount_idr: totalAmount,
        allocated_total_idr: allocatedTotal,
        remainder_idr: remainder,
        remainder_target: remainderTarget,
        lines,
    };
}

/**
 * Ambil aturan alokasi aktif yang berlaku pada tanggal tertentu (snapshot non-retroaktif).
 * Prioritas:
 * 1. Aturan aktif spesifik cabang (`PKP` / `SUNGAILIAT`) dengan `effective_from <= targetDate`
 * 2. Fallback aturan aktif `GLOBAL` dengan `effective_from <= targetDate`
 * 3. Jika belum ada aturan dengan `effective_from <= targetDate`, fallback ke `DEFAULT_2027_GLOBAL_RULE`
 */
export function resolveEffectiveRule(
    rules: AllocationRule[],
    params: { branchScope?: BranchScope | string | null; date?: string | Date | null } = {}
): AllocationRule {
    const scope = normalizeBranchScope(params.branchScope);
    const targetDate = toIsoDate(params.date ?? new Date());

    const activeRules = (Array.isArray(rules) ? rules : []).filter(
        (r) => r && r.is_active && Array.isArray(r.items) && validateAllocationItems(r.items).valid
    );

    const pickLatest = (list: AllocationRule[]): AllocationRule | null => {
        const eligible = list.filter((r) => toIsoDate(r.effective_from) <= targetDate);
        if (eligible.length === 0) return null;
        eligible.sort((a, b) => {
            const dCmp = toIsoDate(b.effective_from).localeCompare(toIsoDate(a.effective_from));
            if (dCmp !== 0) return dCmp;
            return (b.fiscal_year ?? 0) - (a.fiscal_year ?? 0);
        });
        return eligible[0];
    };

    if (scope !== 'GLOBAL') {
        const branchMatch = pickLatest(activeRules.filter((r) => r.branch_scope === scope));
        if (branchMatch) return branchMatch;
    }

    const globalMatch = pickLatest(activeRules.filter((r) => r.branch_scope === 'GLOBAL'));
    if (globalMatch) return globalMatch;

    return DEFAULT_2027_GLOBAL_RULE;
}

/**
 * Ambil target persentase operasional cabang pada periode tertentu.
 */
export function getOperationalTargetPercent(
    rules: AllocationRule[],
    params: { branchScope?: BranchScope | string | null; date?: string | Date | null } = {}
): { percent: number; fiscalYear: number; branchScope: BranchScope; sourceScope: BranchScope; effectiveFrom: string } {
    const requestedScope = normalizeBranchScope(params.branchScope);
    const effective = resolveEffectiveRule(rules, params);
    const opItem = effective.items.find((i) => i.category_key === 'OPERATIONAL');

    return {
        percent: opItem ? Number(opItem.percentage) : 0,
        fiscalYear: effective.fiscal_year,
        branchScope: requestedScope,
        sourceScope: effective.branch_scope,
        effectiveFrom: toIsoDate(effective.effective_from),
    };
}

export interface OperationalKpiMetrics {
    targetPercent: number;
    targetBudgetIdr: number;
    actualIncomeIdr: number;
    actualOperationalIdr: number;
    actualPercent: number;
    varianceIdr: number; // actual - target (positif = di atas target/over)
    variancePercent: number; // actual% - target%
    status: 'UNDER_OR_ON_TARGET' | 'OVER_TARGET' | 'NO_INCOME';
}

/**
 * Pisahkan Target Persentase Operasional (dapat diedit admin per tahun/cabang)
 * dari Realisasi Operasional aktual.
 */
export function computeOperationalKpiMetrics(input: {
    targetPercent: number;
    actualIncomeIdr: number;
    actualOperationalIdr: number;
}): OperationalKpiMetrics {
    const targetPercent = Number(input.targetPercent) || 0;
    const actualIncomeIdr = Math.max(0, Math.round(Number(input.actualIncomeIdr) || 0));
    const actualOperationalIdr = Math.max(0, Math.round(Number(input.actualOperationalIdr) || 0));

    const targetBudgetIdr = Math.round((actualIncomeIdr * percentToBasisPoints(targetPercent)) / 10000);
    const actualPercent =
        actualIncomeIdr > 0
            ? Number(((actualOperationalIdr / actualIncomeIdr) * 100).toFixed(2))
            : 0;
    const varianceIdr = actualOperationalIdr - targetBudgetIdr;
    const variancePercent = Number((actualPercent - targetPercent).toFixed(2));

    let status: OperationalKpiMetrics['status'] = 'NO_INCOME';
    if (actualIncomeIdr > 0) {
        status = actualOperationalIdr <= targetBudgetIdr ? 'UNDER_OR_ON_TARGET' : 'OVER_TARGET';
    }

    return {
        targetPercent,
        targetBudgetIdr,
        actualIncomeIdr,
        actualOperationalIdr,
        actualPercent,
        varianceIdr,
        variancePercent,
        status,
    };
}

/**
 * Tarif default Hak Fix Mitra Penghimpunan berbasis periode:
 * - Mulai 2027-01-01 (operasional 20%): 10% Fix Mitra + 10% Pool Pengurus Aktif (KPI)
 * - Sebelum 2027-01-01 (legacy 2026): 6% Fix Mitra
 */
export function getDefaultMitraRate(date?: string | Date | null): number {
    const iso = toIsoDate(date ?? new Date());
    return iso >= '2027-01-01' ? 10 : 6;
}

export interface OperationalPoolSplitInput {
    totalOpsIdr: number;
    targetOpsPercent?: number;
    mitraFixedPercent?: number;
    mitraFixedFeeIdr?: number;
    date?: string | Date | null;
}

export interface OperationalPoolSplitResult {
    totalOpsIdr: number;
    targetOpsPercent: number;
    mitraFixedPercent: number;
    mitraFixedFeeIdr: number;
    kpiPoolPercent: number;
    kpiPoolIdr: number;
}

/**
 * Pisahkan alokasi operasional menjadi:
 * 1. Hak Fix Mitra Penghimpunan (default 10% pada 2027+, 6% pada 2026)
 * 2. Pool Pengurus Aktif berbasis KPI (sisa operasional; pada 2027 = 20% - 10% = 10%)
 */
export function splitOperationalPool(input: OperationalPoolSplitInput): OperationalPoolSplitResult {
    const totalOpsIdr = Math.max(0, Math.round(Number(input.totalOpsIdr) || 0));
    const targetOpsPercent = input.targetOpsPercent !== undefined ? Number(input.targetOpsPercent) : 20;
    const mitraFixedPercent = input.mitraFixedPercent !== undefined
        ? Number(input.mitraFixedPercent)
        : getDefaultMitraRate(input.date);
    const kpiPoolPercent = Math.max(0, Number((targetOpsPercent - mitraFixedPercent).toFixed(2)));
    const mitraFixedFeeIdr = input.mitraFixedFeeIdr !== undefined
        ? Math.max(0, Math.round(Number(input.mitraFixedFeeIdr) || 0))
        : (targetOpsPercent > 0 ? Math.round((totalOpsIdr * mitraFixedPercent) / targetOpsPercent) : 0);
    const kpiPoolIdr = Math.max(0, totalOpsIdr - mitraFixedFeeIdr);

    return {
        totalOpsIdr,
        targetOpsPercent,
        mitraFixedPercent,
        mitraFixedFeeIdr,
        kpiPoolPercent,
        kpiPoolIdr,
    };
}

function toIsoDate(value: string | Date): string {
    if (value instanceof Date) {
        const y = value.getFullYear();
        const m = String(value.getMonth() + 1).padStart(2, '0');
        const d = String(value.getDate()).padStart(2, '0');
        return `${y}-${m}-${d}`;
    }
    const str = String(value ?? '').trim();
    if (/^\d{4}-\d{2}$/.test(str)) {
        return `${str}-01`;
    }
    if (/^\d{4}-\d{2}-\d{2}/.test(str)) {
        return str.slice(0, 10);
    }
    if (/^\d{4}$/.test(str)) {
        return `${str}-01-01`;
    }
    const parsed = new Date(str);
    if (!Number.isNaN(parsed.getTime())) {
        return toIsoDate(parsed);
    }
    return '2027-01-01';
}
