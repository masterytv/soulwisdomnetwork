"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { MailX } from "lucide-react";
import { NEWSLETTER_UNSUBSCRIBE_ROUTE, unsubscribeParams } from "@/lib/newsletter";

// The weekly email's opt-out page (Tom, 2026-12-09: "a clear opt-out button"), from the link in every welcome email.
// No sign-in: the link's token is the proof (app/newsletter/unsubscribe/confirm). One button, so a mail scanner that
// opens the link doesn't unsubscribe anyone by itself.
export default function UnsubscribePage() {
    return <Suspense fallback={null}><Unsubscribe /></Suspense>;
}

function Unsubscribe() {
    const q = useSearchParams();
    const params = unsubscribeParams(q.get("id"), q.get("t"));
    const [state, setState] = useState<"ready" | "busy" | "done" | "error">("ready");
    const [error, setError] = useState("");

    async function unsubscribe() {
        if (!params) return;
        setState("busy");
        try {
            const res = await fetch(NEWSLETTER_UNSUBSCRIBE_ROUTE, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ id: params.id, t: params.token }),
            });
            if (res.ok) return setState("done");
            setError(((await res.json().catch(() => ({}))) as { error?: string }).error ?? "Something went wrong.");
            setState("error");
        } catch {
            setError("Something went wrong. Please try again.");
            setState("error");
        }
    }

    const box = "max-w-md w-full bg-white dark:bg-ocean-900 rounded-xl shadow-2xl p-8 border border-sand-200 dark:border-ocean-800 text-center";
    return (
        <div className="min-h-screen flex items-center justify-center bg-sand-50 dark:bg-ocean-950 px-4">
            <div className={box}>
                <MailX className="w-10 h-10 mx-auto text-gold-500" aria-hidden />
                <h1 className="mt-3 text-2xl font-bold text-ocean-900 dark:text-ocean-100">Soul Wisdom Video of the Week</h1>
                {params === null ? (
                    <p className="mt-3 text-ocean-600 dark:text-ocean-300">
                        This unsubscribe link is not complete. Please use the link in the email again, or reply to any of our
                        emails and we&apos;ll take you off the list.
                    </p>
                ) : state === "done" ? (
                    <>
                        <p className="mt-3 text-ocean-600 dark:text-ocean-300" role="status">
                            You&apos;re unsubscribed. We won&apos;t send you the weekly email again.
                        </p>
                        <p className="mt-2 text-sm text-ocean-500 dark:text-ocean-400">
                            Changed your mind? Members can turn it back on under <Link href="/profile/edit" className="underline">Edit profile</Link>.
                        </p>
                    </>
                ) : (
                    <>
                        <p className="mt-3 text-ocean-600 dark:text-ocean-300">
                            Stop getting the weekly email? One click and you&apos;re off the list.
                        </p>
                        <button type="button" onClick={unsubscribe} disabled={state === "busy"}
                            className="mt-6 w-full py-3 rounded-full bg-ocean-800 hover:bg-ocean-700 text-white dark:bg-gold-500 dark:hover:bg-gold-400 dark:text-ocean-950 font-bold disabled:opacity-60">
                            {state === "busy" ? "Unsubscribing…" : "Unsubscribe"}
                        </button>
                        {state === "error" && <p className="mt-3 text-sm text-red-600 dark:text-red-400" role="alert">{error}</p>}
                    </>
                )}
            </div>
        </div>
    );
}
