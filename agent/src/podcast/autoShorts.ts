// Finds shorts by themselves (Tom, 3 December 2026: "These should be done automatically"): run after each job that
// makes a final cut (podcast_edit_render.yml, podcast_final.yml). When the final cut is ready and current, no shorts
// job runs, the picks were not already found on this final cut and no short is chosen yet (lib/shorts.ts
// autoPickProblem), it reserves the picks' cost against the daily limit, marks the shorts job queued as the Studio's
// own start does, and starts podcast_shorts.yml in pick mode with the run's own token (actions: write).
// Anything else (a refusal, the limit, an error) leaves the Find shorts to make button on the page and never fails the
// job that made the final cut.

import { cert, initializeApp } from 'firebase-admin/app';
import { FieldValue, getFirestore, type Timestamp } from 'firebase-admin/firestore';
import type { Episode } from '../../../types/episode';
import { finalIsCurrent } from '../../../lib/finalCut';
import { autoPickProblem, DEFAULT_ASPECT } from '../../../lib/shorts';
import { OverLimit, reserve } from '../social/spending';

// lib/server/spending.ts ESTIMATE_USD.shortsPick, with the drafted headlines and titles (shortsTitles).
const PICK_USD = 0.85;
// lib/server/shorts.ts STALE_MS: a job not finished by then is lost.
const STALE_MS = 70 * 60_000;

const millis = (t: unknown) => (t && typeof (t as Timestamp).toMillis === 'function' ? (t as Timestamp).toMillis() : 0);

// As the Studio starts it (lib/server/github.ts startShorts): on main, whatever branch this run is on.
async function startPicks(episodeId: string) {
    const repo = process.env.GITHUB_REPOSITORY, token = process.env.GITHUB_TOKEN;
    if (!repo || !token) throw new Error('No GitHub token to start the picks with');
    const res = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/podcast_shorts.yml/dispatches`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ ref: 'main', inputs: { episode_id: episodeId, mode: 'pick' } }),
    });
    if (!res.ok) throw new Error(`GitHub would not start the picks (${res.status}): ${(await res.text()).slice(0, 200)}`);
}

async function main() {
    const episodeId = process.env.EPISODE_ID ?? '';
    if (!/^[\w-]{10,}$/.test(episodeId)) throw new Error(`Not a valid episode ID: ${episodeId}`);
    initializeApp({ credential: cert(JSON.parse(process.env.PODCAST_SA_JSON ?? '{}')) });
    const db = getFirestore();
    const ref = db.collection('episodes').doc(episodeId);

    const check = (episode: Episode) => {
        const s = episode.shorts;
        const working = (s?.status === 'queued' || s?.status === 'working')
            && Date.now() - Math.max(millis(s.requestedAt), millis(s.startedAt)) < STALE_MS;
        return autoPickProblem({
            notesApproved: episode.notes?.status === 'approved',
            finalReady: episode.final?.status === 'ready' && !!episode.final.wordsPath,
            finalCurrent: finalIsCurrent(episode),
            finalAt: millis(episode.final?.finishedAt),
            busy: working,
            suggestedFor: s?.suggestedFor ?? null,
            chosen: (s?.items ?? []).filter(i => !i.youtube).length,
        });
    };

    const first = (await ref.get()).data() as Episode | undefined;
    if (!first) throw new Error(`Episode ${episodeId} not found`);
    const problem = check(first);
    if (problem) {
        console.log(`Shorts not found by themselves: ${problem}`);
        return;
    }
    try {
        await reserve(db, 'shorts picks (after the final cut)', PICK_USD);
    } catch (error) {
        if (!(error instanceof OverLimit)) throw error;
        console.log(`Shorts not found by themselves: ${error.message}`);
        await ref.update({ 'shorts.warnings': [`Shorts were not found by themselves: ${error.message}. Press Find shorts to make once it frees up.`] }).catch(() => {});
        return;
    }
    // Queued as the Studio's own start does, unless something changed since it was read.
    const queued = await db.runTransaction(async tx => {
        const episode = (await tx.get(ref)).data() as Episode;
        if (check(episode)) return false;
        const update: Record<string, unknown> = {
            'shorts.status': 'queued', 'shorts.job': 'pick', 'shorts.requestedAt': FieldValue.serverTimestamp(), 'shorts.error': null,
            updatedAt: FieldValue.serverTimestamp(),
        };
        if (!episode.shorts) Object.assign(update, { 'shorts.aspect': DEFAULT_ASPECT, 'shorts.items': [], 'shorts.version': 0 });
        tx.update(ref, update);
        return true;
    });
    if (!queued) return console.log('Shorts not found by themselves: the episode changed');
    try {
        await startPicks(episodeId);
    } catch (error) {
        await ref.update({ 'shorts.status': 'failed', 'shorts.error': `Could not find shorts by themselves: ${(error as Error).message}` });
        throw error;
    }
    console.log('🎯 Finding shorts to make, now that the final cut is ready');
}

main().catch(error => {
    // Never fails the job that made the final cut: the page still offers Find shorts to make.
    console.warn(`⚠️ Shorts not found by themselves: ${(error as Error).message}`);
});
