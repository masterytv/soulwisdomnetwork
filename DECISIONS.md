# Decisions Tom made that change a standing rule

Each entry has an ID that the code, CLAUDE.md and the specs cite, the date and time it was made (Eastern Time), who
made it and in what words, and what it allows and doesn't. A rule that something waits for Tom changes only with an
entry here (as in `masterytv/short-maker`'s DECISIONS.md, whose entries cover Project Profound only).

## D-2026-11-23-swc-autopost: Soul Wisdom's Shorts go to Instagram and Facebook by themselves

- **When:** 2026-11-23, 2:54 pm ET (Monday), in a Claude Code session building Soul Wisdom's social publishing.
- **Who:** Tom.
- **His words:** asked "Do you agree that Soul Wisdom's posts (Reels, carousels, image posts on Instagram and Facebook)
  go out automatically through Upload-Post, with no button press each time?", he chose the answer "Yes, post
  automatically". In the same answers: Reels at 2 a day following YouTube, carousels and image posts at 1 a day each;
  each Reel 3 hours after its Short goes public on YouTube, feed posts at 7 pm ET; every Short approved at Checkpoint E.
- **Context:** step 6 of the low-cost marketing plan, brought to Soul Wisdom from Project Profound (the plan doc's "SWC
  publishing plan" tab). Project Profound's decisions (D-2026-11-19-crosspost, D-2026-11-23-feed-autopost) don't cover
  Soul Wisdom.
- **What it allows:** for every Short approved at Checkpoint E and scheduled on YouTube, the social job
  (`docs/specs/026-social-publishing.md`) hands its Reel, image post and story carousel to Upload-Post with their times
  set, to Soul Wisdom's own Instagram and Facebook (Upload-Post profile `soul_wisdom_collective`). Until each goes, the
  producers can read, edit, hold or cancel it on the Studio's Social page.
- **What it doesn't allow:** posting a Short that isn't scheduled or public on YouTube (a Short unscheduled there has
  its posts cancelled); posting a Short not approved at Checkpoint E, or whose approval is out of date; posting to any
  other account; posting to YouTube's community tab (the API isn't open; that stays a download for Tom to post by
  hand); an AI agent posting during a working session. Nothing posts until the code is built and merged to `main` by Tom.
- **Off switch:** repo variable `SOCIAL_AUTOPOST=off`: every post then waits for the Post button on the Social page.

## D-2026-12-07-tiktok-x: Soul Wisdom's Reels go to TikTok and X too, by themselves

- **When:** 2026-12-07 (Monday), about 4:30 pm ET, in a Claude Code session on soulwisdomnetwork and short-maker, after
  TikTok and X were connected in Upload-Post.
- **Who:** Tom.
- **His words:** "we want to add The Soul Wisdom and Project Profound shorts to tiktok. We've updated Upload-Post.com
  app." Then, asked whether TikTok posts should go out by themselves or wait for the Post button: "Go ahead, post
  automatically like Instagram and Facebook. I've also added X to Upload post so add that too".
- **The rule it changes:** D-2026-11-23-swc-autopost covers Soul Wisdom's own Instagram and Facebook only.
- **What it allows:** each Reel the social job plans (`REEL_PLATFORMS` in `lib/social/plan.ts`) also goes to Soul Wisdom's
  own TikTok and X through Upload-Post (the same profile), at the same time and on the same rules as the Instagram and
  Facebook Reel, with the speaker's credit, the music credits and the "made with AI" label. TikTok gets its own caption
  (the episode's link tagged `utm_source=tiktok`); X gets the words without links (Upload-Post strips them), as a thread
  when they run over 280 characters.
- **What it doesn't allow:** image posts and carousels on TikTok or X: they stay on Instagram and Facebook
  (`FEED_PLATFORMS`) until Tom says otherwise; any other account; an AI agent posting during a working session.
- **Off switch:** repo variable `SOCIAL_AUTOPOST=off`, the same switch as the other posts; or take `tiktok` or `x` out of
  `REEL_PLATFORMS`.

## D-2026-12-07-feed-tiktok-x: Soul Wisdom's carousels go to TikTok, its image posts to X

- **When:** 2026-12-07 (Monday), about 5 pm ET, in the same Claude Code session as D-2026-12-07-tiktok-x.
- **Who:** Tom.
- **His words:** asked which feed posts would work on X, and offered quote and data cards on X and carousels on TikTok:
  "Yes, do both: quote and data cards to X, carousels to TikTok". (Soul Wisdom's image post is its quote card; it has no
  data card.)
- **The rule it changes:** D-2026-12-07-tiktok-x kept the image posts and carousels on Instagram and Facebook.
- **What it allows:** each story carousel also goes to Soul Wisdom's own TikTok as a photo post (its title within 90
  characters, the caption as its description with the link tagged `utm_source=tiktok`, a track TikTok adds,
  `auto_add_music`), and each image post (the quote card) also goes to its own X (the words without links), by
  themselves, at the same times and on the same rules as the Instagram and Facebook posts: `FEED_PLATFORMS` in
  `lib/social/plan.ts`.
- **What it doesn't allow:** the carousel on X (four pictures a post, cut off in X's grid), the image post on TikTok; any
  other account; an AI agent posting during a working session.
- **Off switch:** repo variable `SOCIAL_AUTOPOST=off`, the same switch as the other posts; or take the platform out of
  `FEED_PLATFORMS`.

## D-2026-12-09-catchup: Soul Wisdom's queue and earlier Shorts go to TikTok and X

- **When:** 2026-12-09 (Wednesday), about 5:30 pm ET, in the same Claude Code session as D-2026-12-07-feed-tiktok-x.
- **Who:** Tom.
- **His words:** "see if we can schedule the shorts that were already made", then, asked which posts, chose "Queued +
  back catalogue": the posts planned but not yet out get TikTok and X, and the Shorts already out on Instagram and
  Facebook also go to TikTok and X, one a day.
- **The rule it changes:** D-2026-12-07-tiktok-x and D-2026-12-07-feed-tiktok-x applied only to posts planned after them.
- **What it allows:** (1) every Reel, image post and carousel planned before then and still more than two hours ahead
  goes to TikTok or X as its kind now does, its TikTok and X words written from its own Instagram caption; one already
  handed to Upload-Post is taken back and handed over again at its own time (`widenQueued`, `widenedPlatforms`,
  `widenedContent`); (2) each Reel that went out before TikTok and X were added goes to Soul Wisdom's own TikTok and X
  only, oldest first, one a day at 3 pm ET, while YouTube still shows the Short public (`planCatchup`, kind `catchup`,
  `CATCHUP_PLATFORMS`).
- **What it doesn't allow:** any Short again on Instagram or Facebook; more than one earlier Short a day; any other
  account; an AI agent posting during a working session.
- **Off switch:** repo variable `SOCIAL_AUTOPOST=off` (each then waits for Post), or Cancel on the Social page.

## D-2026-12-10-instagram-redo: Soul Wisdom's 16 missed Reels go to Instagram, two a day

- **When:** 2026-12-10 (Thursday), about 9:20 am ET, in the same Claude Code session as D-2026-12-09-catchup.
- **Who:** Tom.
- **His words:** "post the 16 missed Reels to Instagram too, but do them over 8 days (2/day)".
- **Why:** every Soul Wisdom Reel from Dec 1 to Dec 10 (16) posted on Facebook but failed on Instagram: Upload-Post
  fetched the cover at the post's time and its signed link had expired ("Could not fetch cover_url"; fixed by
  masterytv/soulwisdomnetwork#334).
- **The rule it changes:** D-2026-12-09-catchup did not allow any Short again on Instagram.
- **What it allows:** each Reel posted before 2026-12-10 12:00 UTC whose Instagram post failed (`missedInstagram`,
  `REDO_BEFORE`) goes to Soul Wisdom's Instagram only, with its own Instagram caption, oldest first, two a day at noon
  and 4 pm ET from the day after it is planned (`planRedo`, kind `redo`, `REDO_TIMES`, `redoTimes`), while YouTube still
  shows the Short public. Each Reel once.
- **What it doesn't allow:** any Reel again on Facebook, TikTok or X; any Reel whose Instagram post went up; any Reel
  posted after that time; more than two a day; any other account; an AI agent posting during a working session.
- **Off switch:** repo variable `SOCIAL_AUTOPOST=off` (each then waits for Post), or Cancel on the Social page.
- **Then, 22 rather than 16** (2026-12-10, about 11:10 am ET): the first run found 22 such Reels, six of them from late
  November (the first count looked back only 10 days), and set them two a day from Dec 11 to Dec 21. Asked whether to
  keep all 22 or only the 16, Tom: "keep all 22".
