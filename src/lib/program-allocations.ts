/**
 * ============================================================================
 * WAHDAH INSPIRASI ZAKAT (WIZ) BANGKA BELITUNG
 * Hierarchical Program Utama & Sub-Program Allocation Engine (TypeScript)
 * ============================================================================
 */

export type ProgramBranchCode = 'PKP' | 'SUNGAILIAT';

export type ProgramParentKey =
    | 'DAKWAH'
    | 'PENDIDIKAN'
    | 'SOSIAL'
    | 'EKONOMI'
    | 'KESEHATAN'
    | 'OPERASIONAL'
    | 'SAVING';

export type ProgramAllocationStatus = 'ACTIVE' | 'PAUSED_STOPPED' | 'COMPLETED';

export interface ProgramAllocationRecord {
    id?: string;
    fiscal_year: number;
    branch_code: ProgramBranchCode;
    parent_key: ProgramParentKey;
    parent_label: string;
    program_name: string;
    percentage: number;
    status: ProgramAllocationStatus;
    effective_from?: string;
    sort_order: number;
    is_active: boolean;
    notes?: string | null;
    archived_at?: string | null;
    created_at?: string;
    updated_at?: string;
}

export interface ParentProgramMeta {
    key: ProgramParentKey;
    label: string;
    allocationCategoryKey: string;
    legacyPillarName: string;
    badgeClass: string;
    dotClass: string;
    sortOrder: number;
}

export const PARENT_PROGRAMS: readonly ParentProgramMeta[] = [
    { key: 'DAKWAH',      label: 'Dakwah & Pembinaan',     allocationCategoryKey: 'BERKAH_HIDAYAH', legacyPillarName: 'Berkah Hidayah', badgeClass: 'bg-emerald-50 border-emerald-200 text-emerald-900', dotClass: 'bg-emerald-600', sortOrder: 1 },
    { key: 'PENDIDIKAN',  label: 'Pendidikan',             allocationCategoryKey: 'BERKAH_JUARA',   legacyPillarName: 'Berkah Juara',   badgeClass: 'bg-blue-50 border-blue-200 text-blue-900',          dotClass: 'bg-blue-600',    sortOrder: 2 },
    { key: 'SOSIAL',      label: 'Sosial & Kemanusiaan',   allocationCategoryKey: 'BERKAH_PEDULI',  legacyPillarName: 'Berkah Peduli',  badgeClass: 'bg-amber-50 border-amber-200 text-amber-900',       dotClass: 'bg-amber-600',   sortOrder: 3 },
    { key: 'EKONOMI',     label: 'Ekonomi & Pemberdayaan', allocationCategoryKey: 'BERKAH_MANDIRI', legacyPillarName: 'Berkah Mandiri', badgeClass: 'bg-purple-50 border-purple-200 text-purple-900',    dotClass: 'bg-purple-600',  sortOrder: 4 },
    { key: 'KESEHATAN',   label: 'Kesehatan',              allocationCategoryKey: 'BERKAH_SEHAT',   legacyPillarName: 'Berkah Sehat',   badgeClass: 'bg-rose-50 border-rose-200 text-rose-900',          dotClass: 'bg-rose-600',    sortOrder: 5 },
    { key: 'OPERASIONAL', label: 'Operasional',            allocationCategoryKey: 'OPERATIONAL',    legacyPillarName: 'Operasional',    badgeClass: 'bg-slate-50 border-slate-200 text-slate-900',       dotClass: 'bg-slate-600',   sortOrder: 6 },
    { key: 'SAVING',      label: 'Dana Saving',            allocationCategoryKey: 'SAVING',         legacyPillarName: 'Dana Saving',    badgeClass: 'bg-teal-50 border-teal-200 text-teal-900',          dotClass: 'bg-teal-600',    sortOrder: 7 },
] as const;

export const SEED_2027_SUB_PROGRAMS: ReadonlyArray<Omit<ProgramAllocationRecord, 'id' | 'fiscal_year' | 'branch_code' | 'is_active'>> = [
    // DAKWAH (16 item = 100%, tanpa Kajian Bulanan Pengurus IU)
    { parent_key: 'DAKWAH', parent_label: 'Dakwah & Pembinaan', program_name: 'Pembangunan Markaz IU', percentage: 10, status: 'ACTIVE', sort_order: 1 },
    { parent_key: 'DAKWAH', parent_label: 'Dakwah & Pembinaan', program_name: 'Pengadaan dan perbaikan kendaraan IU', percentage: 5, status: 'ACTIVE', sort_order: 2 },
    { parent_key: 'DAKWAH', parent_label: 'Dakwah & Pembinaan', program_name: 'Pengadaan celengan Besar IU', percentage: 5, status: 'ACTIVE', sort_order: 3 },
    { parent_key: 'DAKWAH', parent_label: 'Dakwah & Pembinaan', program_name: "Dai Qur'an IU", percentage: 10, status: 'ACTIVE', sort_order: 4 },
    { parent_key: 'DAKWAH', parent_label: 'Dakwah & Pembinaan', program_name: 'Sedekah Beras Dai IU', percentage: 10, status: 'ACTIVE', sort_order: 5 },
    { parent_key: 'DAKWAH', parent_label: 'Dakwah & Pembinaan', program_name: "Tebar Qur'an Nusantara IU", percentage: 5, status: 'ACTIVE', sort_order: 6 },
    { parent_key: 'DAKWAH', parent_label: 'Dakwah & Pembinaan', program_name: 'Keberangkatan dan Kepulangan Dai IU', percentage: 5, status: 'ACTIVE', sort_order: 7 },
    { parent_key: 'DAKWAH', parent_label: 'Dakwah & Pembinaan', program_name: 'Kantor DPW WI Babel dan WIZ IU', percentage: 10, status: 'ACTIVE', sort_order: 8 },
    { parent_key: 'DAKWAH', parent_label: 'Dakwah & Pembinaan', program_name: 'Mukerwil/Mukernas/Muktamar IU', percentage: 5, status: 'ACTIVE', sort_order: 9 },
    { parent_key: 'DAKWAH', parent_label: 'Dakwah & Pembinaan', program_name: 'Diklat Kepemimpinan IU', percentage: 5, status: 'ACTIVE', sort_order: 10 },
    { parent_key: 'DAKWAH', parent_label: 'Dakwah & Pembinaan', program_name: 'Tabligh Akbar Dzulhijjah IU', percentage: 5, status: 'ACTIVE', sort_order: 11 },
    { parent_key: 'DAKWAH', parent_label: 'Dakwah & Pembinaan', program_name: 'Tabligh Akbar Penataran Seputar Ramadan IU', percentage: 5, status: 'ACTIVE', sort_order: 12 },
    { parent_key: 'DAKWAH', parent_label: 'Dakwah & Pembinaan', program_name: "Qur'an Weekend IU", percentage: 5, status: 'ACTIVE', sort_order: 13 },
    { parent_key: 'DAKWAH', parent_label: 'Dakwah & Pembinaan', program_name: 'Pelatihan Guru Dirosa IU', percentage: 5, status: 'ACTIVE', sort_order: 14 },
    { parent_key: 'DAKWAH', parent_label: 'Dakwah & Pembinaan', program_name: 'Pelatihan Imam dan Khatib IU', percentage: 5, status: 'ACTIVE', sort_order: 15 },
    { parent_key: 'DAKWAH', parent_label: 'Dakwah & Pembinaan', program_name: 'Pelatihan Volunteer Media Dakwah IU', percentage: 5, status: 'ACTIVE', sort_order: 16 },
    // PENDIDIKAN (100%)
    { parent_key: 'PENDIDIKAN', parent_label: 'Pendidikan', program_name: 'Beasiswa IU', percentage: 100, status: 'ACTIVE', sort_order: 1 },
    // SOSIAL (100%)
    { parent_key: 'SOSIAL', parent_label: 'Sosial & Kemanusiaan', program_name: 'Buka Puasa Sunnah Senin Kamis IU', percentage: 20, status: 'ACTIVE', sort_order: 1 },
    { parent_key: 'SOSIAL', parent_label: 'Sosial & Kemanusiaan', program_name: 'Sedekah Beras Dhuafa IU', percentage: 20, status: 'ACTIVE', sort_order: 2 },
    { parent_key: 'SOSIAL', parent_label: 'Sosial & Kemanusiaan', program_name: 'Santunan Yatim IU', percentage: 40, status: 'ACTIVE', sort_order: 3 },
    { parent_key: 'SOSIAL', parent_label: 'Sosial & Kemanusiaan', program_name: 'Tebar Iftar Nusantara IU', percentage: 20, status: 'ACTIVE', sort_order: 4 },
    // EKONOMI (100%)
    { parent_key: 'EKONOMI', parent_label: 'Ekonomi & Pemberdayaan', program_name: 'Bina Usaha Mikro IU', percentage: 100, status: 'ACTIVE', sort_order: 1 },
    // KESEHATAN (100%)
    { parent_key: 'KESEHATAN', parent_label: 'Kesehatan', program_name: 'Bantuan Kesehatan Masyarakat Dhuafa IU', percentage: 100, status: 'ACTIVE', sort_order: 1 },
    // OPERASIONAL (100%)
    { parent_key: 'OPERASIONAL', parent_label: 'Operasional', program_name: 'Operasional', percentage: 100, status: 'ACTIVE', sort_order: 1 },
    // SAVING (100%)
    { parent_key: 'SAVING', parent_label: 'Dana Saving', program_name: 'Dana Saving', percentage: 100, status: 'ACTIVE', sort_order: 1 },
];

export interface ParentPercentageSummary {
    parent_key: ProgramParentKey;
    activeTotalPercent: number;
    activeTotalBps: number;
    isBalanced: boolean;
    warningMessage: string | null; // Non-blocking warning!
    activeCount: number;
    pausedCount: number;
    completedCount: number;
}

/**
 * Normalisasi nama wilayah UI menjadi branch_code database ('PKP' | 'SUNGAILIAT').
 */
export function normalizeProgramBranchCode(wilayah?: string | null): ProgramBranchCode {
    const raw = String(wilayah ?? '').trim().toLowerCase();
    if (raw.includes('sungailiat') || raw === 'sgl') return 'SUNGAILIAT';
    return 'PKP';
}

/**
 * Mapping konsisten seluruh alias pilar/program utama ke `parent_key`
 * pada tabel `public.program_allocations`.
 */
export function mapPillarAliasToParentKey(alias?: string | null): ProgramParentKey | null {
    const raw = String(alias ?? '').trim().toLowerCase();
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

/**
 * Ekstrak fiscal_year dari string tanggal transaksi (YYYY-MM-DD / ISO).
 * Default ke tahun aktif minimal 2027 jika kosong.
 */
export function extractFiscalYearFromDate(dateValue?: string | Date | null): number {
    if (dateValue instanceof Date && !Number.isNaN(dateValue.getTime())) {
        return dateValue.getFullYear();
    }
    const str = String(dateValue ?? '').trim();
    const m = str.match(/^(\d{4})/);
    if (m) return Number(m[1]);
    return Math.max(new Date().getFullYear(), 2027);
}

/**
 * Filter hanya program yang sah menerima alokasi dana baru:
 * `is_active === true && status === 'ACTIVE' && percentage > 0`.
 */
export function filterAllocatableSubPrograms(
    items: ProgramAllocationRecord[]
): ProgramAllocationRecord[] {
    return (Array.isArray(items) ? items : []).filter(
        (it) =>
            it &&
            it.is_active !== false &&
            it.status === 'ACTIVE' &&
            Number(it.percentage) > 0
    );
}

/**
 * Hitung ringkasan total persentase per Program Utama dan hasilkan warning
 * kuning NON-BLOCKING jika total persentase program ACTIVE != 100.00%.
 */
export function summarizeParentSubPrograms(
    parentKey: ProgramParentKey,
    items: ProgramAllocationRecord[]
): ParentPercentageSummary {
    const matching = (Array.isArray(items) ? items : []).filter(
        (it) => it && it.parent_key === parentKey && it.is_active !== false
    );

    const activeItems = matching.filter((it) => it.status === 'ACTIVE');
    const pausedItems = matching.filter((it) => it.status === 'PAUSED_STOPPED');
    const completedItems = matching.filter((it) => it.status === 'COMPLETED');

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
            : `Perhatian: total sub-program ACTIVE saat ini ${activeTotalPercent.toFixed(2)}% (belum 100.00%). Penyimpanan tetap diizinkan.`,
        activeCount: activeItems.length,
        pausedCount: pausedItems.length,
        completedCount: completedItems.length,
    };
}

/**
 * Hitung alokasi nominal rupiah ke sub-program ACTIVE dengan pembulatan
 * deterministik (floor per pos + selisih ke pos terbesar).
 */
export function allocateParentAmountToSubPrograms(
    parentAmountIdr: number,
    items: ProgramAllocationRecord[]
): Array<{ program_name: string; id?: string; percentage: number; amount_idr: number; rounding_adjustment: number }> {
    const amount = Math.max(0, Math.round(Number(parentAmountIdr) || 0));
    const allocatable = filterAllocatableSubPrograms(items).sort((a, b) => {
        const od = (a.sort_order ?? 0) - (b.sort_order ?? 0);
        return od !== 0 ? od : a.program_name.localeCompare(b.program_name);
    });
    if (allocatable.length === 0 || amount === 0) return [];

    const totalBps = allocatable.reduce(
        (sum, it) => sum + Math.round(Number(it.percentage) * 100),
        0
    );
    if (totalBps <= 0) return [];

    const lines = allocatable.map((it) => {
        const pctBps = Math.round(Number(it.percentage) * 100);
        const base = Math.floor((amount * pctBps) / totalBps);
        return {
            id: it.id,
            program_name: it.program_name,
            percentage: Number((pctBps / 100).toFixed(2)),
            sort_order: it.sort_order ?? 0,
            amount_idr: base,
            rounding_adjustment: 0,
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

    return lines.map(({ sort_order: _s, ...rest }) => rest);
}
