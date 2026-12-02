// Claude's picks for Shorts as whole ideas (lib/shortConcepts.ts; Tom accepted them on 2 December 2026 after the
// comparison on "Is There Code Behind Reality?"). Used by "Find the best moments" (shorts.ts, mode pick) and by the
// comparison job (compareShorts.ts). Two requests: Claude picks the ideas, then reads each again cold with what is
// before and after it; the code snaps them to whole sentences, keeps each at 45 s to 2:55, makes sure its landing is
// in it, leaves out a link word or filler at its start, and ranks them.

import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { speakerFor } from '../../../lib/shortPicks';
import {
    CONCEPT_ASK, CONCEPT_COUNT, checkLanding, conceptInstructions, ConceptPicksSchema, ConceptReviewSchema, conceptTranscript,
    rankConcepts, reviewInstructions, reviewListing, snapConcept, trimLeadIn,
    type ConceptPick, type RankedConcept, type SpokenWord,
} from '../../../lib/shortConcepts';
import { claudeUsd, priceOf } from './claudeCost';
import { NOTES_EFFORT, NOTES_MODEL } from './notesDraft';

type Review = { short: number; verdict: 'keep' | 'moved' | 'drop'; startMs: number; endMs: number; note: string };

async function ask<T>(client: Anthropic, system: string, user: string, format: Parameters<typeof betaZodOutputFormat>[0], what: string) {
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
    if (response.stop_reason === 'refusal') throw new Error(`Claude declined to pick ${what}`);
    if (!response.parsed_output) throw new Error(`Claude returned ${what} in an unexpected shape`);
    return { out: response.parsed_output as T, usd: claudeUsd(response.usage, priceOf(response.model, NOTES_MODEL)) };
}

export async function findIdeas(client: Anthropic, o: {
    words: SpokenWord[];
    quotes: { speaker: string; startMs: number; endMs: number; text: string }[];
    heading: string;                 // "Episode: …\n\nSummary:\n…\n\n"
    system: string;                  // lib/studioSettings.ts shortsSystemPrompt
    direction?: string;
}): Promise<{ ideas: RankedConcept[]; rejected: string[]; usd: number }> {
    const { words, quotes, heading, system } = o;
    const quoteList = quotes.length ? 'Key quotes from the show notes:\n' + quotes.map(q => `[${q.startMs}ms] ${q.speaker}: ${q.text}`).join('\n') + '\n\n' : '';
    const first = await ask<{ picks: ConceptPick[] }>(client, system,
        heading + quoteList + `The conversation, one sentence a line, each starting with its time in milliseconds:\n${conceptTranscript(words)}\n\n` +
        conceptInstructions(CONCEPT_ASK, o.direction ?? ''), ConceptPicksSchema, 'the ideas');
    let usd = first.usd;
    const rejected: string[] = [];
    const firstSnapped = first.out.picks.map(p => {
        const s = snapConcept(words, p.startMs, p.endMs);
        if (!s.ok) { rejected.push(`"${p.concept}": ${s.why} (first pass)`); return null; }
        return { pick: p, ...s.bounds };
    }).filter((p): p is NonNullable<typeof p> => !!p);
    console.log(`  Ideas: ${first.out.picks.length} picked, ${firstSnapped.length} at 45 s or more`);
    if (!firstSnapped.length) return { ideas: [], rejected, usd };

    const review = await ask<{ reviews: Review[] }>(client, system,
        heading + reviewListing(words, firstSnapped.map(s => ({ ...s, landing: s.pick.landing }))) + '\n\n' + reviewInstructions(firstSnapped.length),
        ConceptReviewSchema, 'the second read');
    usd += review.usd;
    const reviewed = firstSnapped.map((s, i) => {
        const p = s.pick;
        const r = review.out.reviews.find(x => x.short === i + 1);
        if (r?.verdict === 'drop') { rejected.push(`"${p.concept}": dropped on the second read: ${r.note}`); return null; }
        let bounds = { startMs: s.startMs, endMs: s.endMs, speechStartMs: s.speechStartMs, speechEndMs: s.speechEndMs };
        if (r?.verdict === 'moved') {
            const again = snapConcept(words, r.startMs, r.endMs);
            if (again.ok) bounds = again.bounds;
            else rejected.push(`"${p.concept}": the second read's ends did not fit (${again.why}); kept as first picked`);
        }
        // The landing must be in the Short: taken on to it, or dropped when that is over 2:55.
        const landed = checkLanding(words, bounds, p.landing);
        if (!landed.ok) { rejected.push(`"${p.concept}": ${landed.why}`); return null; }
        bounds = trimLeadIn(words, landed.bounds);
        return {
            ...bounds, speaker: speakerFor(quotes, bounds.startMs, bounds.endMs, p.speaker), concept: p.concept, wayIn: p.wayIn,
            landing: p.landing, hook: p.hook, reason: p.reason,
            review: (r ? `${r.verdict}: ${r.note}` : 'not reviewed') + (landed.note ? ` Landing check: ${landed.note}.` : ''),
            hookScore: p.hookScore, standsAloneScore: p.standsAloneScore, landsScore: p.landsScore,
        };
    }).filter((p): p is NonNullable<typeof p> => !!p);
    const ideas = rankConcepts(reviewed, CONCEPT_COUNT);
    console.log(`  Ideas: ${ideas.length} kept; Claude cost $${usd.toFixed(2)}`);
    return { ideas, rejected, usd };
}
