# Spec 013: Shorts

**Date:** 29 September 2026
**Status:** Built; Claude's picks are whole ideas since 2 December 2026 (below)
**Related:** `docs/specs/005-podcast-production-pipeline.md` step 14 (Checkpoint E); `docs/specs/010-final-cut.md` (key quote times and words); `docs/specs/012-youtube-upload.md` (the YouTube sign-in)

## Goal

Vertical YouTube Shorts from each episode's key quotes, reviewed by a person before anything is
posted, without spending Descript credits:

1. The producer ticks the key quotes to make into shorts and trims them.
2. Claude writes a headline and title for each (or the producer does).
3. Our own job draws them.
4. The producer watches and approves each one (Checkpoint E).
5. The approved ones are scheduled on YouTube, one a day.

## Decisions (29 Sept 2026)

- **Shorts are picked from the key quotes**, not suggested. The first version had Claude pick five,
  which was too few to choose from; the approved key quotes (up to 40, usually about 20) are
  already a reviewed list of good moments, timed on the final cut. Claude only writes the
  headlines and titles. Decided after the first run on pt1.
- **Available once the final cut is done**, since that is what shorts are cut from. They can
  be made and scheduled before the episode is on YouTube; until it is, each short links to the
  podcast playlist.
- **Made in our pipeline, not Descript** or a clipping service. No credits and no
  subscription. Shorts are cut from the final cut, so the edit's audio fixes carry over.
- **Stacked layout.** The episode's 16:9 picture sits above large captions. Its sides are
  trimmed to **14:9** (the default) or **13:9**, chosen per episode, since Zoom recordings
  always leave room at the sides.
- **One a day, scheduled.** The approved shorts go up Private with a publish time, one a day in
  the order on the page. A new batch follows on from the last short already scheduled on any
  episode.
- **Instagram later**, from the same rendered files.
- **Brand:** Outfit Black (the site's heading font), white with gold for key words, the oval
  logo, the deep violet background and gold rules. This is the same look as the thumbnails
  (spec 011).

## The frame (1080x1920)

Top to bottom (`shortLayout` in `lib/shorts.ts`):

| y | What |
|---|---|
| 60–240 | The oval logo |
| around 350 | **Headline**, 2–6 words, `*marked*` words in gold (as on thumbnails) |
| 490 | The video, 1080 wide: 694 tall at 14:9, 748 at 13:9, between thin gold rules |
| under the video | The **speaker's name**, gold capitals |
| below that | **Captions**, a few words at a time, the word being spoken in gold |

YouTube's title and buttons cover the bottom quarter and a strip on the right, so everything
that matters sits above y = 1500. Audio is the final cut's (already at −14 LUFS), with a short
fade in and out.

## Flow

On the show notes page, under **Shorts** (`components/studio/shorts.tsx`), after the final cut is ready:

1. **Pick key quotes.** The section lists every key quote as it is timed on the final cut
   (`final.quotes`, step 11), with speaker, length and **▶** to preview it. Ticking one makes it
   a short covering the whole quote (at most three minutes), added at the end of the list;
   unticking removes it. A quote whose words are mostly missing where it should be in the final
   cut (`quoteMatch` under 0.7) is flagged: the edit probably cut it. The **AI imagery** flag is
   ticked when an AI b-roll still falls inside the quote (`showsBroll`).
2. **Edit.** Changes save as they go (`PATCH .../shorts`, with a version number, like the notes):
   - Click a word to move the nearer end of a short there. Quotes can run to two minutes; 20–60
     seconds holds viewers best, and the page marks anything longer.
   - **Write headlines and titles** (`POST .../shorts` with `{ mode: 'titles' }`, which starts
     **Podcast Shorts**, `.github/workflows/podcast_shorts.yml`, `agent/src/podcast/shorts.ts`):
     Claude (the show notes model and effort) reads the words of each short that is missing a
     headline or a title and writes them (`ShortTextsSchema`). It fills only empty fields, so
     clear one to have it rewritten.
   - Or type the headline (`*marked*` words in gold) and title yourself.
   - Tick or untick AI imagery.
   - Reorder shorts (this is the schedule order) or remove them.
   - **▶ Preview** plays that stretch of the final cut. The player shades what the crop leaves out.
3. **Make shorts** (`mode: 'render'`) makes every short that changed since it was last made:
   - The job makes the backdrop once with ffmpeg: gradient, logo and gold rules.
   - It writes an ASS subtitle file per short (`shortsRender.ts`) for the headline, the speaker
     and the captions.
   - ffmpeg reads only that stretch of the final cut from Storage, trims the sides, and lays it
     over the backdrop. It burns in the text with libass, using the Outfit fonts in
     `agent/assets/fonts` (SIL Open Font License).
   - The output is H.264 at 30 fps, AAC at 48 kHz, stored at `episodes/{id}/shorts/{short}-{time}.mp4`.
   - It takes about a minute a short, then sends an email.
   - A render records exactly what it was drawn from: the ends, headline, speaker, crop and
     final cut, and the drawing version (`RENDER_VERSION`). Any change to one of those means it
     needs drawing again; bumping the version redraws every short after a fix to the drawing.
4. **Checkpoint E.** Watch each drawn short and **Approve this short**. An approval belongs to that
   render: drawing it again clears it. Approving needs a title.
5. **Schedule on YouTube** (`mode: 'upload'`, with the first time and the producer's time zone):
   - Each short links to the episode on YouTube, or to the podcast playlist (repo variable
     `YOUTUBE_PLAYLIST_ID`) if the episode is not up yet.
   - The server gives each approved short a slot one day after the one before, in page order.
     The page suggests the day after the last short already scheduled on any episode, at the same
     time of day; otherwise 5 pm tomorrow.
   - The job uploads each one Private with that `publishAt` (`youtubeApi.ts`, resumable). The
     details:
     - title: the short's title
     - description: the spoken words, "Watch the full conversation" with the episode link (or "Full
       episodes" with the playlist), two of the episode's hashtags and `#shorts`
     - tags: the episode's
     - category: Education
     - not made for kids
     - `containsSyntheticMedia`: the AI imagery flag
   - A vertical video under three minutes is a Short on YouTube; nothing else is needed.
   - Each video ID is saved as soon as its upload finishes, so a failure later never leads to a
     second copy.
   - A short on YouTube can no longer be edited or removed on the page. Change or delete it in
     YouTube Studio.

## Limits and failure

- **Quota.** Uploads are the most expensive YouTube API call; the default daily quota fits about
  six. If it runs out, the remaining shorts keep their slots and the job says so. Press
  **Schedule on YouTube** again the next day. It gives the not-yet-uploaded shorts new slots from
  the time picked.
- **A slot that has already passed** is not uploaded. The short shows the error; schedule again.
- **Related video.** The API cannot set the link shown under a Short. The description carries the
  link; to add the one under the Short too, set **Related video** in YouTube Studio.
- **Scheduled publishing needs uploads that are not locked Private.** An API project that has
  not passed YouTube's audit may have every upload kept Private (spec 012). Ours is not locked,
  as pt1 showed. If that changes, the shorts stay Private at their times until the audit passes.
- **The final cut changes.** Every short needs drawing again; check each one's ends, since
  the key quotes are re-timed onto the new cut but a short's trim is not.

## Costs

- Claude's headlines and titles: a few cents an episode (`shorts_titles` in the episode's costs).
- Drawing runs on GitHub Actions and uploading uses the API quota, so neither costs money.
- No Descript credits.

## Later

- Instagram Reels from the same files (decided: later).
- A Shorts playlist, and pulling views back weekly (spec 005 step 15).
- **Claude picks the moments**: built (Part B of Jo Ann H's fork, 5 October 2026). Mode `pick`
  reads the whole final cut and suggests up to ten moments, best first, each with a score out of 10, a
  hook and a reason, following the producer's optional direction (`lib/shortPicks.ts`). Picks
  are snapped to whole words and must run 5 seconds to 3 minutes; the producer adds the ones
  they want. It reserves $0.40 against the daily spending limit.
- **Pick the cover frame with a slider** (asked for 29 Sept 2026). The still of each short is
  its first frame, which sometimes catches the speaker mid-blink. Wanted: a slider under each
  drawn short in the Studio to scrub through it and pick the frame to use as its cover.
  - Studio: a range input that seeks the rendered short's `<video>` (step 1/30 s) and saves
    `coverMs` on the short (an edit, not a render input, so it needs no redraw).
  - Job, upload mode: grab that frame from the render with ffmpeg (as `grabFrame` does for
    thumbnails, at 1080x1920) and send it with `thumbnails.set` after the upload.
  - Check first: whether YouTube accepts a custom thumbnail for a Short through the API. If
    it refuses, fall back to making the chosen frame the first frame the video shows (hold
    it for a fraction of a second at the start), which is what the Studio and many players
    show as the still. Until then, the cover can be chosen by hand in the YouTube app
    (edit the Short → Thumbnail).

## Whole ideas, not quotes (2 December 2026)

**Why.** The Shorts on the channel ran 7 to 31 seconds and often stopped before their point: "The Night He Dreamt an
Entire Other Lifetime" ends as he starts to tell the dream; "The Difference Between Compassion and Approval" never says
what the difference is. They were key quotes ticked as they are, and the key quotes are asked to "stand on [their] own
without context". Claude's picks were scored on "how well it would hold a stranger scrolling past", which favours a
quip, and guessed their own end times. A Short ended 0.3 s after its last word, under a 0.25 s fade that could clip it.
Tom: "We want to be able to get the full context in a short, not just the quotable part. We also want to leave some
space before and after the speaking so it isn't cut off. These shorts should be at least 45 seconds long", and "it can
go :45 to 2:55 minutes… if the story needs it".

**The trial.** `podcast_shorts.yml` with mode `compare` (`agent/src/podcast/compareShorts.ts`, by hand, read-only on the
episode) runs the Shorts as made before (key quotes; the old picks, with `legacyShortsSystemPrompt`) beside the whole
ideas on one episode, from the final cut or, before there is one, from the reviewed transcript and the recording. It
draws them without headlines, shuffled, onto a page in Storage (`episodes/{id}/shorts-compare/{time}/`) with a score
form and "Which was which", and emails the link. On "Is There Code Behind Reality?" the key quotes averaged 21 s (18 of
19 under 45 s); the whole ideas 107 s (51 s to 2:36), every one with its landing inside it. Tom accepted them.

**How a pick is made** (`agent/src/podcast/shortIdeas.ts`, rules in `lib/shortConcepts.ts`, tested):

1. Claude reads the final cut one sentence a line, with each line's time and speaker (the speakers come from the
   reviewed transcript moved onto the final cut, `speakersOnFinalCut`), and the key quotes as pointers. It picks up to
   12 ideas of 45 s to 2:55, each a way in, the idea unfolded and its landing, giving the time of the first line in and
   of the first line after (no guessed end times), the idea in a sentence, its landing line, its opening words and three
   scores: hook, stands alone, lands. The first sentence has to work cold: a question, a claim or the start of a story,
   never "And", "But", "So", "Well", "Yeah", a name not given, or a reply to something unheard.
2. The code snaps each to whole sentences, never back past a change of speaker (`snapConcept`); under 45 s or over
   2:55 is left out.
3. Claude reads each again cold, with 40 s before and 25 s after, and keeps, moves or drops it (`reviewListing`,
   `reviewInstructions`).
4. The code checks that the landing line is in the Short (`checkLanding`): takes it on to it, or drops it when that is
   over 2:55. Up to three leading link words or fillers are left out (`trimLeadIn`).
5. Room around the words, inside the pauses: about 0.6 s before the first and 1.2 s after the last, never into a word
   outside it (`breathingRoom`). Ranked by the mean of the three scores, then the lowest, none overlapping; ten kept.

Two requests with the notes model; about $0.60 an episode, $0.80 reserved against the daily limit (`shortsPick`).

**In the Studio.** The picks show the idea and where it lands. Ticking a key quote takes the whole idea Claude found
around it, if it did; otherwise the quote, marked when under 45 s. A short's length is marked under 45 s or over 2:55.

**Drawing.** For every short: the audio fades out only once the last word has ended (`fadesFor`, `renderShort`'s
`fades`), and the name under the video follows whoever is speaking (`speakerTurns`, `shortAss`'s `speakers`; a turn
under 1.5 s keeps the name before it).

**Not changed.** The key quotes themselves (they also feed the quote cards and social posts), headlines and titles,
upload and scheduling.

## Found by themselves, made with one button (3 December 2026)

**Why.** Tom: "the shorts first shows the quotes, not the shorts… Right now it's confusing and shorts need to be made
twice". The headline is burned into the video (`sameRender` compares it), and headlines were written after a short could
already be drawn, so writing them afterwards marked the short "Changed since it was made" and it was drawn again.

**The flow now** (`components/studio/shorts.tsx`):

1. **Shorts to make.** Once a final cut is ready, Claude finds them by itself: the last step of `podcast_edit_render.yml`
   and `podcast_final.yml` runs `agent/src/podcast/autoShorts.ts`, which starts `podcast_shorts.yml` in pick mode only
   when the notes are approved, the final cut is current, no shorts job runs, the picks were not already found on this
   final cut (`shorts.suggestedFor`, its `finishedAt`) and no short is chosen yet (`autoPickProblem`, `lib/shorts.ts`,
   tested); it reserves $0.85 against the daily limit first, and a refusal or failure never fails the final cut. It
   never replaces shorts already chosen. **Find shorts to make** (or **Find again**, with direction) does the same by
   hand.
2. **Each pick comes with a headline and a title**, drafted in the same run (`draftTexts`, the titles' own prompt, for
   every idea kept), shown on the pick and carried onto the short when it is added, swapped in or taken by ticking a
   key quote. They can be edited before anything is drawn.
3. **Key quotes** are folded away below the picks ("Or make one from a key quote").
4. **Crop**, then the shorts in their order, then **one button**: "Create N shorts and write headlines and titles"
   (mode `make`): Claude writes any headline or title still empty, then every short not made from what is on the page
   is drawn; those already made stay. It reads "Remake N changed shorts" once some are made, and costs only the texts
   it writes (`shortsTitles`). The modes `titles` and `render` stay for the job's own use and by hand.
5. **Checkpoint E** as before: watch, approve each, schedule. Approval stays the gate for the social posts
   (D-2026-11-23-swc-autopost).
