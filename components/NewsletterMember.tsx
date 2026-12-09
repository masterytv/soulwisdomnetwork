"use client";

import { useEffect, useState } from "react";
import { Mail } from "lucide-react";
import { NEWSLETTER_MEMBER_URL, type NewsletterStatus } from "@/lib/newsletter";
import { studioFetch } from "@/lib/studioClient";

// A signed-in member's own Subscribe / Unsubscribe button for "Soul Wisdom Video of the Week" (Tom, 2026-12-09), for
// their sign-in address (app/api/newsletter). On the feed's sidebar and on Edit profile.
export default function NewsletterMember({ id }: { id?: string }) {
    const [status, setStatus] = useState<NewsletterStatus | undefined>(undefined);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");

    useEffect(() => {
        studioFetch<{ status: NewsletterStatus }>(NEWSLETTER_MEMBER_URL)
            .then(r => setStatus(r.status), () => setStatus(undefined));
    }, []);

    async function set(subscribed: boolean) {
        setBusy(true);
        setError("");
        try {
            const r = await studioFetch<{ status: NewsletterStatus }>(NEWSLETTER_MEMBER_URL, {
                method: "PUT", body: JSON.stringify({ subscribed }),
            });
            setStatus(r.status);
        } catch (e) {
            setError((e as Error).message);
        } finally {
            setBusy(false);
        }
    }

    if (status === undefined) return null;
    const on = status === "subscribed";
    return (
        <section id={id} className="bg-white dark:bg-ocean-900 rounded-lg border border-sand-200 dark:border-ocean-800 p-4 space-y-2 scroll-mt-24">
            <h2 className="flex items-center gap-2 font-bold text-ocean-900 dark:text-ocean-100">
                <Mail className="w-4 h-4 text-gold-500" aria-hidden /> Soul Wisdom Video of the Week
            </h2>
            <p className="text-sm text-ocean-600 dark:text-ocean-300" role="status">
                {on
                    ? "You get it: one email every Tuesday with the week’s most-watched video and our newest episode."
                    : "One email every Tuesday: the week’s most-watched Soul Wisdom video and our newest podcast episode."}
            </p>
            <button type="button" onClick={() => set(!on)} disabled={busy}
                className={`w-full py-2 rounded-full text-sm font-bold disabled:opacity-60 ${on
                    ? "border border-ocean-200 dark:border-ocean-700 text-ocean-700 dark:text-ocean-200 hover:bg-sand-100 dark:hover:bg-ocean-800"
                    : "bg-gold-500 hover:bg-gold-600 text-ocean-950"}`}>
                {busy ? "Saving…" : on ? "Unsubscribe" : "Subscribe"}
            </button>
            {error && <p className="text-xs text-red-600 dark:text-red-400" role="alert">{error}</p>}
        </section>
    );
}
