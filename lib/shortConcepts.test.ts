// Shorts as whole ideas (on trial): sentence lines, snapping to whole sentences, never under 45 s, room around the
// words, fades after the last word, ranking and the comparison's measures.
// Run: npx tsx --test lib/shortConcepts.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    breathingRoom, checkLanding, CONCEPT_MIN_MS, conceptTranscript, fadesFor, findLanding, LEAD_MS, rankConcepts, reviewListing, shortStats, snapConcept,
    speakersOnFinalCut, speakerTurns, trimLeadIn, type Snapped,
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

test('snapConcept: under 45 s or over 2:55 is refused with the reason', () => {
    const short = snapConcept(WORDS, 0, 20_000);
    assert.equal(short.ok, false);
    if (!short.ok) assert.match(short.why, /at least 45 s/);
    const long = Array.from({ length: 500 }, (_, i) => w(`x${i}${i % 10 === 9 ? '.' : ''}`, i * 500, i * 500 + 400));
    const over = snapConcept(long, 0, 178_000);
    assert.equal(over.ok, false);
    if (!over.ok) assert.match(over.why, /over 2:55/);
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

test('findLanding: the best match in order, fillers aside, near the Short', () => {
    const words = [w('He', 0, 100), w('looked.', 200, 300), w('And', 400, 500), w('um', 600, 700), w('he', 800, 900), w('saw', 1000, 1100), w('code.', 1200, 1300)];
    assert.deepEqual(findLanding(words, 'and he saw code'), { first: 2, last: 6 });
    assert.deepEqual(findLanding(words, 'And when he saw code.'), null);          // 4 of 5 in order does not line up from its first word
    assert.equal(findLanding(words, 'nothing like this at all'), null);
    assert.equal(findLanding(words, 'and he saw code', 2000), null);            // outside the range searched
});

test('checkLanding: inside is fine, just past is taken on to it, too far is dropped, before it starts is dropped', () => {
    const snap = (from: number, to: number) => { const r = snapConcept(WORDS, from, to); assert.ok(r.ok); return (r as { bounds: Snapped }).bounds; };
    const b = snap(10_000, 60_000);                                              // words 20-119
    assert.deepEqual(checkLanding(WORDS, b, 'w110 w111 w112 w113'), { ok: true, bounds: b, note: '' });
    const on = checkLanding(WORDS, b, 'w130 w131 w132 w133');
    assert.ok(on.ok);
    if (on.ok) { assert.equal(on.bounds.speechEndMs, 139 * 500 + 400); assert.equal(on.note, 'taken on to its landing'); }
    const long = Array.from({ length: 500 }, (_, i) => w(`x${i}${i % 10 === 9 ? '.' : ''}`, i * 500, i * 500 + 400));
    const lb = snapConcept(long, 0, 100_000);
    assert.ok(lb.ok);
    if (lb.ok) {
        const far = checkLanding(long, lb.bounds, 'x348 x349 x350 x351');
        assert.equal(far.ok, false);
        if (!far.ok) assert.match(far.why, /over 2:55/);
    }
    const early = checkLanding(WORDS, snap(30_000, 80_000), 'w30 w31 w32 w33');
    assert.equal(early.ok, false);
    const missing = checkLanding(WORDS, b, 'not said anywhere at all');
    assert.ok(missing.ok);
    if (missing.ok) assert.match(missing.note, /not found/);
});

test('speakerTurns: each speaker in turn, short interjections keep the name before', () => {
    const words = [w('Why', 0, 400, 'Tom'), w('is', 500, 900, 'Tom'), w('that?', 1000, 1600, 'Tom'),
        w('Because', 2000, 2500, 'Dan'), w('it', 2600, 3000, 'Dan'), w('was.', 3100, 4000, 'Dan'),
        w('Yeah.', 4100, 4400, 'Tom'), w('And', 4500, 5000, 'Dan'), w('then', 5100, 7000, 'Dan')];
    assert.deepEqual(speakerTurns(words, -500, 8000), [
        { speaker: 'Tom', startMs: -500, endMs: 2000 },
        { speaker: 'Dan', startMs: 2000, endMs: 8000 },
    ]);
    assert.deepEqual(speakerTurns([w('a', 0, 100)], 0, 500), [{ speaker: 'Ana', startMs: 0, endMs: 500 }]);
    assert.deepEqual(speakerTurns([{ text: 'a', start: 0, end: 100 }], 0, 500), []);
});

test('speakersOnFinalCut: each final word takes the speaker of the line moved onto the final cut', () => {
    const lines = [{ name: 'Tom', start: 0, words: [w('a', 0, 100)] }, { name: 'Dan', start: 10_000, words: [w('b', 10_000, 10_100)] }];
    const shifted = { at: (ms: number) => ms + 5000 };                          // an intro of 5 s before the episode
    const out = speakersOnFinalCut(lines, [w('intro', 1000, 1200), w('a', 5000, 5100), w('b', 15_000, 15_100)], shifted);
    assert.deepEqual(out.map(x => x.speaker), [undefined, 'Tom', 'Dan']);
});

test('trimLeadIn: a Short opens past "And yeah," on the words that carry it, never under 45 s', () => {
    const words = [w('Before.', 0, 400), w('And', 1000, 1200), w('yeah,', 1300, 1500), w('Dean', 1600, 1900),
        ...Array.from({ length: 100 }, (_, i) => w(`x${i}${i === 99 ? '.' : ''}`, 2000 + i * 500, 2000 + i * 500 + 400))];
    const r = snapConcept(words, 1000, 60_000);
    assert.ok(r.ok);
    if (!r.ok) return;
    assert.equal(r.bounds.speechStartMs, 1000);
    const t = trimLeadIn(words, r.bounds);
    assert.equal(t.speechStartMs, 1600);
    assert.equal(t.startMs, 1500 + 80);                         // room, but none of "yeah,"
    assert.equal(t.endMs, r.bounds.endMs);
    assert.deepEqual(trimLeadIn(words, r.bounds, 100_000), r.bounds); // would fall under the minimum: left as it was
    const plain = snapConcept(WORDS, 10_000, 60_000);
    if (plain.ok) assert.deepEqual(trimLeadIn(WORDS, plain.bounds), plain.bounds);
});

test('snapConcept: never ends on a false start cut off by the other speaker ("So—")', () => {
    const words = [...Array.from({ length: 100 }, (_, i) => w(`a${i}${i % 10 === 9 ? '.' : ''}`, i * 500, i * 500 + 400)),
        w('So—', 50_000, 50_300), w('Right.', 50_600, 50_900, 'Ben')];
    const r = snapConcept(words, 0, 50_100);
    assert.ok(r.ok);
    if (r.ok) assert.equal(r.bounds.speechEndMs, 99 * 500 + 400);
    // A long unfinished run is kept: better than cutting a long stretch.
    const long = [...words.slice(0, 95), ...Array.from({ length: 10 }, (_, i) => w(`b${i}`, 47_500 + i * 300, 47_700 + i * 300)), w('Right.', 51_000, 51_300, 'Ben')];
    const l = snapConcept(long, 0, 50_000);
    assert.ok(l.ok);
    if (l.ok) assert.equal(l.bounds.speechEndMs, 47_700 + 9 * 300);
});
