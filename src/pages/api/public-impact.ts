import type { APIRoute } from 'astro';
import { fetchPublicImpactSummary, type PublicBranchFilter } from '../../lib/public-live-data';

export const prerender = false;

function parseBranchFilter(raw?: string | null): PublicBranchFilter {
    const val = String(raw || '').trim().toUpperCase();
    if (!val || val === 'ALL' || val === 'SEMUA' || val === 'KONSOLIDASI') return 'ALL';
    if (val.includes('SUNGAILIAT') || val === 'SGL') return 'SUNGAILIAT';
    return 'PKP';
}

export const GET: APIRoute = async ({ url }) => {
    const yearParam = Number(url.searchParams.get('year') || 2027);
    const fiscalYear = Number.isFinite(yearParam) && yearParam >= 2020 ? yearParam : 2027;
    const branch = parseBranchFilter(url.searchParams.get('branch'));

    const summary = await fetchPublicImpactSummary(fiscalYear, branch);

    if (summary.error) {
        return new Response(
            JSON.stringify({
                ok: false,
                error: summary.error,
                fiscal_year: fiscalYear,
                branch_code: branch,
            }),
            {
                status: 500,
                headers: {
                    'Content-Type': 'application/json',
                    'Cache-Control': 'no-store, must-revalidate',
                },
            }
        );
    }

    return new Response(
        JSON.stringify({
            ok: true,
            data: summary,
        }),
        {
            status: 200,
            headers: {
                'Content-Type': 'application/json',
                'Cache-Control': 'no-store, must-revalidate',
            },
        }
    );
};
