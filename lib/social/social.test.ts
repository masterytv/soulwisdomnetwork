// Social publishing (docs/specs/026-social-publishing.md): the times, which Shorts qualify, YouTube's word on a Short,
// the captions and the Upload-Post forms.
// Run: npx tsx --test lib/social/social.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    actionsFor, autopostOn, canEdit, editableFields, platformsFor, easternDay, easternToUtc, facebookMediaType, feedPostAt, feedSlot, nextDay, postId,
    reelPostAt, REQUEUE_FREEZE_MS, requeueFeed, scheduleFor, socialStart, statusFromResults, tooLate, whyNot, youtubeVerdict,
} from './plan';
import { creditLine, fit, hashtags, INSTAGRAM_CAPTION_MAX, reelCaptions, tagged, TIKTOK_CAPTION_MAX, withoutLinks, X_POST_MAX, X_TEXT_MAX } from './captions';
import { fieldName, missingSettings, parseResults, patchBody, photoForm, reason, reelForm } from './uploadPost';
import { findLimitedWords, scrubDescription } from './limitedWords';
import { renderInputs, DEFAULT_ASPECT } from '../shorts';
import type { ShortItem } from '../../types/episode';

const H = 3_600_000;

test('easternToUtc: 7 pm ET is 00:00 UTC in winter and 23:00 UTC in summer', () => {
    assert.equal(new Date(easternToUtc('2026-11-24', '19:00')).toISOString(), '2026-11-25T00:00:00.000Z');
    assert.equal(new Date(easternToUtc('2026-07-01', '19:00')).toISOString(), '2026-07-01T23:00:00.000Z');
    // Either side of the November change (1 Nov 2026).
    assert.equal(new Date(easternToUtc('2026-10-31', '19:00')).toISOString(), '2026-10-31T23:00:00.000Z');
    assert.equal(new Date(easternToUtc('2026-11-01', '19:00')).toISOString(), '2026-11-02T00:00:00.000Z');
});

test('easternDay and nextDay', () => {
    assert.equal(easternDay(Date.parse('2026-11-25T03:00:00Z')), '2026-11-24');
    assert.equal(nextDay('2026-11-30'), '2026-12-01');
    assert.equal(nextDay('2026-12-31'), '2027-01-01');
});

test('reelPostAt: 3 hours after YouTube publishes', () => {
    const publish = Date.parse('2026-11-24T14:00:00Z');
    assert.equal(reelPostAt(publish), publish + 3 * H);
});

test('feedSlot: carousels at 7 pm ET, image posts at 7:30', () => {
    assert.equal(new Date(feedSlot('carousel', '2026-11-24')).toISOString(), '2026-11-25T00:00:00.000Z');
    assert.equal(new Date(feedSlot('image', '2026-11-24')).toISOString(), '2026-11-25T00:30:00.000Z');
});

test('feedPostAt: one a day per kind, after the last taken, never before the Reel or now', () => {
    const now = Date.parse('2026-11-24T12:00:00Z');                 // 7 am ET
    const reelAt = Date.parse('2026-11-24T17:00:00Z');              // noon ET
    // Nothing taken: today at 7 pm ET.
    assert.equal(new Date(feedPostAt('carousel', { lastTaken: null, reelAt, now })).toISOString(), '2026-11-25T00:00:00.000Z');
    // The kind took today: tomorrow.
    assert.equal(new Date(feedPostAt('carousel', { lastTaken: feedSlot('carousel', '2026-11-24'), reelAt, now })).toISOString(), '2026-11-26T00:00:00.000Z');
    // Taken days ahead: the day after that.
    assert.equal(new Date(feedPostAt('image', { lastTaken: feedSlot('image', '2026-12-03'), reelAt, now })).toISOString(), '2026-12-05T00:30:00.000Z');
    // A Reel at 9 pm ET: its feed posts wait for the next day.
    const lateReel = Date.parse('2026-11-25T02:00:00Z');
    assert.equal(new Date(feedPostAt('carousel', { lastTaken: null, reelAt: lateReel, now })).toISOString(), '2026-11-26T00:00:00.000Z');
    // Planned at 8 pm ET: today's 7 pm has gone.
    const evening = Date.parse('2026-11-25T01:00:00Z');
    assert.equal(new Date(feedPostAt('image', { lastTaken: null, reelAt, now: evening })).toISOString(), '2026-11-26T00:30:00.000Z');
});

test('scheduleFor and tooLate', () => {
    const now = 1_000_000_000;
    assert.equal(scheduleFor(now + 10 * 60_000, now), now + 10 * 60_000);
    assert.equal(scheduleFor(now + 60_000, now), null);
    assert.equal(tooLate(now - 5 * H, now), false);
    assert.equal(tooLate(now - 7 * H, now), true);
});

test('settings: autopost and the start', () => {
    assert.equal(autopostOn(undefined), true);
    assert.equal(autopostOn('off'), false);
    assert.equal(autopostOn(' No '), false);
    assert.equal(autopostOn('on'), true);
    assert.equal(socialStart('2026-12-01T00:00:00Z'), Date.parse('2026-12-01T00:00:00Z'));
    assert.equal(socialStart('nonsense'), Date.parse('2026-11-24T05:00:00Z'));
    assert.equal(postId('ep1', 's1', 'reel'), 'ep1_s1_reel');
});

function short(over: Partial<ShortItem> = {}): ShortItem {
    const base = {
        id: 's1', quoteIndex: 0, speaker: 'Jo Ann', startMs: 1000, endMs: 40_000, headline: 'Home', title: 'Coming home',
        synthetic: false,
    };
    const finalAt = 500;
    return {
        ...base,
        render: { ...renderInputs(base, DEFAULT_ASPECT, finalAt), path: 'r.mp4', renderedAt: 10, durationMs: 39_000 },
        approved: { by: { uid: 'u', name: 'Tom' }, at: 11, renderedAt: 10 },
        youtube: { videoId: 'v1', url: 'https://youtube.com/shorts/v1', publishAt: Date.parse('2026-12-01T14:00:00Z'), uploadedAt: 12 },
        ...over,
    };
}

test('whyNot: every Short approved at Checkpoint E and scheduled on YouTube, after the start', () => {
    const o = { finalAt: 500, start: Date.parse('2026-11-24T05:00:00Z') };
    assert.equal(whyNot(short(), o), null);
    assert.equal(whyNot(short({ approved: null }), o), 'Not approved at Checkpoint E');
    assert.equal(whyNot(short({ approved: { by: { uid: 'u', name: 'Tom' }, at: 11, renderedAt: 9 } }), o), 'Changed since it was approved');
    assert.equal(whyNot(short({ headline: 'Changed' }), o), 'Changed since it was approved');
    assert.equal(whyNot(short({ youtube: null }), o), 'Not on YouTube yet');
    assert.equal(whyNot(short({ youtube: { videoId: 'v', url: 'u', publishAt: Date.parse('2026-11-20T14:00:00Z'), uploadedAt: 1 } }), o),
        'Released on YouTube before social posting began');
});

test('youtubeVerdict: keep public and scheduled, move a moved one, cancel the rest', () => {
    const at = Date.parse('2026-12-01T14:00:00Z');
    assert.deepEqual(youtubeVerdict({ privacyStatus: 'public', publishAt: null }, at), { verdict: 'keep' });
    assert.deepEqual(youtubeVerdict({ privacyStatus: 'private', publishAt: at }, at), { verdict: 'keep' });
    assert.deepEqual(youtubeVerdict({ privacyStatus: 'private', publishAt: at + 86_400_000 }, at), { verdict: 'move', publishAt: at + 86_400_000 });
    assert.deepEqual(youtubeVerdict({ privacyStatus: 'private', publishAt: null }, at), { verdict: 'cancel', reason: 'Unscheduled on YouTube' });
    assert.deepEqual(youtubeVerdict({ privacyStatus: 'unlisted', publishAt: null }, at), { verdict: 'cancel', reason: 'Set to unlisted on YouTube' });
    assert.deepEqual(youtubeVerdict(undefined, at), { verdict: 'cancel', reason: 'Deleted from YouTube' });
});

test('statusFromResults and facebookMediaType', () => {
    const ok = { ok: true, url: 'u', postId: 'p', error: null }, bad = { ok: false, url: null, postId: null, error: 'x' };
    assert.equal(statusFromResults(['instagram', 'facebook'], { instagram: ok, facebook: ok }), 'posted');
    assert.equal(statusFromResults(['instagram', 'facebook'], { instagram: ok, facebook: bad }), 'partial');
    assert.equal(statusFromResults(['instagram', 'facebook'], {}), 'failed');
    assert.equal(facebookMediaType(60), 'REELS');
    assert.equal(facebookMediaType(120), 'VIDEO');
});

test('actionsFor and canEdit', () => {
    const now = 1_000_000_000;
    const ahead = { postAt: now + H, uploadPost: { jobId: 'j', requestId: 'r', scheduled: true, sentAt: now, sends: 1 } };
    assert.deepEqual(actionsFor({ ...ahead, status: 'sent' }, now), ['hold', 'cancel']);
    assert.deepEqual(actionsFor({ ...ahead, status: 'sent', postAt: now + 30_000 }, now), []);
    assert.deepEqual(actionsFor({ ...ahead, status: 'waiting', uploadPost: null }, now), ['post', 'hold', 'cancel']);
    assert.deepEqual(actionsFor({ ...ahead, status: 'held' }, now), ['post', 'cancel']);
    assert.deepEqual(actionsFor({ ...ahead, status: 'failed', postAt: now - 7 * H }, now), ['cancel']);
    assert.deepEqual(actionsFor({ ...ahead, status: 'posted' }, now), []);
    assert.equal(canEdit({ ...ahead, status: 'sent' }, now), true);
    assert.equal(canEdit({ ...ahead, status: 'posted' }, now), false);
});

test('captions: the title, the speaker credited, the episode linked and tagged, hashtags kept, limited words dropped', () => {
    const c = reelCaptions({
        title: 'Heaven felt like home', speaker: 'Jo Ann H', show: 'Soul Wisdom Collective',
        spoken: 'I was standing in a light. He had an overdose that night. It felt like home.',
        episode: { url: 'https://soulwisdomcollective.com/videos', linkText: 'Full episodes' }, shortId: 's1',
        hashtags: ['nde', '#afterlife', 'light', 'extra'], credits: ['Music: "Calm" by A (CC BY)'],
    });
    assert.ok(c.instagramCaption.startsWith('Heaven felt like home\n\n— Jo Ann H, on Soul Wisdom Collective'));
    assert.match(c.instagramCaption, /Full episodes: https:\/\/soulwisdomcollective\.com\/videos\?utm_source=instagram&utm_medium=reels&utm_campaign=s1/);
    assert.match(c.facebookDescription, /utm_source=facebook/);
    assert.ok(c.instagramCaption.endsWith('#nde #afterlife #light #soulwisdom'));
    assert.equal(findLimitedWords(c.instagramCaption).length, 0);
    assert.equal(findLimitedWords(c.facebookDescription).length, 0);
    assert.match(c.instagramCaption, /Music and sound/);
    assert.equal(c.facebookTitle, 'Heaven felt like home');

    const long = reelCaptions({
        title: 'T', speaker: 'S', show: 'Show', spoken: 'word '.repeat(2000), episode: { url: 'https://youtu.be/x', linkText: 'Watch the full conversation' },
        shortId: 's', hashtags: [], credits: [],
    });
    assert.ok(long.instagramCaption.length <= INSTAGRAM_CAPTION_MAX);
    assert.ok(long.instagramCaption.endsWith('#soulwisdom'));
    assert.match(long.instagramCaption, /Watch the full conversation: https:\/\/youtu\.be\/x\n/);
    assert.ok(long.tiktokCaption.length <= TIKTOK_CAPTION_MAX);
    assert.ok(long.xText.length <= X_TEXT_MAX);
});

test('captions for TikTok and X (D-2026-12-07-tiktok-x): TikTok its own link, X no links, the credits kept', () => {
    const c = reelCaptions({
        title: 'Heaven felt like home', speaker: 'Jo Ann H', show: 'Soul Wisdom Collective', spoken: 'It felt like home.',
        episode: { url: 'https://soulwisdomcollective.com/videos', linkText: 'Full episodes' }, shortId: 's1',
        hashtags: ['nde'], credits: ['Music: "Calm" by A (https://a.example/calm)'],
    });
    assert.match(c.tiktokCaption, /Full episodes: https:\/\/soulwisdomcollective\.com\/videos\?utm_source=tiktok&utm_medium=reels/);
    assert.ok(c.tiktokCaption.endsWith('#nde #soulwisdom'));
    assert.doesNotMatch(c.xText, /https?:|www\./);
    assert.doesNotMatch(c.xText, /Full episodes/);
    assert.ok(c.xText.startsWith('Heaven felt like home\n\n— Jo Ann H, on Soul Wisdom Collective'));
    assert.match(c.xText, /Music: "Calm" by A\n|Music: "Calm" by A$/m);
    assert.ok(c.xText.endsWith('#nde #soulwisdom'));
    const long = reelCaptions({ title: 'T'.repeat(400), speaker: 'S', show: 'Show', spoken: '', episode: { url: '', linkText: '' }, shortId: 's', hashtags: [], credits: [] });
    assert.ok(long.xText.split('\n\n')[0].length + '#soulwisdom'.length + 2 <= X_POST_MAX);
    assert.equal(withoutLinks('Photo by Ann (https://p.example/1)\nFull episodes: https://x.example\nEnd'), 'Photo by Ann\nEnd');
});

test('captions helpers', () => {
    assert.equal(tagged('https://youtube.com/watch?v=1', 'instagram', 'reels', 's'), 'https://youtube.com/watch?v=1');
    assert.equal(tagged('not a url', 'instagram', 'reels', 's'), 'not a url');
    assert.equal(hashtags([]), '#soulwisdom');
    assert.equal(creditLine('  ', 'Soul Wisdom'), 'Our guest, on Soul Wisdom');
    assert.equal(fit('one two three', 8), 'one two');
    assert.equal(scrubDescription('Fine line. He was abused. Next.'), 'Fine line. Next.');
});

const cfg = { profile: 'soul_wisdom_collective', facebookPageId: '123' };

test('reelForm: profile, platforms, captions, cover, AI labels, the time in UTC', () => {
    const at = Date.parse('2026-12-01T17:00:00Z');
    const f = reelForm({
        ...cfg, requestId: 'ep_s_reel', platforms: ['instagram', 'facebook'], videoUrl: 'https://v', coverUrl: 'https://c', seconds: 45,
        synthetic: true, title: 'T', instagramCaption: 'IG', facebookTitle: 'FT', facebookDescription: 'FD', at, facebookCover: new Blob(['x']),
    });
    assert.equal(f.get('user'), 'soul_wisdom_collective');
    assert.deepEqual(f.getAll('platform[]'), ['instagram', 'facebook']);
    assert.equal(f.get('media_type'), 'REELS');
    assert.equal(f.get('facebook_media_type'), 'REELS');
    assert.equal(f.get('cover_url'), 'https://c');
    assert.ok(f.get('facebook_thumbnail'));
    assert.equal(f.get('is_ai_generated'), 'true');
    assert.equal(f.get('scheduled_date'), '2026-12-01T17:00:00.000Z');
    assert.equal(f.get('timezone'), 'UTC');
    assert.equal(f.get('request_id'), 'ep_s_reel');
    assert.equal(f.get('async_upload'), null);

    const now = reelForm({ ...cfg, requestId: 'r', platforms: ['instagram'], videoUrl: 'v', coverUrl: 'https://c', seconds: 120, synthetic: false,
        title: 'T', instagramCaption: 'I', facebookTitle: 'F', facebookDescription: 'D', at: null });
    assert.equal(now.get('async_upload'), 'true');
    assert.equal(now.get('scheduled_date'), null);
    assert.equal(now.get('facebook_media_type'), 'VIDEO');
    assert.equal(now.get('thumbnail_url'), 'https://c');
    assert.equal(now.get('is_ai_generated'), null);
});

test('reelForm: TikTok and X each get their words, the cover and the AI label; older Reels fall back', () => {
    const f = reelForm({
        ...cfg, requestId: 'r', platforms: ['instagram', 'facebook', 'tiktok', 'x'], videoUrl: 'v', coverUrl: 'https://c', seconds: 45,
        synthetic: true, title: 'T', instagramCaption: 'IG', facebookTitle: 'FT', facebookDescription: 'FD', tiktokCaption: 'TT', xText: 'XX',
        at: null, facebookCover: new Blob(['x']),
    });
    assert.deepEqual(f.getAll('platform[]'), ['instagram', 'facebook', 'tiktok', 'x']);
    assert.equal(f.get('tiktok_title'), 'TT');
    assert.equal(f.get('x_title'), 'XX');
    assert.equal(f.get('tiktok_cover_image_url'), 'https://c');
    assert.equal(f.get('thumbnail_url'), 'https://c');   // X's preview picture
    assert.ok(f.get('facebook_thumbnail'));               // the Facebook Reel's cover, still as a file
    assert.equal(f.get('tiktok_is_ai_generated'), 'true');
    assert.equal(f.get('made_with_ai'), 'true');

    const old = reelForm({ ...cfg, requestId: 'r', platforms: ['tiktok', 'x'], videoUrl: 'v', coverUrl: null, seconds: 45, synthetic: false,
        title: 'T', instagramCaption: 'IG', facebookTitle: 'F', facebookDescription: 'D', at: null });
    assert.equal(old.get('tiktok_title'), 'IG');
    assert.equal(old.get('x_title'), 'T');
    assert.equal(old.get('made_with_ai'), null);

    const two = reelForm({ ...cfg, requestId: 'r', platforms: ['instagram', 'facebook'], videoUrl: 'v', coverUrl: 'https://c', seconds: 45, synthetic: true,
        title: 'T', instagramCaption: 'I', facebookTitle: 'F', facebookDescription: 'D', at: null });
    assert.equal(two.get('tiktok_title'), null);
    assert.equal(two.get('x_title'), null);
    assert.equal(two.get('thumbnail_url'), null);
});

test('photoForm: several photos make a carousel', () => {
    const f = photoForm({ ...cfg, requestId: 'r', platforms: ['instagram', 'facebook'], imageUrls: ['a', 'b'], title: 'T', instagramCaption: 'I', facebookCaption: 'F', at: null });
    assert.deepEqual(f.getAll('photos[]'), ['a', 'b']);
    assert.equal(f.get('facebook_title'), 'F');
});

test('patchBody, parseResults, settings, refusals', () => {
    assert.deepEqual(patchBody({ at: Date.parse('2026-12-01T17:00:00Z') }), { scheduled_date: '2026-12-01T17:00:00', timezone: 'UTC' });
    assert.deepEqual(patchBody({ fields: { instagram_title: 'x' } }), { fields: { instagram_title: 'x' } });
    assert.deepEqual(patchBody({ fields: {} }), {});
    assert.deepEqual(parseResults({ instagram: { success: true, url: 'https://ig/p' }, facebook: { success: false, error: 'nope' } }), {
        instagram: { ok: true, url: 'https://ig/p', postId: null, error: null },
        facebook: { ok: false, url: null, postId: null, error: 'nope' },
    });
    assert.deepEqual(Object.keys(parseResults([{ platform: 'instagram', success: true, post_id: '9' }])), ['instagram']);
    assert.deepEqual(missingSettings({ UPLOAD_POST_API_KEY: 'k', UPLOAD_POST_PROFILE: ' ' }), ['UPLOAD_POST_PROFILE', 'FACEBOOK_PAGE_ID']);
    assert.match(reason(401, {}), /UPLOAD_POST_API_KEY/);
    assert.equal(reason(400, { message: 'bad caption' }), 'Upload-Post refused it (400): bad caption');
});

test('requeueFeed: the queue in YouTube order, days already out kept, never sooner than two hours from now', () => {
    const now = Date.parse('2026-11-24T15:00:00Z');                       // 10 am ET
    const reel = (day: string) => Date.parse(`${day}T22:00:00Z`) - 3 * H;  // a Reel at 2 pm ET that day
    const items = [
        // Queued episode by episode: a 15 December Short got 3 January, a 2 January Short got 16 December.
        { id: 'late', postAt: feedSlot('carousel', '2026-12-16'), reelAt: reel('2027-01-02'), publishAt: reel('2027-01-02') - 3 * H, movable: true },
        { id: 'early', postAt: feedSlot('carousel', '2027-01-03'), reelAt: reel('2026-12-15'), publishAt: reel('2026-12-15') - 3 * H, movable: true },
        // Already posted on 24 November: its day stays taken.
        { id: 'done', postAt: feedSlot('carousel', '2026-11-24') - 20 * H, reelAt: reel('2026-11-23'), publishAt: reel('2026-11-23') - 3 * H, movable: false },
        { id: 'today', postAt: feedSlot('carousel', '2026-11-30'), reelAt: reel('2026-11-24'), publishAt: reel('2026-11-24') - 3 * H, movable: true },
    ];
    const out = requeueFeed('carousel', items, now);
    assert.equal(new Date(out.get('today')!).toISOString(), new Date(feedSlot('carousel', '2026-11-24')).toISOString());
    assert.equal(new Date(out.get('early')!).toISOString(), new Date(feedSlot('carousel', '2026-12-15')).toISOString());
    assert.equal(new Date(out.get('late')!).toISOString(), new Date(feedSlot('carousel', '2027-01-02')).toISOString());
    assert.equal(out.has('done'), false);
    // Two Shorts on one day: the second's carousel goes the next day.
    const two = requeueFeed('image', [
        { id: 'a', postAt: 0, reelAt: reel('2026-12-01'), publishAt: 1, movable: true },
        { id: 'b', postAt: 0, reelAt: reel('2026-12-01') + H, publishAt: 2, movable: true },
    ], now);
    assert.equal(new Date(two.get('b')!).toISOString(), new Date(feedSlot('image', '2026-12-02')).toISOString());
    // Never within two hours of now: at 6 pm ET, today's 7 pm slot is too close.
    const evening = Date.parse('2026-11-24T23:00:00Z');
    const soon = requeueFeed('carousel', [{ id: 'x', postAt: 0, reelAt: reel('2026-11-24'), publishAt: 1, movable: true }], evening);
    assert.ok(soon.get('x')! - evening >= REQUEUE_FREEZE_MS);
    assert.equal(new Date(soon.get('x')!).toISOString(), new Date(feedSlot('carousel', '2026-11-25')).toISOString());
});

test('photoForm: the carousel to TikTok, the image post to X (D-2026-12-07-feed-tiktok-x)', () => {
    assert.deepEqual(platformsFor('carousel'), ['instagram', 'facebook', 'tiktok']);
    assert.deepEqual(platformsFor('image'), ['instagram', 'facebook', 'x']);
    assert.deepEqual(editableFields('carousel').map(f => f.key), ['instagramCaption', 'facebookCaption', 'tiktokCaption']);
    assert.deepEqual(editableFields('image').map(f => f.key), ['instagramCaption', 'facebookCaption', 'xText']);
    const base = { profile: 'p', facebookPageId: '1', requestId: 'r', imageUrls: ['a', 'b'], title: 'T', instagramCaption: 'I', facebookCaption: 'F', aiPicture: true, at: null };
    const c = photoForm({ ...base, platforms: platformsFor('carousel'), tiktokTitle: 'TT', tiktokCaption: 'TD' });
    assert.equal(c.get('tiktok_title'), 'TT');
    assert.equal(c.get('tiktok_description'), 'TD');
    assert.equal(c.get('auto_add_music'), 'true');
    assert.equal(c.get('tiktok_is_ai_generated'), 'true');
    assert.equal(c.get('x_title'), null);
    const i = photoForm({ ...base, platforms: platformsFor('image'), xText: 'XX' });
    assert.equal(i.get('x_title'), 'XX');
    assert.equal(i.get('made_with_ai'), 'true');
    assert.equal(i.get('tiktok_title'), null);
    // Made before: the title and the Instagram caption stand in.
    const old = photoForm({ ...base, title: 'x'.repeat(120), platforms: ['tiktok', 'x'] });
    assert.ok((old.get('tiktok_title') as string).length <= 90);
    assert.equal(old.get('tiktok_description'), 'I');
    assert.equal(old.get('x_title'), 'x'.repeat(120));
    // An edit at Upload-Post: a TikTok photo post's caption is its description, a video's its title.
    assert.equal(fieldName('carousel', 'tiktokCaption'), 'tiktok_description');
    assert.equal(fieldName('reel', 'tiktokCaption'), 'tiktok_title');
    assert.equal(fieldName('image', 'xText'), 'x_title');
});

// D-2026-12-09-catchup: the queue widened to TikTok and X, and the earlier Shorts.
import { CATCHUP_PLATFORMS, catchupPostAt, isVideoKind, missedInstagram, needsNewCover, REDO_BEFORE, redoTimes, widenedPlatforms } from './plan';
import { widenedContent } from './captions';

test('a post planned before TikTok and X gets its kind’s platforms; nothing else changes', () => {
    assert.deepEqual(widenedPlatforms('reel', ['instagram', 'facebook']), ['instagram', 'facebook', 'tiktok', 'x']);
    assert.deepEqual(widenedPlatforms('image', ['instagram', 'facebook']), ['instagram', 'facebook', 'x']);
    assert.deepEqual(widenedPlatforms('carousel', ['instagram', 'facebook']), ['instagram', 'facebook', 'tiktok']);
    assert.equal(widenedPlatforms('image', ['instagram', 'facebook', 'x']), null);
    assert.equal(widenedPlatforms('catchup', ['tiktok', 'x']), null);
});

test('the words TikTok and X need are written from the Instagram caption, links out for X', () => {
    const ig = 'A title\n\n— Ann, on Soul Wisdom\n\nWatch the episode: https://youtu.be/x?utm_source=instagram\n\n#soulwisdom';
    const reel = widenedContent('reel', { title: 'A title', instagramCaption: ig });
    assert.match(reel.tiktokCaption!, /utm_source=tiktok/);
    assert.doesNotMatch(reel.xText!, /https?:/);
    assert.match(reel.xText!, /#soulwisdom/);
    assert.deepEqual(Object.keys(widenedContent('image', { instagramCaption: ig })), ['xText']);
    const car = widenedContent('carousel', { title: 'A title', instagramCaption: ig });
    assert.equal(car.tiktokTitle, 'A title');
    assert.match(car.tiktokCaption!, /utm_source=tiktok/);
    assert.equal(widenedContent('image', { instagramCaption: ig, xText: 'mine' }).xText, 'mine');
});

test('an earlier Short goes to TikTok and X only, at 3 pm ET today if far enough ahead, else tomorrow', () => {
    assert.deepEqual([...platformsFor('catchup')], [...CATCHUP_PLATFORMS]);
    assert.deepEqual([...CATCHUP_PLATFORMS], ['tiktok', 'x']);
    assert.equal(isVideoKind('catchup'), true);
    assert.equal(catchupPostAt(Date.parse('2026-12-09T17:00:00Z')), Date.parse('2026-12-09T20:00:00Z'));
    assert.equal(catchupPostAt(Date.parse('2026-12-09T19:45:00Z')), Date.parse('2026-12-10T20:00:00Z'));
    assert.deepEqual(editableFields('catchup').map(f => f.key), ['tiktokCaption', 'xText']);
    assert.equal(fieldName('catchup', 'tiktokCaption'), 'tiktok_title');
});

// 2026-12-10: every Reel failed on Instagram with "Could not fetch cover_url": the cover went as a signed link of one hour,
// fetched only at the post's time, days later. Upload-Post's reason is error_message.
test('Upload-Post error_message, and the Reels to hand over again with a lasting cover', () => {
    assert.equal(parseResults([{ platform: 'instagram', success: false, error_message: 'Invalid cover_url' }]).instagram.error, 'Invalid cover_url');
    const now = Date.parse('2026-12-10T15:00:00Z');
    const reel = {
        kind: 'reel' as const, status: 'sent' as const, postAt: now + 9 * 3_600_000,
        uploadPost: { jobId: 'j', requestId: 'r', scheduled: true, sentAt: now - 86_400_000, sends: 1 },
        content: { coverPath: 'episodes/e/social/c.jpg' } as never,
    };
    assert.equal(needsNewCover(reel, now), true);
    assert.equal(needsNewCover({ ...reel, kind: 'catchup' }, now), true);
    assert.equal(needsNewCover({ ...reel, uploadPost: { ...reel.uploadPost, coverLink: true } }, now), false);      // already lasting
    assert.equal(needsNewCover({ ...reel, postAt: now + REQUEUE_FREEZE_MS - 1 }, now), false);                      // too close to change
    assert.equal(needsNewCover({ ...reel, uploadPost: { ...reel.uploadPost, scheduled: false } }, now), false);     // posting now
    assert.equal(needsNewCover({ ...reel, kind: 'image' }, now), false);
    assert.equal(needsNewCover({ ...reel, status: 'posted' }, now), false);
    assert.equal(needsNewCover({ ...reel, content: { coverPath: null } as never }, now), false);
});

// D-2026-12-10-instagram-redo: the Reels that missed Instagram, to Instagram only, two a day at noon and 4 pm ET.
test('missed Reels go to Instagram only, two a day from tomorrow', () => {
    const reel = {
        kind: 'reel' as const, status: 'partial' as const, postAt: Date.parse('2026-12-05T00:00:00Z'),
        platforms: ['instagram', 'facebook'] as ('instagram' | 'facebook')[], content: { coverPath: 'c.jpg' } as never,
        results: { instagram: { ok: false, url: null, postId: null, error: 'Invalid cover_url' }, facebook: { ok: true, url: 'u', postId: '1', error: null } },
    };
    assert.equal(missedInstagram(reel), true);
    assert.equal(missedInstagram({ ...reel, results: { ...reel.results, instagram: { ok: true, url: 'u', postId: '2', error: null } } }), false);
    assert.equal(missedInstagram({ ...reel, postAt: REDO_BEFORE + 1 }), false);
    assert.equal(missedInstagram({ ...reel, status: 'posted' }), false);
    assert.equal(missedInstagram({ ...reel, kind: 'catchup' }), false);
    assert.deepEqual(platformsFor('redo'), ['instagram']);
    assert.equal(isVideoKind('redo'), true);
    assert.equal(widenedPlatforms('redo', ['instagram']), null);
    assert.deepEqual(editableFields('redo').map(f => f.key), ['instagramCaption']);
    const now = Date.parse('2026-12-10T14:30:00Z');      // 9:30 am ET, Thursday
    const times = redoTimes(now, 16);
    assert.equal(times.length, 16);
    assert.equal(new Date(times[0]).toISOString(), '2026-12-11T17:00:00.000Z');     // Fri noon ET
    assert.equal(new Date(times[1]).toISOString(), '2026-12-11T21:00:00.000Z');     // Fri 4 pm ET
    assert.equal(new Date(times[15]).toISOString(), '2026-12-18T21:00:00.000Z');    // 8 days: the next Friday, 4 pm ET
    assert.deepEqual(redoTimes(now, 2, [times[0]]).map(t => new Date(t).toISOString()), ['2026-12-11T21:00:00.000Z', '2026-12-12T17:00:00.000Z']);
});
