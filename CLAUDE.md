# Soul Wisdom Network

Next.js community site for the Soul Wisdom podcast, with the Podcast Studio: a production pipeline
(`docs/specs/005-podcast-production-pipeline.md`) whose jobs run in GitHub Actions. What is planned
next, and in what order: `docs/PLANNING.md`.

**Live:** https://soulwisdomcollective.com (from `main`) · **Staging:** https://staging.soulwisdomcollective.com
(from `staging`; the Podcast Studio is at /admin/podcast). Tom tests there before promoting to `main`. Two App Hosting
backends in the one project: `soulwisdomnetwork` (live, `main`) and `soulwisdomnetwork-staging` (`staging`, Environment
name "staging", so `apphosting.staging.yaml` adds `NEXT_PUBLIC_SITE_ENV=staging`: a STAGING bar and no search indexing).
Staging shares the live Firestore, Storage, Auth and secrets, so what is done there is real.

## Stack

Next.js 16 (App Router) · React 19 · Tailwind v4 · TypeScript · Firebase (Firestore, Auth,
App Hosting) · Node 24

```
app/          routes (dashboard = the community feed, videos, members, messages, profile, admin, login)
components/   auth/ feed/ studio/ videos/
lib/firebase/ config.ts (client init), messaging.ts
lib/server/   Admin SDK, Drive and GitHub helpers for API routes; requireRole() in staff.ts
app/api/      server routes; every one must call requireRole() (see Roles below)
context/      React context providers
agent/src/    podcast/ingest.ts — spec 005 steps 1-3, runs in GitHub Actions, NOT on App Hosting
              podcast/notes.ts — spec 005 step 5 (show notes with Claude), GitHub Actions only;
              the prompt and call are in podcast/notesDraft.ts, shared with podcast/compareNotes.ts
              (podcast_notes_compare.yml: side-by-side models/efforts, read-only, run by hand)
              podcast/cleanupCompare.ts — the voice clean-up bake-off (spec 019 item 3.1; podcast_cleanup_compare.yml,
              run by hand, read-only): one stretch as recorded, today's chain, DeepFilterNet, Studio sound (no, gentle and rich warmth), Auphonic and Descript, heard blind
              podcast/broll.ts — spec 005 step 7 (b-roll): stock footage and photos from Pexels and Pixabay first, picked by Claude
              (mode stock, lib/stockBroll.ts, docs/specs/023-stock-broll.md), AI images for the rest (mode ai, spec 008), GitHub Actions only
              podcast/package.ts — spec 005 step 8 part 1 (edit package for Descript), GitHub Actions only
              podcast/descript.ts — spec 005 step 8 part 2 (Descript project via its API), GitHub Actions only
              podcast/final.ts — spec 005 steps 10-11 (final cut from Descript, loudness, re-timed chapters), GitHub Actions only
              podcast/thumbnails.ts — spec 005 step 12 (thumbnail texts, frames and AI background), GitHub Actions only;
              the hosts are cut out of the frames by podcast/cutout.py (rembg, pinned in agent/requirements-cutout.txt,
              a venv the workflow makes) for the "Host over AI image" option;
              the Studio draws the options (components/studio/thumbnailCanvas.ts) and approves them (Checkpoint D)
              podcast/youtube.ts — spec 005 step 13 (YouTube upload via podcast/youtubeApi.ts), GitHub Actions only
              podcast/podcastAudio.ts — spec 019 item 5.1 (the audio podcast feed's MP3 at −16 LUFS with chapters and artwork;
              podcastAudioRun.ts, podcast_audio.yml), GitHub Actions only; the feed is lib/podcastFeed.ts and lib/server/podcast.ts
              podcast/shorts.ts — spec 005 step 14 (Shorts: Claude's picks as whole ideas of 45 s to 2:55 (podcast/shortIdeas.ts,
              lib/shortConcepts.ts, since 2 December 2026), titles, draw with ffmpeg + podcast/shortsRender.ts, schedule on YouTube),
              GitHub Actions only; fonts for the burned-in text in agent/assets/fonts; podcast/compareShorts.ts (mode compare, by hand)
              puts the Shorts made before beside the whole ideas on one episode, on a blind page to score
              podcast/graphics/ — motion graphics (docs/specs/021-motion-graphics.md): templates/ are plain HTML pages
              (in/hold/out motion and window.seek in templates/runtime.js) drawn by render.ts in headless Chromium
              (Playwright, pinned in package.json; the workflows install its Chromium) into ProRes 4444 clips with alpha,
              cached in Storage (episodes/<id>/graphics/) and overlaid by the render as video layers; the shared contract
              (templates, fields, colours, the graphic layer → video layer mapping) is lib/graphics.ts, the layer schema in
              lib/layers.ts, the editor's preview components/studio/graphics.tsx (a sandboxed iframe of the same HTML,
              served by /api/studio/graphics/[template] with fonts inlined; a title card, lower third, chapter, logo bug
              or key idea is dragged and resized there, saved as the layer's `box`, by which the render lays the same clip); Cinzel is in agent/assets/fonts (OFL);
              highlight moments (spec 021 Part B) reframe the episode's own picture: their movement, limits and rules
              are lib/reframe.ts (one easing table for the render's ffmpeg expressions in podcast/graphics/reframe.ts,
              the preview components/studio/highlightPreview.tsx, and the tests), each layout's template drawing three
              planes (words, matte, backdrop) told apart by GRAPHIC.mode; "Suggest highlights" in the editor starts
              podcast_notes.yml `mode: highlights` (agent/src/podcast/highlights.ts, a paid run): Claude picks the
              moments, every quote verified against the transcript and the pacing, spacing and density enforced in
              code (lib/highlights.ts), saved onto the edit as `suggested: true` highlight layers the editor can keep,
              edit or clear (/api/studio/episodes/[id]/highlights, lib/server/claudeEdits.ts); the Studio settings'
              Motion graphics section (lib/studioSettings.ts: motionGraphics, placeLogoBug (off), highlightDensity, suggestOnBuild,
              highlightLayouts) turns all of it on and off per show, the Usage page counts each render's drawing
              minutes, and the Resolve/Premiere/Final Cut hand-off exports graphic clips as files and highlights
              as markers (podcast/editExport.ts)
              podcast/editRender.ts — Editor Light render (docs/specs/015-editor-light.md): cuts from lib/edit.ts in their play order (lib/sequence.ts), transitions (lib/transitions.ts),
              its sound made once and its picture in windows encoded once and kept for a re-run (podcast/renderWindows.ts, spec 019 item 4.2),
              teasers, intro, outro, b-roll, voice cleanup (standard, Studio sound, DeepFilterNet or Auphonic: lib/voice.ts and podcast/voiceCleanup.ts,
              spec 019 item 3.2; Studio sound, item 3.4, is the free stand-in for Auphonic in podcast/studioSound.ts: DeepFilterNet,
              then each speaker's own EQ and level measured from the transcript's turns, the settings' warmth, de-esser, leveller, compressor, limiter), on-screen text, images and captions, then a quality report, and files that open its cuts in
              Resolve, Premiere or Final Cut (podcast/editExport.ts with the pinned auto-editor binary, item 4.1)
              (podcast/renderQc.ts, also run by final.ts; spec 019 item 0.2); podcast_edit_render.yml runs editRenderRun.ts, GitHub
              Actions only. The editor is components/studio/editor.tsx (full page, the Studio editor of spec 020:
              /admin/podcast/[episodeId]/studio-editor, laid out by components/studio/workspace.tsx, with
              components/studio/timeline.tsx; the old /edit address redirects there); its render sits beside Descript's final cut,
              or replaces it when the Studio settings say so. Pictures, video and text over the episode are layers (lib/layers.ts,
              spec 020 item E5), from the episode's media bin (lib/server/mediaBin.ts, /api/studio/episodes/[id]/media); title cards,
              lower thirds and the logo bug are layers in the Studio's colours (item E6: the Elements and Properties panels); music
              and effects are sounds on A2 and A3 (lib/audio.ts, item E7), ducked under the voice in the render, from the show
              library (lib/server/library.ts, /admin/podcast/library: each file's licence is checked by an admin before use; admins can
              also search and import tracks from Free To Use's public music API there, lib/freeToUse.ts and lib/server/freeToUse.ts,
              which fills in the licence record and credit but leaves the snapshot and the check to the admin), the bin,
              or the Studio's own wind sounds (public/studio/sounds, made by scripts/windSounds.py, no licence: lib/audio.ts STUDIO_SOUNDS);
              spec 022 stage 3a puts sounds on any clip of the whole video too (edit.programme.audio, anchored to a clip, mixed over
              the whole video by the render, played by components/studio/sounds.tsx ClipSoundsPreview), and the old teaserMusic and
              teaserWhoosh settings, no longer shown, are converted into such sounds for edits saved before it (lib/programme.ts
              oldTeaserSounds);
              the YouTube caption track shows on the timeline's CC lane and in the Captions panel before rendering (item E8: lib/captions.ts
              editCues, the same cues as the render's .srt), with Part I's burned-in option; copy and paste and J/K/L are in
              components/studio/editorKeys.tsx; a second video covers each cut in the preview (components/studio/cutBridge.tsx,
              spec 019 item 4.3); sections can play in another order, and an episode can have its own intro and outro, in the
              Parts panel (edit.order, components/studio/partsPanel.tsx, item E9) or by dragging them on the timeline's V1,
              which draws the sections in play order (item E11, lib/timeline.ts timelineAxis); an episode with no saved edit opens
              with one set up and saved (item E10, lib/programme.ts firstEdit: its fillers, stammers and long pauses cut,
              each one a cut that can be brought back, its teasers placed and the b-roll as layers), and the preview plays the
              teasers, intro, episode and outro in order, with their transitions (components/studio/programme.tsx, item E16); on the timeline they are clips on V1
              around the episode (item E14, lib/timeline.ts withProgramme): a teaser is trimmed between words and dragged to another
              place, its "In this episode" graphic sits on V3 (renamed or taken off: the teaser's `tag`), Delete takes a teaser, the
              intro or the outro (edit.intro or outro false) out, and a section or stretch becomes a teaser (+ Teaser, or copy and
              paste, lib/programme.ts addTeaser); the timeline shows only what plays,
              closed up, with a marker where each cut was, and a clip's end dragged out brings back what was cut there or in cuts more,
              everything after it moving along (item E13, lib/timeline.ts playedAxis and rippleTrim; Show cuts draws the whole
              recording, cuts and all); the render cuts exactly the edit's `teasers`, with the "In this episode" tag,
              and the show's intro is public/studio/show-intro.mp4, which the editor plays too; spec 022 (one timeline,
              built) makes V1 a list of clips, `edit.programme` (lib/programme.ts: recording clips, the intro, the
              episode once, the outro, each change's own transition or its kind's default, the label as a graphic on its
              clip), which the editor, the edit route and the render read; an old edit converts (programmeEdit) and every
              save writes the old fields from it (legacyFields) while code from before 022 still reads edits; the timeline
              edits the clips by id (stage 3b: Blade, trim, drag anywhere, Duplicate, Delete, labels, a ◆ at each change
              for its transition) and Build the opening in the Parts panel places the notes' teaser clips with dissolves,
              labels, Wind: breath and music (buildOpening; the music remembered as openingMusic, lib/audio.ts
              openingMusicDefault);
              podcast/programmeGolden.test.ts checks old edits still run exactly the render commands they ran
lib/studioSettings.ts  Studio settings (docs/specs/018-studio-settings.md): show, hosts, writing, branding, intro,
              transitions, final cut, motion graphics and highlights (spec 021), Drive on/off, the hosts' Zoom room (shown to staff only, with Copy). Every job reads them through withDefaults; the defaults are what the
              Studio always did. Recordings can also be uploaded in the Studio (lib/server/uploads.ts)
components/studio/readability.tsx  the Studio's readability (docs/specs/024-studio-readability.md): StudioFrame wraps every
              Studio page (app/admin/podcast/layout.tsx) in `.studio`, whose CSS in app/globals.css sets larger text and AA
              greys; Text size and High contrast in the Studio bar (the editor's own bar) are kept per browser (lib/readability.ts).
              Use the named Studio colours (bg-studio-card, border-studio-edge for a control, -line for a card, -hairline),
              not `bg-[#…]` or `border-white/10`, which high contrast cannot change; text-2xs, not `text-[10px]`
lib/recordingChecklist.ts  the recording checklist (/admin/podcast/recording): Zoom settings, equipment and habits for two
              hosts, ticked in each person's browser (components/studio/recordingChecklist.tsx)
scripts/      make_admin.ts
docs/specs/   numbered specs, 001-026 (026, social publishing: every Short approved at Checkpoint E also goes to Soul Wisdom's
              Instagram and Facebook through Upload-Post as a Reel, an image post and a story carousel, by itself under
              D-2026-11-23-swc-autopost in DECISIONS.md, and its Reel to TikTok and X too (D-2026-12-07-tiktok-x: `REEL_PLATFORMS`,
              TikTok its own caption, X its words without links, a thread over 280 characters), its carousel to TikTok as a
              photo post and its image post to X too (D-2026-12-07-feed-tiktok-x, `FEED_PLATFORMS`, `platformsFor`); since D-2026-12-09-catchup the posts already queued then go there too (`widenQueued`) and every Reel posted before then goes to TikTok and X, one a day at 3 pm ET (kind `catchup`); since D-2026-12-10-instagram-redo the 22 Reels of Nov 23–Dec 10 that missed Instagram (an expired cover link, fixed: the cover now goes as a lasting Firebase download link) go to Instagram, two a day at noon and 4 pm ET (kind `redo`); `social.yml` mode `report` prints every post of the last 7 days and ahead, read only (Tom's yes, and the log of any other rule he changes); stages 2 to 4: Reels, story
              carousels (agent/src/social/carousel.ts, lib/social/carousel.ts with the checks on Claude's slides, and the "YouTube post"
              download, /api/studio/social/[id]/youtube) and image posts (a quote card: agent/src/social/image.ts, lib/social/quote.ts with the checks on Claude's words, lib/social/cards.ts
              the layout drawn in headless Chromium by agent/src/social/cards.ts, agent/src/social/spending.ts the daily limit), built:
              lib/social/ (plan.ts the rules, captions.ts, uploadPost.ts the only file that knows Upload-Post's API), agent/src/social/run.ts
              (social.yml hourly, and after podcast_shorts.yml schedules Shorts), the Studio's Social page /admin/podcast/social
              (lib/server/social.ts, app/api/studio/social) and its month calendar /admin/podcast/social/calendar (stage 5:
              lib/social/calendar.ts, components/studio/socialCalendar.tsx), Firestore `social_posts` (Admin SDK only);
              025, clips of 5 to 15 minutes beside Shorts, all four stages built (since 3 December 2026 Claude's suggestions are found by themselves once a final cut is ready, agent/src/podcast/autoPicks.ts, and one button, mode make, writes the texts, cuts the clips and finds their thumbnail moments): lib/clips.ts, lib/clipPicks.ts, lib/clipThumbs.ts, lib/server/clips.ts, components/studio/clips.tsx in the Shorts stage with the "Soul Wisdom Clips" thumbnail (clipThumbnail.ts, clipThumb.tsx) and Checkpoint F, and podcast_clips.yml (agent/src/podcast/clips.ts: modes pick, Claude's suggested topics; titles, each clip's texts; render, the clips cut with ffmpeg in clipsRender.ts; moments, the main speaker's most expressive faces found by loudness and word cues, judged by Claude and cut out with rembg in clipMoments.ts; upload, the approved clips scheduled on YouTube every clipsEveryDays (a Studio setting) with captions, thumbnail and the Clips playlist, repo variable YOUTUBE_CLIPS_PLAYLIST_ID; lib/publishing.ts is shared with Shorts); 024, Studio readability; 023, stock b-roll first; 022, one timeline for the whole video, built in stages 2, 3a and 3b); docs/BACKLOG.md lists features agreed for later, docs/ENHANCEMENTS.md ideas not yet agreed;
              019 is Editor Light v2, 020 its full editing page (the Studio editor) and 021 the
              motion graphics and highlight moments, all built;
              docs/PLANNING.md is the entry point for that plan (decisions, order, overlaps)
docs/research/ dated research reports behind the specs
docs/MARKETING.md  the marketing plan for Soul Wisdom and Project Profound: status by step, accounts and links, the rules
              any marketing work follows, the decision log; a copy of the live Claude Doc it names, which is the one to edit
types/
```

```bash
npm run dev      # local, needs .env.local
npm run build    # next build
npm run lint     # eslint
npx tsc --noEmit # typecheck
npm test         # every lib/, agent/src/podcast/ and components/studio/ *.test.ts (needs ffmpeg; ~5 minutes)
```

Develop locally. An App Hosting build takes ~10 minutes, so never deploy to test a change.

## Firebase

Project **`soulwisdomnetwork`** · Blaze · Firestore `nam5` · App Hosting `us-central1`

**This uses Firebase App Hosting, not Firebase Hosting.** Two different products with
confusingly similar names. App Hosting runs the app on Cloud Run and builds from GitHub.
Never enable Firebase Hosting, and never tick "Also set up Firebase Hosting" anywhere.

Pushing to `main` (and to `staging`, for the staging backend) triggers a build and rollout automatically. There is no deploy workflow
in CI — App Hosting connects to the repo directly. Do not add one. The `checks` workflow
(`.github/workflows/checks.yml`) only checks pull requests into `staging` and `main`: typecheck,
lint, tests and a build with placeholder config. It deploys nothing and uses no secrets.
Every workflow installs ffmpeg through `.github/actions/ffmpeg` — a static build pinned by
sha256 in `pin.env`, never apt, whose mirror kept stalling runs. It downloads this repo's own copy, a
release named after the build that `ffmpeg_copy.yml` makes when the pin changes on `staging` or `main`, since
BtbN deletes its dated builds after a few weeks (only a pin not yet copied comes from BtbN) — and the render's text fonts ship in
`agent/assets/fonts`, so no job installs fonts either.

### Secrets

Runtime config lives in **Google Secret Manager**, mapped to env vars by `apphosting.yaml`.
The six `FIREBASE_*` secrets, plus `YOUTUBE_API_KEY` (the public Videos pages,
`docs/specs/017-videos.md`) and `GITHUB_ACTIONS_TOKEN`. To add or rotate one:

```bash
firebase apphosting:secrets:set SECRET_NAME --project soulwisdomnetwork
```

Answer **Production**, and **yes** to granting the backend access. Decline the offer to add
it to `apphosting.yaml` — the file already declares what the app needs.

Creating a secret in the Cloud Console instead creates it **without** the IAM binding, and
the build then fails with `fah/misconfigured-secret`. Fix with:

```bash
firebase apphosting:secrets:grantaccess SECRET_NAME \
  --project soulwisdomnetwork --backend soulwisdomnetwork
```

The podcast jobs' keys (such as `OPENAI_API_KEY` and `ANTHROPIC_API_KEY`) are **GitHub repo
secrets**, not Secret Manager, because the jobs run in Actions. They are deliberately absent
from `apphosting.yaml`.

The podcast ingest job (`podcast_ingest.yml`) uses its own service account
(`podcast-pipeline@`, roles: Cloud Datastore User + Storage Object Admin, Editor on the
`SWC Podcast Pipeline` Drive folder), not the Firebase admin key. One video file dropped
into `01 To Process` = one episode (`episodes/{driveFileId}`); so is a folder holding one video (Zoom's recording
folder), whose per-person audio files become the episode's speaker tracks (spec 019 item 3.3, lib/speakerTracks.ts;
the render makes the voice from them). It moves to `02 Processed`
when transcribed (a recording uploaded in the Studio instead is already in Storage, and needs no Drive). Each episode's card in the Studio has **Start over** (keeps the recording and its speaker tracks, clears everything
since, and transcribes it again from the copy in Storage) and **Delete** (its record, its Storage files and its transcript Doc;
the Drive original and YouTube stay), each behind an "Are you sure?" (`lib/episodeReset.ts`, `lib/server/episodeReset.ts`); both are refused while a job is working on the episode. Ingest also measures the audio's
silences for the editor's pause suggestions (`agent/src/podcast/silences.ts`, `analysis/silences.json`), and makes the Studio editor
timeline's waveform peaks and thumbnail sheets (`agent/src/podcast/timelineMedia.ts`, `analysis/peaks.bin`, `analysis/thumbs_N.jpg`;
spec 020 item E2); each run fills these in for older episodes (20 a run, thumbnails 5). It asks AssemblyAI to spell the show name, the hosts
and the Studio settings' names and terms right (`keyterms_prompt`, `transcriptionKeyterms`; spec 019 item 2.4). A "ready for speaker review" email with the readable transcript goes
to `ALERT_EMAIL`. Accepting the transcript in the Studio starts `podcast_notes.yml`
(`agent/src/podcast/notes.ts`), which drafts show notes with Claude for Checkpoint B
(`docs/specs/007-show-notes.md`); it needs the `ANTHROPIC_API_KEY` repo secret. The same workflow with
`mode: extras` writes the social posts and follow-up email from the approved notes; `mode: translations`
and `mode: retakes` serve the editor (spec 015). Once notes are approved, "Find stock
footage" on that page starts `podcast_broll.yml` (`agent/src/podcast/broll.ts`) in stock mode (`docs/specs/023-stock-broll.md`:
Pexels and Pixabay, picked by Claude; the `PEXELS_API_KEY`, `PIXABAY_API_KEY` and `ANTHROPIC_API_KEY` repo secrets), and
"Make AI images" runs it in AI mode for the ideas stock left (`docs/specs/008-broll-images.md`, `OPENAI_API_KEY`). Editing and "Build edit package" wait until every approved b-roll idea has its b-roll, or b-roll is skipped
(`lib/brollGate.ts`; an episode whose edit or package already exists is not held). "Build edit package" starts
`podcast_package.yml` (`agent/src/podcast/package.ts`, `docs/specs/009-edit-package.md`), which puts
the episode, teaser clips (with the "In this episode" tag burned in by `podcast/teaserBanner.ts`), b-roll and notes in `03 For Descript/<episode>`; "Send to Descript" then
starts `podcast_descript.yml` (`agent/src/podcast/descript.ts`), which makes the Descript project through
Descript's API with the `DESCRIPT_API_TOKEN` repo secret. By default (spec 020 item E15; the Studio settings' "The Studio editor
makes the final cut", saved as `finalCutBy`) step 3 is **Build edit package** (spec 020 item E15,
`components/studio/buildPackage.tsx`, `lib/server/buildEdit.ts`), with **Build for Studio editor** (sets up the edit, as the
editor does on first opening, and opens it) and **Build and export** (the same, rendered straight away: the final cut); the
Descript steps and the Final cut step are hidden. "Descript makes the final cut (to compare)" in the settings brings
them back: Descript is then the final edit (spec 005 step 9), and "Get the final cut from Descript" starts
`podcast_final.yml` (`agent/src/podcast/final.ts`, `docs/specs/010-final-cut.md`), which publishes the edit through the
same API, normalizes it to −14 LUFS, saves it to `04 Final` in Drive, and moves the chapter and quote times onto it. "Make thumbnail options" starts `podcast_thumbnails.yml` (`agent/src/podcast/thumbnails.ts`,
`docs/specs/011-thumbnails.md`), which needs `ANTHROPIC_API_KEY` and `OPENAI_API_KEY`; the producer picks one and
approves the episode there (Checkpoint D). "Upload to YouTube" then starts `podcast_youtube.yml` (`agent/src/podcast/youtube.ts`,
`docs/specs/012-youtube-upload.md`), which signs in as the channel owner with the `YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET` and
`YOUTUBE_REFRESH_TOKEN` repo secrets. Under Shorts Claude's picks are found by themselves once a final cut is ready (`agent/src/podcast/autoPicks.ts`, the last step of `podcast_edit_render.yml` and `podcast_final.yml`, never over shorts already chosen), each with a drafted headline and title; the producer adds them (or ticks a key quote, folded away), edits them, and one button (mode `make`) writes any missing texts and draws every short that changed, so a short is drawn once (Tom, 3 December 2026; spec 013); `podcast_shorts.yml` (`agent/src/podcast/shorts.ts`,
`docs/specs/013-shorts.md`) runs in one of four modes: pick (**a Short is one whole idea, not a quote** (Tom, 2 December
2026, after a blind comparison: the Shorts cut from key quotes ran 7 to 31 seconds and stopped before their point):
Claude picks ideas of 45 s to 2:55 that open on a line that works cold and end once the idea has landed, then reads each
again with what is around it; the code snaps them to whole sentences, takes each on to its landing or drops it, leaves out
a leading "And"/"So"/"Yeah", and gives about 0.6 s before the first word and 1.2 s after the last —
`lib/shortConcepts.ts`, `agent/src/podcast/shortIdeas.ts`; ticking a key quote takes the idea Claude found around it),
titles (Claude writes headlines and titles), render (ffmpeg, from the final cut; no Descript; every
short must be 5 seconds to 3 minutes, a floor the Studio's save also holds; the name under the video follows the speaker,
and the audio fades out only after the last word) and upload
(the shorts approved at Checkpoint E, scheduled one a day, with the same YouTube secrets). The transcript Google Doc beside the video only works in a shared drive:
service accounts have no My Drive storage and cannot create files there. Secrets: `PODCAST_SA_JSON`,
`ASSEMBLYAI_API_KEY`, `RESEND_API_KEY`, and `AUPHONIC_API_KEY` (the clean-up comparison, and renders with Auphonic as
the voice clean-up: free plan only, its 2 hours a month counted in `studio/spending`). Social publishing (spec 026): repo secret and Secret Manager `UPLOAD_POST_API_KEY`, repo variables
`UPLOAD_POST_PROFILE`, `FACEBOOK_PAGE_ID`, optionally `SOCIAL_START` and `SOCIAL_AUTOPOST=off`. Repo variables: `DRIVE_TO_PROCESS_FOLDER_ID`,
`DRIVE_PROCESSED_FOLDER_ID`, `ALERT_EMAIL`, `YOUTUBE_PLAYLIST_ID` (the podcast playlist) and `YOUTUBE_CLIPS_PLAYLIST_ID` (the Clips playlist, spec 025).

### Firestore

`firestore.rules`, `firestore.indexes.json` and `storage.rules` (deny all: the browser never
touches Storage) are the source of truth. Nothing deploys them automatically:

```bash
firebase deploy --only firestore:rules,firestore:indexes,storage --project soulwisdomnetwork
```

Collections: `users`, `posts` and `comments` (the community feed, `docs/specs/016-community-feed.md`;
each has a `votes` subcollection; server only), `community_limits` (hourly post and comment
limits, server only), `conversations`, `messages`, `episodes` (podcast pipeline, Admin SDK only; shape in `types/episode.ts`; earlier
show-notes approvals in its `approvals` subcollection, and the media bin's uploads in its `media` subcollection),
`social_posts` (one document per Instagram and Facebook post, `{episodeId}_{shortId}_{kind}`; spec 026, Admin SDK only),
`newsletter_subscribers` and `newsletter_limits` (the weekly email's list and sign-up limits, below; Admin SDK
only), `studio` (Podcast Studio documents: `settings` (spec 018), the backlog order, the spending ledger (with Auphonic's hours this month), and `media`, whose `items`
are the show library's music and effects with their licence records (spec 020 item E7); Admin SDK only), `usage_reports`
(what each episode cost and took, posted by the podcast jobs; the admin Usage page `/admin/usage`,
`docs/specs/014-usage.md`, Admin SDK only).

**The weekly email, "Soul Wisdom Video of the Week"** (Tom, 2026-11-19; marketing plan steps 3–4): Soul Wisdom's own
newsletter, on its own system (Project Profound's "NDE of the Week" lives in the profound-archive repo, with its own
list). The sign-up box (`components/NewsletterSignup.tsx`, home and Videos pages) posts to `/newsletter/subscribe`,
which records the address in `newsletter_subscribers` (one document per address, its ID a SHA-256 of it) and starts
`newsletter.yml` at most every two minutes. The job (`agent/src/newsletter/run.ts`; GitHub Actions, the only place
with `RESEND_API_KEY`, which needs full access) syncs with Resend's "Soul Wisdom Video of the Week" segment (new
sign-ups in, welcomes sent once, unsubscribes back) after a sign-up and daily, and schedules the week's email
(`lib/newsletterEmail.ts`: the most-watched video on the channel in 7 days and the newest episode) for Tuesday 9:00 am ET
on its first weekly run within 36 hours of it (`nextSend`; Tom, 2026-11-24, after GitHub started it hours late), and
emails `ALERT_EMAIL` the link to cancel it. Google Cloud Scheduler starts the weekly run on Monday evening (a job in this
project calling GitHub's workflow_dispatch); the workflow's own Monday and Tuesday schedule is the backup. Repo variable `NEWSLETTER_AUTOSEND=off` makes it a draft instead.
**Members** (Tom, 2026-12-09: "add all the members to the newsletter with a clear opt-out button"): a member's own
Subscribe / Unsubscribe button on the feed's sidebar and under Edit profile (`components/NewsletterMember.tsx`,
`/api/newsletter`, for their sign-in address), a ticked box when a new member chooses their name, and **Add all members**
in `/admin` (`addAllMembers`: confirmed addresses only, never anyone who unsubscribed; `source: 'member'`). Every welcome
has a one-click Unsubscribe button and a List-Unsubscribe header (`/newsletter/unsubscribe`, public, the token on the
subscriber's document is the proof); a member's welcome says they were added as a member. An unsubscribe made on the
site takes them out of the Soul Wisdom segment only, never Resend as a whole (its contacts are shared with Project
Profound's "NDE of the Week"). Sent from newsletter@soulwisdomcollective.com (verified in Resend). The public logs show counts, never addresses.

**Daily spending limit:** the Studio's paid runs (show notes and redrafts, b-roll images, final cut
transcript, thumbnails, shorts picks and titles, clips suggestions, titles and thumbnail moments, highlight suggestions, social posts, translations, retakes, transcribing an uploaded recording) can spend at most $20 in any 24 hours
(`lib/server/spending.ts`, `DAILY_LIMIT_USD`; $10 until Tom raised it on 2026-11-24), social posts at most $5 of it
(`agent/src/social/spending.ts`, repo variable `SOCIAL_DAILY_USD`). It counts the costs the jobs recorded and the
estimates reserved in `studio/spending` at each start, whichever is higher; a refused run shows
the reason in its step. Ingest has its own per-episode cap in the agent's config.

These rules are load-bearing and easy to break:

- **`posts` and `comments`** (and their `votes`) are closed to the browser. The feed reads and
  writes them only through `app/api/community` (`lib/server/community.ts`), which checks
  sign-in, email confirmation, bans, App Check and rate limits in one place. Opening them in
  the rules would bypass all of that.
- **`conversations`** are for exactly two people, with the ID `<uid>_<uid>` sorted
  (`lib/firebase/messaging.ts`); a conversation that does not exist yet must stay readable,
  or starting a new one fails.
- **`messages` read** checks conversation membership via a `get()` on the parent
  conversation, not a field on the message.
- **`users`** profiles are readable by every signed-in member, so they hold **no email**
  (rules refuse one). The admin console gets emails from Firebase Auth via
  `GET /api/admin/users` (`lib/server/members.ts`), which also strips the email field from
  profiles made before this. Members may change only `displayName`, `bio` and remove
  `photoURL`, so they cannot lift their own `banned` flag.
- **`messages` create** reads the sender's profile and refuses a banned member.

Never use Firestore "Test mode". It permits unrestricted reads and writes from anywhere.

Adding a query with `where` + `orderBy` on different fields needs a composite index in
`firestore.indexes.json`, or it throws at runtime.

### Roles

`users/{uid}.role` is `'user' | 'producer' | 'admin'`. Members cannot change their own role
(`firestore.rules`); admins change roles from `/admin`, which calls a server route. The
browser's role check only decides what to show. **Every API route must call
`requireRole()`** (`lib/server/staff.ts`), which verifies the ID token and reads the role
with the Admin SDK, and refuses banned members. The only routes without it are public by design and outside `/api`:
the audio podcast feed's, for podcast apps: `/podcast/feed.xml`, `/podcast/audio/{id}.mp3` and
`/podcast/art.jpg` (spec 019 item 5.1), which show only episodes put in the feed, and nothing while it is off; and
the weekly email's sign-up, `POST /newsletter/subscribe` (Tom, 2026-11-19; `lib/server/newsletter.ts`), which only
records an address and guards itself (a hidden field for bots, hourly limits per IP and per address, the same answer
whether or not the address was on the list). Producers get the Podcast Studio
(`/admin/podcast`); only admins manage members and ban them (`/api/admin/users/ban`, which also
disables their Firebase Auth account). Community routes use `requireMember()`
(`lib/server/community.ts`): `requireRole` with every role, plus a confirmed email and App Check.

Speaker review (`/admin/podcast/[episodeId]`) never edits `raw.json`: fixes are saved on the
episode as `corrections` (`types/episode.ts`), and `lib/transcript.ts` rebuilds the lines
from both. The page and the Accept route share that file, so what is accepted is what was
on screen. Misheard words retyped there or in the editor are corrections too (`corrections.words`,
`lib/wordFixes.ts`, spec 019 item 2.3); the editor's go through `/api/studio/episodes/[id]/words`, which
publishes the accepted transcript straight away and refuses while review changes wait for Accept.

Server routes run as the App Hosting service account
(`firebase-app-hosting-compute@`), not a key file. It has Cloud Datastore User, Storage
Object User (Accept writes `transcripts/reviewed.json`), Service Account Token Creator, and
Content manager on the pipeline shared drive. `GITHUB_ACTIONS_TOKEN` (Secret Manager) lets it start the ingest workflow.

### Auth

Google and Email/Password. Any new domain the app is served from must be added to
**Authentication → Settings → Authorized domains**, or sign-in fails there with
`auth/unauthorized-domain` while the rest of the site works normally.

**Bot protection:** the community needs a confirmed email (Google accounts always have one),
and limits posts and comments per hour. Firebase App Check with reCAPTCHA Enterprise turns on
when `NEXT_PUBLIC_RECAPTCHA_SITE_KEY` is set in `apphosting.yaml`. Register the key in App Check
first, or posting fails (`docs/specs/016-community-feed.md`).

The browser API key is not a secret — it ships in every client bundle. The **service
account JSON** is, and bypasses all security rules.

## Git

`main` is protected: no direct pushes, PRs required. Work flows
**feature branch → `staging` → `main`**.

The Studio starts every podcast job on `main` (`lib/server/github.ts`, `ref: 'main'`), even from
the staging site. So a changed or new job only runs once it is on `main`; until then staging
can test the pages but not the job.

Merging to `main` deploys to production. Keep PRs to one concern.

## Conventions

- Verify with `npx tsc --noEmit`, `npm run lint`, `npm test` and `npm run build` before
  pushing — a red build costs a ten-minute cycle. The `checks` workflow runs the same on every
  pull request; lint errors fail it, warnings don't.
- Specs live in `docs/specs/NNN-name.md` and are numbered sequentially.
- `.env.local` and `serviceAccountKey.json` are gitignored. Keep it that way.
- Tom is in Eastern Time: give him times in ET, not UTC (EDT, UTC−4, from the second Sunday of March to the
  first Sunday of November; EST, UTC−5, otherwise). GitHub, Firestore and the job logs show UTC, so convert.

## Known state

- `firebase-admin` is on v14, which removed the namespaced API (`admin.firestore()`,
  `admin.credential`). Import from `firebase-admin/app` and `firebase-admin/firestore`.
