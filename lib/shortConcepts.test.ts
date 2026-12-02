// Shorts as whole ideas (on trial): sentence lines, snapping to whole sentences, never under 45 s, room around the
// words, fades after the last word, ranking and the comparison's measures.
// Run: npx tsx --test lib/shortConcepts.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    breathingRoom, CONCEPT_MIN_MS, conceptTranscript, fadesFor, LEAD_MS, rankConcepts, reviewListing, shortStats, snapConcept,
    TAIL_MS, type SpokenWord,
} from './shortConcepts';

const w = (text: string, start: number, end: number, speaker = 'Ana'): SpokenWord => ({ text, start, end, speaker });

// 200 words, one every 500 ms (each 400 ms long), a sentence ending every 10th word; Ben speaks words 100-109.
const WORDS = Array.from({ length: 200 }, (_, i) => w(`w${i}${i % 10 === 9 ? '.' : ''}`, i * 500, i * 500 + 400, i >= 100 && i < 110 ? 'Ben' : 'Ana'));

test('conceptTranscript: a line per sentence, speaker change or long pause, with the speaker', () => {
    const words = [w('Hello', 0, 300), w('there.', 400, 700), w('So', 800, 1000), w('yes', 1100, 1300, 'Ben'), w('later', 4000, 4300, 'Ben')];
    assert.equal(conceptTranscript(words), '[0ms 0:00] Ana: Hello there.\n[800ms 0:00] Ana: So\n[1100ms 0:01] Ben: yes\n[4000ms 0:04] Ben: later');
});

test('breathingRoom: lead and tail inside the pauses, never into a word outside', () => {
    const words = [w('a.', 0, 400), w('b', 2000, 2400), w('c.', 2500, 2900), w('d', 3100, 3500)];
    const r = breathingRoom(words, 1, 2);
    assert.equal(r.startMs, 2000 - LEAD_MS);
    assert.equal(r.endMs, 3100 - 80);                      // the next word comes before the full tail
    assert.equal(r.speechEndMs, 2900);
    const alone = breathingRoom([w('x', 5000, 5400)], 0, 0);
    assert.deepEqual([alone.startMs, alone.endMs], [5000 - LEAD_MS, 5400 + TAIL_MS]);
    // Words that touch: no room, but never before the first word's start or after the last word's end.
    const tight = breathingRoom([w('a', 0, 500), w('b', 500, 900), w('c', 900, 1300)], 1, 1);
    assert.deepEqual([tight.startMs, tight.endMs], [500, 900]);
});

test('fadesFor: the fade out starts after the last word', () => {
    const f = fadesFor({ startMs: 0, endMs: 50_000, speechStartMs: 600, speechEndMs: 48_800 });
    assert.equal(f.fadeInSeconds, 0.3);
    assert.ok(f.fadeOutStart >= 48.8);
    assert.ok(Math.abs(f.fadeOutStart + f.fadeOutSeconds - 50) < 1e-9);
    const tight = fadesFor({ startMs: 0, endMs: 50_000, speechStartMs: 0, speechEndMs: 50_000 });
    assert.equal(tight.fadeOutSeconds, 0.1);
});

test('snapConcept: back to the sentence start, on to its end, the end time is the line after', () => {
    // Starts mid-sentence at word 23 (11.5 s): back to word 20; endMs at word 125 (62.5 s) means the last word is 124,
    // on to the end of its sentence at 129.
    const r = snapConcept(WORDS, 11_500, 62_500);
    assert.ok(r.ok);
    if (!r.ok) return;
    assert.equal(r.bounds.speechStartMs, 10_000);
    assert.equal(r.bounds.speechEndMs, 129 * 500 + 400);
    assert.equal(r.bounds.startMs, 19 * 500 + 400 + 80);   // the lead stops short of the word before
    assert.equal(r.bounds.endMs, 130 * 500 - 80);           // the tail stops short of the word after
});

test('snapConcept: never back past a change of speaker', () => {
    // Ana's word 99 has no full stop, so only the change to Ben (word 100) stops the look back from word 102.
    const mixed = WORDS.map((x, i) => (i === 99 ? { ...x, text: 'w99' } : x));
    const r = snapConcept(mixed, 51_000, 110_000);
    assert.ok(r.ok);
    if (r.ok) assert.equal(r.bounds.speechStartMs, 100 * 500);
});

test('snapConcept: under 45 s or over three minutes is refused with the reason', () => {
    const short = snapConcept(WORDS, 0, 20_000);
    assert.equal(short.ok, false);
    if (!short.ok) assert.match(short.why, /at least 45 s/);
    const long = Array.from({ length: 500 }, (_, i) => w(`x${i}${i % 10 === 9 ? '.' : ''}`, i * 500, i * 500 + 400));
    const over = snapConcept(long, 0, 200_000);
    assert.equal(over.ok, false);
    if (!over.ok) assert.match(over.why, /over three minutes/);
    assert.equal(snapConcept(WORDS, 500_000, 600_000).ok, false);
    assert.equal(CONCEPT_MIN_MS, 45_000);
});

test('rankConcepts: by the mean of the three scores, then the lowest, none overlapping', () => {
    const base = { speechStartMs: 0, speechEndMs: 0, speaker: 'Ana', concept: '', wayIn: '', landing: '', hook: '', reason: '', review: '' };
    const ranked = rankConcepts([
        { ...base, startMs: 0, endMs: 50_000, hookScore: 9, standsAloneScore: 9, landsScore: 3 },        // mean 7, low 3
        { ...base, startMs: 60_000, endMs: 110_000, hookScore: 7, standsAloneScore: 7, landsScore: 7 },  // mean 7, low 7
        { ...base, startMs: 70_000, endMs: 120_000, hookScore: 10, standsAloneScore: 10, landsScore: 10 }, // overlaps the one above
        { ...base, startMs: 200_000, endMs: 250_000, hookScore: 15, standsAloneScore: 0, landsScore: 5 },  // clamped: 10, 1, 5
    ]);
    assert.deepEqual(ranked.map(r => r.startMs), [70_000, 0, 200_000]);
    assert.equal(ranked[0].score, 10);
    assert.equal(ranked[2].score, 5.3);
});

test('reviewListing: each Short with what is before and after it', () => {
    const text = reviewListing(WORDS, [{ startMs: 50_000, endMs: 60_000 }]);
    assert.match(text, /^Short 1 \(10 s, startMs 50000, endMs 60000\)/);
    assert.match(text, /-- before it \(not in the Short\) --\n\[10000ms 0:10\] Ana: w20/);
    assert.match(text, /-- THE SHORT --\n\[50000ms 0:50\] Ben: w100/);
    assert.match(text, /-- after it \(not in the Short\) --\n\[60000ms 1:00\] Ana: w120/);
});

test('shortStats: length, under 45 s, opening on a word that points back, ending mid-sentence', () => {
    const words = [w('So', 0, 300), w('it', 400, 600), w('was.', 700, 900), w('The', 50_000, 50_300), w('end', 50_400, 50_700)];
    const s = shortStats(words, [{ startMs: 0, endMs: 1000 }, { startMs: 49_900, endMs: 100_000 }]);
    assert.deepEqual(s, { count: 2, meanSeconds: 26, minSeconds: 1, maxSeconds: 50, under45: 1, startsPointingBack: 1, endsMidSentence: 1 });
});
