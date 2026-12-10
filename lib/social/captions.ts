// Each post's words on each platform (docs/specs/026-social-publishing.md). Every caption credits the speaker and links
// the episode (Tom, 2026-11-23). Written from templates and the Short's own words, not by AI. Pure.

import { scrubDescription } from './limitedWords';

// Instagram's caption limit.
export const INSTAGRAM_CAPTION_MAX = 2200;
// TikTok's caption limit for a video.
export const TIKTOK_CAPTION_MAX = 2200;
// A TikTok photo post's title, and its description.
export const TIKTOK_PHOTO_TITLE_MAX = 90;
export const TIKTOK_DESCRIPTION_MAX = 4000;
// One post on X (a free account); longer text goes up as a thread of posts.
export const X_POST_MAX = 280;
// X's whole text at most, a thread of a few posts.
export const X_TEXT_MAX = 1400;
// A Facebook video title's limit.
export const FACEBOOK_TITLE_MAX = 255;
// A quote in a caption: long enough to carry the moment, short enough to read.
export const CAPTION_QUOTE_MAX = 600;

export const SHOW_HASHTAG = '#soulwisdom';

// At most `max` characters, cut at a line break near the end where there is one, never mid-word.
export function fit(text: string, max: number): string {
    if (text.length <= max) return text;
    const cut = text.slice(0, max);
    const line = cut.lastIndexOf('\n');
    if (line > max * 0.6) return cut.slice(0, line).trimEnd();
    const space = cut.lastIndexOf(' ');
    return (space > 0 ? cut.slice(0, space) : cut).trimEnd();
}

const clean = (s: string) => s.replace(/[<>]/g, '').replace(/\s+/g, ' ').trim();

// A link to the website, tagged with where it was posted (utm_source the platform, utm_medium the kind of post), so
// the site's analytics show which post a visit came from. YouTube links stay as they are: YouTube drops the tags.
export function tagged(url: string, source: string, medium: string, campaign: string): string {
    let u: URL;
    try {
        u = new URL(url);
    } catch {
        return url;
    }
    if (/(^|\.)(youtube\.com|youtu\.be)$/.test(u.hostname)) return url;
    u.searchParams.set('utm_source', source);
    u.searchParams.set('utm_medium', medium);
    u.searchParams.set('utm_campaign', campaign);
    return u.toString();
}

// Up to three hashtags from the approved notes, then the show's own.
export function hashtags(fromNotes: string[]): string {
    const tags = fromNotes.map(h => (h.startsWith('#') ? h : `#${h}`).replace(/\s+/g, '')).filter(h => h.length > 1).slice(0, 3);
    return [...new Set([...tags, SHOW_HASHTAG])].join(' ');
}

// Text with its web addresses taken out: Upload-Post strips every link from a post on X (X charges 13 times as much for
// one), so the words are written without them rather than left with gaps. A line that was only a label for a link
// ("Full episodes: https://…") goes with it.
export function withoutLinks(text: string): string {
    return text
        .split('\n')
        .map(line => {
            const had = /(?:https?|ftp):\/\/|\bwww\./i.test(line);
            const out = line
                .replace(/\(?\s*(?:(?:https?|ftp):\/\/|www\.)\S+?\s*\)?(?=\s|$)/gi, '')
                .replace(/\(\s*\)/g, '')
                .replace(/[ \t]+/g, ' ')
                .trim();
            if (had && (/[:\-–—]$/.test(out) || !out)) return null;
            return out;
        })
        .filter((l): l is string => l !== null)
        .join('\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

// The speaker's credit: who said it, and where.
export const creditLine = (speaker: string, show: string) => `${clean(speaker) || 'Our guest'}, on ${clean(show) || 'Soul Wisdom'}`;

export function captionQuote(spoken: string): string {
    const text = clean(spoken);
    return text.length > CAPTION_QUOTE_MAX ? `${text.slice(0, CAPTION_QUOTE_MAX).replace(/\s+\S*$/, '')}…` : text;
}

export interface ReelWords {
    title: string;
    speaker: string;
    show: string;                   // the show's name, from the Studio settings
    spoken: string;                 // the Short's words
    episode: { url: string; linkText: string };   // lib/publishing.ts episodeLink
    shortId: string;
    hashtags: string[];
    credits: string[];              // the show library's music and sounds in the final cut
}

// The Reel's words: the title, the speaker's credit, the episode's link (first, so it shows without "more"), the quote,
// the music credits, hashtags. Every sentence with a limited word is dropped. TikTok gets Instagram's words with its own
// link (D-2026-12-07-tiktok-x); X gets them without links (Upload-Post strips them), within 280 characters when they
// fit and otherwise as a thread, so the credits go up with the video as everywhere else.
export function reelCaptions(o: ReelWords): { instagramCaption: string; facebookTitle: string; facebookDescription: string; tiktokCaption: string; xText: string } {
    const title = clean(o.title);
    const credit = creditLine(o.speaker, o.show);
    const link = (source: string) => (o.episode.url ? `${o.episode.linkText}: ${tagged(o.episode.url, source, 'reels', o.shortId)}` : '');
    const quote = captionQuote(o.spoken);
    const music = o.credits.length ? `Music and sound\n${o.credits.map(c => c.replace(/[<>]/g, '')).join('\n')}` : '';
    const tags = hashtags(o.hashtags);
    const body = (source: string) => scrubDescription([`— ${credit}`, link(source), quote ? `“${quote}”` : '', music].filter(Boolean).join('\n\n'));
    // Instagram: the hashtags always kept, the rest fitted around them.
    const head = scrubDescription(title);
    const within = (source: string, max: number) => [head, fit(body(source), Math.max(0, max - head.length - tags.length - 4)), tags].filter(Boolean).join('\n\n');
    const xHead = head.length + tags.length + 2 > X_POST_MAX ? fit(head, X_POST_MAX - tags.length - 2) : head;
    const xText = [xHead, fit(withoutLinks(body('x')), Math.max(0, X_TEXT_MAX - xHead.length - tags.length - 4)), tags].filter(Boolean).join('\n\n');
    return {
        instagramCaption: within('instagram', INSTAGRAM_CAPTION_MAX),
        tiktokCaption: within('tiktok', TIKTOK_CAPTION_MAX),
        xText,
        facebookTitle: fit(scrubDescription(title) || credit, FACEBOOK_TITLE_MAX),
        facebookDescription: [body('facebook'), tags].filter(Boolean).join('\n\n'),
    };
}

// The image post's words: the quote, who said it and where, the episode's link, hashtags. Facebook gets the same, its
// link tagged for Facebook. Every sentence with a limited word is dropped (the quote has none: it is checked first).
export function imageCaptions(o: {
    quote: string; speaker: string; show: string; episode: { url: string; linkText: string }; shortId: string; hashtags: string[];
    pictureCredit?: string | null;  // the b-roll picture's credit (lib/social/picture.ts)
}): {
    instagramCaption: string;
    facebookCaption: string;
    xText: string;
} {
    const words = (source: string) => [
        `“${clean(o.quote)}”`,
        `— ${creditLine(o.speaker, o.show)}`,
        o.episode.url ? `${o.episode.linkText}: ${tagged(o.episode.url, source, 'image', o.shortId)}` : '',
        o.pictureCredit ?? '',
    ].filter(Boolean).join('\n\n');
    const tags = hashtags(o.hashtags);
    return {
        instagramCaption: fit([scrubDescription(words('instagram')), tags].join('\n\n'), INSTAGRAM_CAPTION_MAX),
        facebookCaption: [scrubDescription(words('facebook')), tags].join('\n\n'),
        // X (D-2026-12-07-feed-tiktok-x): the same words without the link (Upload-Post strips links), one post when
        // they fit in 280 characters, else a short thread.
        xText: fit(withoutLinks([scrubDescription(words('x')), tags].join('\n\n')), X_TEXT_MAX),
    };
}

// The carousel's words: its title, the speaker's credit, the episode's link, the pictures' credits, hashtags.
export function carouselCaptions(o: {
    title: string; speaker: string; show: string; episode: { url: string; linkText: string }; shortId: string; hashtags: string[];
    pictureCredits: string[];       // lib/social/picture.ts pictureCredit, once each
    mode?: 'idea' | 'story';        // an idea unpacked (the usual), or a guest's story
}): { instagramCaption: string; facebookCaption: string; tiktokTitle: string; tiktokCaption: string } {
    const words = (source: string) => [
        clean(o.title),
        o.mode === 'story'
            ? `A moment with ${creditLine(o.speaker, o.show)}. Swipe through, then hear the whole conversation.`
            : `An idea from ${creditLine(o.speaker, o.show)}. Swipe through, sit with the question, then hear the whole conversation.`,
        o.episode.url ? `${o.episode.linkText}: ${tagged(o.episode.url, source, 'carousel', o.shortId)}` : '',
        [...new Set(o.pictureCredits)].join(' '),
    ].filter(Boolean).join('\n\n');
    const tags = hashtags(o.hashtags);
    return {
        instagramCaption: fit([scrubDescription(words('instagram')), tags].join('\n\n'), INSTAGRAM_CAPTION_MAX),
        facebookCaption: [scrubDescription(words('facebook')), tags].join('\n\n'),
        // TikTok's photo mode (D-2026-12-07-feed-tiktok-x): the title shown on the post, and the description below it.
        tiktokTitle: fit(scrubDescription(clean(o.title)), TIKTOK_PHOTO_TITLE_MAX),
        tiktokCaption: fit([scrubDescription(words('tiktok')), tags].join('\n\n'), TIKTOK_DESCRIPTION_MAX),
    };
}

// The text for posting a carousel's slides on the YouTube channel by hand (the posts API isn't open yet): the title,
// the speaker's credit, the episode's link. Kept on the post, so automatic posting can be added once the API opens.
export function youtubePostText(o: { title: string; speaker: string; show: string; episode: { url: string; linkText: string } }): string {
    return [
        clean(o.title),
        `— ${creditLine(o.speaker, o.show)}`,
        o.episode.url ? `${o.episode.linkText}: ${o.episode.url}` : '',
    ].filter(Boolean).join('\n\n');
}

// The words a post planned before TikTok and X lacks, written from its own Instagram caption (D-2026-12-09-catchup):
// a Reel's TikTok caption and X text, an image post's X text, a carousel's TikTok title and description. Words already
// there are kept.
export function widenedContent(kind: string, c: { title?: string; instagramCaption?: string; tiktokTitle?: string; tiktokCaption?: string; xText?: string }): {
    tiktokTitle?: string; tiktokCaption?: string; xText?: string;
} {
    const ig = c.instagramCaption ?? '';
    const forTiktok = ig.replace(/utm_source=instagram/g, 'utm_source=tiktok');
    const forX = fit(withoutLinks(ig), X_TEXT_MAX);
    if (kind === 'reel' || kind === 'catchup') return { tiktokCaption: c.tiktokCaption ?? fit(forTiktok, TIKTOK_CAPTION_MAX), xText: c.xText ?? forX };
    if (kind === 'image') return { xText: c.xText ?? forX };
    if (kind === 'carousel') {
        return {
            tiktokTitle: c.tiktokTitle ?? fit(c.title ?? '', TIKTOK_PHOTO_TITLE_MAX),
            tiktokCaption: c.tiktokCaption ?? fit(forTiktok, TIKTOK_DESCRIPTION_MAX),
        };
    }
    return {};
}
