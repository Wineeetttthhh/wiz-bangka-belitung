import assert from 'node:assert/strict';
import test from 'node:test';

// Import helper browser-compatible engine (mirrors src/lib/allocation.ts)
import '../public/assets/js/allocation-engine.js';

const {
    DEFAULT_2027_GLOBAL_RULE,
    validateAllocationItems,
    allocateMonthlyInfak,
    resolveEffectiveRule,
    getOperationalTargetPercent,
    getDefaultMitraRate,
    splitOperationalPool,
    computeOperationalKpiMetrics,
    normalizeBranchScope
} = globalThis.wizAllocationEngine;

test('Seed awal 2027 GLOBAL valid dan tepat 100.00%', () => {
    const res = validateAllocationItems(DEFAULT_2027_GLOBAL_RULE.items);
    assert.equal(res.valid, true);
    assert.equal(res.totalPercent, 100);
    assert.equal(res.totalBasisPoints, 10000);

    const byKey = Object.fromEntries(
        DEFAULT_2027_GLOBAL_RULE.items.map((i) => [i.category_key, i.percentage])
    );
    assert.deepEqual(byKey, {
        OPERATIONAL: 20,
        BERKAH_HIDAYAH: 24,
        BERKAH_JUARA: 24,
        BERKAH_PEDULI: 18,
        BERKAH_MANDIRI: 5,
        BERKAH_SEHAT: 5,
        SAVING: 4
    });
});

test('validateAllocationItems menolak total != 100%, negatif, dan duplikat', () => {
    const under = DEFAULT_2027_GLOBAL_RULE.items.map((i) =>
        i.category_key === 'SAVING' ? { ...i, percentage: 3.99 } : i
    );
    assert.equal(validateAllocationItems(under).valid, false);
    assert.equal(validateAllocationItems(under).totalPercent, 99.99);

    const over = DEFAULT_2027_GLOBAL_RULE.items.map((i) =>
        i.category_key === 'OPERATIONAL' ? { ...i, percentage: 20.01 } : i
    );
    assert.equal(validateAllocationItems(over).valid, false);
    assert.equal(validateAllocationItems(over).totalPercent, 100.01);

    const negative = DEFAULT_2027_GLOBAL_RULE.items.map((i) =>
        i.category_key === 'SAVING' ? { ...i, percentage: -1 } : i
    );
    assert.equal(validateAllocationItems(negative).valid, false);

    const duplicate = [
        ...DEFAULT_2027_GLOBAL_RULE.items.slice(0, 6),
        { category_key: 'OPERATIONAL', percentage: 4, sort_order: 7 }
    ];
    assert.equal(validateAllocationItems(duplicate).valid, false);

    const badKey = [
        ...DEFAULT_2027_GLOBAL_RULE.items.slice(0, 6),
        { category_key: 'INVALID_KEY', percentage: 4, sort_order: 7 }
    ];
    assert.equal(validateAllocationItems(badKey).valid, false);
});

test('allocateMonthlyInfak selalu menjaga total persis sama dengan amountIdr', () => {
    const testAmounts = [0, 1, 3, 7, 99, 100001, 1234567, 10000000, 333333333];
    for (const amount of testAmounts) {
        const result = allocateMonthlyInfak(amount, DEFAULT_2027_GLOBAL_RULE.items);
        const sum = result.lines.reduce((acc, l) => acc + l.amount_idr, 0);
        assert.equal(sum, amount, `Sum mismatch for amount ${amount}`);
        assert.equal(result.allocated_total_idr, amount);
        assert.ok(result.remainder_idr >= 0);
        if (result.remainder_idr > 0) {
            assert.equal(result.remainder_target, 'SAVING');
            const savingLine = result.lines.find((l) => l.category_key === 'SAVING');
            assert.equal(savingLine.rounding_adjustment, result.remainder_idr);
        }
    }
});

test('allocateMonthlyInfak deterministik dengan strategi LARGEST dan angka desimal', () => {
    const decimalItems = [
        { category_key: 'OPERATIONAL', percentage: 12.5, sort_order: 1 },
        { category_key: 'BERKAH_HIDAYAH', percentage: 33.33, sort_order: 2 },
        { category_key: 'BERKAH_JUARA', percentage: 33.33, sort_order: 3 },
        { category_key: 'BERKAH_PEDULI', percentage: 20.84, sort_order: 4 }
    ];
    const r = allocateMonthlyInfak(1000001, decimalItems, { remainderStrategy: 'LARGEST' });
    assert.equal(r.allocated_total_idr, 1000001);
    assert.equal(r.lines.reduce((s, l) => s + l.amount_idr, 0), 1000001);
    // Tidak ada SAVING -> fallback ke pos terbesar (tie-break sort_order: BERKAH_HIDAYAH)
    if (r.remainder_idr > 0) {
        assert.equal(r.remainder_target, 'BERKAH_HIDAYAH');
    }
});

test('allocateMonthlyInfak menolak nominal negatif', () => {
    assert.throws(() => allocateMonthlyInfak(-5000, DEFAULT_2027_GLOBAL_RULE.items));
});

test('resolveEffectiveRule tidak mengubah transaksi lama secara surut', () => {
    const rules = [
        DEFAULT_2027_GLOBAL_RULE,
        {
            id: 'pkp-2028',
            fiscal_year: 2028,
            branch_scope: 'PKP',
            effective_from: '2028-01-01',
            is_active: true,
            items: [
                { category_key: 'OPERATIONAL', percentage: 15, sort_order: 1 },
                { category_key: 'BERKAH_HIDAYAH', percentage: 26, sort_order: 2 },
                { category_key: 'BERKAH_JUARA', percentage: 26, sort_order: 3 },
                { category_key: 'BERKAH_PEDULI', percentage: 19, sort_order: 4 },
                { category_key: 'BERKAH_MANDIRI', percentage: 5, sort_order: 5 },
                { category_key: 'BERKAH_SEHAT', percentage: 5, sort_order: 6 },
                { category_key: 'SAVING', percentage: 4, sort_order: 7 }
            ]
        }
    ];

    // Transaksi 2027 tetap pakai aturan GLOBAL 2027 (operasional 20%)
    const op2027 = getOperationalTargetPercent(rules, { branchScope: 'PKP', date: '2027-06-15' });
    assert.equal(op2027.percent, 20);
    assert.equal(op2027.sourceScope, 'GLOBAL');
    assert.equal(op2027.fiscalYear, 2027);

    // Transaksi 2028 di PKP pakai override PKP 2028 (operasional 15%)
    const op2028Pkp = getOperationalTargetPercent(rules, { branchScope: 'Pangkalpinang', date: '2028-02-01' });
    assert.equal(op2028Pkp.percent, 15);
    assert.equal(op2028Pkp.sourceScope, 'PKP');
    assert.equal(op2028Pkp.fiscalYear, 2028);

    // Sungailiat 2028 tanpa override tetap fallback ke GLOBAL 2027 (20%)
    const op2028Sgl = getOperationalTargetPercent(rules, { branchScope: 'Sungailiat', date: '2028-02-01' });
    assert.equal(op2028Sgl.percent, 20);
    assert.equal(op2028Sgl.sourceScope, 'GLOBAL');

    // Inactive rule diabaikan
    const withInactive = [
        ...rules,
        {
            ...rules[1],
            id: 'pkp-2027-draft',
            fiscal_year: 2027,
            effective_from: '2027-03-01',
            is_active: false,
            items: rules[1].items
        }
    ];
    assert.equal(resolveEffectiveRule(withInactive, { branchScope: 'PKP', date: '2027-06-01' }).id, 'seed-2027-global');
});

test('computeOperationalKpiMetrics memisahkan target persentase dari realisasi', () => {
    const onTarget = computeOperationalKpiMetrics({
        targetPercent: 20,
        actualIncomeIdr: 10000000,
        actualOperationalIdr: 1750000
    });
    assert.equal(onTarget.targetPercent, 20);
    assert.equal(onTarget.targetBudgetIdr, 2000000);
    assert.equal(onTarget.actualPercent, 17.5);
    assert.equal(onTarget.varianceIdr, -250000);
    assert.equal(onTarget.variancePercent, -2.5);
    assert.equal(onTarget.status, 'UNDER_OR_ON_TARGET');

    const overTarget = computeOperationalKpiMetrics({
        targetPercent: 15,
        actualIncomeIdr: 10000000,
        actualOperationalIdr: 1800000
    });
    assert.equal(overTarget.status, 'OVER_TARGET');
    assert.equal(overTarget.varianceIdr, 300000);

    const zeroIncome = computeOperationalKpiMetrics({
        targetPercent: 20,
        actualIncomeIdr: 0,
        actualOperationalIdr: 0
    });
    assert.equal(zeroIncome.status, 'NO_INCOME');
    assert.equal(zeroIncome.actualPercent, 0);
});

test('normalizeBranchScope memetakan alias cabang dengan tepat', () => {
    assert.equal(normalizeBranchScope('Pangkalpinang'), 'PKP');
    assert.equal(normalizeBranchScope('PKP'), 'PKP');
    assert.equal(normalizeBranchScope('Sungailiat'), 'SUNGAILIAT');
    assert.equal(normalizeBranchScope('Semua'), 'GLOBAL');
    assert.equal(normalizeBranchScope(null), 'GLOBAL');
});

test('getDefaultMitraRate dan splitOperationalPool membagi operasional 20% menjadi 10% mitra + 10% pool KPI mulai 2027', () => {
    assert.equal(getDefaultMitraRate('2026-12-31'), 6);
    assert.equal(getDefaultMitraRate('2027-01-01'), 10);
    assert.equal(getDefaultMitraRate('2028-06-01'), 10);

    const split2027 = splitOperationalPool({
        totalOpsIdr: 2000000,
        targetOpsPercent: 20,
        date: '2027-01-01'
    });
    assert.equal(split2027.mitraFixedPercent, 10);
    assert.equal(split2027.kpiPoolPercent, 10);
    assert.equal(split2027.mitraFixedFeeIdr, 1000000);
    assert.equal(split2027.kpiPoolIdr, 1000000);

    const splitWithPartialMitra = splitOperationalPool({
        totalOpsIdr: 2000000,
        targetOpsPercent: 20,
        mitraFixedFeeIdr: 400000,
        date: '2027-02-01'
    });
    assert.equal(splitWithPartialMitra.mitraFixedFeeIdr, 400000);
    assert.equal(splitWithPartialMitra.kpiPoolIdr, 1600000);
});
