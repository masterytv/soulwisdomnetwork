import type { BrollStyle } from '../lib/broll';
import type { ShortSuggestion } from '../lib/shortPicks';
import type { ShortAspect, ShortEdit, ShortRenderInputs } from '../lib/shorts';
import type { ClipEdit, ClipRenderInputs } from '../lib/clips';
import type { ClipMoment, MomentInputs } from '../lib/clipThumbs';
import type { ClipSuggestion } from '../lib/clipPicks';
import type { ShowNotes } from '../lib/showNotes';
import type { RedraftScope } from '../lib/showNotes';
import type { ThumbKind } from '../lib/thumbnail';
import type { EpisodeEdit } from '../lib/edit';
import type { VoiceCleanup } from '../lib/voice';
import type { SpeakerTrack } from '../lib/speakerTracks';
import type { Extras } from '../lib/extras';
import type { Retake } from '../lib/retakes';

// Firestore `episodes/{driveFileId}` — written by agent/src/podcast/ingest.ts via the
// Admin SDK. See docs/specs/005-podcast-production-pipeline.md, steps 1-3.

export type EpisodeStatus =
    | 'ingesting'                // copying from Drive and making the proxy + audio files
    | 'transcribing'             // submitted to AssemblyAI, waiting for the result
    | 'awaiting_speaker_review'  // Checkpoint A: a person confirms the speaker names
    | 'speakers_confirmed'       // transcript accepted in the Podcast Studio
    | 'failed';

export type EpisodeStage = 'copy' | 'media' | 'transcribe' | 'finalize';

export interface EpisodeError {
    stage: EpisodeStage;
    message: string;
    permanent: boolean;   // permanent failures are not retried until someone asks
    attempts: number;     // failed runs so far; transient failures become permanent at 3
    at: unknown;            // Firestore Timestamp
}

export interface CostItem {
    item: string;         // e.g. 'transcription_raw'
    usd: number;
    at: unknown;            // Firestore Timestamp
    aiCredits?: number;     // descript_send: the Descript plan's AI credits and media time used
    mediaSeconds?: number;
}

export interface DetectedSpeaker {
    label: string;        // diarization label from AssemblyAI, e.g. 'A'
    suggestedName: string | null;
    firstMs: number;      // start of this voice's first line
    wordCount: number;
    talkSeconds: number;
    samples: { text: string; startMs: number }[];
}

// Fixes made in the Podcast Studio's speaker review. Keyed by diarization label; lines by
// `${utterance index}:${first word index}` (see lib/transcript.ts).
export interface TranscriptCorrections {
    speakers: Record<string, { name: string; clip: boolean }>;  // includes voices added by hand
    mergedInto: Record<string, string>;   // label -> the label it is the same person as
    splits: Record<string, number[]>;     // utterance index -> word indices that start a new line
    reassign: Record<string, string>;     // line id -> label
    dismissed: string[];                  // flagged line ids a person said are fine
    // Misheard words retyped (spec 019 item 2.3): by "utterance:word" of the first word heard, the
    // number of words heard replaced and the text typed (lib/wordFixes.ts).
    words?: Record<string, { count: number; text: string }>;
}

// Show notes (docs/specs/007-show-notes.md). `generated` is what Claude wrote and is kept
// unchanged; `draft` is what producers edit; approving freezes the draft as the record.
export interface EpisodeNotes {
    status: 'queued' | 'generating' | 'ready' | 'failed' | 'approved';
    generated?: ShowNotes;
    draft?: ShowNotes;
    approved?: ShowNotes;                 // the draft as it was approved; later steps read this
    version?: number;                     // bumped on every save, as with corrections
    model?: string;
    unverifiedQuotes?: string[];          // quotes Claude returned that are not in the transcript
    requestedAt?: unknown;                // asked for from the Studio
    startedAt?: unknown;                  // the drafting run began
    generatedAt?: unknown;
    error?: string | null;
    approvedBy?: { uid: string; name: string };
    approvedAt?: unknown;
    approvedVersion?: number;             // the draft version approved; later steps record which one they used
    // A producer's request to draft again with direction, replacing only one part.
    redraft?: { instruction: string; only: RedraftScope } | null;
    // Editor Light (spec 015): the transcript edit, behind NEXT_PUBLIC_EDITOR_LIGHT.
    edit?: EpisodeEdit & { updatedAt?: unknown; updatedBy?: string };
}

// An approval that a later one replaced, kept in `episodes/{id}/approvals/{approvedVersion}` so the
// Studio can show what changed since a step was made, and go back to it (docs/specs/007-show-notes.md).
export interface NotesApproval {
    notes: ShowNotes;
    version: number;
    by: { uid: string; name: string } | null;
    at: unknown;                          // when it was approved
    replacedAt: unknown;
}

// One generated b-roll still (spec 005 step 7; docs/specs/008-broll-images.md), with its
// provenance record. Keyed by the index of the approved idea it was made from.
export interface BrollImage {
    index: number;
    idea: string;                         // the approved idea it was made from
    style?: 'photo' | 'digital';          // brand style (lib/broll.ts); photo before styles existed
    startMs: number;
    durationSeconds: number;
    prompt: string;                       // exactly what was sent to the model
    model: string;
    quality: string;
    size: string;
    path: string;                         // Cloud Storage object path: PNG (AI), JPEG or MP4 (stock)
    usd: number;
    createdAt: unknown;                   // Firestore Timestamp
    // Stock b-roll (docs/specs/023-stock-broll.md); absent on AI images, which came first. A stock one keeps the
    // search words as its `prompt`, the site as its `model`, and its size; it costs nothing.
    source?: 'ai' | 'pexels' | 'pixabay';
    kind?: 'image' | 'video';             // absent: image
    seconds?: number | null;              // footage's length
    credit?: { name: string; url: string | null } | null;
    pageUrl?: string | null;              // the photo's or video's page on the site
    stockId?: string | null;              // "pexels-video-123", so "Find other stock" never picks it again
}

export interface EpisodeBroll {
    status: 'queued' | 'generating' | 'ready' | 'failed';
    mode?: 'stock' | 'ai';                // what the run does: find stock, or make AI images (absent: AI)
    only: number | null;                  // one image being regenerated, or null for the set
    requestedAt?: unknown;
    startedAt?: unknown;
    finishedAt?: unknown;
    error?: string | null;
    images?: Record<string, BrollImage>;
    rejected?: string[];                  // stock the producer removed ("pexels-video-123"), never picked again
}

// The edit package (spec 005 step 8, part 1; docs/specs/009-edit-package.md): everything for
// the Descript edit, in one Drive folder.
export interface EpisodePackage {
    status: 'queued' | 'building' | 'ready' | 'failed';
    requestedAt?: unknown;
    startedAt?: unknown;
    finishedAt?: unknown;
    error?: string | null;
    folderId?: string;
    folderUrl?: string;
    notesVersion?: number;                // the approved notes it was built from
    files?: string[];                     // names, in folder order
    clipPaths?: string[];                 // teaser clips in Cloud Storage, in order
    brollClipPaths?: (string | null)[];   // each b-roll image as a clip with a slow zoom or pan, by idea (null: no image)
    brollStillPaths?: (string | null)[];  // the same images cropped to 1920x1080, by idea
    introPath?: string | null;            // the show's intro in Cloud Storage
    bannerPath?: string | null;           // the generic "In this episode" banner (transparent PNG) in Cloud Storage
    episodePath?: string | null;          // the episode filled to 1920x1080, when the original is not 16:9
    sourceSize?: string;                  // the original's frame, e.g. "1920x1044"
    warnings?: string[];
}

// The Descript project (spec 005 step 8, part 2; docs/specs/009-edit-package.md), made through
// Descript's API from the edit package.
export interface EpisodeDescript {
    status: 'queued' | 'importing' | 'cleaning' | 'ready' | 'failed';
    requestedAt?: unknown;
    startedAt?: unknown;
    finishedAt?: unknown;
    error?: string | null;
    projectId?: string;
    projectUrl?: string;
    compositionId?: string;
    importJobId?: string;
    agentJobId?: string;
    agentResponse?: string;
    warnings?: string[];
    mediaSecondsUsed?: number;
    aiCreditsUsed?: number;
    notesVersion?: number;
}

// The final cut (spec 005 steps 10-11; docs/specs/010-final-cut.md): the edited episode
// published from Descript, loudness-normalized and kept in Storage and Drive, with the show
// notes' chapter and quote times moved onto it.
// The quality report on a finished episode (docs/specs/019-editor-light-v2.md, item 0.2;
// agent/src/podcast/renderQc.ts). Null numbers could not be measured. Warnings never fail the job.
export interface RenderQc {
    integratedLufs: number | null;
    truePeakDb: number | null;            // dBTP
    normalization: string | null;         // loudnorm's second pass: 'linear' when it worked as meant
    durationSeconds: number | null;
    expectedSeconds: number | null;       // teasers + intro + edited episode + outro, when known
    videoSeconds: number | null;
    audioSeconds: number | null;
    silences: { startSec: number; endSec: number }[];   // 3 s or longer, at most 20
    black: { startSec: number; endSec: number }[];      // at most 20
    warnings: string[];
}

export interface EpisodeFinal {
    status: 'queued' | 'publishing' | 'mastering' | 'retiming' | 'ready' | 'failed';
    // Editor Light (spec 015): who made it. Missing means Descript; 'editorLight' means the
    // Editor Light render, when the Studio settings choose it, with the edit version it used.
    source?: 'descript' | 'editorLight';
    editVersion?: number;
    requestedAt?: unknown;
    startedAt?: unknown;
    finishedAt?: unknown;
    error?: string | null;
    projectId?: string;                   // the Descript project it was published from
    shareUrl?: string;                    // Descript's share page for it
    videoPath?: string;                   // Cloud Storage
    driveFileId?: string;
    driveUrl?: string;
    folderUrl?: string;                   // "04 Final"
    durationSeconds?: number;
    loudness?: { beforeLufs: number; afterLufs: number; truePeak: number };
    qc?: RenderQc;                        // the quality report on the saved file
    wordsPath?: string;                   // the final cut's words and times, Cloud Storage
    credits?: string[];                   // credit lines the YouTube description must carry (an Editor Light render's sounds)
    library?: string[];                   // the show library entries it plays, for logging the Shorts made from it
    coverage?: number;                    // share of the original's words found in the final cut
    chapters?: { title: string; originalMs: number; startMs: number }[];
    quotes?: { text: string; speaker: string; originalMs: number; startMs: number; endMs: number }[];
    notesVersion?: number;                // the approved notes the times came from
    warnings?: string[];
}

// Editor Light render (spec 015): the edit saved in the Studio, rendered by GitHub Actions
// (agent/src/podcast/editRenderRun.ts) and kept apart from Descript's final cut, which the
// later steps still use.
export interface EpisodeEditRender {
    status: 'queued' | 'downloading' | 'rendering' | 'saving' | 'ready' | 'failed';
    requestedAt?: unknown;
    startedAt?: unknown;
    finishedAt?: unknown;
    error?: string | null;
    editVersion?: number;                 // the saved edit it was rendered from
    transcriptVersion?: number;           // the accepted transcript's corrections version its captions came from
    videoPath?: string;                   // Cloud Storage
    wordsPath?: string | null;            // the words on the rendered video's times
    captionsPath?: string | null;         // .srt
    chaptersPath?: string | null;         // chapters and quotes on the rendered video's times
    driveFileId?: string | null;          // null when no Drive folder is set up
    driveUrl?: string | null;
    folderUrl?: string | null;            // "04 Final"
    durationSeconds?: number;
    cuts?: number;
    timeSavedSeconds?: number;
    renderSeconds?: number;
    graphicsSeconds?: number;             // of the render, drawing the motion graphics' clips (spec 021 M5); cached clips cost nothing
    stage?: { label: string; done: number | null; total: number | null } | null;   // where a working render has got to (agent/src/podcast/renderStages.ts)
    warnings?: string[];
    qc?: RenderQc;                        // the quality report on the rendered file
    credits?: string[];                   // the show library's credit lines for the sounds it plays (spec 020 item E7)
    voice?: VoiceCleanup;                 // the voice clean-up it used (spec 019 item 3.2)
    tracks?: number;                      // the speaker tracks its voice was made from (spec 019 item 3.3); 0 or missing: the recording's sound
    // Files that open the edit's cuts in another editor (spec 019 item 4.1), in the render's folder: kind is
    // resolve, premiere, finalcut, captions (.srt on their timeline) or constantRate (the recording's copy they name).
    exports?: { kind: 'resolve' | 'premiere' | 'finalcut' | 'captions' | 'constantRate' | 'graphicClip'; name: string; path: string; driveUrl: string | null }[];
    auphonicHold?: string | null;         // its hold on Auphonic's free hours (lib/server/spending.ts), given back if it fails before sending
}

// The audio podcast feed (spec 019 item 5.1, lib/podcastFeed.ts): the final cut as an MP3 at −16 LUFS with its
// chapters and the show's artwork (agent/src/podcast/podcastAudio.ts), and whether it is in the feed.
export interface EpisodePodcast {
    status: 'queued' | 'making' | 'ready' | 'failed';
    requestedAt?: unknown;
    startedAt?: unknown;
    finishedAt?: unknown;
    error?: string | null;
    audioPath?: string;                   // Cloud Storage, episodes/{id}/podcast/episode.mp3
    bytes?: number;
    durationSeconds?: number;
    finalAt?: number;                     // the final cut it was made from (its finishedAt, ms)
    loudness?: { afterLufs: number; truePeak: number };
    published?: boolean;                  // in the feed
    publishedAt?: number;                 // when it first went in (ms): the feed's date for it
}

// Thumbnail options (spec 005 step 12; docs/specs/011-thumbnails.md). The job makes the raw
// material: short texts from Claude, frames from the final cut, an AI background. The Studio
// draws the three options from it and the producer picks one at Checkpoint D.
export interface ThumbnailFrame {
    path: string;                         // Cloud Storage, 1280x720 JPEG
    atMs: number;                         // in the final cut
    speaker: string;                      // the quote it was taken at
    text: string;
    cutoutPath?: string;                  // Cloud Storage, PNG: its people over transparency, cropped to them (rembg)
}

export interface EpisodeThumbnails {
    status: 'queued' | 'working' | 'ready' | 'failed';
    only?: 'image' | null;                // just a new AI image
    imageRequest?: { idea: string; style: BrollStyle } | null;   // an idea the producer wrote
    requestedAt?: unknown;
    startedAt?: unknown;
    finishedAt?: unknown;
    error?: string | null;
    hooks?: string[];                     // Claude's texts, best first
    frames?: ThumbnailFrame[];
    image?: {
        idea: string; style: BrollStyle; prompt: string; model: string; path: string; usd: number; createdAt: unknown;
    };
    finalAt?: number;                     // the final cut they were made from (its finishedAt)
    // The producer's choices, saved as they go.
    text?: string;
    frame?: number;
    choice?: ThumbKind | null;
}

// Checkpoint D: the thumbnail as approved, and who approved the episode for publishing.
export interface EpisodeApproval {
    thumbnailPath: string;                // Cloud Storage, JPEG as it will be uploaded
    kind: ThumbKind;
    text: string;
    approvedBy: { uid: string; name: string };
    approvedAt: unknown;
    notesVersion: number;                 // what was approved; later changes make it stale
    finalAt: number;
}

// The YouTube upload (spec 005 step 13; docs/specs/012-youtube-upload.md). Uploaded once; a
// second run updates the title, description, tags, thumbnail and captions of the same video.
export interface EpisodeYoutube {
    status: 'queued' | 'uploading' | 'processing' | 'ready' | 'failed';
    requestedAt?: unknown;
    startedAt?: unknown;
    finishedAt?: unknown;
    error?: string | null;
    videoId?: string;
    url?: string;
    privacyStatus?: string;               // as YouTube reports it after the upload
    uploadedAt?: unknown;
    finalAt?: number;                     // the final cut that was uploaded (its finishedAt)
    approvalAt?: number;                  // the approval it was uploaded or updated under
    captionId?: string | null;
    playlistId?: string | null;           // the podcast playlist it was added to
    warnings?: string[];
}

// One short (spec 005 step 14; docs/specs/013-shorts.md): the producer's edit, the render made
// from it, the approval of that render at Checkpoint E, and the scheduled YouTube upload.
export interface ShortItem extends ShortEdit {
    render?: ShortRenderInputs & { path: string; renderedAt: number; durationMs: number } | null;
    approved?: { by: { uid: string; name: string }; at: number; renderedAt: number } | null;
    publishAt?: number | null;            // the slot it was scheduled for, ms
    youtube?: { videoId: string; url: string; publishAt: number; uploadedAt: number } | null;
    error?: string | null;                // the last upload attempt for this one failed
}

export interface EpisodeShorts {
    status: 'queued' | 'working' | 'ready' | 'failed';
    job: 'pick' | 'titles' | 'render' | 'make' | 'upload' | 'suggest' | null;   // what was asked for last ('suggest': the first version; 'make': headlines and titles, then the shorts, in one run)
    requestedAt?: unknown;
    startedAt?: unknown;
    finishedAt?: unknown;
    error?: string | null;
    aspect: ShortAspect;
    items: ShortItem[];
    version: number;                      // bumped on every edit, as with corrections
    finalAt?: number;                     // unused since shorts come from the key quotes
    timeZone?: string;                    // the producer's, for the times in emails
    warnings?: string[];
    suggestions?: ShortSuggestion[];      // Claude's picks for Shorts, best first (lib/shortPicks.ts)
    direction?: string | null;            // the producer's direction for the last picks
    suggestedFor?: number;                // the final cut (its finishedAt, ms) the picks were found on: found again by
                                          // themselves once for each new final cut while no short is chosen (autoPickProblem)
}

// One clip (docs/specs/025-clips.md): the producer's edit, the video made from it, the moments found for its
// thumbnail and the thumbnail saved, and its approval at Checkpoint F (of that video). Stage 4 adds the YouTube
// upload. Clips saved before stages 2 and 3 lack their fields; lib/clips.ts withClipDefaults fills them in.
export type ClipItem = Omit<ClipEdit, 'thumbFeeling' | 'thumbSpeaker' | 'thumbMoment' | 'thumbBackground'> &
    Partial<Pick<ClipEdit, 'thumbFeeling' | 'thumbSpeaker' | 'thumbMoment' | 'thumbBackground'>> & {
    render?: ClipRenderInputs & { path: string; renderedAt: number; durationMs: number } | null;
    moments?: { inputs: MomentInputs; found: ClipMoment[]; speakers: string[]; madeAt: number } | null;
    thumbnail?: { path: string; savedAt: number } | null;
    approved?: { by: { uid: string; name: string }; at: number; renderedAt: number } | null;
    publishAt?: number | null;            // the slot it was scheduled for, ms
    youtube?: { videoId: string; url: string; publishAt: number; uploadedAt: number; playlistId: string | null; warnings: string[] } | null;
    error?: string | null;                // the last upload attempt for this one failed
};

export interface EpisodeClips {
    status: 'queued' | 'working' | 'ready' | 'failed';
    job: 'pick' | 'titles' | 'render' | 'moments' | 'make' | 'upload' | null;   // what was asked for last (podcast_clips.yml)
    timeZone?: string;                    // the producer's, for the times in emails
    requestedAt?: unknown;
    startedAt?: unknown;
    finishedAt?: unknown;
    error?: string | null;
    items: ClipItem[];
    version: number;                      // bumped on every edit, as with shorts
    suggestions?: ClipSuggestion[];       // Claude's suggested topics, best first (lib/clipPicks.ts)
    unverified?: number;                  // suggestions dropped: their opening words were not where Claude said
    direction?: string | null;            // the producer's direction for the last suggestions
    suggestedFor?: number;                // the final cut (its finishedAt, ms) the suggestions were found on: found
                                          // again by themselves only for a new final cut (agent/src/podcast/autoPicks.ts)
    warnings?: string[];
}

// Social posts and follow-up email Claude writes from the approved show notes.
export interface EpisodeExtras {
    status: 'queued' | 'working' | 'ready' | 'failed';
    requestedAt?: unknown;
    startedAt?: unknown;
    generatedAt?: unknown;
    error?: string | null;
    direction?: string;
    result?: Extras | null;
}

// Part I: the final cut's captions translated by Claude, one SRT per language, with the YouTube
// title and description in each language (empty when the notes were not approved).
export interface EpisodeTranslations {
    status: 'queued' | 'working' | 'ready' | 'failed';
    languages: string[];                  // the languages asked for
    requestedAt?: unknown;
    startedAt?: unknown;
    generatedAt?: unknown;
    error?: string | null;
    finalAt?: number;                     // the final cut they were made from (its finishedAt in ms)
    tracks?: Record<string, { path: string; title: string; description: string; missing: number }>;
}

// Part I: retakes Claude found in the accepted transcript, offered in the editor as suggested cuts.
// Since spec 019 item 1.3 also false starts, restarts, verbal tics, housekeeping and tangents ("Suggest
// a tighter edit"), each with its kind.
export interface EpisodeRetakes {
    status: 'queued' | 'working' | 'ready' | 'failed';
    requestedAt?: unknown;
    startedAt?: unknown;
    generatedAt?: unknown;
    error?: string | null;
    found?: Retake[];
    notFound?: number;                    // answers that were not word for word in the transcript
    protectedCount?: number;              // answers dropped because they touched a key quote or teaser clip
}

// Highlight moments Claude suggested (spec 021 item M4): the suggestions themselves go straight into
// the edit's layers as `suggested: true`; this record is the run's state and its counts for the editor.
export interface EpisodeHighlights {
    status: 'queued' | 'working' | 'ready' | 'failed';
    requestedAt?: unknown;
    startedAt?: unknown;
    generatedAt?: unknown;
    error?: string | null;
    suggested?: number;                   // highlights now marked suggested on the edit
    unverified?: number;                  // answers that were not word for word in the transcript
    dropped?: number;                     // moments the pacing rules refused (cuts, teasers, spacing, density)
    descriptorsFilled?: number;           // guest lower thirds given a descriptor line
    keyIdeas?: number;                    // keyIdea graphics added
}

export interface Episode {
    title: string;                        // from the file name, Zoom prefix stripped
    recordedAt: string | null;            // ISO date from a Zoom file name, if present
    status: EpisodeStatus;
    stage: EpisodeStage;                  // the stage in progress, or the last one reached
    drive: {
        fileId: string;
        fileName: string;
        mimeType: string;
        sizeBytes: number;
    };
    candidateSpeakers: string[];          // names offered to AssemblyAI (the hosts)
    // How the recording came in: missing or 'drive' is the Drive inbox; 'upload' was uploaded in
    // the Studio, already in Cloud Storage, and has no Drive file (drive.fileId is the episode ID); an episode
    // started over is 'upload' too, so ingest reads its recording from Storage (lib/episodeReset.ts).
    source?: 'drive' | 'upload';
    media?: {
        sourcePath?: string;              // Cloud Storage object paths
        proxyPath?: string;               // 720p H.264
        audioPath?: string;               // mono AAC
        durationSeconds?: number;
        silencesPath?: string;            // analysis/silences.json: the audio's silences (lib/edit.ts SilencesFile; spec 019 item 1.1)
        peaksPath?: string;               // analysis/peaks.bin: the Studio editor's waveform (lib/peaks.ts; spec 020 item E2)
        thumbsPath?: string;              // analysis/thumbs.json: its thumbnail sheets (lib/thumbs.ts; spec 020 item E2)
        speakerTracks?: SpeakerTrack[];   // one audio file per speaker, when Zoom made them (lib/speakerTracks.ts; spec 019 item 3.3)
    };
    transcription?: {
        provider: 'assemblyai';
        transcriptId: string;
        speechModels: string[];
        keyterms?: string[];              // names and terms sent to be spelled right (spec 019 item 2.4)
        transcriptPath?: string;          // full word-level JSON in Cloud Storage
        speakerIdStatus?: string | null;
        speakerMapping?: Record<string, string>;
        speakers?: DetectedSpeaker[];
        disfluencies?: boolean;           // "um" and "uh" written out as words (from 5 October 2026)
    };
    review?: {
        transcriptTextPath?: string;      // readable transcript in Cloud Storage
        docUrl?: string;                  // same transcript as a Google Doc next to the video
        notifiedAt?: unknown;             // "ready for review" email sent
        reviewedPath?: string;            // transcripts/reviewed.json, written on Accept
        acceptedBy?: { uid: string; name: string };
        acceptedAt?: unknown;
        acceptedVersion?: number;         // correctionsVersion that was accepted
    };
    notes?: EpisodeNotes;                 // show notes, spec 005 step 5 and Checkpoint B
    broll?: EpisodeBroll;                 // b-roll images, spec 005 step 7
    // B-roll skipped by the producer: editing and the edit package need not wait for images (lib/brollGate.ts).
    brollSkipped?: { by: string; at: number } | null;
    package?: EpisodePackage;             // edit package for Descript, spec 005 step 8
    descript?: EpisodeDescript;           // the Descript project made from it
    final?: EpisodeFinal;                 // the finished episode, spec 005 steps 10-11
    // Editor Light (spec 015): the edit as the edit route saves it (top level), and its render.
    edit?: EpisodeEdit & { updatedAt?: unknown; updatedBy?: string };
    editRender?: EpisodeEditRender;
    thumbnails?: EpisodeThumbnails;       // thumbnail options, spec 005 step 12
    approval?: EpisodeApproval;           // Checkpoint D
    youtube?: EpisodeYoutube;             // the upload, spec 005 step 13
    podcast?: EpisodePodcast;             // the audio podcast feed, spec 019 item 5.1
    shorts?: EpisodeShorts;               // shorts and Checkpoint E, spec 005 step 14
    clips?: EpisodeClips;                 // clips of 5 to 15 minutes beside the shorts, spec 025
    extras?: EpisodeExtras;                // social posts and follow-up email from the approved notes
    translations?: EpisodeTranslations;    // captions, title and description in other languages (Part I)
    retakes?: EpisodeRetakes;              // retakes Claude found, for the editor (Part I)
    highlights?: EpisodeHighlights;        // highlight moments Claude suggested (spec 021 item M4)
    corrections?: TranscriptCorrections;  // speaker review fixes, a layer over raw.json
    correctionsVersion?: number;          // bumped on every save; stops two people overwriting
    costs: { items: CostItem[]; totalUsd: number };
    // Marked Finished in the Studio: off the Accepted column and into Finished. Null when moved back.
    finished?: { by: { uid: string; name: string }; at: unknown } | null;
    error: EpisodeError | null;
    createdAt: unknown;
    updatedAt: unknown;
}
