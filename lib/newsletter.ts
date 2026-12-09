// The "Soul Wisdom Video of the Week" sign-up (marketing plan step 3; Tom, 2026-11-19: Soul Wisdom's own list, on
// its own system). The form (components/NewsletterSignup.tsx) posts to this site's public route
// /newsletter/subscribe (lib/server/newsletter.ts), which records the sign-up in Firestore; the newsletter job
// (agent/src/newsletter/run.ts) does everything with Resend. Shared by the browser and the server.

export const NEWSLETTER_SIGNUP_URL = '/newsletter/subscribe';
export const NEWSLETTER_PRIVACY_URL = '/privacy';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// The address, trimmed, when it looks like one; null otherwise.
export function signupEmail(email: string): string | null {
    const e = email.trim();
    return EMAIL.test(e) && e.length <= 320 ? e : null;
}

// The request body the route expects; null for an address that is clearly wrong. `website` is the hidden field
// people leave empty and bots fill in.
export function signupBody(email: string, website = '') {
    const e = signupEmail(email);
    return e ? { email: e, website } : null;
}

// What to tell the person after the route answers.
export function signupMessage(status: number): { ok: boolean; text: string } {
    if (status >= 200 && status < 300) return { ok: true, text: 'Thank you. Your welcome email is on its way.' };
    if (status === 429) return { ok: false, text: 'Too many tries. Please wait a few minutes and try again.' };
    if (status === 400) return { ok: false, text: 'That email address doesn’t look right.' };
    return { ok: false, text: 'Something went wrong. Please try again later.' };
}

// ---- Members (Tom, 2026-12-09: "add all the members to the newsletter with a clear opt-out button") ----
// Members are on the same list as everyone else (newsletter_subscribers), marked source 'member'. A member turns it
// on or off on the feed and on Edit profile (/api/newsletter), and every welcome email carries a one-click opt-out
// link that needs no sign-in: /newsletter/unsubscribe?id=…&t=…, the token kept on the subscriber's document.

export const NEWSLETTER_MEMBER_URL = '/api/newsletter';
export const NEWSLETTER_UNSUBSCRIBE_PAGE = '/newsletter/unsubscribe';
// The route the page posts to, and the one mail apps call for a one-click unsubscribe (RFC 8058 List-Unsubscribe).
export const NEWSLETTER_UNSUBSCRIBE_ROUTE = '/newsletter/unsubscribe/confirm';

export type NewsletterStatus = 'subscribed' | 'unsubscribed' | null;   // null: never on the list

const SITE = 'https://soulwisdomcollective.com';
const query = (id: string, token: string) => `id=${encodeURIComponent(id)}&t=${encodeURIComponent(token)}`;
export const unsubscribePageUrl = (id: string, token: string) => `${SITE}${NEWSLETTER_UNSUBSCRIBE_PAGE}?${query(id, token)}`;
export const unsubscribeRouteUrl = (id: string, token: string) => `${SITE}${NEWSLETTER_UNSUBSCRIBE_ROUTE}?${query(id, token)}`;

// The id and token as the opt-out page and route read them; null when either is missing or malformed.
export function unsubscribeParams(id: unknown, token: unknown): { id: string; token: string } | null {
    if (typeof id !== 'string' || typeof token !== 'string') return null;
    return /^[0-9a-f]{64}$/.test(id) && /^[0-9a-f]{48}$/.test(token) ? { id, token } : null;
}

export interface MemberForList { email: string | null; emailVerified: boolean; banned: boolean }

// Which members "Add all members" puts on the list: a confirmed address (an unconfirmed one may be mistyped, and
// bounces hurt the list's delivery), not banned, and not on the list already: anyone who unsubscribed stays off.
export function membersToAdd<M extends MemberForList>(members: M[], onList: (email: string) => boolean): { add: M[]; unconfirmed: number; already: number } {
    const add: M[] = [];
    const seen = new Set<string>();
    let unconfirmed = 0, already = 0;
    for (const m of members) {
        if (m.banned || !m.email) continue;
        const key = m.email.trim().toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        if (!m.emailVerified) unconfirmed++;
        else if (onList(m.email)) already++;
        else add.push(m);
    }
    return { add, unconfirmed, already };
}
