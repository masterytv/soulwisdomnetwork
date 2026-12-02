// Shorts as whole ideas, not quotes (on trial, 2 December 2026; Tom: "They are too short in many cases because they
// are mostly quotes and not concepts... We also want to leave some space before and after the speaking so it isn't
// cut off... These shorts should be at least 45 seconds long").
//
// Today's Shorts come from the show notes' key quotes ("each should stand on its own without context") or from
// Claude's picks scored on "how well it would hold a stranger scrolling past"; both favour the quotable line over the
// idea it belongs to, start 0.12 s before the first word and end 0.3 s after the last, with a 0.25 s fade on top.
// Here each Short is one idea with its way in, its unfolding and its landing:
//   1. Claude reads the transcript as sentences (each with its time and speaker) and picks ideas of 45 s to 2:55,
//      giving the times of the first sentence in and the first sentence after (no guessed end times), the idea in one
//      sentence, its landing line and three scores (hook, stands alone, lands).
//   2. The code snaps each to whole sentences, never under 45 seconds.
//   3. Claude reads each one again cold, with what comes just before and after, and moves its ends (or drops it).
//   4. The code snaps again and gives it room to breathe: about 0.6 s before the first word and 1.2 s after the last,
//      inside the pauses, with the fade-out starting only after the last word.
// The comparison job (agent/src/podcast/compareShorts.ts) runs this beside today's process on one episode.

import { z } from 'zod';
import { mmss } from './showNotes';
import { overlapping } from './shortPicks';
import type { TimedWord } from './retime';
import { isFiller } from './fillers';

export interface SpokenWord extends TimedWord { speaker?: string }

export const CONCEPT_MIN_MS = 45_000;          // Tom: at least 45 seconds
export const CONCEPT_MAX_MS = 175_000;         // Tom: up to 2:55 when the story needs it (YouTube's limit is 3:00)
export const CONCEPT_ASK = 12;                 // how many ideas Claude is asked for
export const CONCEPT_COUNT = 10;               // how many are kept after review and ranking
export const LEAD_MS = 600;                    // room before the first word
export const TAIL_MS = 1200;                   // room after the last word
export const GUARD_MS = 80;                    // never closer than this to a word outside the Short
const SENTENCE_END = /[.?!]["”’)]*$/;
const BACK_LIMIT = 60;                         // words looked back for a sentence's start
const ON_LIMIT = 80;                           // words looked on for a sentence's end
const DANGLING_MAX = 6;                        // words of an unfinished sentence left off the end

export const endsSentence = (w: TimedWord) => SENTENCE_END.test(w.text.trim());

// The transcript as sentences, "[<startMs>ms <m:ss>] Speaker: words", a new line at every sentence end, change of
// speaker or pause of over 1.5 s. Each line's time is a place a Short may start, or end before.
export function conceptTranscript(words: SpokenWord[]): string {
    const lines: SpokenWord[][] = [];
    let line: SpokenWord[] = [];
    for (const w of words) {
        if (!w.text.trim()) continue;
        const prev = line[line.length - 1];
        if (prev && (endsSentence(prev) || w.start - prev.end > 1500 || (w.speaker ?? '') !== (prev.speaker ?? '') || line.length >= 60)) {
            lines.push(line);
            line = [];
        }
        line.push(w);
    }
    if (line.length) lines.push(line);
    return lines.map(l => {
        const who = l[0].speaker ? `${l[0].speaker}: ` : '';
        return `[${Math.round(l[0].start)}ms ${mmss(Math.round(l[0].start))}] ${who}${l.map(w => w.text).join(' ')}`;
    }).join('\n');
}

// Room before the first word and after the last, inside the pauses: never into a word outside the Short.
export function breathingRoom(words: TimedWord[], first: number, last: number, lead = LEAD_MS, tail = TAIL_MS) {
    const speechStartMs = Math.round(words[first].start);
    const speechEndMs = Math.round(words[last].end);
    const prevEnd = first > 0 ? words[first - 1].end + GUARD_MS : 0;
    const nextStart = last + 1 < words.length ? words[last + 1].start - GUARD_MS : Infinity;
    return {
        startMs: Math.round(Math.min(speechStartMs, Math.max(speechStartMs - lead, prevEnd, 0))),
        endMs: Math.round(Math.max(speechEndMs, Math.min(speechEndMs + tail, nextStart))),
        speechStartMs, speechEndMs,
    };
}

// The audio fades for a Short with room: a quick fade in over the lead, and a fade out that starts only once the last
// word has ended (at most the last 0.8 s), so the last word is never faded.
export function fadesFor(b: { startMs: number; endMs: number; speechStartMs: number; speechEndMs: number }) {
    const duration = (b.endMs - b.startMs) / 1000;
    const lastWord = (b.speechEndMs - b.startMs) / 1000;
    const fadeInSeconds = Math.min(0.3, Math.max(0.05, (b.speechStartMs - b.startMs) / 1000));
    const fadeOutSeconds = Math.max(0.1, Math.min(0.8, duration - lastWord));
    return { fadeInSeconds, fadeOutStart: Math.max(0, duration - fadeOutSeconds), fadeOutSeconds };
}

export type Snapped = { startMs: number; endMs: number; speechStartMs: number; speechEndMs: number };

// A pick snapped to whole sentences with room to breathe: it starts at the start of the sentence its first word is in
// (never past a change of speaker), and runs on to the end of the sentence its last word is in. `endMs` is the time of
// the first line NOT in the Short. Returns why not when it is under the minimum, over 2:55 or off the end.
export function snapConcept(words: SpokenWord[], startMs: number, endMs: number, minMs = CONCEPT_MIN_MS):
    { ok: true; bounds: Snapped } | { ok: false; why: string } {
    let first = words.findIndex(w => w.start >= startMs - 50);
    if (first < 0) return { ok: false, why: 'starts past the end of the transcript' };
    for (let n = 0; n < BACK_LIMIT && first > 0; n++) {
        const prev = words[first - 1];
        if (endsSentence(prev) || (prev.speaker ?? '') !== (words[first].speaker ?? '') || words[first].start - prev.end > 1500) break;
        first--;
    }
    let last = -1;
    for (let i = words.length - 1; i >= first; i--) if (words[i].start < endMs - 50) { last = i; break; }
    if (last < first) return { ok: false, why: 'ends before it starts' };
    for (let n = 0; n < ON_LIMIT && last + 1 < words.length && !endsSentence(words[last]); n++) {
        if ((words[last + 1].speaker ?? '') !== (words[last].speaker ?? '')) break;
        last++;
    }
    // Still not at a sentence's end (the speaker was cut off, as "So—"): back to the last finished sentence when it is
    // a few words back, so a Short never ends on a false start.
    if (!endsSentence(words[last])) {
        for (let i = last - 1; i >= Math.max(first, last - DANGLING_MAX); i--) {
            if (endsSentence(words[i])) { last = i; break; }
        }
    }
    const bounds = breathingRoom(words, first, last);
    const len = bounds.endMs - bounds.startMs;
    if (len < minMs) return { ok: false, why: `only ${Math.round(len / 1000)} s (at least ${minMs / 1000} s)` };
    if (len > CONCEPT_MAX_MS) return { ok: false, why: `${Math.round(len / 1000)} s, over 2:55` };
    return { ok: true, bounds };
}

// What Claude returns for the ideas. No .min()/.max(): Claude's output format does not take them.
export const ConceptPicksSchema = z.object({
    picks: z.array(z.object({
        startMs: z.number().int().describe('The time of the transcript line where the way in starts'),
        endMs: z.number().int().describe('The time of the first transcript line AFTER the Short (the line it stops before)'),
        speaker: z.string().describe('Who carries the idea, by name as the transcript gives it'),
        concept: z.string().describe('The idea, in one plain sentence'),
        wayIn: z.string().describe('How a stranger who has seen nothing else gets into it: the question, situation or claim it opens on'),
        landing: z.string().describe('The line where the idea lands, exactly as spoken'),
        hook: z.string().describe('The opening words of the Short, exactly as spoken'),
        hookScore: z.number().int().describe('1 to 10: how well its first seconds make a stranger stay'),
        standsAloneScore: z.number().int().describe('1 to 10: how well a stranger follows all of it with no other context'),
        landsScore: z.number().int().describe('1 to 10: how fully the idea is made and settles before it ends'),
        reason: z.string().describe('One plain sentence on why this idea works as a Short'),
    })),
});
export type ConceptPick = z.infer<typeof ConceptPicksSchema>['picks'][number];

export function conceptInstructions(count: number, direction: string): string {
    let text = `Find up to ${count} ideas in this conversation that would each make a strong YouTube Short of 45 seconds to 2 minutes 55 ` +
        'seconds. Take as long as the idea or story needs to be told whole and no longer: many land in 45 to 90 seconds, a ' +
        'story may need two minutes or more. Never under 45 seconds, never over 2:55.\n\n' +
        'Each Short is one whole idea, in three parts:\n' +
        '1. The way in: the question, situation or claim that makes the idea matter, so that someone who has seen nothing ' +
        'else can follow. Often that is the host\'s question, or the sentence or two before the striking line. Never open on ' +
        'words that point back to something earlier ("that", "it", "this", "he", "so", "and") unless what they mean is clear ' +
        'within the Short.\n' +
        '2. The idea as the speaker unfolds it: the story, reasoning or example, not only the conclusion.\n' +
        '3. The landing: the line where the idea lands, then the sentence or two that let it settle. Never stop before the ' +
        'point is made, in the middle of a story, or on a question whose answer comes later.\n\n' +
        'The first sentence has to work cold, because a stranger decides in two seconds whether to stay: open on a question, ' +
        'a surprising claim or the first line of a story. Never open on a link word or filler ("And", "But", "So", "Well", ' +
        '"Yeah", "Anyway", "All of that aside"), on a name the viewer has not been given ("Dean is…"), or on a reply to ' +
        'something we do not hear. If the way in starts badly, start one sentence later where it still sets the idea up. ' +
        'If the most quotable line is in the middle, keep the build-up: it is what makes the line land. The key quotes mark strong lines; many are the landing of an idea, so look for where that idea ' +
        'begins.\n\n' +
        'Times: every transcript line starts with its time in milliseconds. startMs is the time of the line where the way in ' +
        'starts; endMs is the time of the first line AFTER the Short, the line it stops before (if it runs to the end of the ' +
        'transcript, give the last line\'s time plus 30000).\n\n' +
        'Score each from 1 to 10 three ways: hookScore (its first seconds make a stranger stay), standsAloneScore (a stranger ' +
        'follows all of it), landsScore (the idea is made and settles before it ends). Be strict: a 9 or 10 is rare. ' +
        'Spread the Shorts across the conversation and its speakers. No two may overlap.';
    const d = direction.trim();
    if (d) text += `\n\nDirection from the producer: ${d}`;
    return text;
}

// The second read: each Short with what comes just before and after, for Claude to read cold and fix its ends.
export const ConceptReviewSchema = z.object({
    reviews: z.array(z.object({
        short: z.number().int().describe('The number of the Short, as given'),
        verdict: z.enum(['keep', 'moved', 'drop']).describe('keep: both ends are right; moved: you moved one or both; drop: it cannot work as a Short'),
        startMs: z.number().int().describe('The time of the line it should start on (the same as given when the start is right)'),
        endMs: z.number().int().describe('The time of the first line after it, the line it stops before (the same as given when the end is right)'),
        note: z.string().describe('One plain sentence: what was wrong and what you changed, or why it is right as it is'),
    })),
});

export const REVIEW_BEFORE_MS = 40_000;
export const REVIEW_AFTER_MS = 25_000;

export function reviewListing(words: SpokenWord[], shorts: { startMs: number; endMs: number; landing?: string }[]): string {
    return shorts.map((s, n) => {
        const part = (from: number, to: number) => conceptTranscript(words.filter(w => w.start >= from - 50 && w.start < to - 50));
        const before = part(s.startMs - REVIEW_BEFORE_MS, s.startMs);
        const after = part(s.endMs, s.endMs + REVIEW_AFTER_MS);
        return `Short ${n + 1} (${Math.round((s.endMs - s.startMs) / 1000)} s, startMs ${s.startMs}, endMs ${s.endMs})\n` +
            (s.landing ? `Where it should land: "${s.landing}"\n` : '') +
            `-- before it (not in the Short) --\n${before || '(the start of the conversation)'}\n` +
            `-- THE SHORT --\n${part(s.startMs, s.endMs)}\n` +
            `-- after it (not in the Short) --\n${after || '(the end of the conversation)'}`;
    }).join('\n\n');
}

export function reviewInstructions(count: number): string {
    return `Above are ${count} candidate Shorts, each with what comes just before and just after it. Read each Short alone, ` +
        'as a stranger scrolling past who has seen nothing else, then check it against what is around it:\n' +
        '- If its opening depends on something said before it (a pronoun, "so", an answer to a question we do not hear), ' +
        'move the start back to the line where the way in begins.\n' +
        '- Its first sentence must work cold: a question, a surprising claim or the first line of a story. If it opens on a ' +
        'link word or filler ("And", "But", "So", "Well", "Yeah", "All of that aside"), on a name the viewer has not been ' +
        'given, or on a ramble before the point, move the start to the first sentence that grabs and still sets the idea up.\n' +
        '- Cut nothing from the middle (a Short is one stretch), but if an aside near the start or end adds nothing, move ' +
        'that end past it.\n' +
        '- If it stops before the idea lands, or before the line that lets it settle, move the end on. Its landing line must ' +
        'be inside the Short: a Short that stops before its payoff is worse than none.\n' +
        '- If it runs into a new topic or a new question, move the end back to just before it.\n' +
        '- Keep it at least 45 seconds and at most 2 minutes 55 seconds: as long as the idea or story needs, no longer.\n' +
        '- If taking it on to its landing would put it over 2:55, start it later (a later way in that still sets the idea up) ' +
        'and if that cannot work, drop it. Never keep a Short whose landing is outside it.\n' +
        '- Drop it only if no start and end make it a whole idea a stranger would follow.\n' +
        'Times are line times from the listing: startMs is a line\'s time, endMs the time of the first line after the Short.';
}

export type RankedConcept = {
    startMs: number; endMs: number; speechStartMs: number; speechEndMs: number; speaker: string; concept: string;
    wayIn: string; landing: string; hook: string; reason: string; review: string;
    hookScore: number; standsAloneScore: number; landsScore: number; score: number;
};

const clampScore = (n: number) => Math.min(10, Math.max(1, Math.round(n)));

// Ranked by the mean of the three scores (one decimal), then the lowest of them, then time; none overlapping.
export function rankConcepts(picks: Omit<RankedConcept, 'score'>[], max = CONCEPT_COUNT): RankedConcept[] {
    const clean = picks.map(p => {
        const hookScore = clampScore(p.hookScore), standsAloneScore = clampScore(p.standsAloneScore), landsScore = clampScore(p.landsScore);
        return { ...p, hookScore, standsAloneScore, landsScore, score: Math.round((hookScore + standsAloneScore + landsScore) / 3 * 10) / 10 };
    });
    const low = (p: RankedConcept) => Math.min(p.hookScore, p.standsAloneScore, p.landsScore);
    clean.sort((a, b) => b.score - a.score || low(b) - low(a) || a.startMs - b.startMs);
    const kept: RankedConcept[] = [];
    for (const p of clean) {
        if (kept.length >= max) break;
        if (kept.some(k => overlapping(k, p))) continue;
        kept.push(p);
    }
    return kept;
}

// Measures for the comparison: how long, how many under 45 s, how many start on words that point back, and how many
// end on a finished sentence.
const POINTS_BACK = /^(and|but|so|because|that|this|it|it's|he|she|they|them|which|then|or|yeah|yes|right|exactly)\b/i;
export function shortStats(words: SpokenWord[], shorts: { startMs: number; endMs: number }[]) {
    const lens = shorts.map(s => (s.endMs - s.startMs) / 1000);
    const spoken = shorts.map(s => words.filter(w => w.start >= s.startMs - 50 && w.start < s.endMs && w.text.trim()));
    return {
        count: shorts.length,
        meanSeconds: lens.length ? Math.round(lens.reduce((a, b) => a + b, 0) / lens.length) : 0,
        minSeconds: lens.length ? Math.round(Math.min(...lens)) : 0,
        maxSeconds: lens.length ? Math.round(Math.max(...lens)) : 0,
        under45: lens.filter(l => l < 45).length,
        startsPointingBack: spoken.filter(ws => ws.length && POINTS_BACK.test(ws[0].text.replace(/^["“'‘(]+/, ''))).length,
        endsMidSentence: spoken.filter(ws => ws.length && !endsSentence(ws[ws.length - 1])).length,
    };
}

// ─── The landing must be in the Short ───────────────────────────────────────
// Claude names the line where each idea lands; a Short whose landing falls outside it stops before its point (the DMT
// laser story of the first trial, 2 December 2026, ended just before "he saw code"). The code finds that line in the
// transcript and takes the Short on to it, or drops the Short when that would put it over 2:55.

const tok = (s: string) => s.toLowerCase().replace(/[^a-z0-9']+/g, '');

// The words of `landing` in the transcript: the stretch whose words match it best in order (fillers left out on both
// sides), at least 70% of them, among the words from `fromMs` to `toMs` (a phrase can come up twice in an episode).
// Null when it is not there.
export function findLanding(words: TimedWord[], landing: string, fromMs = 0, toMs = Infinity): { first: number; last: number } | null {
    const want = landing.split(/\s+/).map(tok).filter(t => t && !isFiller(t));
    if (!want.length) return null;
    const have: { t: string; i: number }[] = [];
    words.forEach((w, i) => { const t = tok(w.text); if (t && !isFiller(t) && w.start >= fromMs && w.start < toMs) have.push({ t, i }); });
    let best = { score: 0, at: -1 };
    for (let s = 0; s + want.length <= have.length; s++) {
        if (have[s].t !== want[0] && have[s + want.length - 1].t !== want[want.length - 1]) continue;
        let score = 0;
        for (let j = 0; j < want.length; j++) if (have[s + j].t === want[j]) score++;
        if (score > best.score) best = { score, at: s };
    }
    if (best.at < 0 || best.score / want.length < 0.7) return null;
    return { first: have[best.at].i, last: have[best.at + want.length - 1].i };
}

export function checkLanding(words: SpokenWord[], b: Snapped, landing: string):
    { ok: true; bounds: Snapped; note: string } | { ok: false; why: string } {
    // Somewhere from a minute before it to half a minute past the furthest 2:55 could reach, so a landing just out of
    // reach is found (and the Short dropped) rather than missed.
    const found = findLanding(words, landing, b.speechStartMs - 60_000, b.speechStartMs + CONCEPT_MAX_MS + 30_000);
    if (!found) return { ok: true, bounds: b, note: 'its landing line was not found word for word, so it could not be checked' };
    if (words[found.first].start < b.speechStartMs - 50) return { ok: false, why: 'its landing comes before it starts' };
    if (words[found.last].end <= b.speechEndMs + 50) return { ok: true, bounds: b, note: '' };
    const longer = snapConcept(words, b.speechStartMs, words[found.last].start + 51);
    if (!longer.ok) return { ok: false, why: `it stops before its landing, and taking it on to the landing makes it ${longer.why}` };
    return { ok: true, bounds: longer.bounds, note: 'taken on to its landing' };
}

// ─── Who is speaking ────────────────────────────────────────────────────────
// The name under the video follows the speaker, so a Short where Tom asks and Daniel answers shows each name in turn.
// A turn under TURN_MIN_MS ("Yeah.", "Right.") keeps the name before it, so the name does not flicker.

export const TURN_MIN_MS = 1500;

export function speakerTurns(words: SpokenWord[], startMs: number, endMs: number): { speaker: string; startMs: number; endMs: number }[] {
    const inside = words.filter(w => w.start >= startMs - 50 && w.start < endMs && w.text.trim() && w.speaker);
    const runs: { speaker: string; first: number; last: number }[] = [];
    for (const w of inside) {
        const run = runs[runs.length - 1];
        if (run && run.speaker === w.speaker) run.last = w.end;
        else runs.push({ speaker: w.speaker!, first: w.start, last: w.end });
    }
    const kept: { speaker: string; first: number }[] = [];
    for (const r of runs) {
        if (kept.length && r.last - r.first < TURN_MIN_MS) continue;
        if (kept.length && kept[kept.length - 1].speaker === r.speaker) continue;
        kept.push({ speaker: r.speaker, first: r.first });
    }
    return kept.map((k, i) => ({
        speaker: k.speaker,
        startMs: i === 0 ? startMs : Math.round(k.first),
        endMs: i + 1 < kept.length ? Math.round(kept[i + 1].first) : endMs,
    }));
}

// The final cut's words have no speakers; each takes the speaker of the reviewed transcript's line whose start falls
// last at or before it once moved onto the final cut (lib/retime.ts timeMap).
export function speakersOnFinalCut(lines: { name: string; start: number; words: TimedWord[] }[], finalWords: TimedWord[], map: { at(ms: number): number }): SpokenWord[] {
    const turns = lines.filter(l => l.words.length).map(l => ({ name: l.name, at: map.at(l.start) })).sort((a, b) => a.at - b.at);
    let k = 0;
    return finalWords.map(w => {
        while (k + 1 < turns.length && turns[k + 1].at <= w.start + 50) k++;
        return { ...w, speaker: turns.length && turns[k].at <= w.start + 50 ? turns[k].name : undefined };
    });
}

// ─── The first words ────────────────────────────────────────────────────────
// A Short never opens on a link word or filler ("And yeah, Dean is…" opens on "Dean is…"): up to three such words at
// its start are left out, when the sentence goes on after them and the Short stays at least 45 s.

const LEAD_IN = new Set(['and', 'but', 'so', 'well', 'yeah', 'yes', 'um', 'uh', 'uhm', 'umm', 'okay', 'ok', 'oh', 'anyway', 'anyways', 'right']);

export function trimLeadIn(words: SpokenWord[], b: Snapped, minMs = CONCEPT_MIN_MS): Snapped {
    let first = words.findIndex(w => w.start >= b.speechStartMs - 1 && w.text.trim());
    if (first < 0) return b;
    let last = first;
    while (last + 1 < words.length && words[last + 1].start < b.speechEndMs) last++;
    let n = 0;
    while (n < 3 && first < last && LEAD_IN.has(tok(words[first].text)) && !endsSentence(words[first]) &&
        (words[first + 1].speaker ?? '') === (words[first].speaker ?? '')) { first++; n++; }
    if (!n) return b;
    const room = breathingRoom(words, first, last);
    const bounds = { ...room, endMs: b.endMs, speechEndMs: b.speechEndMs };
    return bounds.endMs - bounds.startMs >= minMs ? bounds : b;
}
