// Read only, by hand (social.yml mode diagnose): Upload-Post's own answer for the Reels whose Instagram post failed in the
// last 10 days, as it gave it, to see why. Reads Firestore and Upload-Post's status; changes nothing anywhere.
import { cert, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import type { SocialPost } from '../../../lib/social/plan';

const key = process.env.UPLOAD_POST_API_KEY;
const sa = process.env.PODCAST_SA_JSON;
if (!key || !sa) throw new Error('Missing UPLOAD_POST_API_KEY or PODCAST_SA_JSON');
initializeApp({ credential: cert(JSON.parse(sa)) });
const db = getFirestore();

async function get(path: string): Promise<unknown> {
    const res = await fetch(`https://api.upload-post.com${path}`, { headers: { Authorization: `Apikey ${key}` }, signal: AbortSignal.timeout(60_000) });
    const text = await res.text();
    try { return { http: res.status, body: JSON.parse(text) }; } catch { return { http: res.status, body: text.slice(0, 2000) }; }
}

async function main() {
    const since = Date.now() - 10 * 86_400_000;
    const snap = await db.collection('social_posts').where('postAt', '>=', since).get();
    const reels = snap.docs.map(d => d.data() as SocialPost).filter(p => p.kind === 'reel' && p.postAt <= Date.now()).sort((a, b) => a.postAt - b.postAt);
    console.log(`Reels posted in the last 10 days: ${reels.length}`);
    for (const p of reels) {
        const c = p.content as { seconds?: number; videoPath?: string };
        const sentAt = (p as unknown as { uploadPost?: { sentAt?: number } }).uploadPost?.sentAt;
        console.log(`\n=== ${new Date(p.postAt).toISOString()} "${p.shortTitle}" status=${p.status} seconds=${c.seconds} created=${new Date(p.createdAt).toISOString()} sentAt=${sentAt ? new Date(sentAt).toISOString() : '?'}`);
        console.log(`uploadPost: ${JSON.stringify(p.uploadPost)}`);
        console.log(`stored results: ${JSON.stringify(p.results)}`);
        const ref = p.uploadPost;
        if (!ref) continue;
        const q = ref.jobId ? `job_id=${encodeURIComponent(ref.jobId)}` : `request_id=${encodeURIComponent(ref.requestId)}`;
        console.log(`status: ${JSON.stringify(await get(`/api/uploadposts/status?${q}`), null, 1).slice(0, 6000)}`);
    }
    const history = await get('/api/uploadposts/history?page=1&limit=50');
    console.log(`\n=== history (instagram entries) ===`);
    const body = (history as { body?: unknown }).body as { history?: unknown[] } | undefined;
    const rows = Array.isArray(body?.history) ? body!.history : [];
    if (!rows.length) console.log(JSON.stringify(history).slice(0, 3000));
    for (const r of rows) if (JSON.stringify(r).includes('instagram')) console.log(JSON.stringify(r).slice(0, 1500));
}

main().catch(e => { console.error(e); process.exit(1); });
