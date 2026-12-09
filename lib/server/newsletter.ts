// The "Soul Wisdom Video of the Week" sign-up (Tom, 2026-11-19: Soul Wisdom's own list, on its own system). The
// list is Firestore's newsletter_subscribers, server only (firestore.rules): one document per address, its ID a
// hash of the address. This only records the sign-up; the newsletter job (agent/src/newsletter/run.ts, GitHub
// Actions, which holds the Resend key) puts it into Resend's Soul Wisdom segment and sends the welcome, started
// here at most every two minutes, and also every day by its own schedule.
//
// Called by the public route /newsletter/subscribe (no requireRole: anyone may sign up), so it guards itself:
// a hidden field bots fill in, a few sign-ups an hour per IP and per address, and nothing that reveals whether an
// address was already on the list.

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { FieldValue, type DocumentSnapshot } from 'firebase-admin/firestore';
import { adminAuth, adminDb } from './firebaseAdmin';
import { HttpError } from './staff';
import { startNewsletterSync } from './github';
import { membersToAdd, signupEmail, type NewsletterStatus } from '@/lib/newsletter';

export const SUBSCRIBERS = 'newsletter_subscribers';
const LIMITS = 'newsletter_limits';
const HOURLY = { ip: 10, email: 3 };
const SYNC_EVERY_MS = 2 * 60_000;

export const subscriberId = (email: string) => createHash('sha256').update(email.trim().toLowerCase()).digest('hex');
// The secret in each subscriber's opt-out link (lib/newsletter.ts unsubscribePageUrl): 48 hex characters.
export const newUnsubscribeToken = () => randomBytes(24).toString('hex');
const ipKey = (ip: string) => `ip-${createHash('sha256').update(ip).digest('hex').slice(0, 32)}`;

// The calling IP as App Hosting forwards it; '' when unknown (then only the per-address limit applies).
export function clientIp(request: Request): string {
    return request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || '';
}

// One more sign-up for this key in the last hour, or a 429.
async function takeTurn(key: string, max: number) {
    const ref = adminDb().collection(LIMITS).doc(key);
    const hourAgo = Date.now() - 3600_000;
    await adminDb().runTransaction(async tx => {
        const recent = (((await tx.get(ref)).get('at') as number[] | undefined) ?? []).filter(t => t > hourAgo);
        if (recent.length >= max) throw new HttpError(429, 'Too many tries. Please wait a little and try again.');
        tx.set(ref, { at: [...recent, Date.now()] });
    });
}

export async function subscribe(body: unknown, ip: string): Promise<void> {
    const b = (body ?? {}) as { email?: unknown; website?: unknown };
    // The hidden "website" field: people never see it, bots fill it in. Answer as if it worked.
    if (typeof b.website === 'string' && b.website.trim()) return;
    const email = signupEmail(typeof b.email === 'string' ? b.email : '');
    if (!email) throw new HttpError(400, 'That email address doesn’t look right.');

    if (ip) await takeTurn(ipKey(ip), HOURLY.ip);
    const id = subscriberId(email);
    await takeTurn(`email-${id.slice(0, 32)}`, HOURLY.email);

    await markSubscribed(email, 'site');
    await syncSoon();
}

// On the list (again), or nothing when already on it. `source` is kept from the first sign-up.
async function markSubscribed(email: string, source: 'site' | 'member') {
    const ref = adminDb().collection(SUBSCRIBERS).doc(subscriberId(email));
    await adminDb().runTransaction(async tx => {
        const doc = await tx.get(ref);
        if (doc.exists && doc.get('status') === 'subscribed') return;          // already on the list: nothing to do
        tx.set(ref, {
            email,
            status: 'subscribed',
            source: doc.exists ? doc.get('source') : source,
            subscribedAt: FieldValue.serverTimestamp(),
            unsubscribedAt: null,
            resendSynced: false,                                              // the job puts them (back) into Resend
            ...(doc.exists ? {} : { createdAt: FieldValue.serverTimestamp(), welcomedAt: null }),
            ...(doc.exists && doc.get('unsubscribeToken') ? {} : { unsubscribeToken: newUnsubscribeToken() }),
        }, { merge: true });
    });
}

// Off the list. resendSynced false: the job then takes them out of Resend's Soul Wisdom segment.
async function markUnsubscribed(id: string) {
    const ref = adminDb().collection(SUBSCRIBERS).doc(id);
    await adminDb().runTransaction(async tx => {
        const doc = await tx.get(ref);
        if (!doc.exists || doc.get('status') === 'unsubscribed') return;
        tx.update(ref, { status: 'unsubscribed', unsubscribedAt: FieldValue.serverTimestamp(), resendSynced: false });
    });
}

// Start the sync, at most every two minutes; a change it misses waits for the next one or the daily run.
async function syncSoon() {
    const gate = adminDb().collection('studio').doc('newsletter');
    const due = await adminDb().runTransaction(async tx => {
        const last = ((await tx.get(gate)).get('lastSyncStartedAt') as number | undefined) ?? 0;
        if (Date.now() - last < SYNC_EVERY_MS) return false;
        tx.set(gate, { lastSyncStartedAt: Date.now() }, { merge: true });
        return true;
    });
    if (due) await startNewsletterSync().catch(e => console.error('[newsletter] could not start the sync:', e instanceof Error ? e.message : e));
}

// ---- Members (Tom, 2026-12-09) ----

async function signInEmail(uid: string): Promise<string> {
    const email = (await adminAuth().getUser(uid)).email;
    if (!email || !signupEmail(email)) throw new HttpError(400, 'Your account has no email address to send to.');
    return email.trim();
}

const statusOf = (doc: DocumentSnapshot): NewsletterStatus =>
    doc.exists ? (doc.get('status') === 'subscribed' ? 'subscribed' : 'unsubscribed') : null;

// The signed-in member's own status (/api/newsletter). Their address is not returned: the page doesn't need it.
export async function memberStatus(uid: string): Promise<NewsletterStatus> {
    const email = (await adminAuth().getUser(uid)).email;
    if (!email) return null;
    return statusOf(await adminDb().collection(SUBSCRIBERS).doc(subscriberId(email)).get());
}

// The member's own button: on or off the list, for their sign-in address.
export async function setMemberSubscribed(uid: string, subscribed: boolean): Promise<NewsletterStatus> {
    const email = await signInEmail(uid);
    if (subscribed) await markSubscribed(email, 'member');
    else await markUnsubscribed(subscriberId(email));
    await syncSoon();
    return subscribed ? 'subscribed' : (await memberStatus(uid));
}

// Every member's status, for the admin console's list (lib/server/members.ts), by sign-in address.
export async function statusesByEmail(emails: string[]): Promise<Map<string, NewsletterStatus>> {
    const out = new Map<string, NewsletterStatus>();
    const unique = [...new Set(emails.map(e => e.trim().toLowerCase()))];
    for (let i = 0; i < unique.length; i += 100) {
        const refs = unique.slice(i, i + 100).map(e => adminDb().collection(SUBSCRIBERS).doc(subscriberId(e)));
        if (!refs.length) continue;
        const docs = await adminDb().getAll(...refs);
        docs.forEach((d, j) => out.set(unique[i + j], statusOf(d)));
    }
    return out;
}

// "Add all members" in the admin console: every member with a confirmed address who is not on the list yet. Nobody
// who unsubscribed is put back. Each gets the members' welcome (agent/src/newsletter/run.ts), which says why they
// are getting it and has the one-click opt-out.
export async function addAllMembers(): Promise<{ added: number; already: number; unconfirmed: number }> {
    const docs = (await adminDb().collection('users').get()).docs;
    const members: { email: string | null; emailVerified: boolean; banned: boolean }[] = [];
    for (let i = 0; i < docs.length; i += 100) {
        const { users } = await adminAuth().getUsers(docs.slice(i, i + 100).map(d => ({ uid: d.id })));
        const banned = new Set(docs.slice(i, i + 100).filter(d => d.get('banned') === true).map(d => d.id));
        for (const u of users) members.push({ email: u.email ?? null, emailVerified: u.emailVerified, banned: banned.has(u.uid) || u.disabled });
    }
    const statuses = await statusesByEmail(members.flatMap(m => (m.email ? [m.email] : [])));
    const { add, already, unconfirmed } = membersToAdd(members, e => statuses.get(e.trim().toLowerCase()) != null);

    let added = 0;
    for (const m of add) {
        const email = m.email!.trim();
        try {
            await adminDb().collection(SUBSCRIBERS).doc(subscriberId(email)).create({
                email, status: 'subscribed', source: 'member',
                createdAt: FieldValue.serverTimestamp(), subscribedAt: FieldValue.serverTimestamp(), unsubscribedAt: null,
                resendSynced: false, welcomedAt: null, unsubscribeToken: newUnsubscribeToken(),
            });
            added++;
        } catch (e) {
            if ((e as { code?: number }).code !== 6) throw e;                  // 6: ALREADY_EXISTS, signed up meanwhile
        }
    }
    if (added) await syncSoon();
    return { added, already, unconfirmed };
}

// The opt-out link in the emails (/newsletter/unsubscribe): no sign-in, the token on the subscriber's document is
// the proof. The same answer for an unknown id or a wrong token, so the link reveals nothing.
export async function unsubscribeWithToken(id: string, token: string): Promise<boolean> {
    const doc = await adminDb().collection(SUBSCRIBERS).doc(id).get();
    const saved = doc.exists ? doc.get('unsubscribeToken') : undefined;
    if (typeof saved !== 'string' || saved.length !== token.length
        || !timingSafeEqual(Buffer.from(saved), Buffer.from(token))) return false;
    await markUnsubscribed(id);
    await syncSoon();
    return true;
}
