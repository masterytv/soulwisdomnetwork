// Finds shorts and clips by themselves (Tom, 3 December 2026: "These should be done automatically"): run after each job
// that makes a final cut (podcast_edit_render.yml, podcast_final.yml). For the Shorts and then the Clips: when the final
// cut is ready and current, no job of theirs runs, the picks were not already found on this final cut and none is
// chosen yet (lib/shorts.ts autoPickProblem), it reserves the picks' cost against the daily limit, marks the job queued
// as the Studio's own start does, and starts its workflow (podcast_shorts.yml, podcast_clips.yml) in pick mode with
// the run's own token (actions: write). Anything else (a refusal, the limit, an error) leaves the Find button on the
// page and never fails the job that made the final cut.

import { cert, initializeApp } from 'firebase-admin/app';
import { FieldValue, getFirestore, type Firestore, type Timestamp } from 'firebase-admin/firestore';
import type { Episode } from '../../../types/episode';
import { finalIsCurrent } from '../../../lib/finalCut';
import { autoPickProblem, DEFAULT_ASPECT } from '../../../lib/shorts';
import { OverLimit, reserve } from '../social/spending';

interface Kind {
    field: 'shorts' | 'clips';
    workflow: string;
    usd: number;        // lib/server/spending.ts ESTIMATE_USD: shortsPick, clipsPick
    staleMs: number;    // lib/server/shorts.ts STALE_MS, lib/server/clips.ts staleMs: a job not finished by then is lost
    label: string;
    fresh: Record<string, unknown>;   // what the Studio sets when the episode has none yet
}
const KINDS: Kind[] = [
    { field: 'shorts', workflow: 'podcast_shorts.yml', usd: 0.85, staleMs: 70 * 60_000, label: 'Shorts', fresh: { 'shorts.aspect': DEFAULT_ASPECT, 'shorts.items': [], 'shorts.version': 0 } },
    { field: 'clips', workflow: 'podcast_clips.yml', usd: 0.45, staleMs: 55 * 60_000, label: 'Clips', fresh: { 'clips.items': [], 'clips.version': 0 } },
];

const millis = (t: unknown) => (t && typeof (t as Timestamp).toMillis === 'function' ? (t as Timestamp).toMillis() : 0);

function problem(episode: Episode, kind: Kind) {
    const s = episode[kind.field];
    const working = (s?.status === 'queued' || s?.status === 'working')
        && Date.now() - Math.max(millis(s.requestedAt), millis(s.startedAt)) < kind.staleMs;
    return autoPickProblem({
        notesApproved: episode.notes?.status === 'approved',
        finalReady: episode.final?.status === 'ready' && !!episode.final.wordsPath,
        finalCurrent: finalIsCurrent(episode),
        finalAt: millis(episode.final?.finishedAt),
        busy: working,
        suggestedFor: s?.suggestedFor ?? null,
        chosen: (s?.items ?? []).filter(i => !i.youtube).length,
    });
}

// As the Studio starts it (lib/server/github.ts): on main, whatever branch this run is on.
async function startPicks(workflow: string, episodeId: string) {
    const repo = process.env.GITHUB_REPOSITORY, token = process.env.GITHUB_TOKEN;
    if (!repo || !token) throw new Error('No GitHub token to start the picks with');
    const res = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/${workflow}/dispatches`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ ref: 'main', inputs: { episode_id: episodeId, mode: 'pick' } }),
    });
    if (!res.ok) throw new Error(`GitHub would not start the picks (${res.status}): ${(await res.text()).slice(0, 200)}`);
}

async function find(db: Firestore, episodeId: string, kind: Kind) {
    const ref = db.collection('episodes').doc(episodeId);
    const first = (await ref.get()).data() as Episode | undefined;
    if (!first) throw new Error(`Episode ${episodeId} not found`);
    const why = problem(first, kind);
    if (why) return console.log(`${kind.label} not found by themselves: ${why}`);
    try {
        await reserve(db, `${kind.field} picks (after the final cut)`, kind.usd);
    } catch (error) {
        if (!(error instanceof OverLimit)) throw error;
        console.log(`${kind.label} not found by themselves: ${error.message}`);
        await ref.update({ [`${kind.field}.warnings`]: [`Not found by themselves: ${error.message}. Press Find once it frees up.`] }).catch(() => {});
        return;
    }
    // Queued as the Studio's own start does, unless something changed since it was read.
    const queued = await db.runTransaction(async tx => {
        const episode = (await tx.get(ref)).data() as Episode;
        if (problem(episode, kind)) return false;
        tx.update(ref, {
            [`${kind.field}.status`]: 'queued', [`${kind.field}.job`]: 'pick', [`${kind.field}.requestedAt`]: FieldValue.serverTimestamp(),
            [`${kind.field}.error`]: null, updatedAt: FieldValue.serverTimestamp(),
            ...(episode[kind.field] ? {} : kind.fresh),
        });
        return true;
    });
    if (!queued) return console.log(`${kind.label} not found by themselves: the episode changed`);
    try {
        await startPicks(kind.workflow, episodeId);
    } catch (error) {
        await ref.update({ [`${kind.field}.status`]: 'failed', [`${kind.field}.error`]: `Could not find them by themselves: ${(error as Error).message}` });
        throw error;
    }
    console.log(`🎯 Finding ${kind.field} to make, now that the final cut is ready`);
}

async function main() {
    const episodeId = process.env.EPISODE_ID ?? '';
    if (!/^[\w-]{10,}$/.test(episodeId)) throw new Error(`Not a valid episode ID: ${episodeId}`);
    initializeApp({ credential: cert(JSON.parse(process.env.PODCAST_SA_JSON ?? '{}')) });
    const db = getFirestore();
    for (const kind of KINDS) {
        // One failing never stops the other.
        await find(db, episodeId, kind).catch(error => console.warn(`⚠️ ${kind.label} not found by themselves: ${(error as Error).message}`));
    }
}

main().catch(error => {
    // Never fails the job that made the final cut: the page still offers Find.
    console.warn(`⚠️ Not found by themselves: ${(error as Error).message}`);
});
