// Temporary: does a Firebase download-token link to a Reel's cover open from outside, with no sign-in?
import { randomUUID } from 'node:crypto';
import { cert, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { storageBucket } from '../podcast/settings';
initializeApp({ credential: cert(JSON.parse(process.env.PODCAST_SA_JSON!)), storageBucket: storageBucket() });
async function main() {
    const snap = await getFirestore().collection('social_posts').where('kind', '==', 'reel').where('status', '==', 'sent').limit(1).get();
    const coverPath = (snap.docs[0].data().content as { coverPath: string }).coverPath;
    const bucket = getStorage().bucket();
    const f = bucket.file(coverPath);
    const [meta] = await f.getMetadata();
    let token = String((meta.metadata as Record<string, unknown> | undefined)?.firebaseStorageDownloadTokens ?? '').split(',')[0];
    console.log(`had a token already: ${!!token}`);
    if (!token) { token = randomUUID(); await f.setMetadata({ metadata: { firebaseStorageDownloadTokens: token } }); }
    const url = `https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/${encodeURIComponent(coverPath)}?alt=media&token=${token}`;
    const res = await fetch(url);
    const buf = Buffer.from(await res.arrayBuffer());
    console.log(`HTTP ${res.status} ${res.headers.get('content-type')} ${buf.length} bytes, JPEG: ${buf[0] === 0xff && buf[1] === 0xd8}`);
    const bad = await fetch(url.replace(/token=.*/, 'token=wrong'));
    console.log(`wrong token: HTTP ${bad.status}`);
}
main().catch(e => { console.error(e); process.exit(1); });
