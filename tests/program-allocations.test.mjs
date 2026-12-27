import assert from 'node:assert/strict';
import test from 'node:test';

import '../public/assets/js/program-allocations-engine.js';

const {
    PARENT_PROGRAMS,
    stripIuSuffix,
    normalizeProgramBranchCode,
    mapPillarAliasToParentKey,
    extractFiscalYearFromDate,
    filterAllocatableSubPrograms,
    summarizeParentSubPrograms,
    allocateParentAmountToSubPrograms
} = globalThis.wizProgramAllocations;

const DAKWAH_SEED_2027 = [
    { program_name: 'Pembangunan Markaz IU', percentage: 10 },
    { program_name: 'Pengadaan dan perbaikan kendaraan IU', percentage: 5 },
    { program_name: 'Pengadaan celengan Besar IU', percentage: 5 },
    { program_name: "Dai Qur'an IU", percentage: 10 },
    { program_name: 'Sedekah Beras Dai IU', percentage: 10 },
    { program_name: "Tebar Qur'an Nusantara IU", percentage: 5 },
    { program_name: 'Keberangkatan dan Kepulangan Dai IU', percentage: 5 },
    { program_name: 'Kantor DPW WI Babel dan WIZ IU', percentage: 10 },
    { program_name: 'Mukerwil/Mukernas/Muktamar IU', percentage: 5 },
    { program_name: 'Diklat Kepemimpinan IU', percentage: 5 },
    { program_name: 'Tabligh Akbar Dzulhijjah IU', percentage: 5 },
    { program_name: 'Tabligh Akbar Penataran Seputar Ramadan IU', percentage: 5 },
    { program_name: "Qur'an Weekend IU", percentage: 5 },
    { program_name: 'Pelatihan Guru Dirosa IU', percentage: 5 },
    { program_name: 'Pelatihan Imam dan Khatib IU', percentage: 5 },
    { program_name: 'Pelatihan Volunteer Media Dakwah IU', percentage: 5 }
].map((it, idx) => ({
    id: `dk-${idx + 1}`,
    fiscal_year: 2027,
    branch_code: 'PKP',
    parent_key: 'DAKWAH',
    parent_label: 'Dakwah & Pembinaan',
    status: 'ACTIVE',
    is_active: true,
    sort_order: idx + 1,
    ...it
}));

test('DAKWAH 2027 seed berjumlah tepat 100% dan tidak memuat Kajian Bulanan Pengurus IU', () => {
    assert.equal(DAKWAH_SEED_2027.length, 16);
    assert.equal(
        DAKWAH_SEED_2027.some((i) => i.program_name.toLowerCase().includes('kajian bulanan pengurus')),
        false
    );
    const summary = summarizeParentSubPrograms('DAKWAH', DAKWAH_SEED_2027);
    assert.equal(summary.activeTotalPercent, 100);
    assert.equal(summary.isBalanced, true);
    assert.equal(summary.warningMessage, null);
});

test('Warning non-blocking aktif saat total sub-program ACTIVE != 100%', () => {
    const unbalanced = [
        { id: 's1', parent_key: 'SOSIAL', program_name: 'Santunan Yatim IU', percentage: 40, status: 'ACTIVE', is_active: true, sort_order: 1 },
        { id: 's2', parent_key: 'SOSIAL', program_name: 'Sedekah Beras Dhuafa IU', percentage: 20, status: 'ACTIVE', is_active: true, sort_order: 2 },
        { id: 's3', parent_key: 'SOSIAL', program_name: 'Tebar Iftar Nusantara IU', percentage: 0, status: 'PAUSED_STOPPED', is_active: true, sort_order: 3 },
        { id: 's4', parent_key: 'SOSIAL', program_name: 'Buka Puasa Sunnah Senin Kamis IU', percentage: 0, status: 'COMPLETED', is_active: true, sort_order: 4 }
    ];
    const summary = summarizeParentSubPrograms('SOSIAL', unbalanced);
    assert.equal(summary.activeTotalPercent, 60);
    assert.equal(summary.isBalanced, false);
    assert.ok(summary.warningMessage && summary.warningMessage.includes('60.00%'));
    assert.equal(summary.activeCount, 2);
    assert.equal(summary.pausedCount, 1);
    assert.equal(summary.completedCount, 1);
});

test('filterAllocatableSubPrograms & allocateParentAmountToSubPrograms hanya membagi ke program ACTIVE dengan percentage > 0', () => {
    const items = [
        { id: 'a1', parent_key: 'SOSIAL', program_name: 'Santunan Yatim IU', percentage: 40, status: 'ACTIVE', is_active: true, sort_order: 1 },
        { id: 'a2', parent_key: 'SOSIAL', program_name: 'Sedekah Beras Dhuafa IU', percentage: 20, status: 'ACTIVE', is_active: true, sort_order: 2 },
        { id: 'a3', parent_key: 'SOSIAL', program_name: 'Program Stop', percentage: 20, status: 'PAUSED_STOPPED', is_active: true, sort_order: 3 },
        { id: 'a4', parent_key: 'SOSIAL', program_name: 'Program Selesai', percentage: 20, status: 'COMPLETED', is_active: true, sort_order: 4 },
        { id: 'a5', parent_key: 'SOSIAL', program_name: 'Program Nol', percentage: 0, status: 'ACTIVE', is_active: true, sort_order: 5 },
        { id: 'a6', parent_key: 'SOSIAL', program_name: 'Program Arsip', percentage: 50, status: 'ACTIVE', is_active: false, sort_order: 6 }
    ];

    const allocatable = filterAllocatableSubPrograms(items);
    assert.deepEqual(allocatable.map((i) => i.id), ['a1', 'a2']);

    const dist = allocateParentAmountToSubPrograms(1000000, items);
    assert.equal(dist.length, 2);
    assert.equal(dist.reduce((s, l) => s + l.amount_idr, 0), 1000000);
    assert.equal(dist[0].program_name, 'Santunan Yatim IU');
    assert.equal(dist[1].program_name, 'Sedekah Beras Dhuafa IU');
});

test('PARENT_PROGRAMS mencakup tepat 7 Program Utama sesuai spesifikasi', () => {
    assert.deepEqual(
        PARENT_PROGRAMS.map((p) => p.key),
        ['DAKWAH', 'PENDIDIKAN', 'SOSIAL', 'EKONOMI', 'KESEHATAN', 'OPERASIONAL', 'SAVING']
    );
});

test('mapPillarAliasToParentKey & normalizeProgramBranchCode memetakan seluruh alias konsisten', () => {
    assert.equal(mapPillarAliasToParentKey('Berkah Hidayah (Dakwah & Pembinaan)'), 'DAKWAH');
    assert.equal(mapPillarAliasToParentKey('BERKAH_HIDAYAH'), 'DAKWAH');
    assert.equal(mapPillarAliasToParentKey('DAKWAH'), 'DAKWAH');
    assert.equal(mapPillarAliasToParentKey('Berkah Juara'), 'PENDIDIKAN');
    assert.equal(mapPillarAliasToParentKey('BERKAH_PEDULI'), 'SOSIAL');
    assert.equal(mapPillarAliasToParentKey('Berkah Mandiri'), 'EKONOMI');
    assert.equal(mapPillarAliasToParentKey('Berkah Sehat'), 'KESEHATAN');
    assert.equal(mapPillarAliasToParentKey('Operasional Lembaga'), 'OPERASIONAL');
    assert.equal(mapPillarAliasToParentKey('Dana Saving'), 'SAVING');

    assert.equal(normalizeProgramBranchCode('Pangkalpinang'), 'PKP');
    assert.equal(normalizeProgramBranchCode('PKP'), 'PKP');
    assert.equal(normalizeProgramBranchCode('Sungailiat'), 'SUNGAILIAT');
    assert.equal(extractFiscalYearFromDate('2026-12-19'), 2026);
    assert.equal(extractFiscalYearFromDate('2027-01-05T10:00:00Z'), 2027);
    assert.equal(stripIuSuffix('Santunan Yatim IU'), 'Santunan Yatim');
    assert.equal(stripIuSuffix('Pembangunan Markaz iu'), 'Pembangunan Markaz');
    assert.equal(stripIuSuffix('Beasiswa'), 'Beasiswa');
});
