// Starts and watches the Podcast Ingest workflow (.github/workflows/podcast_ingest.yml)
// and starts Podcast Show Notes, B-roll, Edit Package, Descript, Final Cut, Editor Light render, Thumbnails, YouTube, Shorts and Podcast Audio (podcast_notes, _broll, _package, _descript, _final, _edit_render, _thumbnails, _youtube, _shorts, _audio.yml), with GITHUB_ACTIONS_TOKEN: a fine-grained token for this repository, Actions read/write.

const REPO = 'masterytv/soulwisdomnetwork';
const WORKFLOW = 'podcast_ingest.yml';

async function github(path: string, init: RequestInit = {}) {
    const token = process.env.GITHUB_ACTIONS_TOKEN;
    if (!token) throw new Error('GITHUB_ACTIONS_TOKEN is not set');
    const res = await fetch(`https://api.github.com/repos/${REPO}${path}`, {
        ...init,
        headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/vnd.github+json',
            'X-GitHub-Api-Version': '2022-11-28',
            ...init.headers,
        },
        cache: 'no-store',
    });
    if (!res.ok) throw new Error(`GitHub ${res.status}: ${(await res.text()).slice(0, 200)}`);
    return res;
}

export interface WorkflowRun {
    id: number;
    status: string;             // queued | in_progress | completed
    conclusion: string | null;  // success | failure | cancelled | ...
    event: string;              // schedule | workflow_dispatch
    createdAt: string;
    url: string;
}

export async function latestIngestRuns(count = 5): Promise<WorkflowRun[]> {
    const res = await github(`/actions/workflows/${WORKFLOW}/runs?per_page=${count}`);
    const data = await res.json() as { workflow_runs: Array<Record<string, unknown>> };
    return data.workflow_runs.map(r => ({
        id: r.id as number,
        status: r.status as string,
        conclusion: r.conclusion as string | null,
        event: r.event as string,
        createdAt: r.created_at as string,
        url: r.html_url as string,
    }));
}

export async function startIngest(inputs: { skip_wait?: boolean; dry_run?: boolean; retry_file_id?: string } = {}) {
    // Workflow inputs are strings on the wire.
    const wire = Object.fromEntries(Object.entries(inputs).map(([k, v]) => [k, String(v)]));
    await github(`/actions/workflows/${WORKFLOW}/dispatches`, {
        method: 'POST',
        body: JSON.stringify({ ref: 'main', inputs: wire }),
    });
}

// Drafts show notes for one episode (spec 005 step 5).
// Another `mode` runs one of the jobs that share the workflow: 'extras' (social posts and follow-up
// email, spec 007), 'translations' or 'retakes' (Part I, spec 015).
export async function startNotes(episodeId: string, mode: 'notes' | 'extras' | 'translations' | 'retakes' | 'highlights' = 'notes') {
    await github('/actions/workflows/podcast_notes.yml/dispatches', {
        method: 'POST',
        // Notes runs send no mode, so they work with the workflow as it was before modes.
        body: JSON.stringify({ ref: 'main', inputs: mode === 'notes' ? { episode_id: episodeId } : { episode_id: episodeId, mode } }),
    });
}

// B-roll for one episode (spec 005 step 7): stock footage and photos, or AI stills (docs/specs/023-stock-broll.md);
// `index` does just one idea.
export async function startBroll(episodeId: string, index: number | null, mode: 'stock' | 'ai' = 'ai') {
    await github('/actions/workflows/podcast_broll.yml/dispatches', {
        method: 'POST',
        body: JSON.stringify({ ref: 'main', inputs: { episode_id: episodeId, index: index === null ? '' : String(index), mode } }),
    });
}

// Builds the edit package for Descript (spec 005 step 8, part 1).
export async function startPackage(episodeId: string) {
    await github('/actions/workflows/podcast_package.yml/dispatches', {
        method: 'POST',
        body: JSON.stringify({ ref: 'main', inputs: { episode_id: episodeId } }),
    });
}

// Makes the Descript project from the edit package (spec 005 step 8, part 2).
export async function startDescript(episodeId: string) {
    await github('/actions/workflows/podcast_descript.yml/dispatches', {
        method: 'POST',
        body: JSON.stringify({ ref: 'main', inputs: { episode_id: episodeId } }),
    });
}

// Publishes the edited episode from Descript and re-times the notes (spec 005 steps 10-11).
export async function startFinal(episodeId: string) {
    await github('/actions/workflows/podcast_final.yml/dispatches', {
        method: 'POST',
        body: JSON.stringify({ ref: 'main', inputs: { episode_id: episodeId } }),
    });
}

// Renders the edit saved in the Studio's Editor Light (spec 015).
export async function startEditRender(episodeId: string) {
    await github('/actions/workflows/podcast_edit_render.yml/dispatches', {
        method: 'POST',
        body: JSON.stringify({ ref: 'main', inputs: { episode_id: episodeId } }),
    });
}

// The edit render's runs for an episode still queued or running (their run-name ends with the episode's ID), and
// cancelling one: Stop in the Studio (lib/server/editRender.ts stopEditRender).
export async function activeEditRenders(episodeId: string): Promise<number[]> {
    const ids: number[] = [];
    for (const status of ['in_progress', 'queued']) {
        const res = await github(`/actions/workflows/podcast_edit_render.yml/runs?per_page=50&status=${status}`);
        const data = await res.json() as { workflow_runs: Array<Record<string, unknown>> };
        for (const r of data.workflow_runs) if (String(r.display_title ?? '').endsWith(episodeId)) ids.push(r.id as number);
    }
    return ids;
}

export async function cancelRun(runId: number) {
    await github(`/actions/runs/${runId}/cancel`, { method: 'POST' });
}

// Makes the audio podcast feed's MP3 from the final cut (spec 019 item 5.1).
export async function startPodcastAudio(episodeId: string) {
    await github('/actions/workflows/podcast_audio.yml/dispatches', {
        method: 'POST',
        body: JSON.stringify({ ref: 'main', inputs: { episode_id: episodeId } }),
    });
}

// Makes thumbnail options (spec 005 step 12); `onlyImage` makes just a new AI background.
export async function startThumbnails(episodeId: string, onlyImage: boolean) {
    await github('/actions/workflows/podcast_thumbnails.yml/dispatches', {
        method: 'POST',
        body: JSON.stringify({ ref: 'main', inputs: { episode_id: episodeId, only: onlyImage ? 'image' : '' } }),
    });
}

// Uploads the approved episode to YouTube, or updates the video already there (spec 005 step 13).
// The newsletter's sync (agent/src/newsletter/run.ts, mode sync): puts new sign-ups into Resend and sends their
// welcome. Started after a sign-up on /newsletter/subscribe (lib/server/newsletter.ts).
export async function startNewsletterSync() {
    await github('/actions/workflows/newsletter.yml/dispatches', {
        method: 'POST',
        body: JSON.stringify({ ref: 'main', inputs: { mode: 'sync' } }),
    });
}

export async function startYoutube(episodeId: string) {
    await github('/actions/workflows/podcast_youtube.yml/dispatches', {
        method: 'POST',
        body: JSON.stringify({ ref: 'main', inputs: { episode_id: episodeId } }),
    });
}

// Writes headlines and titles for, draws or schedules the shorts of one episode (spec 005 step 14).
export async function startShorts(episodeId: string, mode: 'pick' | 'titles' | 'render' | 'make' | 'upload') {
    await github('/actions/workflows/podcast_shorts.yml/dispatches', {
        method: 'POST',
        body: JSON.stringify({ ref: 'main', inputs: { episode_id: episodeId, mode } }),
    });
}

// Suggests clips, writes their texts, makes them, finds their thumbnail moments or schedules them, for one episode
// (docs/specs/025-clips.md). `moment` is one frame chosen by hand, as <clip id>@<ms>.
export async function startClips(episodeId: string, mode: 'pick' | 'titles' | 'render' | 'moments' | 'make' | 'upload', moment = '') {
    await github('/actions/workflows/podcast_clips.yml/dispatches', {
        method: 'POST',
        body: JSON.stringify({ ref: 'main', inputs: { episode_id: episodeId, mode, ...(moment ? { moment } : {}) } }),
    });
}

export interface PodcastRun {
    workflow: string;           // e.g. "Podcast Final Cut"
    title: string;              // the run name; ends with " · <episode ID>" since 30 Sept 2026
    startedAt: number;
    minutes: number;
    ok: boolean;
}

// Every finished run since `since` (up to 500), for the Usage page.
export async function podcastRuns(since: Date): Promise<PodcastRun[]> {
    const out: PodcastRun[] = [];
    const created = since.toISOString().slice(0, 10);
    for (let page = 1; page <= 5; page++) {
        const res = await github(`/actions/runs?per_page=100&page=${page}&status=completed&created=%3E%3D${created}`);
        const data = await res.json() as { workflow_runs: Array<Record<string, unknown>> };
        for (const r of data.workflow_runs) {
            const start = Date.parse((r.run_started_at ?? r.created_at) as string);
            const end = Date.parse(r.updated_at as string);
            if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
            out.push({
                workflow: r.name as string, title: (r.display_title as string) ?? '',
                startedAt: start, minutes: Math.max(0, (end - start) / 60_000), ok: r.conclusion === 'success',
            });
        }
        if (data.workflow_runs.length < 100) break;
    }
    return out;
}

// Social publishing (docs/specs/026-social-publishing.md): hands one post to Upload-Post (`send`, after Post on the
// Social page), or plans an episode's posts (`plan`). The hourly check runs on its own schedule.
export async function startSocial(o: { mode: 'send'; postId: string } | { mode: 'plan'; episodeId: string }) {
    await github('/actions/workflows/social.yml/dispatches', {
        method: 'POST',
        body: JSON.stringify({ ref: 'main', inputs: o.mode === 'send' ? { mode: 'send', post_id: o.postId } : { mode: 'plan', episode_id: o.episodeId } }),
    });
}
