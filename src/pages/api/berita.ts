import type { APIRoute } from 'astro';
import { fetchAllNews, fetchNewsById } from '../../lib/fetch-news';

// SSR — never prerender, always fetch live from Supabase `news_articles`
export const prerender = false;

const NO_CACHE_HEADERS = {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': 'no-store, must-revalidate',
    'CDN-Cache-Control': 'no-store',
    'Vercel-CDN-Cache-Control': 'no-store',
};

export const GET: APIRoute = async ({ request }) => {
    const url = new URL(request.url);
    const idOrSlug = url.searchParams.get('slug') || url.searchParams.get('id');

    if (idOrSlug) {
        const found = await fetchNewsById(idOrSlug);
        if (found) {
            return new Response(JSON.stringify({ success: true, data: found }), {
                status: 200,
                headers: NO_CACHE_HEADERS
            });
        }
        return new Response(JSON.stringify({ success: false, message: 'Berita tidak ditemukan' }), {
            status: 404,
            headers: NO_CACHE_HEADERS
        });
    }

    const branchCode = url.searchParams.get('branch') || url.searchParams.get('branch_code');
    const category = url.searchParams.get('category');
    const includeDrafts = url.searchParams.get('include_drafts') === '1' || url.searchParams.get('all') === '1';

    const articles = await fetchAllNews({
        includeDrafts,
        branchCode,
        category,
    });
    return new Response(JSON.stringify({ success: true, data: articles }), {
        status: 200,
        headers: NO_CACHE_HEADERS
    });
};
