/**
 * Server-side & shared loader for live 2027 public stats and active programs
 * Source of truth: Supabase (`program_allocations`, `disbursements`, `donations`, `referrals`)
 */
import { supabase } from './supabase';
import { MASTER_PROGRAMS } from './programs-data';
import type { ProgramItem } from './types';

export interface PublicLiveStats {
    totalDisbursedIdr: number;
    totalDonationsIdr: number;
    totalBeneficiaries: number;
    totalActivities: number;
    activeProgramsCount: number;
    activeMitraCount: number;
    fiscalYear: number;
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

const PARENT_TO_PILLAR: Record<string, string> = {
    DAKWAH: 'Dakwah & Pembinaan',
    PENDIDIKAN: 'Pendidikan',
    SOSIAL: 'Sosial & Kemanusiaan',
    EKONOMI: 'Pemberdayaan Ekonomi & Bencana',
    KESEHATAN: 'Kesehatan',
};

const PARENT_DEFAULT_IMAGES: Record<string, string> = {
    DAKWAH: '/assets/images/pembangunan-markaz-dakwah.png',
    PENDIDIKAN: '/assets/images/beasiswa-pendidikan-juara.png',
    SOSIAL: '/assets/images/sedekah-beras-dhuafa.png',
    EKONOMI: '/assets/images/modal-usaha-dhuafa.png',
    KESEHATAN: '/assets/images/layanan-pengobatan-gratis.png',
};

function slugifyProgram(name: string): string {
    return String(name || '')
        .toLowerCase()
        .replace(/['’]/g, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
}

function stripIu(name: string): string {
    return String(name || '').trim().replace(/\s+IU$/i, '').trim();
}

function formatIdr(n: number): string {
    return 'Rp ' + Math.round(Number(n) || 0).toLocaleString('id-ID');
}

function formatIdrCompact(n: number): string {
    const val = Number(n) || 0;
    if (val >= 1_000_000_000) return `Rp ${(val / 1_000_000_000).toFixed(1).replace('.', ',')} M`;
    if (val >= 1_000_000) return `Rp ${(val / 1_000_000).toFixed(1).replace('.', ',')} Jt`;
    return formatIdr(val);
}

/**
 * Find matching metadata (image, description) from MASTER_PROGRAMS if available
 */
function findLegacyMeta(cleanName: string, parentKey: string) {
    const norm = cleanName.toLowerCase().replace(/[^a-z0-9]/g, '');
    const exact = MASTER_PROGRAMS.find((m) => {
        const mNorm = m.title.toLowerCase().replace(/[^a-z0-9]/g, '');
        return mNorm === norm || mNorm.includes(norm) || norm.includes(mNorm);
    });
    if (exact) {
        return {
            imageUrl: exact.image_url || exact.imageUrl || PARENT_DEFAULT_IMAGES[parentKey] || '/assets/images/default-program-wiz.jpg',
            description: exact.description,
            fullDescription: exact.fullDescription || exact.description,
            target: exact.target || 25000000,
            location: exact.location || 'Kepulauan Bangka Belitung',
            beneficiaries: exact.beneficiaries || 'Mustahik & Dhuafa Bangka Belitung',
        };
    }
    return {
        imageUrl: PARENT_DEFAULT_IMAGES[parentKey] || '/assets/images/default-program-wiz.jpg',
        description: `Program resmi ${cleanName} Wahdah Inspirasi Zakat (WIZ) Bangka Belitung tahun buku 2027.`,
        fullDescription: `Program penyaluran resmi ${cleanName} WIZ Bangka Belitung untuk kemaslahatan umat secara transparan dan amanah.`,
        target: 25000000,
        location: 'Kepulauan Bangka Belitung',
        beneficiaries: 'Mustahik & Dhuafa Bangka Belitung',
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

export async function fetchLiveActivePrograms(fiscalYear = 2027): Promise<Array<ProgramItem & { parentKey: string; allocationPercentage: number }>> {
    try {
        const { data, error } = await supabase
            .from('program_allocations')
            .select('id,parent_key,parent_label,program_name,percentage,sort_order,branch_code,status,is_active')
            .eq('fiscal_year', fiscalYear)
            .eq('is_active', true)
            .eq('status', 'ACTIVE')
            .order('parent_key', { ascending: true })
            .order('sort_order', { ascending: true });

        if (error || !Array.isArray(data)) return [];

        const seen = new Map<string, typeof data[number]>();
        for (const row of data) {
            if (row.parent_key === 'OPERASIONAL' || row.parent_key === 'SAVING') continue;
            const cleanName = stripIu(row.program_name);
            const key = `${row.parent_key}::${cleanName.toLowerCase()}`;
            if (!seen.has(key) || row.branch_code === 'PKP') {
                seen.set(key, { ...row, program_name: cleanName });
            }
        }

        return Array.from(seen.values()).map((row) => {
            const cleanName = stripIu(row.program_name);
            const meta = findLegacyMeta(cleanName, row.parent_key);
            const pillarLabel = PARENT_TO_PILLAR[row.parent_key] || 'Dakwah & Pembinaan';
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
                location: meta.location,
                beneficiaries: meta.beneficiaries,
                featured: prioritySet.has(cleanName.toLowerCase()),
                urgent: cleanName.toLowerCase() === 'pembangunan markaz',
                active: true,
                parentKey: row.parent_key,
                allocationPercentage: Number(row.percentage) || 0,
            };
        });
    } catch {
        return [];
    }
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

export { formatIdrCompact, formatIdr };
