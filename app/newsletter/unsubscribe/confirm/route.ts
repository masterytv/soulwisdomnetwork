// The weekly email's opt-out (Tom, 2026-12-09: "a clear opt-out button"). Public by design, like the sign-up beside
// it: the person may not have an account, and must not need to sign in to leave. The link's token is the proof
// (lib/server/newsletter.ts unsubscribeWithToken). Called by the page /newsletter/unsubscribe, and by mail apps'
// own Unsubscribe button (RFC 8058: a POST to the List-Unsubscribe address, the id and token in its query).
import { NextResponse } from 'next/server';
import { unsubscribeParams } from '@/lib/newsletter';
import { unsubscribeWithToken } from '@/lib/server/newsletter';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
    const url = new URL(request.url);
    const body = request.headers.get('content-type')?.includes('application/json')
        ? ((await request.json().catch(() => ({}))) as { id?: unknown; t?: unknown })
        : {};
    const params = unsubscribeParams(body.id ?? url.searchParams.get('id'), body.t ?? url.searchParams.get('t'));
    if (!params) return NextResponse.json({ error: 'This unsubscribe link is not complete.' }, { status: 400 });
    try {
        if (!(await unsubscribeWithToken(params.id, params.token))) {
            return NextResponse.json({ error: 'This unsubscribe link is not valid.' }, { status: 404 });
        }
        return NextResponse.json({ ok: true });
    } catch (e) {
        console.error('[newsletter] unsubscribe failed:', e instanceof Error ? e.message : e);
        return NextResponse.json({ error: 'Something went wrong' }, { status: 500 });
    }
}
