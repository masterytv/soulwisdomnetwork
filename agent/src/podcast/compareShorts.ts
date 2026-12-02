// Compares today's Shorts with Shorts as whole ideas (lib/shortConcepts.ts) on one episode, and makes a page to watch
// them blind. Read-only on the episode: it writes only under episodes/{id}/shorts-compare/ in Storage. Runs in GitHub
// Actions (.github/workflows/podcast_shorts.yml with mode "compare"), started by hand.
//
// Today's process, as the Studio does it:
//   quotes  the show notes' key quotes, each made a Short as it is (the producer ticks them)
//   picks   "Ask Claude for its picks" (lib/shortPicks.ts), snapped and ranked as the Studio does
// The new one:
//   ideas   Claude picks whole ideas of 45-90 s, reads each again cold to fix its ends, room around the words
// It works from the final cut when there is one, otherwise from the accepted transcript and the recording, so it can run
// as soon as the show notes are drafted.

import * as fs from 'fs';
import * as path from 'path';
import { appendFileSync } from 'node:fs';
import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { cert, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import {
    aspectRatio, DEFAULT_ASPECT, SHORT_HEIGHT, SHORT_WIDTH, shortLayout, wordsBetween, type ShortAspect,
} from '../../../lib/shorts';
import { PICK_ASK, PICK_COUNT, pickInstructions, pickingTranscript, rankPicks, ShortPicksSchema, snapPick, speakerFor, overlapping } from '../../../lib/shortPicks';
import {
    CONCEPT_ASK, CONCEPT_COUNT, conceptInstructions, ConceptPicksSchema, ConceptReviewSchema, conceptSystemPrompt,
    checkLanding, conceptTranscript, fadesFor, rankConcepts, reviewInstructions, reviewListing, shortStats, snapConcept,
    speakersOnFinalCut, speakerTurns, type RankedConcept, type SpokenWord,
} from '../../../lib/shortConcepts';
import { shortsSystemPrompt, type StudioSettings } from '../../../lib/studioSettings';
import type { Episode } from '../../../types/episode';
import { timeMap } from '../../../lib/retime';
import type { ShowNotes } from '../../../lib/showNotes';
import { loadAlert } from './config';
import { withRetry } from './errors';
import { renderShort, shortBackground } from './media';
import { claudeUsd, priceOf } from './claudeCost';
import { NOTES_EFFORT, NOTES_MODEL, type ReviewedLine } from './notesDraft';
import { sendEmail } from './notify';
import { loadSettings, storageBucket } from './settings';
import { FONTS_DIR, LOGO, shortAss } from './shortsRender';

function required(name: string) {
    const value = process.env[name];
    if (!value) throw new Error(`Missing required environment variable ${name}`);
    return value;
}

const episodeId = required('EPISODE_ID');
if (!/^[\w-]{10,}$/.test(episodeId)) throw new Error(`Not a valid episode ID: ${episodeId}`);
initializeApp({ credential: cert(JSON.parse(required('PODCAST_SA_JSON'))), storageBucket: storageBucket() });
const db = getFirestore();
const bucket = getStorage().bucket();
const workDir = path.join(process.env.RUNNER_TEMP || '/tmp', 'shorts-compare', episodeId);
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const prefix = `episodes/${episodeId}/shorts-compare/${stamp}`;
// How many of each are drawn: every idea in the top NEW_RENDERS, the old Short of the same moment beside it when there
// is one, then today's best up to OLD_RENDERS.
const NEW_RENDERS = 6;
const OLD_RENDERS = 6;

type Kind = 'quotes' | 'picks' | 'ideas';
const KIND_NAME: Record<Kind, string> = {
    quotes: 'Today: a key quote ticked as a Short',
    picks: 'Today: "Ask Claude for its picks"',
    ideas: 'New: a whole idea',
};
type Candidate = {
    kind: Kind; n: number; startMs: number; endMs: number; speaker: string; text: string;
    info: Record<string, string | number>;
    fades?: ReturnType<typeof fadesFor>;
    video?: string; label?: string; pairOf?: string;
};

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const mmssOf = (ms: number) => `${Math.floor(ms / 60_000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;
const secs = (c: { startMs: number; endMs: number }) => Math.round((c.endMs - c.startMs) / 1000);

async function claude<T>(client: Anthropic, system: string, user: string, format: Parameters<typeof betaZodOutputFormat>[0], what: string) {
    const response = await client.beta.messages.stream({
        model: NOTES_MODEL,
        max_tokens: 32000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        thinking: { type: 'adaptive' },
        output_config: { effort: NOTES_EFFORT, format: betaZodOutputFormat(format) },
        system,
        messages: [{ role: 'user', content: user }],
    }).finalMessage();
    if (response.stop_reason === 'refusal') throw new Error(`Claude declined: ${what}`);
    if (!response.parsed_output) throw new Error(`Claude returned ${what} in an unexpected shape`);
    return { out: response.parsed_output as T, usd: claudeUsd(response.usage, priceOf(response.model, NOTES_MODEL)) };
}

// The words, their timeline's video and the key quotes: the final cut's when there is one, else the recording's.
async function source(episode: Episode) {
    const notes: ShowNotes | undefined = episode.notes?.approved ?? episode.notes?.draft ?? episode.notes?.generated;
    if (!notes) throw new Error('The episode has no show notes yet: draft them first');
    const reviewedPath = episode.review?.reviewedPath;
    const lines = reviewedPath
        ? (JSON.parse((await withRetry('Storage download', () => bucket.file(reviewedPath).download()))[0].toString('utf8')) as { lines: ReviewedLine[] }).lines
        : [];
    if (episode.final?.wordsPath && episode.final.videoPath) {
        const [raw] = await withRetry('Storage download', () => bucket.file(episode.final!.wordsPath!).download());
        let words = (JSON.parse(raw.toString('utf8')) as { words: SpokenWord[] }).words;
        // The final cut's words take their speakers from the reviewed transcript, moved onto the final cut.
        if (lines.length && words.length) {
            const map = timeMap(lines.flatMap(l => l.words), words, words[words.length - 1].end + 1000);
            words = speakersOnFinalCut(lines, words, map);
        }
        return { notes, words, videoPath: episode.final.videoPath, quotes: episode.final.quotes ?? [], timeline: 'the final cut' };
    }
    const videoPath = episode.media?.sourcePath ?? episode.media?.proxyPath;
    if (!lines.length || !videoPath) throw new Error('The episode has neither a final cut nor an accepted transcript and recording');
    const words: SpokenWord[] = lines.flatMap(l => l.words.map(w => ({ text: w.text, start: w.start, end: w.end, speaker: l.name })))
        .sort((a, b) => a.start - b.start);
    return { notes, words, videoPath, quotes: notes.quotes.map(q => ({ ...q })), timeline: 'the recording (no final cut yet)' };
}

async function main() {
    const episode = (await db.collection('episodes').doc(episodeId).get()).data() as Episode | undefined;
    if (!episode) throw new Error(`No episode ${episodeId}`);
    const settings: StudioSettings = await loadSettings(db);
    const { notes, words, videoPath, quotes, timeline } = await source(episode);
    const client = new Anthropic({ apiKey: required('ANTHROPIC_API_KEY') });
    const title = notes.titles[notes.chosenTitle] ?? episode.title;
    const heading = `Episode: ${title}\n\nSummary:\n${notes.summary}\n\n`;
    const quoteList = quotes.length ? 'Key quotes from the show notes:\n' + quotes.map(q => `[${q.startMs}ms] ${q.speaker}: ${q.text}`).join('\n') + '\n\n' : '';
    console.log(`📼 ${title}: ${words.length} words on ${timeline}, ${quotes.length} key quotes`);
    let usd = 0;
    const text = (c: { startMs: number; endMs: number }) => wordsBetween(words, c.startMs, c.endMs).map(w => w.text).join(' ');

    // Today: the key quotes, as ticking them makes them.
    const quoteShorts: Candidate[] = quotes.map((q, i) => ({
        kind: 'quotes' as const, n: i + 1, startMs: q.startMs, endMs: q.endMs, speaker: q.speaker, text: '',
        info: { quote: q.text },
    })).filter(c => c.endMs - c.startMs >= 5000);
    quoteShorts.forEach(c => { c.text = text(c); });

    // Today: Claude's picks, as the Studio asks for them.
    const old = await claude<{ picks: { startMs: number; endMs: number; score: number; speaker: string; hook: string; reason: string }[] }>(
        client, shortsSystemPrompt(settings),
        heading + (quotes.length ? 'Key quotes, to tell who is speaking:\n' + quotes.map(q => `[${q.startMs}ms] ${q.speaker}: ${q.text}`).join('\n') + '\n\n' : '') +
        `The final cut, each line starting with its time in milliseconds:\n${pickingTranscript(words)}\n\n` + pickInstructions(PICK_ASK, ''),
        ShortPicksSchema, 'today\'s picks');
    usd += old.usd;
    const oldSnapped = old.out.picks.map(p => {
        const s = snapPick(words, p.startMs, p.endMs);
        return s ? { ...p, ...s, speaker: speakerFor(quotes, s.startMs, s.endMs, p.speaker) } : null;
    }).filter((p): p is NonNullable<typeof p> => !!p);
    const pickShorts: Candidate[] = rankPicks(oldSnapped, PICK_COUNT).map((p, i) => ({
        kind: 'picks' as const, n: i + 1, startMs: p.startMs, endMs: p.endMs, speaker: p.speaker, text: text(p),
        info: { score: p.score, hook: p.hook, reason: p.reason },
    }));
    console.log(`  Today's picks: ${old.out.picks.length} asked, ${pickShorts.length} kept`);

    // New: whole ideas, then read again cold.
    const system = conceptSystemPrompt(settings.showName, settings.about);
    const first = await claude<{ picks: import('../../../lib/shortConcepts').ConceptPick[] }>(client, system,
        heading + quoteList + `The conversation, one sentence a line, each starting with its time in milliseconds:\n${conceptTranscript(words)}\n\n` +
        conceptInstructions(CONCEPT_ASK, ''), ConceptPicksSchema, 'the ideas');
    usd += first.usd;
    const rejected: string[] = [];
    const firstSnapped = first.out.picks.map(p => {
        const s = snapConcept(words, p.startMs, p.endMs);
        if (!s.ok) { rejected.push(`"${p.concept}": ${s.why} (first pass)`); return null; }
        return { pick: p, ...s.bounds };
    }).filter((p): p is NonNullable<typeof p> => !!p);
    console.log(`  Ideas: ${first.out.picks.length} picked, ${firstSnapped.length} at 45 s or more`);
    const review = await claude<{ reviews: { short: number; verdict: 'keep' | 'moved' | 'drop'; startMs: number; endMs: number; note: string }[] }>(
        client, system,
        heading + reviewListing(words, firstSnapped.map(s => ({ ...s, landing: s.pick.landing }))) + '\n\n' + reviewInstructions(firstSnapped.length),
        ConceptReviewSchema, 'the second read');
    usd += review.usd;
    const reviewed = firstSnapped.map((s, i) => {
        const r = review.out.reviews.find(x => x.short === i + 1);
        if (r?.verdict === 'drop') { rejected.push(`"${s.pick.concept}": dropped on the second read: ${r.note}`); return null; }
        let bounds = { startMs: s.startMs, endMs: s.endMs, speechStartMs: s.speechStartMs, speechEndMs: s.speechEndMs };
        if (r?.verdict === 'moved') {
            const again = snapConcept(words, r.startMs, r.endMs);
            if (again.ok) bounds = again.bounds;
            else rejected.push(`"${s.pick.concept}": the second read's ends did not fit (${again.why}); kept as first picked`);
        }
        const p = s.pick;
        // The landing must be in the Short: taken on to it, or dropped when that is over 2:55.
        const landed = checkLanding(words, bounds, p.landing);
        if (!landed.ok) { rejected.push(`"${p.concept}": ${landed.why}`); return null; }
        bounds = landed.bounds;
        const landingNote = landed.note ? ` Landing check: ${landed.note}.` : '';
        return {
            ...bounds, speaker: speakerFor(quotes, bounds.startMs, bounds.endMs, p.speaker), concept: p.concept, wayIn: p.wayIn,
            landing: p.landing, hook: p.hook, reason: p.reason, review: (r ? `${r.verdict}: ${r.note}` : 'not reviewed') + landingNote,
            hookScore: p.hookScore, standsAloneScore: p.standsAloneScore, landsScore: p.landsScore,
        };
    }).filter((p): p is NonNullable<typeof p> => !!p);
    const ideas: RankedConcept[] = rankConcepts(reviewed, CONCEPT_COUNT);
    const ideaShorts: Candidate[] = ideas.map((p, i) => ({
        kind: 'ideas' as const, n: i + 1, startMs: p.startMs, endMs: p.endMs, speaker: p.speaker, text: text(p),
        fades: fadesFor(p),
        info: {
            score: p.score, scores: `hook ${p.hookScore}, stands alone ${p.standsAloneScore}, lands ${p.landsScore}`,
            idea: p.concept, 'way in': p.wayIn, landing: p.landing, reason: p.reason, 'second read': p.review,
        },
    }));
    console.log(`  Ideas: ${ideaShorts.length} kept; Claude cost $${usd.toFixed(2)}`);

    // Everyone who speaks in each, in turn ("Tom Wood & Daniel Endy"), for the page.
    for (const c of [...quoteShorts, ...pickShorts, ...ideaShorts]) {
        const names = [...new Set(speakerTurns(words, c.startMs, c.endMs).map(t => t.speaker))];
        if (names.length) c.speaker = names.join(' & ');
    }

    // What is drawn: each top idea, with today's Short of the same moment beside it, then today's best.
    const toDraw: Candidate[] = [];
    const oldPool = [...quoteShorts, ...pickShorts];
    for (const idea of ideaShorts.slice(0, NEW_RENDERS)) {
        toDraw.push(idea);
        const pair = oldPool.find(o => !toDraw.includes(o) && Math.min(o.endMs, idea.endMs) - Math.max(o.startMs, idea.startMs) > 0);
        if (pair) { toDraw.push(pair); pair.pairOf = `${idea.kind}-${idea.n}`; }
    }
    const spread = quoteShorts.filter((_, i, all) => all.length <= 3 || [0, 1, 2].some(k => i === Math.floor(all.length * (k + 0.5) / 3)));
    for (const o of [...pickShorts, ...spread]) {
        if (toDraw.filter(c => c.kind !== 'ideas').length >= OLD_RENDERS) break;
        if (!toDraw.includes(o) && !toDraw.some(c => c.kind !== 'ideas' && overlapping(c, o))) toDraw.push(o);
    }

    // Blind labels, in a shuffled order that is the same for a given run.
    let seed = [...stamp].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
    const rand = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32);
    const order = toDraw.map(c => ({ c, r: rand() })).sort((a, b) => a.r - b.r).map(x => x.c);
    order.forEach((c, i) => { c.label = `Short ${String.fromCharCode(65 + i)}`; });

    // Drawn as the Studio draws them, with no headline so the words alone are judged.
    fs.mkdirSync(workDir, { recursive: true });
    const aspect: ShortAspect = episode.shorts?.aspect ?? DEFAULT_ASPECT;
    const l = shortLayout(aspect);
    const background = path.join(workDir, 'background.png');
    let logo = LOGO;
    if (settings.logoPath) {
        logo = path.join(workDir, `logo${path.extname(settings.logoPath)}`);
        await withRetry('Storage download', () => bucket.file(settings.logoPath!).download({ destination: logo }));
    }
    await shortBackground(logo, background, {
        width: SHORT_WIDTH, height: SHORT_HEIGHT, logoSize: l.logo.size, logoTop: l.logo.top, videoTop: l.video.top, videoHeight: l.video.height,
    }, settings.colors);
    const [videoUrl] = await bucket.file(videoPath).getSignedUrl({ action: 'read', expires: Date.now() + 3 * 60 * 60_000 });
    const week = Date.now() + 7 * 24 * 60 * 60_000 - 60_000;
    for (const c of order) {
        const durationMs = c.endMs - c.startMs;
        const ass = path.join(workDir, `${c.kind}-${c.n}.ass`);
        // Every Short, old and new, shows each speaker's name in their turn, so only where it is cut differs.
        fs.writeFileSync(ass, shortAss({
            headline: '', speaker: c.speaker, speakers: speakerTurns(words, c.startMs, c.endMs), words: wordsBetween(words, c.startMs, c.endMs),
            startMs: c.startMs, durationMs, aspect, colors: settings.colors,
        }));
        const local = path.join(workDir, `${c.kind}-${c.n}.mp4`);
        console.log(`  🎬 ${c.label} (${c.kind} ${c.n}, ${mmssOf(c.startMs)}, ${secs(c)} s)`);
        try {
            await withRetry('Render', () => renderShort(videoUrl, local, {
                startSeconds: c.startMs / 1000, durationSeconds: durationMs / 1000, aspect: aspectRatio(aspect),
                background, ass, fontsDir: FONTS_DIR, width: SHORT_WIDTH, videoTop: l.video.top, fades: c.fades,
            }), 2);
            const dest = `${prefix}/${c.kind}-${c.n}.mp4`;
            await withRetry('Storage upload', () => bucket.upload(local, { destination: dest, metadata: { contentType: 'video/mp4' } }));
            [c.video] = await bucket.file(dest).getSignedUrl({ action: 'read', expires: week });
            fs.rmSync(local, { force: true });
        } catch (error) {
            console.warn(`  ⚠️ ${c.label}: ${(error as Error).message.slice(0, 300)}`);
        }
    }

    // The page, the data and the summary.
    const stats = {
        quotes: shortStats(words, quoteShorts), picks: shortStats(words, pickShorts), ideas: shortStats(words, ideaShorts),
    };
    const data = { episodeId, title, timeline, stamp, usd: Math.round(usd * 100) / 100, stats, rejected, quotes: quoteShorts, picks: pickShorts, ideas: ideaShorts, drawn: order.map(c => ({ label: c.label, kind: c.kind, n: c.n })) };
    await bucket.file(`${prefix}/results.json`).save(JSON.stringify(data, null, 2), { contentType: 'application/json' });
    await bucket.file(`${prefix}/index.html`).save(page(data, order), { contentType: 'text/html; charset=utf-8' });
    const [pageUrl] = await bucket.file(`${prefix}/index.html`).getSignedUrl({ action: 'read', expires: week });
    const row = (k: Kind) => { const s = stats[k]; return `| ${KIND_NAME[k]} | ${s.count} | ${s.meanSeconds} s (${s.minSeconds}–${s.maxSeconds}) | ${s.under45} | ${s.startsPointingBack} | ${s.endsMidSentence} |`; };
    const summary = [
        `## Shorts comparison: ${title}`, '', `From ${timeline}. Claude cost $${data.usd.toFixed(2)}. ${order.filter(c => c.video).length} Shorts drawn.`, '',
        '| | Shorts | Length (mean, range) | Under 45 s | Open on a word that points back | End mid-sentence |', '|---|---|---|---|---|---|',
        row('quotes'), row('picks'), row('ideas'), '', `Watch them blind: ${pageUrl}`, '',
        ...(rejected.length ? ['Ideas left out:', ...rejected.map(r => `- ${r}`)] : []),
    ].join('\n');
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary + '\n');
    console.log(summary);
    console.log('RESULTS_JSON ' + JSON.stringify(data));
    await sendEmail({ alert: loadAlert() }, `Shorts comparison: ${title}`,
        `${summary.replace(/^## /, '')}\n\nThe page plays each Short with no labels; score them, then open "Which was which". The links last 7 days. Nothing on the episode was changed.`);
}

function page(data: { title: string; timeline: string; usd: number; stats: Record<Kind, ReturnType<typeof shortStats>>; rejected: string[] } & Record<Kind, Candidate[]>, order: Candidate[]) {
    const card = (c: Candidate) => `<div class="card" data-label="${esc(c.label!)}"><h3>${esc(c.label!)} <small>${secs(c)} s</small></h3>` +
        (c.video ? `<video controls preload="none" src="${esc(c.video)}"></video>` : '<p class="bad">Could not be drawn</p>') +
        `<div class="score">${['Follow it cold', 'It lands', 'Would watch to the end'].map(q => `<label>${q} <select data-q="${esc(q)}"><option></option>${[1, 2, 3, 4, 5].map(n => `<option>${n}</option>`).join('')}</select></label>`).join('')}` +
        '<label><input type="checkbox" data-q="Clipped start or end"> Clipped start or end</label></div></div>';
    const detail = (c: Candidate) => `<div class="item"><b>${esc(KIND_NAME[c.kind])} ${c.n}</b>${c.label ? ` = <b>${esc(c.label)}</b>` : ''}` +
        ` · ${mmssOf(c.startMs)}–${mmssOf(c.endMs)} · ${secs(c)} s · ${esc(c.speaker)}` +
        Object.entries(c.info).map(([k, v]) => `<div><i>${esc(k)}:</i> ${esc(String(v))}</div>`).join('') +
        `<p class="words">${esc(c.text)}</p></div>`;
    const statRow = (k: Kind) => { const s = data.stats[k]; return `<tr><td>${esc(KIND_NAME[k])}</td><td>${s.count}</td><td>${s.meanSeconds} s (${s.minSeconds}–${s.maxSeconds})</td><td>${s.under45}</td><td>${s.startsPointingBack}</td><td>${s.endsMidSentence}</td></tr>`; };
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Shorts comparison</title><style>
:root{--bg:#fff;--fg:#1a1a1a;--mute:#666;--line:#ddd;--card:#f6f5f8;--accent:#5b2a86}
@media (prefers-color-scheme:dark){:root{--bg:#16131a;--fg:#eee;--mute:#aaa;--line:#333;--card:#221e28;--accent:#c9a6ff}}
body{background:var(--bg);color:var(--fg);font:16px/1.5 system-ui,sans-serif;margin:0;padding:16px;max-width:1200px;margin:auto}
h1{font-size:1.4rem}small,.mute{color:var(--mute)}.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:16px}
.card{background:var(--card);border-radius:10px;padding:12px}.card h3{margin:0 0 8px}video{width:100%;aspect-ratio:9/16;background:#000;border-radius:6px}
.score label{display:block;font-size:.9rem;margin-top:6px}select{margin-left:6px}button{background:var(--accent);color:#fff;border:0;border-radius:6px;padding:10px 16px;font-size:1rem;margin:16px 0}
textarea{width:100%;height:140px}table{border-collapse:collapse;width:100%;font-size:.9rem}td,th{border-bottom:1px solid var(--line);padding:6px;text-align:left}
.item{border-top:1px solid var(--line);padding:10px 0;font-size:.9rem}.words{color:var(--mute)}.bad{color:#c33}details{margin-top:24px}summary{cursor:pointer;font-weight:600;font-size:1.1rem}
</style></head><body>
<h1>Shorts comparison: ${esc(data.title)}</h1>
<p class="mute">Cut from ${esc(data.timeline)}. Some are made the way Shorts are made today, some the new way, in a shuffled order and with no headlines, so only the moment is judged. Score each from 1 to 5, then press the button and paste what it gives you back to Claude. Don't open "Which was which" until you have.</p>
<div class="grid">${order.map(card).join('')}</div>
<button id="copy">Copy my scores</button><textarea id="out" readonly placeholder="Your scores appear here"></textarea>
<details><summary>Which was which</summary>
<table><tr><th></th><th>Shorts</th><th>Length</th><th>Under 45 s</th><th>Open on a word that points back</th><th>End mid-sentence</th></tr>${(['quotes', 'picks', 'ideas'] as Kind[]).map(statRow).join('')}</table>
<p class="mute">Claude cost $${data.usd.toFixed(2)}.</p>
<h2>Drawn</h2>${order.map(detail).join('')}
<h2>Every candidate</h2>${(['ideas', 'picks', 'quotes'] as Kind[]).map(k => `<h3>${esc(KIND_NAME[k])}</h3>${data[k].map(detail).join('')}`).join('')}
${data.rejected.length ? `<h3>Ideas left out</h3><ul>${data.rejected.map(r => `<li>${esc(r)}</li>`).join('')}</ul>` : ''}
</details>
<script>
document.getElementById('copy').onclick=function(){var lines=[];document.querySelectorAll('.card').forEach(function(c){var parts=[];c.querySelectorAll('select').forEach(function(s){parts.push(s.dataset.q+' '+(s.value||'-'))});var x=c.querySelector('input');parts.push(x.checked?'clipped':'not clipped');lines.push(c.dataset.label+': '+parts.join(', '))});var t=document.getElementById('out');t.value=lines.join('\\n');t.select();try{navigator.clipboard.writeText(t.value)}catch(e){}};
</script></body></html>`;
}

main().catch(error => {
    console.error(error);
    process.exit(1);
});
