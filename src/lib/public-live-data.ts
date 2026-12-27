/**
 * Server-side & shared loader for live public website data
 * Single Source of Truth: Supabase (`v_active_allocation_rules`, `program_allocations`, `disbursements`, `donations`, `referrals`)
 */
import { supabase } from './supabase';
import { MASTER_PROGRAMS } from './programs-data';
import type { ProgramItem } from './types';

export type PublicBranchCode = 'PKP' | 'SUNGAILIAT';
export type PublicBranchFilter = PublicBranchCode | 'ALL';

export interface PublicLiveStats {
    totalDisbursedIdr: number;
    totalDonationsIdr: number;
    totalBeneficiaries: number;
    totalActivities: number;
    activeProgramsCount: number;
    activeMitraCount: number;
    fiscalYear: number;
    error?: string | null;
}

export interface PublicImpactMonthRow {
    month: string;
    activities: number;
    beneficiaries: number;
    amount: number;
}

export interface PublicImpactProgramRow {
    program: string;
    unit: string;
    activities: number;
    beneficiaries: number;
    amount: number;
}

export interface PublicImpactSummary {
    fiscal_year: number;
    branch_code: PublicBranchFilter;
    total_beneficiaries: number;
    activity_count: number;
    total_disbursed: number;
    total_donations: number;
    donor_count: number;
    by_unit: Record<string, number>;
    by_month: PublicImpactMonthRow[];
    by_program: PublicImpactProgramRow[];
    error?: string | null;
}

export interface LiveAllocationItem {
    category_key: string;
    percentage: number;
    sort_order: number;
    label: string;
}

export interface LiveBranchRule {
    fiscal_year: number;
    branch_scope: string;
    effective_from: string;
    operationalPercent: number;
    savingPercent: number;
    items: LiveAllocationItem[];
    byParentKey: Record<string, number>;
}

export interface LiveProgramCard extends ProgramItem {
    parentKey: string;
    parentLabel: string;
    allocationPercentage: number;
    status: 'ACTIVE' | 'PAUSED_STOPPED' | 'COMPLETED';
    fiscalYear: number;
    branchCode: PublicBranchCode;
    isAllocatable: boolean;
    totalMasuk: number;
    totalMasukFormatted: string;
    totalDisbursed: number;
    totalDisbursedFormatted: string;
    saldo: number;
    saldoFormatted: string;
    totalBeneficiaries: number;
    beneficiariesUnit: string;
    targetProgressPercent: number;
    fundingSharePercent: number;
}

export interface LiveDisbursalCard {
    id: string;
    program: string;
    pillar: string;
    wilayah: string;
    amount: number;
    amountFormatted: string;
    beneficiariesCount: number;
    beneficiariesUnit: string;
    description: string;
    dateFormatted: string;
}

const CATEGORY_TO_PARENT: Record<string, string> = {
    BERKAH_HIDAYAH: 'DAKWAH',
    BERKAH_JUARA: 'PENDIDIKAN',
    BERKAH_PEDULI: 'SOSIAL',
    BERKAH_MANDIRI: 'EKONOMI',
    BERKAH_SEHAT: 'KESEHATAN',
    OPERATIONAL: 'OPERASIONAL',
    SAVING: 'SAVING',
};

const CATEGORY_LABELS: Record<string, string> = {
    OPERATIONAL: 'Operasional / Amil',
    BERKAH_HIDAYAH: 'Berkah Hidayah (Dakwah)',
    BERKAH_JUARA: 'Berkah Juara (Pendidikan)',
    BERKAH_PEDULI: 'Berkah Peduli (Sosial)',
    BERKAH_MANDIRI: 'Berkah Mandiri (Ekonomi)',
    BERKAH_SEHAT: 'Berkah Sehat (Kesehatan)',
    SAVING: 'Dana Saving / Cadangan',
};

const PARENT_TO_PILLAR: Record<string, string> = {
    DAKWAH: 'Dakwah & Pembinaan',
    PENDIDIKAN: 'Pendidikan',
    SOSIAL: 'Sosial & Kemanusiaan',
    EKONOMI: 'Pemberdayaan Ekonomi & Bencana',
    KESEHATAN: 'Kesehatan',
};

const PARENT_DEFAULT_IMAGES: Record<string, string> = {
    DAKWAH: '/assets/images/default-program-wiz.jpg',
    PENDIDIKAN: '/assets/images/beasiswa-pendidikan-juara.png',
    SOSIAL: '/assets/images/sedekah-beras-dhuafa.png',
    EKONOMI: '/assets/images/modal-usaha-dhuafa.png',
    KESEHATAN: '/assets/images/layanan-pengobatan-gratis.png',
};

export function normalizePublicBranch(raw?: string | null): PublicBranchCode {
    const val = String(raw || '').trim().toLowerCase();
    if (val.includes('sungailiat') || val === 'sgl') return 'SUNGAILIAT';
    return 'PKP';
}

export function stripIu(name: string): string {
    return String(name || '').trim().replace(/\s+IU$/i, '').trim();
}

export function slugifyProgram(name: string): string {
    return String(name || '')
        .toLowerCase()
        .replace(/['’]/g, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
}

export function formatIdr(n: number): string {
    return 'Rp ' + Math.round(Number(n) || 0).toLocaleString('id-ID');
}

export function formatIdrCompact(n: number): string {
    const val = Number(n) || 0;
    if (val >= 1_000_000_000) return `Rp ${(val / 1_000_000_000).toFixed(1).replace('.', ',')} M`;
    if (val >= 1_000_000) return `Rp ${(val / 1_000_000).toFixed(1).replace('.', ',')} Jt`;
    return formatIdr(val);
}

export function formatPercentId(val: number): string {
    const n = Number(val) || 0;
    if (n <= 0) return '0%';
    if (n < 0.1) return '<0,1%';
    if (n < 10) return `${n.toFixed(1).replace('.', ',')}%`;
    if (n >= 100) return `${Math.round(n)}%`;
    return `${n.toFixed(1).replace('.', ',').replace(/,0$/, '')}%`;
}

function findLegacyMeta(cleanName: string, parentKey: string) {
    const norm = cleanName.toLowerCase().replace(/[^a-z0-9]/g, '');
    const exact = MASTER_PROGRAMS.find((m) => {
        const mNorm = m.title.toLowerCase().replace(/[^a-z0-9]/g, '');
        if (mNorm.includes('tahfidz') && !norm.includes('tahfidz')) return false;
        return mNorm === norm || (norm.length > 5 && mNorm.includes(norm)) || (mNorm.length > 5 && norm.includes(mNorm));
    });

    // Aturan foto Dakwah: Pembangunan Markaz, Tebar Qur'an Nusantara, & Keberangkatan dan Kepulangan Dai pakai foto khusus;
    // selain itu gunakan foto default / logo WIZ Babel.
    // Buka Puasa Sunnah Senin Kamis juga memakai logo WIZ Babel.
    const isMarkaz = norm.includes('markaz');
    const isTebarQuran = norm.includes('tebarquran');
    const isDaiKeberangkatan = norm.includes('keberangkatandankepulangandai') || norm.includes('pencerahumat');
    const isBukaPuasaSunnah = norm.includes('bukapuasasunnah') || norm.includes('seninkamis');
    let overrideImg: string | null = null;
    if (parentKey === 'DAKWAH') {
        if (isMarkaz) {
            overrideImg = '/assets/images/pembangunan-markaz-dakwah.png';
        } else if (isTebarQuran) {
            overrideImg = '/assets/images/tebar-quran-nusantara.png';
        } else if (isDaiKeberangkatan) {
            overrideImg = '/assets/images/keberangkatan-dai.png';
        } else {
            overrideImg = '/assets/images/logo-wiz-babel.png';
        }
    } else if (isBukaPuasaSunnah) {
        overrideImg = '/assets/images/logo-wiz-babel.png';
    }

    if (exact) {
        return {
            imageUrl: overrideImg || exact.image_url || exact.imageUrl || PARENT_DEFAULT_IMAGES[parentKey] || '/assets/images/default-program-wiz.jpg',
            description: exact.description,
            fullDescription: exact.fullDescription || exact.description,
            target: exact.target || 25000000,
            location: 'Bangka Belitung',
            beneficiaries: exact.beneficiaries || 'Mustahik & Dhuafa Bangka Belitung',
        };
    }
    return {
        imageUrl: overrideImg || PARENT_DEFAULT_IMAGES[parentKey] || '/assets/images/default-program-wiz.jpg',
        description: `Program resmi ${cleanName} Wahdah Inspirasi Zakat (WIZ) Bangka Belitung.`,
        fullDescription: `Program penyaluran resmi ${cleanName} WIZ Bangka Belitung untuk kemaslahatan umat secara transparan dan amanah.`,
        target: 25000000,
        location: 'Bangka Belitung',
        beneficiaries: 'Mustahik & Dhuafa Bangka Belitung',
    };
}

/**
 * Ambil aturan alokasi aktif dari view publik `v_active_allocation_rules`
 * Prioritas: branch_code spesifik (PKP/SUNGAILIAT) -> fallback GLOBAL.
 */
export async function fetchActiveRuleForBranch(
    fiscalYear = 2027,
    branchCode: PublicBranchCode = 'PKP'
): Promise<LiveBranchRule> {
    const fallbackItems: LiveAllocationItem[] = [
        { category_key: 'OPERATIONAL', percentage: 20, sort_order: 1, label: CATEGORY_LABELS.OPERATIONAL },
        { category_key: 'BERKAH_HIDAYAH', percentage: 24, sort_order: 2, label: CATEGORY_LABELS.BERKAH_HIDAYAH },
        { category_key: 'BERKAH_JUARA', percentage: 24, sort_order: 3, label: CATEGORY_LABELS.BERKAH_JUARA },
        { category_key: 'BERKAH_PEDULI', percentage: 18, sort_order: 4, label: CATEGORY_LABELS.BERKAH_PEDULI },
        { category_key: 'BERKAH_MANDIRI', percentage: 5, sort_order: 5, label: CATEGORY_LABELS.BERKAH_MANDIRI },
        { category_key: 'BERKAH_SEHAT', percentage: 5, sort_order: 6, label: CATEGORY_LABELS.BERKAH_SEHAT },
        { category_key: 'SAVING', percentage: 4, sort_order: 7, label: CATEGORY_LABELS.SAVING },
    ];

    try {
        const { data, error } = await supabase
            .from('v_active_allocation_rules')
            .select('fiscal_year,branch_scope,effective_from,items')
            .lte('fiscal_year', fiscalYear)
            .in('branch_scope', [branchCode, 'GLOBAL'])
            .order('fiscal_year', { ascending: false })
            .order('effective_from', { ascending: false });

        if (!error && Array.isArray(data) && data.length > 0) {
            const branchMatch = data.find((r) => r.branch_scope === branchCode && r.fiscal_year === fiscalYear)
                || data.find((r) => r.branch_scope === branchCode);
            const globalMatch = data.find((r) => r.branch_scope === 'GLOBAL' && r.fiscal_year === fiscalYear)
                || data.find((r) => r.branch_scope === 'GLOBAL');
            const chosen = branchMatch || globalMatch || data[0];

            const items: LiveAllocationItem[] = Array.isArray(chosen.items)
                ? chosen.items.map((it: any) => ({
                    category_key: it.category_key,
                    percentage: Number(it.percentage) || 0,
                    sort_order: Number(it.sort_order) || 0,
                    label: CATEGORY_LABELS[it.category_key] || it.category_key,
                })).sort((a: LiveAllocationItem, b: LiveAllocationItem) => a.sort_order - b.sort_order)
                : fallbackItems;

            const byParentKey: Record<string, number> = {};
            items.forEach((it) => {
                const pk = CATEGORY_TO_PARENT[it.category_key];
                if (pk) byParentKey[pk] = it.percentage;
            });

            return {
                fiscal_year: Number(chosen.fiscal_year) || fiscalYear,
                branch_scope: chosen.branch_scope || 'GLOBAL',
                effective_from: String(chosen.effective_from || `${fiscalYear}-01-01`).slice(0, 10),
                operationalPercent: byParentKey.OPERASIONAL ?? 20,
                savingPercent: byParentKey.SAVING ?? 4,
                items,
                byParentKey,
            };
        }
    } catch {}

    const byParentKey: Record<string, number> = {};
    fallbackItems.forEach((it) => {
        const pk = CATEGORY_TO_PARENT[it.category_key];
        if (pk) byParentKey[pk] = it.percentage;
    });
    return {
        fiscal_year: fiscalYear,
        branch_scope: 'GLOBAL',
        effective_from: `${fiscalYear}-01-01`,
        operationalPercent: 20,
        savingPercent: 4,
        items: fallbackItems,
        byParentKey,
    };
}

export async function fetchPublicImpactSummary(
    fiscalYear = 2027,
    branchFilter: PublicBranchFilter = 'ALL'
): Promise<PublicImpactSummary> {
    const pBranch = branchFilter === 'ALL' ? null : branchFilter;
    const { data, error } = await supabase.rpc('public_impact_summary', {
        p_fiscal_year: fiscalYear,
        p_branch_code: pBranch,
    });

    if (error) {
        console.error('[public-live-data] public_impact_summary RPC error:', error.message || error);
        return {
            fiscal_year: fiscalYear,
            branch_code: branchFilter,
            total_beneficiaries: 0,
            activity_count: 0,
            total_disbursed: 0,
            total_donations: 0,
            donor_count: 0,
            by_unit: {},
            by_month: [],
            by_program: [],
            error: error.message || 'Gagal memuat agregat dampak publik dari Supabase.',
        };
    }

    const row = (data && typeof data === 'object' ? data : {}) as Record<string, any>;
    return {
        fiscal_year: Number(row.fiscal_year) || fiscalYear,
        branch_code: (row.branch_code as PublicBranchFilter) || branchFilter,
        total_beneficiaries: Number(row.total_beneficiaries) || 0,
        activity_count: Number(row.activity_count) || 0,
        total_disbursed: Number(row.total_disbursed) || 0,
        total_donations: Number(row.total_donations) || 0,
        donor_count: Number(row.donor_count) || 0,
        by_unit: (row.by_unit && typeof row.by_unit === 'object') ? row.by_unit : {},
        by_month: Array.isArray(row.by_month) ? row.by_month : [],
        by_program: Array.isArray(row.by_program) ? row.by_program : [],
        error: null,
    };
}

export async function fetchLivePublicStats(fiscalYear = 2027): Promise<PublicLiveStats> {
    const [impact, progRes, refRes] = await Promise.all([
        fetchPublicImpactSummary(fiscalYear, 'ALL'),
        supabase
            .from('program_allocations')
            .select('program_name,parent_key,status,is_active')
            .eq('fiscal_year', fiscalYear)
            .eq('is_active', true)
            .eq('status', 'ACTIVE'),
        supabase.from('referrals').select('id,status').eq('status', 'active'),
    ]);

    if (progRes.error) {
        console.error('[public-live-data] program_allocations query error:', progRes.error.message);
    }
    if (refRes.error) {
        console.error('[public-live-data] referrals query error:', refRes.error.message);
    }

    const uniqueActivePrograms = new Set<string>();
    if (Array.isArray(progRes.data)) {
        progRes.data.forEach((p) => {
            if (p.parent_key === 'OPERASIONAL' || p.parent_key === 'SAVING') return;
            const clean = stripIu(p.program_name).toLowerCase();
            if (clean) uniqueActivePrograms.add(clean);
        });
    }

    const activeMitraCount = Array.isArray(refRes.data) ? refRes.data.length : 0;

    return {
        totalDisbursedIdr: impact.total_disbursed,
        totalDonationsIdr: impact.total_donations,
        totalBeneficiaries: impact.total_beneficiaries,
        totalActivities: impact.activity_count,
        activeProgramsCount: uniqueActivePrograms.size,
        activeMitraCount,
        fiscalYear,
        error: impact.error || progRes.error?.message || refRes.error?.message || null,
    };
}

/**
 * Ambil seluruh program (ACTIVE, PAUSED_STOPPED, COMPLETED) untuk satu cabang atau konsolidasi ('ALL')
 * & tahun buku, lengkap dengan Dana Masuk, Tersalurkan, Saldo (>= Rp 0), dan Penerima Manfaat.
 * - Saat branchCode = 'PKP' | 'SUNGAILIAT', transaksi difilter ketat per wilayah agar antar-cabang tidak tercampur.
 * - Saat branchCode = 'ALL', menampilkan konsolidasi Bangka Belitung.
 */
export async function fetchBranchProgramsByYear(
    fiscalYear = 2027,
    branchFilter: PublicBranchFilter = 'ALL'
): Promise<LiveProgramCard[]> {
    try {
        const queryBranch: PublicBranchCode = branchFilter === 'SUNGAILIAT' ? 'SUNGAILIAT' : 'PKP';
        const filterByBranch = branchFilter === 'PKP' || branchFilter === 'SUNGAILIAT';

        const [{ data, error }, rule, donRes, disbRes] = await Promise.all([
            supabase
                .from('program_allocations')
                .select('id,parent_key,parent_label,program_name,percentage,sort_order,branch_code,status,is_active,fiscal_year')
                .eq('fiscal_year', fiscalYear)
                .eq('branch_code', queryBranch)
                .eq('is_active', true)
                .order('parent_key', { ascending: true })
                .order('sort_order', { ascending: true }),
            fetchActiveRuleForBranch(fiscalYear, queryBranch),
            supabase
                .from('donations')
                .select('amount,donation_type,program_id,program_name_snapshot,program_spesifik,program,status,wilayah,fiscal_year,tanggal_transaksi,created_at')
                .eq('status', 'verified'),
            supabase
                .from('disbursements')
                .select('amount,program_id,program_name_snapshot,program,wilayah,beneficiaries_count,beneficiaries_unit,fiscal_year,tanggal_penyaluran,disbursed_at'),
        ]);

        if (error || !Array.isArray(data)) return [];

        const normKey = (s?: string | null) =>
            stripIu(String(s || '')).toLowerCase().replace(/[^a-z0-9]/g, '');

        const yearMatch = (rowYear?: number | null, dateStr?: string | null) => {
            if (rowYear && Number(rowYear) > 0) return Number(rowYear) === fiscalYear;
            if (dateStr && /^\d{4}/.test(String(dateStr))) return Number(String(dateStr).slice(0, 4)) === fiscalYear;
            return fiscalYear === 2027;
        };

        const branchMatch = (wilayah?: string | null) => {
            if (!filterByBranch) return true;
            const w = String(wilayah || '').toLowerCase();
            if (branchFilter === 'SUNGAILIAT') return w.includes('sungailiat');
            return !w.includes('sungailiat'); // PKP / Pangkalpinang
        };

        const rawYearDons = (Array.isArray(donRes.data) ? donRes.data : []).filter((d) =>
            yearMatch(d.fiscal_year, d.tanggal_transaksi || d.created_at) && branchMatch(d.wilayah)
        );
        const rawYearDisb = (Array.isArray(disbRes.data) ? disbRes.data : []).filter((d) =>
            yearMatch(d.fiscal_year, d.tanggal_penyaluran || d.disbursed_at) && branchMatch(d.wilayah)
        );

        const programRows = data.filter((row) => row.parent_key !== 'OPERASIONAL' && row.parent_key !== 'SAVING');

        // Hitung total alokasi Infak Umum per program
        const totalGeneralInfak = rawYearDons
            .filter((d) => String(d.donation_type || '').toLowerCase().includes('umum'))
            .reduce((s, d) => s + (Number(d.amount) || 0), 0);

        const terikatDons = rawYearDons.filter(
            (d) => !String(d.donation_type || '').toLowerCase().includes('umum')
        );

        // Kelompokkan sub-program aktif per pilar untuk distribusi proporsional Infak Umum
        const activeByParent: Record<string, typeof programRows> = {};
        programRows.forEach((r) => {
            if (r.status !== 'ACTIVE' || Number(r.percentage) <= 0) return;
            if (!activeByParent[r.parent_key]) activeByParent[r.parent_key] = [];
            activeByParent[r.parent_key].push(r);
        });

        const cards: LiveProgramCard[] = programRows.map((row) => {
            const cleanName = fiscalYear >= 2027 ? stripIu(row.program_name) : String(row.program_name || '').trim();
            const nKey = normKey(cleanName);
            const meta = findLegacyMeta(cleanName, row.parent_key);
            const pillarLabel = PARENT_TO_PILLAR[row.parent_key] || 'Dakwah & Pembinaan';
            const status = (row.status === 'PAUSED_STOPPED' || row.status === 'COMPLETED') ? row.status : 'ACTIVE';

            // 1. Infak Terikat langsung ke program ini
            const terikatMasuk = terikatDons.reduce((sum, d) => {
                if (d.program_id && String(d.program_id) === String(row.id)) return sum + (Number(d.amount) || 0);
                const dKey = normKey(d.program_name_snapshot || d.program_spesifik || d.program);
                if (dKey && dKey === nKey) return sum + (Number(d.amount) || 0);
                return sum;
            }, 0);

            // 2. Porsi dari Infak Umum sesuai aturan aktif & bobot sub-program
            let umumMasuk = 0;
            if (status === 'ACTIVE' && Number(row.percentage) > 0 && totalGeneralInfak > 0) {
                const parentPct = Number(rule.byParentKey[row.parent_key] || 0);
                const parentPool = (totalGeneralInfak * parentPct) / 100;
                const siblings = activeByParent[row.parent_key] || [];
                const totalSiblingPct = siblings.reduce((s, x) => s + Number(x.percentage || 0), 0) || 100;
                umumMasuk = Math.round((parentPool * Number(row.percentage)) / totalSiblingPct);
            }

            const totalMasuk = Math.round(terikatMasuk + umumMasuk);

            // 3. Penyaluran & Penerima Manfaat langsung ke program ini
            let totalDisbursed = 0;
            let totalBeneficiaries = 0;
            let beneficiariesUnit = 'Jiwa';
            rawYearDisb.forEach((db) => {
                const matchedId = db.program_id && String(db.program_id) === String(row.id);
                const matchedName = normKey(db.program_name_snapshot || db.program) === nKey;
                if (matchedId || matchedName) {
                    totalDisbursed += Number(db.amount) || 0;
                    const bc = Math.max(0, Number(db.beneficiaries_count) || 0);
                    if (bc > 0) {
                        totalBeneficiaries += bc;
                        if (db.beneficiaries_unit) beneficiariesUnit = String(db.beneficiaries_unit).trim();
                    }
                }
            });
            totalDisbursed = Math.round(totalDisbursed);
            const saldo = Math.max(0, totalMasuk - totalDisbursed);
            const targetProgressPercent = meta.target > 0
                ? Number(((totalMasuk / meta.target) * 100).toFixed(2))
                : 0;

            const prioritySet = new Set([
                'pembangunan markaz',
                'santunan yatim',
                'beasiswa',
                'sedekah beras dhuafa',
                "dai qur'an",
                'bantuan kesehatan masyarakat dhuafa',
            ]);

            return {
                id: String(row.id),
                slug: slugifyProgram(cleanName),
                title: cleanName,
                judul: cleanName,
                pillar: pillarLabel as ProgramItem['pillar'],
                category: row.parent_label || pillarLabel,
                target: meta.target,
                targetFormatted: formatIdr(meta.target),
                collected: totalMasuk,
                collectedFormatted: formatIdr(totalMasuk),
                donorsCount: 0,
                daysLeft: 365,
                description: meta.description,
                deskripsi_singkat: meta.description,
                fullDescription: meta.fullDescription,
                imageUrl: meta.imageUrl,
                image_url: meta.imageUrl,
                location: 'Bangka Belitung',
                beneficiaries: meta.beneficiaries,
                featured: prioritySet.has(cleanName.toLowerCase()),
                urgent: cleanName.toLowerCase() === 'pembangunan markaz',
                active: status === 'ACTIVE',
                parentKey: row.parent_key,
                parentLabel: row.parent_label || pillarLabel,
                allocationPercentage: Number(row.percentage) || 0,
                status,
                fiscalYear: Number(row.fiscal_year) || fiscalYear,
                branchCode: queryBranch,
                isAllocatable: status === 'ACTIVE' && Number(row.percentage) > 0,
                totalMasuk,
                totalMasukFormatted: formatIdr(totalMasuk),
                totalDisbursed,
                totalDisbursedFormatted: formatIdr(totalDisbursed),
                saldo,
                saldoFormatted: formatIdr(saldo),
                totalBeneficiaries,
                beneficiariesUnit,
                targetProgressPercent,
                fundingSharePercent: 0,
            };
        });

        // Hitung persentase porsi dana masuk tiap program terhadap total seluruh dana program yang masuk
        const grandTotalMasuk = cards.reduce((s, c) => s + c.totalMasuk, 0);
        if (grandTotalMasuk > 0) {
            cards.forEach((c) => {
                c.fundingSharePercent = c.totalMasuk > 0
                    ? Number(((c.totalMasuk / grandTotalMasuk) * 100).toFixed(2))
                    : 0;
            });
        }

        return cards;
    } catch {
        return [];
    }
}

export async function fetchLiveActivePrograms(fiscalYear = 2027): Promise<LiveProgramCard[]> {
    const all = await fetchBranchProgramsByYear(fiscalYear, 'ALL');
    return all.filter((p) => p.status === 'ACTIVE');
}

export async function fetchLiveDisbursals(limit = 6): Promise<LiveDisbursalCard[]> {
    try {
        const { data, error } = await supabase
            .from('disbursements')
            .select('id,wilayah,program,program_name_snapshot,amount,beneficiaries_count,beneficiaries_unit,description,tanggal_penyaluran,disbursed_at')
            .order('tanggal_penyaluran', { ascending: false })
            .limit(limit);

        if (error || !Array.isArray(data)) return [];

        return data.map((d) => {
            const rawDesc = String(d.description || '').replace(/\[Meta:[^\]]*\]/gi, '').trim();
            const rawDate = d.tanggal_penyaluran || d.disbursed_at || '';
            const dateFormatted = rawDate
                ? new Date(rawDate).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })
                : '-';
            return {
                id: String(d.id),
                program: stripIu(d.program_name_snapshot || d.program || 'Program Kebaikan'),
                pillar: d.wilayah || 'Bangka Belitung',
                wilayah: d.wilayah || 'Pangkalpinang',
                amount: Number(d.amount) || 0,
                amountFormatted: formatIdr(Number(d.amount) || 0),
                beneficiariesCount: Math.max(0, Number(d.beneficiaries_count) || 0),
                beneficiariesUnit: String(d.beneficiaries_unit || 'Jiwa').trim() || 'Jiwa',
                description: rawDesc || 'Penyaluran amanah program WIZ Bangka Belitung.',
                dateFormatted,
            };
        });
    } catch {
        return [];
    }
}
