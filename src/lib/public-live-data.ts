/**
 * Server-side & shared loader for live public website data
 * Single Source of Truth: Supabase (`v_active_allocation_rules`, `program_allocations`, `disbursements`, `donations`, `referrals`)
 */
import { supabase } from './supabase';
import { MASTER_PROGRAMS } from './programs-data';
import type { ProgramItem } from './types';

export type PublicBranchCode = 'PKP' | 'SUNGAILIAT';

export interface PublicLiveStats {
    totalDisbursedIdr: number;
    totalDonationsIdr: number;
    totalBeneficiaries: number;
    totalActivities: number;
    activeProgramsCount: number;
    activeMitraCount: number;
    fiscalYear: number;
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

function findLegacyMeta(cleanName: string, parentKey: string) {
    const norm = cleanName.toLowerCase().replace(/[^a-z0-9]/g, '');
    const exact = MASTER_PROGRAMS.find((m) => {
        const mNorm = m.title.toLowerCase().replace(/[^a-z0-9]/g, '');
        return mNorm === norm || (norm.length > 5 && mNorm.includes(norm)) || (mNorm.length > 5 && norm.includes(mNorm));
    });

    // Aturan foto Dakwah: hanya Pembangunan Markaz & Tebar Qur'an Nusantara yang pakai foto khusus;
    // selain itu gunakan foto default / logo WIZ Babel.
    const isMarkaz = norm.includes('markaz');
    const isTebarQuran = norm.includes('tebarquran');
    let dakwahOverrideImg: string | null = null;
    if (parentKey === 'DAKWAH') {
        if (isMarkaz) {
            dakwahOverrideImg = '/assets/images/pembangunan-markaz-dakwah.png';
        } else if (isTebarQuran) {
            dakwahOverrideImg = '/assets/images/tebar-quran-nusantara.png';
        } else {
            dakwahOverrideImg = '/assets/images/logo-wiz-babel.png';
        }
    }

    if (exact) {
        return {
            imageUrl: dakwahOverrideImg || exact.image_url || exact.imageUrl || PARENT_DEFAULT_IMAGES[parentKey] || '/assets/images/default-program-wiz.jpg',
            description: exact.description,
            fullDescription: exact.fullDescription || exact.description,
            target: exact.target || 25000000,
            location: 'Bangka Belitung',
            beneficiaries: exact.beneficiaries || 'Mustahik & Dhuafa Bangka Belitung',
        };
    }
    return {
        imageUrl: dakwahOverrideImg || PARENT_DEFAULT_IMAGES[parentKey] || '/assets/images/default-program-wiz.jpg',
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

export async function fetchLivePublicStats(fiscalYear = 2027): Promise<PublicLiveStats> {
    try {
        const [donRes, disbRes, progRes, refRes] = await Promise.all([
            supabase.from('donations').select('amount,status').eq('status', 'verified'),
            supabase.from('disbursements').select('amount,beneficiaries_count'),
            supabase
                .from('program_allocations')
                .select('program_name,parent_key,status,is_active')
                .eq('fiscal_year', fiscalYear)
                .eq('is_active', true)
                .eq('status', 'ACTIVE'),
            supabase.from('referrals').select('id,status').eq('status', 'active'),
        ]);

        const totalDonationsIdr = Array.isArray(donRes.data)
            ? donRes.data.reduce((s, r) => s + (Number(r.amount) || 0), 0)
            : 0;
        const totalDisbursedIdr = Array.isArray(disbRes.data)
            ? disbRes.data.reduce((s, r) => s + (Number(r.amount) || 0), 0)
            : 0;
        const totalBeneficiaries = Array.isArray(disbRes.data)
            ? disbRes.data.reduce((s, r) => s + Math.max(0, Number(r.beneficiaries_count) || 0), 0)
            : 0;
        const totalActivities = Array.isArray(disbRes.data)
            ? disbRes.data.filter((r) => (Number(r.beneficiaries_count) || 0) > 0).length
            : 0;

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
            totalDisbursedIdr,
            totalDonationsIdr,
            totalBeneficiaries,
            totalActivities,
            activeProgramsCount: uniqueActivePrograms.size,
            activeMitraCount,
            fiscalYear,
        };
    } catch {
        return {
            totalDisbursedIdr: 0,
            totalDonationsIdr: 0,
            totalBeneficiaries: 0,
            totalActivities: 0,
            activeProgramsCount: 0,
            activeMitraCount: 0,
            fiscalYear,
        };
    }
}

/**
 * Ambil seluruh program (ACTIVE, PAUSED_STOPPED, COMPLETED) untuk satu cabang & tahun buku.
 */
export async function fetchBranchProgramsByYear(
    fiscalYear = 2027,
    branchCode: PublicBranchCode = 'PKP'
): Promise<LiveProgramCard[]> {
    try {
        const { data, error } = await supabase
            .from('program_allocations')
            .select('id,parent_key,parent_label,program_name,percentage,sort_order,branch_code,status,is_active,fiscal_year')
            .eq('fiscal_year', fiscalYear)
            .eq('branch_code', branchCode)
            .eq('is_active', true)
            .order('parent_key', { ascending: true })
            .order('sort_order', { ascending: true });

        if (error || !Array.isArray(data)) return [];

        return data
            .filter((row) => row.parent_key !== 'OPERASIONAL' && row.parent_key !== 'SAVING')
            .map((row) => {
                const cleanName = fiscalYear >= 2027 ? stripIu(row.program_name) : String(row.program_name || '').trim();
                const meta = findLegacyMeta(cleanName, row.parent_key);
                const pillarLabel = PARENT_TO_PILLAR[row.parent_key] || 'Dakwah & Pembinaan';
                const status = (row.status === 'PAUSED_STOPPED' || row.status === 'COMPLETED') ? row.status : 'ACTIVE';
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
                    collected: 0,
                    collectedFormatted: 'Rp 0',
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
                    branchCode,
                    isAllocatable: status === 'ACTIVE' && Number(row.percentage) > 0,
                };
            });
    } catch {
        return [];
    }
}

export async function fetchLiveActivePrograms(fiscalYear = 2027): Promise<LiveProgramCard[]> {
    const pkp = await fetchBranchProgramsByYear(fiscalYear, 'PKP');
    return pkp.filter((p) => p.status === 'ACTIVE');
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
