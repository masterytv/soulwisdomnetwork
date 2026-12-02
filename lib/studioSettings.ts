// Studio settings: every choice that was fixed to the Soul Wisdom Collective podcast, as an
// option kept in Firestore (studio/settings). With no settings saved, every value is the one
// the Studio always used, so Tom's flow is unchanged; another user sets their own show name,
// branding, speakers, kind of recording and writing, intro, and where the finished video
// comes from. Shared by the Studio pages, the server routes and the GitHub Actions jobs.

import { z } from 'zod';
import { CaptionStyleSchema, DEFAULT_CAPTION_STYLE } from './onScreen';
import type { Brand } from './layers';
import { LANGUAGE_CODES, LANGUAGES_MAX } from './translate';
import { DEFAULT_SECTION_JOINS, SECTION_JOINS, SectionJoinsSchema, TransitionSchema } from './transitions';
import { VOICE_CLEANUPS, WARMTHS } from './voice';
import { PODCAST_CATEGORIES } from './podcastFeed';
import { HIGHLIGHT_DENSITIES } from './highlights';
import { HIGHLIGHT_LAYOUTS } from './reframe';
import { OpeningMusicSchema, TeaserSoundSchema } from './audio';

// Kept with the Studio's other documents (backlog order, spending), Admin SDK only.
export const SETTINGS_DOC = { collection: 'studio', id: 'settings' } as const;

// The kind of recording, which shapes how Claude writes the notes, Shorts and thumbnails.
export const FORMATS = ['podcast', 'meeting', 'talk', 'other'] as const;
export type VideoFormat = typeof FORMATS[number];

export const FORMAT_LABELS: Record<VideoFormat, string> = {
    podcast: 'Interview podcast',
    meeting: 'Recorded meeting',
    talk: 'Talk or presentation',
    other: 'Something else (describe it in the extra instructions)',
};

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a colour like #140a2e');
const url = z.string().trim().max(200).refine(s => s === '' || /^https?:\/\/\S+$/.test(s), 'Use a full web address starting with https://');

export const StudioSettingsSchema = z.object({
    showName: z.string().trim().min(1, 'Give the show or channel a name').max(80),
    about: z.string().trim().max(300),            // finishes "The show …"
    audience: z.string().trim().max(200),         // finishes "… for …"
    hosts: z.array(z.string().trim().min(1).max(60)).max(10),
    // Names and terms the transcriber should spell right (spec 019 item 2.4): guests, places, terms.
    recurringNames: z.array(z.string().trim().min(1).max(50)).max(150),
    format: z.enum(FORMATS),
    extraInstructions: z.string().trim().max(3000),
    descriptionChoices: z.number().int().min(1).max(5),  // YouTube descriptions Claude writes to choose from
    studioUrl: url,                               // where this Studio runs, for links in emails
    // The hosts' Zoom room for recording, shown to the Studio's staff only (never to members); empty shows none.
    meetingUrl: z.string().trim().max(300).refine(s => s === '' || /^https:\/\/\S+$/.test(s), 'Use the full meeting link, starting with https://'),
    siteUrl: url,                                 // the website named in descriptions; empty leaves it out
    siteLinkText: z.string().trim().max(120),
    subscribeLine: z.string().trim().max(200),
    colors: z.object({ background: hex, backgroundBottom: hex, accent: hex }),
    logoPath: z.string().max(300).nullable(),     // Cloud Storage; null uses the site's logo
    imageStyle: z.string().trim().max(1500),      // AI image look; empty keeps the built-in Soul Wisdom styles
    burnCaptions: z.boolean(),                    // captions burned into the Editor Light render (Part I)
    captionStyle: CaptionStyleSchema,             // their font, size, colour, background and position
    captionLanguages: z.array(z.enum(LANGUAGE_CODES)).max(LANGUAGES_MAX),   // languages the captions are translated into
    intro: z.enum(['show', 'custom', 'none']),    // the show's intro (also the outro), your own, or none
    introPath: z.string().max(300).nullable(),    // Cloud Storage, when intro is 'custom'
    teasers: z.boolean(),                         // "In this episode" clips before the intro
    // Under the teasers: a music bed and a short effect at each change between them, from the show library. Since spec
    // 022 stage 3a, not shown or saved: an edit saved before then converts them into sounds on its clips
    // (lib/programme.ts oldTeaserSounds); every newer one has its own sounds.
    teaserMusic: TeaserSoundSchema.nullable(),
    teaserWhoosh: TeaserSoundSchema.nullable(),
    // Spec 022 stage 3b: the music the last opening was built with, which Build the opening picks next (lib/audio.ts
    // openingMusicDefault); written by Build, not shown on the Settings page.
    openingMusic: OpeningMusicSchema.nullable(),
    // Transitions at the start and end and between the teasers, intro, episode and outro, for every
    // episode (spec 020 item E4); straight cuts until chosen. An episode can choose its own.
    joins: SectionJoinsSchema,
    finalSource: z.enum(['descript', 'editorLight']),
    // The Editor Light render's voice clean-up (spec 019 item 3.2, lib/voice.ts); an episode can choose its own.
    voiceCleanup: z.enum(VOICE_CLEANUPS),
    voiceWarmth: z.enum(WARMTHS),                 // Studio sound's warmth (spec 019 item 3.4)
    useDrive: z.boolean(),                        // recordings also come in through Google Drive
    // The audio podcast feed (spec 019 item 5.1, lib/podcastFeed.ts): on or off, its square artwork (Cloud Storage;
    // null uses the site's logo), Apple's category and subcategory (empty: none; one that is not under the category is left
    // out of the feed), whether it is explicit, and the owner's email apps may show.
    podcastFeed: z.boolean(),
    podcastArtPath: z.string().max(300).nullable(),
    podcastCategory: z.enum(PODCAST_CATEGORIES),
    podcastSubcategory: z.string().max(60),
    podcastExplicit: z.boolean(),
    podcastEmail: z.string().trim().max(120).refine(s => s === '' || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s), 'Use an email address, or leave it empty'),
    // Motion graphics (spec 021, Tom's D2–D4): whether fresh edits get the branded graphics placed
    // automatically, and the logo bug among them (Tom: off unless asked for); how often Claude's highlight suggestions may appear (a ceiling — 'off' turns
    // Suggest off); whether a built edit suggests straight away; and which layouts Claude may pick
    // (the producer can always place any by hand).
    motionGraphics: z.boolean(),
    placeLogoBug: z.boolean(),
    highlightDensity: z.enum(HIGHLIGHT_DENSITIES),
    suggestOnBuild: z.boolean(),
    highlightLayouts: z.array(z.enum(HIGHLIGHT_LAYOUTS)).max(HIGHLIGHT_LAYOUTS.length),
    // Clips (spec 025): how many days apart they go out on YouTube.
    clipsEveryDays: z.number().int().min(1).max(7),
});

export type StudioSettings = z.infer<typeof StudioSettingsSchema>;

// What the Studio always did: the Soul Wisdom Collective podcast.
export const DEFAULT_SETTINGS: StudioSettings = {
    showName: 'Soul Wisdom Collective',
    about: 'explores near-death experiences, consciousness and the meaning of life with warmth and curiosity',
    audience: 'listeners who are spiritually open but not dogmatic',
    hosts: ['Daniel Endy', 'Tom Wood'],
    recurringNames: [],
    format: 'podcast',
    extraInstructions: '',
    descriptionChoices: 1,
    studioUrl: 'https://soulwisdomcollective.com',
    meetingUrl: '',
    siteUrl: 'https://soulwisdomcollective.com',
    siteLinkText: '🌐 Full episodes, transcripts and the Soul Wisdom community:',
    subscribeLine: '🔔 Subscribe and turn on notifications so you never miss a conversation.',
    colors: { background: '#140a2e', backgroundBottom: '#2a1552', accent: '#f7c65b' },
    logoPath: null,
    imageStyle: '',
    burnCaptions: false,
    captionStyle: DEFAULT_CAPTION_STYLE,
    captionLanguages: [],
    intro: 'show',
    introPath: null,
    teasers: true,
    teaserMusic: null,
    teaserWhoosh: null,
    openingMusic: null,
    joins: DEFAULT_SECTION_JOINS,
    finalSource: 'editorLight',
    voiceCleanup: 'standard',
    voiceWarmth: 'off',
    useDrive: true,
    podcastFeed: false,
    podcastArtPath: null,
    podcastCategory: 'Religion & Spirituality',
    podcastSubcategory: 'Spirituality',
    podcastExplicit: false,
    podcastEmail: '',
    motionGraphics: true,
    placeLogoBug: false,
    highlightDensity: 'normal',
    suggestOnBuild: false,
    highlightLayouts: [...HIGHLIGHT_LAYOUTS],
    clipsEveryDays: 2,
};

// Who makes the final cut is saved as `finalCutBy` (spec 020 item E15). The Studio editor became the default then;
// a `finalSource` saved before that is ignored, since it was only ever saved along with the rest at its old default
// (Descript). Choosing Descript again in the settings saves it as `finalCutBy`.
export function fromStored(saved: Record<string, unknown>): Record<string, unknown> {
    const rest = { ...saved };
    delete rest.finalSource;
    delete rest.finalCutBy;
    return saved.finalCutBy === undefined ? rest : { ...rest, finalSource: saved.finalCutBy };
}

export function toStored(settings: StudioSettings): Record<string, unknown> {
    const { finalSource, ...rest } = settings;
    return { ...rest, finalCutBy: finalSource };
}

// Whatever is saved, filled out with the defaults; anything that no longer fits is ignored, so
// a bad saved value can never stop a job.
export function withDefaults(saved: unknown): StudioSettings {
    const s = fromStored((saved && typeof saved === 'object' ? saved : {}) as Record<string, unknown>);
    const merged = {
        ...DEFAULT_SETTINGS, ...s,
        colors: { ...DEFAULT_SETTINGS.colors, ...((s.colors && typeof s.colors === 'object') ? s.colors : {}) },
        joins: { ...DEFAULT_SETTINGS.joins, ...((s.joins && typeof s.joins === 'object') ? s.joins : {}) },
    };
    const out = { ...DEFAULT_SETTINGS } as Record<string, unknown>;
    for (const key of Object.keys(DEFAULT_SETTINGS) as (keyof StudioSettings)[]) {
        const field = StudioSettingsSchema.shape[key].safeParse(merged[key]);
        if (field.success) out[key] = field.data;
        else if (key === 'colors') {
            const c = merged.colors as Record<string, unknown>;
            out.colors = Object.fromEntries((['background', 'backgroundBottom', 'accent'] as const).map(k =>
                [k, hex.safeParse(c[k]).success ? c[k] : DEFAULT_SETTINGS.colors[k]]));
        } else if (key === 'joins') {
            const j = merged.joins as Record<string, unknown>;
            out.joins = Object.fromEntries(SECTION_JOINS.map(k => {
                const one = TransitionSchema.safeParse(j[k]);
                return [k, one.success ? one.data : DEFAULT_SECTION_JOINS[k]];
            }));
        }
    }
    return out as StudioSettings;
}

// ─── Spelling in the transcript (spec 019 item 2.4) ─────────────────────────

// AssemblyAI's keyterms prompt: up to 200 terms with universal-2 (our fallback model; the Universal-3
// models take more), each at most 6 words. Universal-2 ignores terms under 5 or over 50 characters.
export const KEYTERMS_MAX = 200;
export const KEYTERM_WORDS_MAX = 6;
export const KEYTERM_CHARS_MAX = 50;

// What the transcriber is asked to spell right: the show's name, the hosts and the recurring names,
// once each (ignoring case), each short enough to send.
export function transcriptionKeyterms(s: Pick<StudioSettings, 'showName' | 'hosts' | 'recurringNames'>): string[] {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const raw of [s.showName, ...s.hosts, ...s.recurringNames]) {
        const term = raw.trim().replace(/\s+/g, ' ');
        const key = term.toLowerCase();
        if (!term || seen.has(key) || term.length > KEYTERM_CHARS_MAX || term.split(' ').length > KEYTERM_WORDS_MAX) continue;
        seen.add(key);
        out.push(term);
        if (out.length === KEYTERMS_MAX) break;
    }
    return out;
}

// ─── Words that change with the kind of recording ───────────────────────────

function words(s: StudioSettings) {
    return {
        podcast: { noun: 'podcast', subject: 'show', episode: 'episode', speaker: 'guest' },
        meeting: { noun: 'meeting', subject: 'meeting', episode: 'meeting', speaker: 'speaker' },
        talk: { noun: 'talk', subject: 'talk', episode: 'talk', speaker: 'speaker' },
        other: { noun: 'video', subject: 'video', episode: 'video', speaker: 'speaker' },
    }[s.format];
}

// The producer's extra instructions, worded for the end of a system prompt (empty when there are none).
export const producerInstructions = (s: StudioSettings) =>
    s.extraInstructions ? `\n\nAlso follow these instructions from the producer:\n${s.extraInstructions}` : '';

function list(items: string[]) {
    return items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

const FORMAT_GUIDE: Partial<Record<VideoFormat, string>> = {
    meeting: 'This is a recorded meeting, not a show. Chapters follow the topics and agenda items as they come up. ' +
        'The description summarises what was discussed, decided and agreed, for people who were not there. ' +
        'Quotes and teaser clips favour clear decisions, insights and explanations that make sense on their own.',
    talk: 'This is a talk or presentation. Chapters follow its sections. The description says what viewers will learn. ' +
        'Quotes and teaser clips favour the clearest, most memorable lines.',
};

// The show notes request's instructions (agent/src/podcast/notesDraft.ts). With the default
// settings this is word for word the prompt the Studio always sent (lib/studioSettings.test.ts).
export function notesSystemPrompt(s: StudioSettings): string {
    const w = words(s);
    const hosted = s.hosts.length ? `, hosted by ${s.hosts.join(' and ')}` : '';
    const about = s.about ? ` The ${w.subject} ${s.about}${s.audience ? `, for ${s.audience}` : ''}.` : '';
    const someone = s.hosts[0]?.split(' ')[0] ?? 'The speaker';
    const people = s.format === 'podcast'
        ? 'Lines marked "(clip played during the episode)" are recordings of guests played during the ' +
          'show; they are part of the story, so quote them and use them in the teaser like anyone else. Every guest, ' +
          'whether in the room or in a recording, should have at least one or two quotes.'
        : 'Every speaker who says something worth keeping should have at least one quote.';
    const added = list([
        ...(s.siteUrl ? [`the site link (${s.siteUrl})`] : []), 'chapters', ...(s.subscribeLine ? ['subscribe line'] : []), 'hashtags',
    ]);
    return [
        `You write show notes for the ${s.showName} ${w.noun}${hosted}.${about}`,
        ...(FORMAT_GUIDE[s.format] ? [FORMAT_GUIDE[s.format]] : []),
        'Write in plain, warm, specific language. Avoid hype, clickbait and clichés ("delve", "journey", "unlock"). ' +
            `Never claim as fact what a speaker offered as belief or experience; attribute it ("${someone} describes…").`,
        'Timestamps: every paragraph of the transcript starts with its time in milliseconds, e.g. [65000ms 1:05]. ' +
            'Use those numbers for startMs. Chapters must start at a paragraph\'s time; quotes at the paragraph they come from. B-roll ' +
            'is timed by its cue words, copied exactly from the transcript: its startMs is the time of the paragraph they are in.',
        'Quotes and teaser clips must be copied exactly from the transcript, leaving out only filler words such as ' +
            `"um" and "uh", with the speaker name exactly as the transcript gives it. ${people}`,
        'Quotes are raw material for shorts: give up to twenty, from a single striking sentence to a passage of up to two ' +
            'minutes that stands on its own. Producers find it easier to delete than to add, so err towards more.',
        'The YouTube description is written to be found and clicked: front-load the hook and keywords in the first two lines, ' +
            `because only those show before "more". ${added.charAt(0).toUpperCase()}${added.slice(1)} are added ` +
            'automatically, so do not write them yourself.',
    ].join('\n\n') + producerInstructions(s);
}

// The Shorts requests (agent/src/podcast/shortIdeas.ts picks, agent/src/podcast/shorts.ts headlines and titles). Since
// 2 December 2026 a Short is one whole idea, not a quote (lib/shortConcepts.ts; Tom: "We want to be able to get the full
// context in a short, not just the quotable part").
export function shortsSystemPrompt(s: StudioSettings): string {
    const w = words(s);
    return `You choose moments from the ${s.showName} ${w.noun} to post as YouTube Shorts.` +
        (s.about ? ` The ${w.noun} ${s.about}.` : '') +
        ` A Short here is one complete idea that someone who has never seen the ${w.episode} can follow from its first ` +
        'second to its last: it opens on a line that grabs a stranger, unfolds the idea, and ends once it has landed. ' +
        'It is never a quotable line cut out of what it belongs to. ' +
        `Never state as fact what a ${w.speaker} offered as belief or experience.` + producerInstructions(s);
}

// The Shorts picks' system prompt before 2 December 2026, word for word: the comparison job
// (agent/src/podcast/compareShorts.ts) still asks for "today's picks" with it.
export function legacyShortsSystemPrompt(s: StudioSettings): string {
    const w = words(s);
    return `You pick moments from the ${s.showName} ${w.noun} for YouTube Shorts.` +
        (s.about ? ` The ${w.noun} ${s.about}.` : '') +
        ' A good Short grabs attention in its first two seconds, makes sense to someone who has never seen the ' +
        `${w.episode}, and ends on a complete thought or a line that lands. ` +
        `Never state as fact what a ${w.speaker} offered as belief or experience.` + producerInstructions(s);
}

// The clips requests: Claude's suggested topics and each clip's texts (agent/src/podcast/clips.ts, spec 025).
export function clipsSystemPrompt(s: StudioSettings): string {
    const w = words(s);
    return `You choose and title clips from the ${s.showName} ${w.noun}: stretches of 5 to 15 minutes, each about one topic, ` +
        `posted on YouTube as videos of their own that lead viewers to the full ${w.episode}.` +
        (s.about ? ` The ${w.noun} ${s.about}.` : '') +
        ' A good clip opens where its topic is raised, can be followed by someone who has never seen the ' +
        `${w.episode}, and ends on a line that closes the topic. ` +
        `Never state as fact what a ${w.speaker} offered as belief or experience.` + producerInstructions(s);
}

// The thumbnail text request (agent/src/podcast/thumbnails.ts).
export function thumbnailsSystemPrompt(s: StudioSettings): string {
    const w = words(s);
    return `You write the text for YouTube thumbnails for the ${s.showName} ${w.noun}` +
        (s.about ? `, which ${s.about}` : '') +
        '. The text is a few large words on the image, read in a second on a phone. ' +
        `Never state as fact what a ${w.speaker} offered as belief or experience.` + producerInstructions(s);
}

// ─── Branding ───────────────────────────────────────────────────────────────

// The look of the Studio editor's titles, lower thirds and logo bug (spec 020 item E6): the captions' font,
// the brand's colours, and the hosts.
export function brandOf(s: Pick<StudioSettings, 'captionStyle' | 'colors' | 'hosts'>): Brand {
    return { font: s.captionStyle.font, colors: { ...s.colors }, hosts: s.hosts };
}
export const DEFAULT_BRAND = brandOf(DEFAULT_SETTINGS);

function rgb(color: string): [number, number, number] {
    const n = parseInt(color.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

// ASS subtitle colours are &HBBGGRR&.
export function assColor(color: string): string {
    const [r, g, b] = rgb(color);
    return `&H${[b, g, r].map(v => v.toString(16).padStart(2, '0')).join('').toUpperCase()}&`;
}

// ffmpeg geq expressions for a top-to-bottom gradient between the two background colours.
export function gradientExpr(top: string, bottom: string): string {
    const a = rgb(top), b = rgb(bottom);
    const part = (i: number) => {
        const d = b[i] - a[i];
        return `${a[i]}${d >= 0 ? '+' : '-'}${Math.abs(d)}*Y/H`;
    };
    return `r='${part(0)}':g='${part(1)}':b='${part(2)}'`;
}

// A colour part way to white, for glows on a custom background.
export function lighten(color: string, amount: number): string {
    return '#' + rgb(color).map(v => Math.round(v + (255 - v) * amount).toString(16).padStart(2, '0')).join('');
}

// The YouTube description's link and subscribe lines (lib/showNotes.ts youtubeDescription).
export type DescriptionLinks = Pick<StudioSettings, 'siteUrl' | 'siteLinkText' | 'subscribeLine'>;
