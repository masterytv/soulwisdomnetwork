// Why: the Studio editor's timeline (spec 020 item E2), grown from the full-page editor's (#123).
// Tracks with headers: V2 the on-screen items, V1 the episode's pictures (thumbnails made at
// ingest) with the speakers under them, A1 its voice (the waveform, spec 019 item 2.1). Only the
// part in view is drawn, on one canvas, so a two-hour episode at 2 ms a pixel stays quick, and the
// thousands of cuts are drawn there rather than as elements. Zoom (buttons, slider, + and −, Ctrl
// or ⌘ with the wheel) and scroll; snapping to the playhead, word edges, cuts and splits (Alt turns
// it off). A cut's edges can be dragged, and a stretch of time selected on the waveform and cut
// (spec 019 item 2.2); a whole drag is one undo step. The playhead follows the video itself, so
// playing redraws only the playhead, not the editor and its transcript.
// Item E3: the Blade tool (B) splits where it is clicked; the sections between splits show as clips
// on V1, whose ends can be dragged to trim them (as the producer's own cuts); a click selects one.
// Item E4: each split has a ⧓ marker for its transition (click it to choose one), and the stretches a
// transition overlaps are shaded.
// Item E5: the layers (lib/layers.ts) on V3 (text) and V2 (pictures and video): click one to select it,
// drag it to move it, drag an end to trim it (snapping as cuts do; Alt turns it off), one undo step a
// drag; and a file dragged from the Media panel lands where it is dropped.
// Item E8: the CC lane under V1 shows the YouTube caption track (each caption where it is heard, amber when
// too fast to read); a click goes to the caption, and its header turns CC on the preview on and off.
// Item E11: the sections between splits are drawn in the order they play (lib/timeline.ts timelineAxis), and a section on
// V1 can be dragged to a new place (`split.onOrder`); every time here is the recording's, drawn through that axis.
// Item E10: the whole video's teasers, intro and outro (components/studio/programme.tsx); item E14 draws them as clips on
// V1 before and after the episode (lib/timeline.ts withProgramme). Spec 022 stage 3b: they are the edit's clips
// (lib/programme.ts), ordinary ones: a recording clip shows its pictures and voice and its "In this episode" label on
// V3; its ends trim it (between words), the Blade cuts it in two, and any clip but the episode can be dragged anywhere
// on V1; Duplicate (⌘D) copies one, Delete takes it out with what is on it; a marker at each change opens its
// transition; a section or stretch chosen in the episode becomes a new clip (+ Opening clip, or copy and paste). The
// playhead follows the second video through them.
// Item E13: the timeline shows only what plays, closed up in play order (lib/timeline.ts playedAxis), with a marker at
// each join where something is cut; an end of a kept stretch is dragged out to bring back what was cut there, or in to
// cut more (rippleTrim), and everything after it moves with it. Show cuts draws the whole recording, cuts and all, as before.

"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Captions, CaptionsOff, Eye, EyeOff, Lock, LockOpen, Volume2, VolumeX } from 'lucide-react';
import type { SpokenWord } from '@/lib/showNotes';
import { keepRanges, keptBounds, MIN_PART_MS, moveSection, sectionAt, sectionsOf, trimSection, type Cut, type KeptRange, type Section } from '@/lib/edit';
import { fitOnLane } from '@/lib/textLane';
import { LAYER_MIN_MS, layerKind, layerName, layerSpan, TRACK, type Anchor, type GraphicAnchor, type GraphicLayer, type Layer } from '@/lib/layers';
import { HIGHLIGHT_MAX_MS, HIGHLIGHT_MIN_MS } from '@/lib/reframe';
import { SOUND_TRACK, SOUND_TRACK_LABELS, startTrimMs, type Sound } from '@/lib/audio';
import { cueTooFast, type Cue } from '@/lib/captions';
import { playOrder, sourceTime, timelineTime, type Clip } from '@/lib/sequence';
import {
    duplicateClip, LABEL_TEXT, MAX_CLIPS, moveClip, removeClip, setLabel, splitClip, TEASER_SHORTEST_MS, trimClip, type ProgrammeEdit, type ProgrammeSound,
} from '@/lib/programme';
import { TRANSITION_LABELS } from '@/lib/transitions';
import type { ProgrammeControl, ShownPiece } from '@/components/studio/programme';
import { BIN_DRAG_TYPE } from '@/components/studio/mediaBin';
import { columnPeaks, peakLevels } from '@/lib/peaks';
import { thumbAt, type ThumbSheets } from '@/lib/thumbs';
import {
    clampScroll, clampToWords, clampZoom, cutAt, edgeAt, edgeLimits, fitPxPerMs, keptWords, MAX_PX_PER_MS, MIN_CUT_MS, moveCutEdge,
    preciseTime, rangeOf, removedRanges, roundToStep, SNAP_PX, snapMs, speakerBlocks, speakerColors, stepFor, tickLabel,
    ticksBetween, tickText, wordEdges, zoomAround, timelineAxis, dropPosition, type SpeakerBlock, type TimelineAxis,
    playedAxis, pieceEdgeAt, hiddenAt, rippleLimits, rippleTrim, joinMarks, type AxisPiece, type JoinMark,
    withProgramme, endView, extraAt, teaserEdgeAt, clipDrop, clipSoundView, soundPlace, DRAG_STEP_MS, type ProgrammeClip,
} from '@/lib/timeline';
import { secondary } from '@/components/studio/ui';
import { useVideoTime } from '@/components/studio/useVideoTime';

// What the timeline draws besides the edit: the waveform's peaks and the thumbnail sheets, made at
// ingest. Null: none yet (the next Podcast Ingest run makes them).
export interface TimelineMedia {
    peaks: Int8Array | null;
    thumbs: ThumbSheets | null;
}

// What is selected on the timeline: a stretch of time (Delete cuts it), a cut (by its times), a
// section between splits (Delete cuts it whole), or what is cut at a join of the closed-up timeline (item E13: the
// stretch of the recording hidden there).
export type TimelineSelection =
    | { kind: 'range'; startMs: number; endMs: number }
    | { kind: 'cut'; startMs: number; endMs: number }
    | { kind: 'section'; startMs: number; endMs: number }
    | { kind: 'join'; startMs: number; endMs: number }
    // Spec 022: a clip of the whole video other than the episode (by its id), or the "In this episode" label on one.
    | { kind: 'clip'; id: string }
    | { kind: 'label'; id: string };

// Item E14, spec 022: the whole video around the episode. Its clips (lib/programme.ts), the programme's pieces (where
// each plays, the intro's and outro's names and lengths, and each piece's number for `control`), and what changes them.
// `onMakeTeaser` adds a stretch of the recording as a clip where the preview is (the editor's addTeaser); `onParts`
// opens the Parts panel; `onClipJoin` the Transitions panel at the change into a clip.
export interface TimelineProgramme {
    clips: ProgrammeEdit;
    pieces: ShownPiece[];
    control: ProgrammeControl;
    onClips: (clips: ProgrammeEdit) => void;
    onMakeTeaser: (stretch: { startMs: number; endMs: number }) => void;
    onParts: () => void;
    onClipJoin?: (id: string) => void;
}

// Splits: set at the playhead (S) or with the Blade tool, they divide the episode into sections, as
// in Descript. A selected section can be cut or brought back whole; click a split's handle to
// remove it.
export interface SplitControls {
    splits: number[];
    onSplit: (ms: number) => void;
    onRemoveSplit: (ms: number) => void;
    onCutSection: (section: Section) => void;
    onRestoreSection: (section: Section) => void;
    // Item E11: the play order of the sections (edit.order), and a section dragged to a new place.
    order?: number[] | null;
    onOrder?: (order: number[] | null) => void;
}

// The lanes, top to bottom, in pixels. The voice lane takes the height that is left.
const RULER_H = 22;
const LANE_H = 20;
const V3_TOP = RULER_H, V2_TOP = V3_TOP + LANE_H;
// The highlight lane (spec 021 item M3): a thin lane of its own just above V1.
const HL_TOP = V2_TOP + LANE_H, HL_H = 10;
const V1_TOP = HL_TOP + HL_H, THUMB_H = 40, BAND_H = 4, V1_H = THUMB_H + BAND_H;
const CC_TOP = V1_TOP + V1_H + 2, CC_H = 16;
const A1_TOP = CC_TOP + CC_H + 2, MIN_A1_H = 24;
const HEADER_W = 112;
// How close to a cut's edge the pointer grabs it; a cut narrower than GRAB_PX on screen is grabbed
// only once selected, and one narrower than PICK_PX is not picked by a click (zoom in for those).
const EDGE_PX = 6, GRAB_PX = 8, PICK_PX = 3;
// Item E13: an end of a kept stretch is grabbed only when the stretch is this wide on screen (zoom in for shorter ones),
// and markers closer together than MARK_PX show only their notch.
const PIECE_GRAB_PX = 10, MARK_PX = 6;
// A press that moves less than this is a click.
const CLICK_PX = 3;

const SUGGESTED = '#f59e0b', YOURS = '#9ca3af', VOICE = '#7dd3fc', REMOVED = '#f87171', TEASER = '#e9b949';

// A diagonal hatch, anchored to the recording so it does not swim as the view scrolls. The tiles
// are made once per colour.
const hatchTiles = new Map<string, HTMLCanvasElement>();
function hatch(ctx: CanvasRenderingContext2D, color: string, offsetPx: number): CanvasPattern | null {
    let tile = hatchTiles.get(color);
    if (!tile) {
        tile = document.createElement('canvas');
        tile.width = tile.height = 8;
        const t = tile.getContext('2d');
        if (!t) return null;
        t.strokeStyle = color;
        t.lineWidth = 1.5;
        t.beginPath();
        t.moveTo(-2, 10); t.lineTo(10, -2);
        t.moveTo(6, 10); t.lineTo(10, 6);
        t.moveTo(-2, 2); t.lineTo(2, -2);
        t.stroke();
        hatchTiles.set(color, tile);
    }
    const p = ctx.createPattern(tile, 'repeat');
    p?.setTransform(new DOMMatrix().translate(-(offsetPx % 8), 0));
    return p;
}

// A section between splits, and what of it the cuts keep (null: cut whole).
interface Part { section: Section; kept: Section | null }

interface DrawInput {
    width: number; a1H: number; startMs: number; pxPerMs: number; totalMs: number;
    levels: Int8Array[] | null; thumbs: ThumbSheets | null; images: Map<string, HTMLImageElement>;
    cuts: Cut[]; removed: KeptRange[]; blocks: SpeakerBlock[]; colors: Record<string, string>; splits: number[]; parts: Part[];
    captions: CaptionMark[];
    // Item E13: where something is cut, on the closed-up timeline.
    marks: JoinMark[];
    // Item E14: the name shown on each of axis.extras (the teasers, intro and outro).
    clipNames: string[];
    // Item E11: where each moment of the recording is drawn; everything above is already in the timeline's time, the
    // pictures and the waveform are read through it.
    axis: TimelineAxis;
}

// A caption of the YouTube track (item E8), where it is heard in the recording; `fast`: too fast to read.
interface CaptionMark { fromMs: number; toMs: number; text: string; fast: boolean }

// Draws the ruler, the episode's pictures and speakers, the waveform, the cuts and the splits for
// the part in view.
function drawTimeline(ctx: CanvasRenderingContext2D, d: DrawInput) {
    const { width, a1H, startMs, pxPerMs, totalMs } = d;
    const endMs = startMs + width / pxPerMs;
    const x = (ms: number) => (ms - startMs) * pxPerMs;
    const height = A1_TOP + a1H;
    ctx.clearRect(0, 0, width, height);

    // Ruler: labelled ticks at least 80 px apart, smaller ones between.
    ctx.fillStyle = '#100825';
    ctx.fillRect(0, 0, width, RULER_H);
    const step = stepFor(pxPerMs);
    const minor = step / (String(step)[0] === '2' ? 4 : 5);
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (const t of ticksBetween(startMs, Math.min(endMs, totalMs), minor)) {
        const X = Math.round(x(t)) + 0.5;
        ctx.moveTo(X, t % step === 0 ? 3 : 15);
        ctx.lineTo(X, RULER_H);
    }
    ctx.stroke();
    ctx.fillStyle = '#9ca3af';
    ctx.font = '10px ui-sans-serif, system-ui, sans-serif';
    ctx.textBaseline = 'top';
    for (const t of ticksBetween(Math.max(0, startMs - step), Math.min(endMs, totalMs), step)) ctx.fillText(tickText(t, step), x(t) + 3, 4);

    // Lane backgrounds.
    ctx.fillStyle = '#0f0922';
    ctx.fillRect(0, V3_TOP, width, LANE_H * 2 + HL_H);
    ctx.fillStyle = 'rgba(255,255,255,0.05)';
    ctx.fillRect(0, V2_TOP, width, 1);
    ctx.fillRect(0, HL_TOP, width, 1);
    ctx.fillStyle = '#0b0619';
    ctx.fillRect(0, V1_TOP, width, V1_H);
    ctx.fillRect(0, A1_TOP, width, a1H);
    ctx.fillStyle = '#0f0922';
    ctx.fillRect(0, CC_TOP, width, CC_H);

    // CC: the caption track, a block per caption, with its words once there is room for them.
    ctx.font = '9px ui-sans-serif, system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    for (const c of d.captions) {
        if (c.toMs < startMs || c.fromMs > endMs) continue;
        const X = x(c.fromMs), w = Math.max(1, (c.toMs - c.fromMs) * pxPerMs - 1);
        ctx.fillStyle = c.fast ? 'rgba(245,158,11,0.75)' : 'rgba(226,232,240,0.55)';
        ctx.fillRect(X, CC_TOP + 2, w, CC_H - 4);
        if (w > 30) {
            ctx.save();
            ctx.beginPath();
            ctx.rect(X + 2, CC_TOP, w - 4, CC_H);
            ctx.clip();
            ctx.fillStyle = '#0b0619';
            ctx.fillText(c.text, X + 3, CC_TOP + CC_H / 2 + 0.5);
            ctx.restore();
        }
    }

    // V1: a thumbnail every tile's width, each the frame nearest the tile's middle. Tiles sit at fixed
    // places on the recording, so they stay put as the view scrolls.
    const end = x(totalMs);
    if (d.thumbs) {
        const tw = THUMB_H * 16 / 9;
        const t = d.thumbs;
        for (let k = Math.floor(startMs * pxPerMs / tw); k * tw / pxPerMs < Math.min(endMs, totalMs); k++) {
            // A teaser's pictures are its stretch of the recording's (item E14); the intro and outro have none here.
            const mid = (k + 0.5) * tw / pxPerMs;
            const ex = d.axis.extras.length ? extraAt(d.axis, mid) : null;
            if (ex && ex.kind !== 'teaser') continue;
            const at = thumbAt(t, ex ? ex.srcStart + (mid - ex.viewStart) : d.axis.toSrc(mid));
            const img = at && d.images.get(t.urls[at.sheet]);
            const X = k * tw - startMs * pxPerMs;
            const w = Math.min(tw, end - X);
            if (at && img?.complete && img.naturalWidth && w > 0) {
                ctx.drawImage(img, at.x, at.y, t.width * (w / tw), t.height, X, V1_TOP, w, THUMB_H);
            }
        }
    }
    // The speakers, in a band under the pictures.
    for (const b of d.blocks) {
        if (b.endMs < startMs || b.startMs > endMs) continue;
        ctx.fillStyle = d.colors[b.speaker] ?? '#888';
        ctx.fillRect(x(b.startMs), V1_TOP + THUMB_H, Math.max(1, (b.endMs - b.startMs) * pxPerMs), BAND_H);
    }

    // A1: the waveform, a column per pixel; what the edit takes out (as heard) in red.
    const mid = A1_TOP + a1H / 2, half = a1H / 2 - 3;
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    ctx.fillRect(0, Math.round(mid), Math.min(width, end), 1);
    if (d.levels) {
        const cols = Math.ceil(Math.min(width, end));
        let peaks: Int8Array;
        if (!d.axis.moved) peaks = columnPeaks(d.levels, startMs, 1 / pxPerMs, cols);
        else {
            // Each section's columns from its own stretch of the recording, and each teaser's from its own (item E14).
            peaks = new Int8Array(cols * 2);
            const teasers = d.axis.extras.filter(c => c.kind === 'teaser').map(c => ({ viewStart: c.viewStart, srcStart: c.srcStart, srcEnd: c.srcStart + c.lengthMs }));
            for (const p of [...d.axis.pieces, ...teasers]) {
                const a = p.viewStart, b = p.viewStart + (p.srcEnd - p.srcStart);
                const c0 = Math.max(0, Math.floor((a - startMs) * pxPerMs)), c1 = Math.min(cols, Math.ceil((b - startMs) * pxPerMs));
                if (c1 <= c0) continue;
                peaks.set(columnPeaks(d.levels, p.srcStart + (startMs + c0 / pxPerMs - a), 1 / pxPerMs, c1 - c0), c0 * 2);
            }
        }
        const kept = new Path2D(), cut = new Path2D();
        let k = 0;
        for (let c = 0; c < cols; c++) {
            const lo = peaks[2 * c], hi = peaks[2 * c + 1];
            if (lo === 0 && hi === 0) continue;
            const t = startMs + (c + 0.5) / pxPerMs;
            while (k < d.removed.length && d.removed[k].endMs <= t) k++;
            const inCut = k < d.removed.length && d.removed[k].startMs <= t;
            const y0 = mid - hi / 127 * half, y1 = mid - lo / 127 * half;
            (inCut ? cut : kept).rect(c, y0, 1, Math.max(1, y1 - y0));
        }
        ctx.fillStyle = VOICE;
        ctx.fill(kept);
        ctx.fillStyle = REMOVED;
        ctx.globalAlpha = 0.75;
        ctx.fill(cut);
        ctx.globalAlpha = 1;
    }

    // Cuts, over both lanes: a veil, and a hatch once they are wide enough to see one. Amber for
    // suggestions, grey for the producer's own, red on the voice.
    const offset = startMs * pxPerMs;
    const patterns = { [SUGGESTED]: hatch(ctx, 'rgba(245,158,11,0.75)', offset), [YOURS]: hatch(ctx, 'rgba(209,213,219,0.6)', offset) };
    const red = hatch(ctx, 'rgba(248,113,113,0.55)', offset);
    for (const c of d.cuts) {
        if (c.endMs < startMs || c.startMs > endMs) continue;
        const X = x(c.startMs), w = Math.max(0.5, (c.endMs - c.startMs) * pxPerMs);
        const color = c.reason === 'manual' ? YOURS : SUGGESTED;
        ctx.fillStyle = 'rgba(8,4,20,0.62)';
        ctx.fillRect(X, V1_TOP, w, THUMB_H);
        ctx.fillStyle = 'rgba(8,4,20,0.3)';
        ctx.fillRect(X, A1_TOP, w, a1H);
        if (w >= 4) {
            const p = patterns[color];
            if (p) { ctx.fillStyle = p; ctx.fillRect(X, V1_TOP, w, THUMB_H); }
            if (red) { ctx.fillStyle = red; ctx.fillRect(X, A1_TOP, w, a1H); }
            ctx.fillStyle = color;
            ctx.fillRect(X, V1_TOP, 1, THUMB_H);
            ctx.fillRect(X + w - 1, V1_TOP, 1, THUMB_H);
        } else {
            ctx.fillStyle = color;
            ctx.globalAlpha = 0.8;
            ctx.fillRect(X, V1_TOP, w, 3);
            ctx.globalAlpha = 1;
        }
    }

    // Item E14: the teasers (an amber band under their pictures), the intro and the outro (violet, files of their own),
    // each with its name, and a gap between clips.
    ctx.font = '10px ui-sans-serif, system-ui, sans-serif';
    ctx.textBaseline = 'top';
    d.axis.extras.forEach((c, i) => {
        if (c.viewStart > endMs || c.viewStart + c.lengthMs < startMs) return;
        const X = x(c.viewStart), w = c.lengthMs * pxPerMs;
        if (c.kind === 'teaser') {
            ctx.fillStyle = TEASER;
            ctx.fillRect(X, V1_TOP + THUMB_H, w, BAND_H);
            ctx.fillRect(X, V1_TOP, w, 2);
        } else {
            ctx.fillStyle = 'rgba(124,58,237,0.7)';
            ctx.fillRect(X, V1_TOP, w, V1_H);
            ctx.fillStyle = 'rgba(124,58,237,0.18)';
            ctx.fillRect(X, A1_TOP, w, a1H);
        }
        ctx.fillStyle = '#0b0619';
        ctx.fillRect(X - 1, V1_TOP, 2, V1_H);
        const name = d.clipNames[i] ?? '';
        if (w > 28 && name) {
            ctx.save();
            ctx.beginPath();
            ctx.rect(X + 2, V1_TOP, w - 4, V1_H);
            ctx.clip();
            const tw = Math.min(w - 6, ctx.measureText(name).width + 6);
            ctx.fillStyle = 'rgba(8,4,20,0.75)';
            ctx.fillRect(X + 3, V1_TOP + 4, tw, 13);
            ctx.fillStyle = c.kind === 'teaser' ? '#fde68a' : '#ede9fe';
            ctx.fillText(name, X + 6, V1_TOP + 6);
            ctx.restore();
        }
    });
    // Where the episode starts and ends among them.
    if (d.axis.extras.length) {
        const after = d.axis.extras.find(c => c.viewStart >= d.axis.leadMs);
        const epEnd = after ? after.viewStart + (after.joinMs ?? 0) : d.axis.lengthMs;
        ctx.fillStyle = '#0b0619';
        for (const at of [d.axis.leadMs, epEnd]) if (at > 0 && at < d.axis.lengthMs) ctx.fillRect(x(at) - 1, V1_TOP, 2, V1_H);
    }

    // Sections as clips on V1: a gap at each split, and a bracket at each end of what is kept of
    // them, where they can be trimmed.
    ctx.fillStyle = '#0b0619';
    for (const sp of d.splits) if (sp >= startMs && sp <= endMs) ctx.fillRect(x(sp) - 1.5, V1_TOP, 3, V1_H);
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    for (const p of d.parts) {
        if (!p.kept || p.kept.endMs < startMs || p.kept.startMs > endMs) continue;
        const a = x(p.kept.startMs), b = x(p.kept.endMs);
        if (b - a < 16) continue;
        ctx.fillRect(a, V1_TOP, 2, THUMB_H); ctx.fillRect(a, V1_TOP, 6, 2); ctx.fillRect(a, V1_TOP + THUMB_H - 2, 6, 2);
        ctx.fillRect(b - 2, V1_TOP, 2, THUMB_H); ctx.fillRect(b - 6, V1_TOP, 6, 2); ctx.fillRect(b - 6, V1_TOP + THUMB_H - 2, 6, 2);
    }

    // Splits: a dashed line over the lanes.
    ctx.strokeStyle = 'rgba(255,255,255,0.75)';
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    for (const s of d.splits) {
        if (s < startMs || s > endMs) continue;
        const X = Math.round(x(s)) + 0.5;
        ctx.moveTo(X, RULER_H);
        ctx.lineTo(X, height);
    }
    ctx.stroke();
    ctx.setLineDash([]);

    // Item E13: where something is cut, on the closed-up timeline: a line over the picture and the voice, and a notch
    // on top (only the notch where they crowd). Amber when all of it is suggestions, grey when any of it is the producer's own.
    let lastX = -Infinity;
    for (const m of d.marks) {
        if (m.viewMs < startMs - 1 / pxPerMs || m.viewMs > endMs) continue;
        const X = Math.round(x(m.viewMs));
        ctx.fillStyle = m.suggested ? SUGGESTED : YOURS;
        if (X - lastX >= MARK_PX) {
            ctx.globalAlpha = 0.85;
            ctx.fillRect(X - 1, V1_TOP, 2, V1_H);
            ctx.fillRect(X - 1, A1_TOP, 2, a1H);
            ctx.globalAlpha = 1;
        }
        lastX = X;
        ctx.beginPath();
        ctx.moveTo(X - 4, V1_TOP); ctx.lineTo(X + 4, V1_TOP); ctx.lineTo(X, V1_TOP + 5);
        ctx.fill();
    }

    // After the end of the recording.
    if (end < width) {
        ctx.fillStyle = 'rgba(0,0,0,0.45)';
        ctx.fillRect(Math.max(0, end), 0, width - end, height);
    }
}

// The video's time, every frame while it plays (the playhead is the only thing that moves).
function usePlayhead(video: React.RefObject<HTMLVideoElement | null>): number {
    const [ms, setMs] = useState(0);
    useEffect(() => {
        const el = video.current;
        if (!el) return;
        let raf = 0;
        const read = () => setMs(el.currentTime * 1000);
        const loop = () => { read(); raf = requestAnimationFrame(loop); };
        const onPlay = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(loop); };
        const onPause = () => { cancelAnimationFrame(raf); read(); };
        read();
        if (!el.paused) onPlay();
        el.addEventListener('play', onPlay);
        el.addEventListener('pause', onPause);
        el.addEventListener('seeked', read);
        el.addEventListener('timeupdate', read);
        return () => {
            cancelAnimationFrame(raf);
            el.removeEventListener('play', onPlay);
            el.removeEventListener('pause', onPause);
            el.removeEventListener('seeked', read);
            el.removeEventListener('timeupdate', read);
        };
    }, [video]);
    return ms;
}

// Item E14: which teaser, intro or outro the second video shows and how far into it, every frame while it shows one.
const noSubscribe = () => () => {};
const noPiece = () => null;
function usePiecePosition(control: ProgrammeControl | undefined): { piece: number; ms: number } | null {
    const current = useSyncExternalStore(control?.subscribe ?? noSubscribe, control?.get ?? noPiece, noPiece);
    const [pos, setPos] = useState<{ piece: number; ms: number } | null>(null);
    useEffect(() => {
        if (!control || current === null) return;
        let raf = 0;
        const loop = () => {
            const p = control.position();
            setPos(was => (was && p && was.piece === p.piece && Math.abs(was.ms - p.ms) < 1 ? was : p));
            raf = requestAnimationFrame(loop);
        };
        raf = requestAnimationFrame(loop);
        return () => cancelAnimationFrame(raf);
    }, [control, current]);
    if (current === null) return null;
    return pos && pos.piece === current ? pos : { piece: current, ms: 0 };
}

// The red playhead. When the video moves it out of view (playing, or a jump from the transcript),
// the view follows, keeping it a third of the way in. While the second video shows a teaser, the intro or the outro
// (item E14), it is there instead (`pieceView`).
function Playhead({ video, startMs, pxPerMs, width, onFollow, toView, control, pieceView }: {
    video: React.RefObject<HTMLVideoElement | null>; startMs: number; pxPerMs: number; width: number; onFollow: (ms: number) => void;
    toView: (ms: number) => number;
    control?: ProgrammeControl;
    pieceView: (piece: number, ms: number) => number | null;
}) {
    const src = usePlayhead(video);
    const piece = usePiecePosition(control);
    const ms = (piece && pieceView(piece.piece, piece.ms)) ?? toView(src);
    const x = (ms - startMs) * pxPerMs;
    const last = useRef(ms);
    useEffect(() => {
        const moved = Math.abs(ms - last.current) > 1;
        last.current = ms;
        if (moved && (x < 0 || x > width)) onFollow(ms);
    }, [ms, x, width, onFollow]);
    if (x < -2 || x > width + 2) return null;
    return (
        <div aria-hidden className="absolute top-0 bottom-0 w-0.5 bg-red-400 pointer-events-none" style={{ transform: `translateX(${x - 1}px)` }}>
            <div className="absolute -top-0.5 -left-[4px] w-0 h-0 border-x-[5px] border-x-transparent border-t-[6px] border-t-red-400" />
        </div>
    );
}

// How much of a section the cuts cover, 0 to 1.
function cutShare(cuts: Cut[], s: Section): number {
    const len = s.endMs - s.startMs;
    if (len <= 0) return 0;
    const inside = cuts
        .map(c => ({ a: Math.max(c.startMs, s.startMs), b: Math.min(c.endMs, s.endMs) }))
        .filter(r => r.b > r.a)
        .sort((x, y) => x.a - y.a);
    let covered = 0, reach = s.startMs;
    for (const r of inside) {
        if (r.b <= reach) continue;
        covered += r.b - Math.max(r.a, reach);
        reach = r.b;
    }
    return covered / len;
}

// Split at the playhead (S). Follows the video on its own, a few times a second.
function SplitButton({ split, video, totalMs, disabled }: {
    split: SplitControls; video: React.RefObject<HTMLVideoElement | null>; totalMs: number; disabled: boolean;
}) {
    const currentMs = useVideoTime(video);
    return (
        <button
            onClick={() => split.onSplit(Math.round(currentMs))}
            disabled={disabled || split.splits.includes(Math.round(currentMs)) || currentMs <= 0 || currentMs >= totalMs}
            title={`Split at the playhead, ${tickLabel(currentMs)} (S)`}
            className={`${secondary} px-2 py-0.5 shrink-0`}
        >✂ Split</button>
    );
}

// Item E14: a section or stretch chosen in the episode, made a clip of the opening where the preview is (copy and paste
// does the same).
function MakeTeaser({ programme, stretch, disabled }: { programme: TimelineProgramme; stretch: { startMs: number; endMs: number }; disabled: boolean }) {
    const full = programme.clips.clips.length >= MAX_CLIPS;
    const short = stretch.endMs - stretch.startMs < TEASER_SHORTEST_MS;
    return (
        <button onClick={() => programme.onMakeTeaser({ startMs: stretch.startMs, endMs: stretch.endMs })} disabled={disabled || full || short}
            title={full ? `There are ${MAX_CLIPS} clips already` : short ? 'Too short for a clip'
                : 'Make this a clip of the opening (or copy it with ⌘C or Ctrl+C and paste it with ⌘V): it goes where the preview is among the opening\'s clips, or after the last one'}
            className={`${secondary} px-2 py-0.5 shrink-0`}>+ Opening clip</button>
    );
}

// Item E14: a teaser's "In this episode" graphic chosen: the name on it (kept as it is typed, saved on Enter or leaving
// the box) and taking it off.
function TagEditor({ name, on, disabled, onName, onRemove, onClose }: {
    name: string; on: string; disabled: boolean; onName: (name: string) => void; onRemove: () => void; onClose: () => void;
}) {
    const [value, setValue] = useState(name);
    const save = () => { if (value.trim() !== name) onName(value); };
    return (
        <span className="flex items-center gap-2 pl-2 border-l border-studio-line min-w-0">
            <span className="text-amber-200 shrink-0">“In this episode” on {on}</span>
            <input value={value} onChange={e => setValue(e.target.value)} onBlur={save} disabled={disabled} maxLength={200}
                onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); save(); (e.target as HTMLInputElement).blur(); } }}
                aria-label="The name on the graphic" placeholder="The speaker's name"
                className="w-40 min-w-0 rounded border border-studio-line bg-studio-panel px-1.5 py-0.5 text-xs text-gray-100" />
            <button onClick={onRemove} disabled={disabled} title="Take the label off this clip (Delete)" className={`${secondary} px-2 py-0.5 shrink-0`}>Remove</button>
            <button onClick={onClose} aria-label="Clear the selection" title="Clear the selection (Esc)" className={`${secondary} px-2 py-0.5 shrink-0`}>×</button>
        </span>
    );
}

type Drag =
    | { kind: 'scrub' }
    | {
        kind: 'edge'; cut: Cut; edge: 'start' | 'end'; base: Cut[]; kept: SpokenWord[];
        limits: [number, number]; free: [number, number]; targets: number[][]; ms: number; guide: number | null; draft: Cut[];
    }
    | { kind: 'range'; anchor: number; ms: number; guide: number | null; x0: number; moved: boolean; targets: number[][] }
    // Item E11: a section on V1 being dragged: its play position, how far into it it was grabbed, and where the pointer is.
    | { kind: 'move'; from: number; x0: number; grabMs: number; viewMs: number; moved: boolean; srcMs: number }
    | {
        kind: 'trim'; section: Section; edge: 'start' | 'end'; base: Cut[]; from: number;
        limits: [number, number]; targets: number[][]; ms: number; guide: number | null; draft: Cut[];
    }
    // Item E14, spec 022: a recording clip's end dragged (`from` and `ms` in the recording), or a clip dragged to a new place.
    | {
        kind: 'clipTrim'; id: string; edge: 'start' | 'end'; base: ProgrammeEdit; from: number; x0: number; moved: boolean;
        limits: [number, number]; targets: number[][]; ms: number; guide: number | null; draft: ProgrammeEdit; atMs: number;
    }
    | { kind: 'clipMove'; id: string; x0: number; grabMs: number; viewMs: number; moved: boolean }
    // Item E13: an end of a kept stretch on the closed-up timeline, dragged out or in from `from` of the recording.
    | {
        kind: 'ripple'; piece: AxisPiece; edge: 'start' | 'end'; base: Cut[]; from: number; x0: number; moved: boolean;
        lane: string; srcMs: number; limits: [number, number]; targets: number[][]; ms: number; guide: number | null; draft: Cut[];
    };

const iconButton = 'p-0.5 rounded text-gray-400 hover:text-white hover:bg-white/10 aria-pressed:text-amber-300';

// A layer being dragged on V2 or V3, or a sound on A2 or A3 (item E7): its whole body moves it, an end trims it.
type Placed = Layer | Sound;
// A graphic pinned to the whole video's end (the end screen), not to a moment of the episode.
const atEnd = (l: Placed): l is GraphicLayer & { anchor: { fromEnd: number } } => 'kind' in l && l.kind === 'graphic' && 'fromEnd' in l.anchor;
// `view`: where a dragged sound's start is on the timeline, which may be off the episode (spec 022: it then goes onto
// the clip there).
interface LayerDrag { id: string; mode: 'move' | 'start' | 'end'; x0: number; base: Placed; draft: Placed; moved: boolean; guide: number | null; view?: number }
const NO_CUES: Cue[] = [];
const NO_CLIP_SOUNDS: ProgrammeSound[] = [];
// A sound on a clip other than the episode being dragged (spec 022): where its start and end are drawn now.
interface ClipSoundDrag { id: string; mode: 'move' | 'start' | 'end'; x0: number; base: ProgrammeSound; from: number; to: number; moved: boolean }
// How long an intro or outro whose length is not known yet is drawn.
const UNKNOWN_FILE_MS = 3000;

// The caption track on the CC lane: each caption where it is heard in the recording.
function captionMarks(cues: Cue[], clips: Clip[]): CaptionMark[] {
    return cues.map(c => {
        const fromMs = sourceTime(clips, c.startMs) ?? 0;
        const toMs = sourceTime(clips, Math.max(c.startMs, c.endMs - 1)) ?? fromMs;
        return { fromMs, toMs: Math.max(fromMs, toMs), text: c.lines.join(' '), fast: cueTooFast(c) };
    });
}
// The sound lanes along the bottom, under A1.
const SOUND_LANES = [SOUND_TRACK.music, SOUND_TRACK.effects];
const soundsH = SOUND_LANES.length * LANE_H;

// Where a layer is on the timeline, which is drawn in the recording's time: from where it starts in the
// edited episode to where it ends, mapped back to the recording (null when it starts after the end).
function layerBounds(l: { anchor: Anchor | GraphicAnchor; durationMs: number }, clips: Clip[], editedMs: number) {
    const span = layerSpan(l, clips, editedMs);
    if (!span) return null;
    const from = sourceTime(clips, span.startMs) ?? ('srcMs' in l.anchor ? l.anchor.srcMs : 0);
    const to = sourceTime(clips, Math.max(span.startMs, span.endMs - 1)) ?? from + (span.endMs - span.startMs);
    return { span, fromMs: from, toMs: Math.max(from, to) };
}

// Why each cut was made, as the timeline says it.
const REASON_LABEL: Record<Cut['reason'], string> = {
    filler: 'filler', pause: 'pause', repeat: 'repeat', manual: 'your cut', retake: 'tighter edit', gap: 'hesitation',
};

// What is cut in a stretch of the recording (item E13): where, how long, and why.
function cutLabel(cuts: Cut[], startMs: number, endMs: number): string {
    const why = [...new Set(cuts.filter(c => c.startMs < endMs && c.endMs > startMs).map(c => REASON_LABEL[c.reason]))];
    return `Cut ${preciseTime(startMs)}–${preciseTime(endMs)} (${((endMs - startMs) / 1000).toFixed(2)} s${why.length ? `, ${why.join(', ')}` : ''})`;
}

// Where the video is, in ms.
const timeOf = (video: React.RefObject<HTMLVideoElement | null>) => (video.current?.currentTime ?? 0) * 1000;

// The A1 track's mute: the preview's sound only.
function toggleMuted(video: HTMLVideoElement | null) {
    if (video) video.muted = !video.muted;
}

// A split's transition on the timeline: its name and length, or null for a straight cut; `playing`
// is false when it has no room and plays as a cut.
export interface SplitTransition { splitMs: number; label: string | null; playing: boolean }

export function Timeline({
    words, cuts, ranges, layers = [], clips = [], editedMs = 0, selectedLayer = null, onSelectLayer, onLayers, onDropMedia, clipSounds = NO_CLIP_SOUNDS, onAllSounds,
    sounds = [], onSounds, mutedTracks = [], onMutedTracks, captions: cues = NO_CUES, captionsShown = false, onCaptionsShown,
    totalMs, video, onSeek, split, media, selection, onSelect, onCuts, onHear, keys,
    overlaysHidden = false, onOverlaysHidden, transitions = [], overlaps = [], onJoin, programme,
    highlightIssues,
}: {
    words: SpokenWord[];
    cuts: Cut[];
    ranges: KeptRange[];                    // what the edit keeps (keepRanges), for the waveform's red
    layers?: Layer[];                       // item E5, with the play order and edited length to place them
    clips?: Clip[];
    editedMs?: number;
    selectedLayer?: string | null;
    onSelectLayer?: (id: string | null) => void;
    onLayers?: (layers: Layer[]) => void;   // a whole drag, as one change; missing: layers cannot be changed
    highlightIssues?: Map<string, string>;  // spec 021 M3: why a highlight cannot stay as saved, by id
    // Spec 022: dropped where a clip other than the episode is, `onClip` says which and how far into it.
    onDropMedia?: (itemId: string, srcMs: number, onClip?: { clip: string; ms: number }) => void;
    // Spec 022: the sounds on the clips other than the episode, and both lists changed at once (a sound dragged from the
    // episode onto another clip, or back).
    clipSounds?: ProgrammeSound[];
    onAllSounds?: (episode: Sound[], onClips: ProgrammeSound[]) => void;
    sounds?: Sound[];                       // item E7: music on A2, effects on A3
    onSounds?: (sounds: Sound[]) => void;
    mutedTracks?: number[];                 // sound tracks muted in the preview
    onMutedTracks?: (tracks: number[]) => void;
    captions?: Cue[];                       // item E8: the YouTube caption track, on the edited timeline
    captionsShown?: boolean;                // CC on the preview
    onCaptionsShown?: (shown: boolean) => void;
    totalMs: number;
    video: React.RefObject<HTMLVideoElement | null>;
    onSeek: (ms: number) => void;
    split?: SplitControls;
    media: TimelineMedia | null;            // null while loading
    selection: TimelineSelection | null;
    onSelect: (s: TimelineSelection | null) => void;
    onCuts: (cuts: Cut[]) => void;          // a whole drag, as one change
    onHear: (startMs: number, endMs: number) => void;
    keys?: React.RefObject<HTMLElement | null>;   // where + and − zoom (the editor)
    overlaysHidden?: boolean;
    onOverlaysHidden?: (hidden: boolean) => void;
    transitions?: SplitTransition[];
    overlaps?: { fromMs: number; toMs: number }[];   // what the transitions overlap, in the recording
    onJoin?: (splitMs: number) => void;              // a split's ⧓ marker was clicked
    programme?: TimelineProgramme | null;            // items E10, E14: the teasers, intro and outro around the episode
}) {
    const scrollRef = useRef<HTMLDivElement>(null);
    const lanesRef = useRef<HTMLDivElement>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const [size, setSize] = useState({ w: 0, h: 0 });
    // zoom: pixels a millisecond, or null to fit the whole recording (and keep fitting it as the window changes).
    const [view, setView] = useState<{ zoom: number | null; scrollPx: number }>({ zoom: null, scrollPx: 0 });
    // The drag under way: in a ref for the pointer handlers, which can run before React has drawn the
    // last move, and in state for drawing.
    const dragRef = useRef<Drag | null>(null);
    const [drag, setDragState] = useState<Drag | null>(null);
    const setDrag = (d: Drag | null) => { dragRef.current = d; setDragState(d); };
    // A layer being moved or trimmed (item E5): kept apart from the cut drags, in a ref and state as they are.
    const layerDragRef = useRef<LayerDrag | null>(null);
    const [layerDrag, setLayerDragState] = useState<LayerDrag | null>(null);
    const setLayerDrag = (d: LayerDrag | null) => { layerDragRef.current = d; setLayerDragState(d); };
    // Spec 022: a sound on another clip being dragged.
    const clipDragRef = useRef<ClipSoundDrag | null>(null);
    const [clipDrag, setClipDragState] = useState<ClipSoundDrag | null>(null);
    const setClipDrag = (d: ClipSoundDrag | null) => { clipDragRef.current = d; setClipDragState(d); };
    const [snapOn, setSnapOn] = useState(true);
    // Item E13: off, only what plays, closed up; on, the whole recording with its cuts.
    const [showCuts, setShowCuts] = useState(false);
    const [locked, setLocked] = useState(false);
    const [muted, setMuted] = useState(false);
    // The tool: Select (V) picks, drags and trims; Blade (B) splits where it is clicked.
    const [tool, setTool] = useState<'select' | 'blade'>('select');
    // Where the Blade would split, under the pointer.
    const [bladeAt, setBladeAt] = useState<number | null>(null);
    // Thumbnail sheets loaded so far: each one that arrives redraws the pictures.
    const [loadedSheets, setLoadedSheets] = useState(0);
    const images = useRef(new Map<string, HTMLImageElement>());
    // When the producer last scrolled by hand: the view does not follow the playhead for a moment after.
    const handScrolledAt = useRef(0);

    // The scroller's size, from a ResizeObserver.
    useEffect(() => {
        const el = scrollRef.current;
        if (!el) return;
        const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
        ro.observe(el);
        return () => ro.disconnect();
    }, []);

    // The mute button follows the video's own.
    useEffect(() => {
        const el = video.current;
        if (!el) return;
        const sync = () => setMuted(el.muted);
        el.addEventListener('volumechange', sync);
        return () => el.removeEventListener('volumechange', sync);
    }, [video]);

    const splits = useMemo(() => split?.splits ?? [], [split?.splits]);
    // While a cut's edge, a section's end or an end of a kept stretch is dragged, the timeline shows the edit as it would be.
    const draft = drag?.kind === 'edge' || drag?.kind === 'trim' || drag?.kind === 'ripple' ? drag.draft : null;
    const shownCuts = draft ?? cuts;
    // Item E11: the sections in play order; every moment of the recording is drawn at axis.toView of it. Item E13: unless
    // Show cuts is on, only what plays, closed up (and as the edit would be, while an end is dragged).
    // Item E14, spec 022: the clips before the episode and after it, in play order (a clip being trimmed, as it would be),
    // each with its id and drawn where it plays, overlapping the one before by its transition. A recording clip is a
    // 'teaser' here, numbered among them; an intro or outro with no file is not drawn.
    const pclips = drag?.kind === 'clipTrim' ? drag.draft : programme?.clips;
    const pieces = programme?.pieces;
    const { lead, tail } = useMemo(() => {
        if (!pclips) return { lead: [], tail: [] };
        let n = 0;
        const all = pclips.clips.map(c => {
            const p = pieces?.find(x => x.id === c.id);
            if (c.kind === 'episode') return null;
            if (c.kind === 'recording') return { kind: 'teaser' as const, index: n++, lengthMs: c.outMs - c.inMs, srcStart: c.inMs, id: c.id, joinMs: p?.joinMs ?? 0 };
            // A file's length is known once it loads; until then (or when it cannot play) it is drawn this long.
            return p ? { kind: c.kind, index: 0, lengthMs: p.lengthMs || UNKNOWN_FILE_MS, srcStart: 0, id: c.id, joinMs: p.joinMs } : undefined;
        });
        const e = pclips.clips.findIndex(c => c.kind === 'episode');
        const keep = <T,>(xs: (T | null | undefined)[]) => xs.filter((x): x is T => !!x);
        return { lead: keep(all.slice(0, e)), tail: keep(all.slice(e + 1)) };
    }, [pclips, pieces]);
    const episodeJoin = pieces?.find(p => p.kind === 'episode')?.joinMs ?? 0;
    const sectionsAxis = useMemo(() => withProgramme(timelineAxis(splits, split?.order, totalMs), lead, tail, episodeJoin), [splits, split?.order, totalMs, lead, tail, episodeJoin]);
    const playClips = useMemo(() => playOrder({ cuts: shownCuts, splits, order: split?.order }, totalMs, words), [shownCuts, splits, split?.order, totalMs, words]);
    const playAxis = useMemo(() => withProgramme(playedAxis(playClips, splits, split?.order, totalMs), lead, tail, episodeJoin), [playClips, splits, split?.order, totalMs, lead, tail, episodeJoin]);
    const axis = showCuts ? sectionsAxis : playAxis;
    const lengthMs = axis.lengthMs;
    // Item E14: each clip's number among the programme's pieces (for the second video), and its name: a recording clip's
    // its label's (or its own), numbered.
    const pieceOf = useCallback((c: ProgrammeClip) => pieces?.findIndex(p => p.id === c.id) ?? -1, [pieces]);
    const clipName = useCallback((id: string) => {
        const c = pclips?.clips.find(x => x.id === id);
        if (!c) return '';
        if (c.kind === 'recording') {
            const n = pclips!.clips.filter(x => x.kind === 'recording').indexOf(c) + 1;
            const name = pclips!.layers.find(l => l.anchor.clip === id)?.fields.speaker ?? c.name;
            return `T${n}${name ? ` · ${name}` : ''}`;
        }
        const name = pieces?.find(p => p.id === id)?.name;
        return `${c.kind === 'intro' ? 'Intro' : c.kind === 'outro' ? 'Outro' : 'Episode'}${name ? ` · ${name}` : ''}`;
    }, [pclips, pieces]);
    const clipNames = useMemo(() => axis.extras.map(c => clipName(c.id ?? '')), [axis.extras, clipName]);
    const fit = fitPxPerMs(lengthMs, size.w);
    const pxPerMs = view.zoom === null ? fit : clampZoom(view.zoom, fit);
    const contentW = Math.max(size.w, Math.ceil(lengthMs * pxPerMs));
    const scrollPx = clampScroll(view.scrollPx, lengthMs, pxPerMs, size.w);
    const startMs = scrollPx / pxPerMs;
    const endMs = startMs + size.w / pxPerMs;
    const a1H = Math.max(MIN_A1_H, size.h - A1_TOP - soundsH);
    const soundTop = (track: number) => A1_TOP + a1H + SOUND_LANES.indexOf(track as typeof SOUND_LANES[number]) * LANE_H;
    const x = (ms: number) => (ms - startMs) * pxPerMs;

    // The view's scroll position is kept in state and put on the scroller after each change.
    useLayoutEffect(() => {
        const el = scrollRef.current;
        if (el && Math.abs(el.scrollLeft - scrollPx) > 0.5) el.scrollLeft = scrollPx;
    }, [scrollPx, contentW]);

    const zoomTo = useCallback((next: number, anchorX: number) => {
        const z = clampZoom(next, fit);
        const s = clampScroll(zoomAround(pxPerMs, z, scrollPx, anchorX), lengthMs, z, size.w);
        setView({ zoom: z <= fit * 1.0001 ? null : z, scrollPx: s });
    }, [fit, pxPerMs, scrollPx, lengthMs, size.w]);

    // Zoom buttons, the slider and the keys keep the playhead where it is when it is in view, else
    // the middle.
    const zoomAt = useCallback((next: number) => {
        const px = (axis.toView(timeOf(video)) - startMs) * pxPerMs;
        zoomTo(next, px >= 0 && px <= size.w ? px : size.w / 2);
    }, [video, startMs, pxPerMs, size.w, zoomTo, axis]);
    const zoomBy = useCallback((factor: number) => zoomAt(pxPerMs * factor), [zoomAt, pxPerMs]);

    // + and − zoom, V and B pick the tool, from anywhere in the editor, except while typing.
    useEffect(() => {
        const el = keys?.current;
        if (!el) return;
        const onKey = (e: KeyboardEvent) => {
            const t = e.target as HTMLElement;
            if (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable || e.ctrlKey || e.metaKey || e.altKey) return;
            if (e.key === '+' || e.key === '=') { e.preventDefault(); zoomBy(2); }
            else if (e.key === '-' || e.key === '_') { e.preventDefault(); zoomBy(0.5); }
            else if (e.key === 'v' || e.key === 'V') { setTool('select'); setBladeAt(null); }
            else if (e.key === 'b' || e.key === 'B') setTool('blade');
            else if (e.key === 'Escape') { setTool('select'); setBladeAt(null); }
        };
        el.addEventListener('keydown', onKey);
        return () => el.removeEventListener('keydown', onKey);
    }, [keys, zoomBy]);

    // The wheel scrolls along the timeline; with Ctrl or ⌘ (or a trackpad pinch) it zooms at the pointer.
    useEffect(() => {
        const el = scrollRef.current;
        if (!el) return;
        const onWheel = (e: WheelEvent) => {
            if (e.ctrlKey || e.metaKey) {
                e.preventDefault();
                zoomTo(pxPerMs * Math.exp(-e.deltaY * 0.002), e.clientX - el.getBoundingClientRect().left);
            } else if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
                e.preventDefault();
                handScrolledAt.current = Date.now();
                el.scrollLeft += e.deltaY;
            }
        };
        el.addEventListener('wheel', onWheel, { passive: false });
        return () => el.removeEventListener('wheel', onWheel);
    }, [pxPerMs, zoomTo]);

    const onFollow = useCallback((ms: number) => {
        if (Date.now() - handScrolledAt.current < 3000) return;
        setView(v => ({ ...v, scrollPx: clampScroll(ms * pxPerMs - size.w / 3, lengthMs, pxPerMs, size.w) }));
    }, [pxPerMs, size.w, lengthMs]);

    const blocks = useMemo(() => speakerBlocks(words), [words]);
    const captions = useMemo(() => captionMarks(cues, clips), [cues, clips]);
    const colors = useMemo(() => speakerColors(blocks), [blocks]);
    const peaks = media?.peaks ?? null, thumbs = media?.thumbs ?? null;
    const levels = useMemo(() => peaks ? peakLevels(peaks) : null, [peaks]);
    const edgesOfWords = useMemo(() => wordEdges(words), [words]);
    const edgesOfCuts = useMemo(() => cuts.flatMap(c => [c.startMs, c.endMs]).sort((a, b) => a - b), [cuts]);
    const keptAll = useMemo(() => keptWords(words, cuts), [words, cuts]);
    const sections = useMemo(() => sectionsOf(splits, totalMs), [splits, totalMs]);

    const parts = useMemo(() => sections.map(section => ({ section, kept: keptBounds(shownCuts, section) })), [sections, shownCuts]);
    // In the recording's order (the clips come in play order).
    const removed = useMemo(() => removedRanges(draft ? keepRanges(totalMs, draft, 40, words) : [...ranges].sort((a, b) => a.startMs - b.startMs), totalMs),
        [draft, ranges, totalMs, words]);
    // What the canvas draws, in the timeline's time: as it is in the recording's order, through the axis once sections move.
    const drawn = useMemo(() => {
        const marks: JoinMark[] = [];
        if (!axis.moved) return { cuts: shownCuts, removed, blocks, splits, parts, captions, marks };
        const spread = <T extends { startMs: number; endMs: number }>(list: T[]) =>
            list.flatMap(r => axis.spans(r.startMs, r.endMs).map(sp => ({ ...r, startMs: sp.fromMs, endMs: sp.toMs })));
        const spreadCaptions = captions.flatMap(c => axis.spans(c.fromMs, c.toMs).map(sp => ({ ...c, fromMs: sp.fromMs, toMs: sp.toMs })));
        // Item E13: nothing cut is drawn; each section is a clip from where it starts to where it ends on the timeline.
        if (axis.collapsed) {
            return {
                cuts: [], removed: [], blocks: spread(blocks), captions: spreadCaptions, marks: joinMarks(axis, shownCuts),
                splits: axis.sections.slice(1).map(sec => sec.viewStart),
                parts: axis.sections.map(sec => {
                    const v = { startMs: sec.viewStart, endMs: sec.viewEnd };
                    return { section: v, kept: sec.viewEnd > sec.viewStart ? v : null };
                }),
            };
        }
        const view = (sec: Section) => ({ startMs: axis.toView(sec.startMs), endMs: axis.toView(sec.startMs) + (sec.endMs - sec.startMs) });
        return {
            cuts: spread(shownCuts),
            removed: spread(removed),
            blocks: spread(blocks),
            splits: axis.sections.slice(1).map(sec => sec.viewStart),
            parts: parts.map(p => ({ section: view(p.section), kept: p.kept && view(p.kept) })),
            captions: spreadCaptions,
            marks,
        };
    }, [axis, shownCuts, removed, blocks, splits, parts, captions]);

    // Thumbnail sheets for the part in view and a view either side, loaded as needed.
    useEffect(() => {
        const t = thumbs;
        if (!t || size.w <= 0) return;
        const span = endMs - startMs;
        // The sheets the stretches of the recording in and around the view are on (in play order, from anywhere).
        const sheets = new Set<number>();
        for (const p of axis.pieces) {
            const a = Math.max(p.viewStart, startMs - span), b = Math.min(p.viewStart + (p.srcEnd - p.srcStart), endMs + span);
            if (b < a) continue;
            const first = thumbAt(t, p.srcStart + (a - p.viewStart))?.sheet ?? 0, last = thumbAt(t, p.srcStart + (b - p.viewStart))?.sheet ?? 0;
            for (let k = first; k <= last; k++) sheets.add(k);
        }
        for (const s of sheets) {
            const url = t.urls[s];
            if (!url || images.current.has(url)) continue;
            const img = new Image();
            img.decoding = 'async';
            img.onload = () => setLoadedSheets(n => n + 1);
            img.src = url;
            images.current.set(url, img);
        }
    }, [thumbs, startMs, endMs, size.w, axis]);

    // Draw whenever the view or what is in it changes. Not as the video plays.
    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas || size.w <= 0 || totalMs <= 0) return;
        const dpr = window.devicePixelRatio || 1;
        const h = A1_TOP + a1H;
        if (canvas.width !== Math.round(size.w * dpr) || canvas.height !== Math.round(h * dpr)) {
            canvas.width = Math.round(size.w * dpr);
            canvas.height = Math.round(h * dpr);
        }
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        drawTimeline(ctx, {
            width: size.w, a1H, startMs, pxPerMs, totalMs: lengthMs, levels, thumbs, images: images.current,
            ...drawn, colors, axis, clipNames,
        });
    }, [size.w, a1H, startMs, pxPerMs, totalMs, lengthMs, levels, thumbs, drawn, colors, axis, loadedSheets, clipNames]);

    // Item E14, spec 022: Delete (or Backspace) takes the chosen clip (with what is on it) or label out; ⌘D or Ctrl+D
    // duplicates the chosen recording clip.
    useEffect(() => {
        const el = keys?.current;
        if (!el || !programme) return;
        const onKey = (e: KeyboardEvent) => {
            const t = e.target as HTMLElement;
            if (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable || locked || !selection) return;
            if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'd' && selection.kind === 'clip') {
                e.preventDefault();
                const next = duplicateClip(programme.clips, selection.id);
                if (next !== programme.clips) { programme.onClips(next); onSelect({ kind: 'clip', id: next.clips[next.clips.findIndex(c => c.id === selection.id) + 1].id }); }
                return;
            }
            if (e.key !== 'Delete' && e.key !== 'Backspace') return;
            if (selection.kind === 'clip') programme.onClips(removeClip(programme.clips, selection.id));
            else if (selection.kind === 'label') programme.onClips(setLabel(programme.clips, selection.id, { on: false }));
            else return;
            e.preventDefault();
            onSelect(null);
        };
        el.addEventListener('keydown', onKey);
        return () => el.removeEventListener('keydown', onKey);
    }, [keys, programme, selection, locked, onSelect]);

    if (totalMs <= 0) return null;

    // Cuts wide enough on screen to grab by an edge, or to pick with a click; the selected one always.
    const selectedCut = selection?.kind === 'cut'
        ? cuts.find(c => c.startMs === selection.startMs && c.endMs === selection.endMs) : undefined;
    const inView = axis.collapsed ? [] : axis.moved ? cuts.filter(c => axis.spans(c.startMs, c.endMs).some(sp => sp.toMs >= startMs && sp.fromMs <= endMs))
        : cuts.filter(c => c.endMs >= startMs && c.startMs <= endMs);
    // A moment of the recording, on screen; and whether a stretch of it is in view (a cut one, at its join).
    const xs = (ms: number) => x(axis.toView(ms));
    const shown = (fromMs: number, toMs: number) => {
        const v = axis.toView(fromMs);
        return (v >= startMs && v <= endMs) || axis.spans(fromMs, Math.max(toMs, fromMs + 1)).some(sp => sp.toMs >= startMs && sp.fromMs <= endMs);
    };
    // How wide a stretch of the recording is on screen: its length, or once what plays is closed up, what of it plays.
    const spanPx = (fromMs: number, toMs: number) => (axis.collapsed ? Math.max(0, axis.toView(toMs) - axis.toView(fromMs)) : toMs - fromMs) * pxPerMs;
    // How wide a layer is drawn: from where it starts to where it ends, which in play order can be a different section (a
    // layer over a moved part's end); never less than its own length on screen (unless cuts are closed up).
    const wide = (fromMs: number, toMs: number) => (axis.collapsed ? spanPx(fromMs, toMs)
        : Math.max((toMs - fromMs) * pxPerMs, (axis.toView(toMs) - axis.toView(fromMs)) * pxPerMs));
    const grabbable = inView.filter(c => c === selectedCut || (c.endMs - c.startMs) * pxPerMs >= GRAB_PX);
    const pickable = inView.filter(c => c === selectedCut || (c.endMs - c.startMs) * pxPerMs >= PICK_PX);
    // The selected section, while its splits are still there.
    const selectedSection = selection?.kind === 'section'
        ? sections.find(sec => sec.startMs === selection.startMs && sec.endMs === selection.endMs) : undefined;

    // The end of a section's kept part near a moment, on V1: drag it to trim the section. At a split
    // both sections have an end in the same place: the one on the pointer's side wins.
    const trimAt = (ms: number) => {
        if (axis.collapsed) return null;
        let best: { part: Part; edge: 'start' | 'end'; d: number; inside: boolean } | null = null;
        for (const part of parts) {
            const k = part.kept;
            if (!k || (k.endMs - k.startMs) * pxPerMs < 16) continue;
            for (const edge of ['start', 'end'] as const) {
                const at = edge === 'start' ? k.startMs : k.endMs;
                const d = Math.abs(ms - at), inside = edge === 'start' ? ms >= at : ms <= at;
                if (d > EDGE_PX / pxPerMs) continue;
                if (!best || d < best.d - 0.5 / pxPerMs || (Math.abs(d - best.d) <= 0.5 / pxPerMs && inside && !best.inside)) best = { part, edge, d, inside };
            }
        }
        return best;
    };

    // Item E14: the second video at a moment of a teaser, the intro or the outro (paused there, unless `playing`), the
    // clip chosen, and any moment of the timeline shown: there, or the editor's video at the moment of the recording.
    const cueClip = (c: ProgrammeClip, ms: number, playing = false) => {
        const k = pieceOf(c);
        if (k >= 0) programme?.control.cue(k, ms, playing);
    };
    const selectClip = (c: ProgrammeClip, ms: number) => {
        if (c.id) onSelect({ kind: 'clip', id: c.id });
        cueClip(c, ms);
    };
    const seekView = (view: number) => {
        const c = axis.extras.length ? extraAt(axis, view) : null;
        if (c) cueClip(c, view - c.viewStart);
        else onSeek(axis.toSrc(view));
    };
    // A press on a clip of the whole video: with the Blade, a recording clip is cut in two there (between words unless
    // Alt is held or Snap is off); with Select, a recording clip's end trims it, and any clip's body (on V1) moves it
    // anywhere; anything else chooses the clip and shows it in the preview.
    const clipDown = (c: ProgrammeClip, lane: string, px: number, view: number, alt: boolean) => {
        onSelectLayer?.(null);
        const rec = programme?.clips.clips.find(x => x.id === c.id);
        if (programme && !locked && (lane === 'v1' || lane === 'a1') && rec?.kind === 'recording') {
            if (tool === 'blade') {
                const at = place(rec.inMs + (view - c.viewStart), alt, words, [rec.inMs, rec.outMs], [rec.inMs, rec.outMs], [edgesOfWords]).ms;
                programme.onClips(splitClip(programme.clips, rec.id, at));
                return;
            }
            const hit = tool === 'select' && c.lengthMs * pxPerMs >= PIECE_GRAB_PX ? teaserEdgeAt(axis, view, EDGE_PX / pxPerMs) : null;
            const hitClip = hit ? axis.extras.find(x => x.kind === 'teaser' && x.index === hit.index) : null;
            const t = hitClip && programme.clips.clips.find(x => x.id === hitClip.id);
            if (hit && t?.kind === 'recording') {
                const from = hit.edge === 'start' ? t.inMs : t.outMs;
                setDrag({
                    kind: 'clipTrim', id: t.id, edge: hit.edge, base: programme.clips, from, x0: px, moved: false,
                    limits: hit.edge === 'start' ? [0, t.outMs - TEASER_SHORTEST_MS] : [t.inMs + TEASER_SHORTEST_MS, totalMs],
                    targets: [edgesOfWords], ms: from, guide: null, draft: programme.clips, atMs: view - c.viewStart,
                });
                return;
            }
        }
        if (programme && !locked && tool === 'select' && lane === 'v1' && c.id) {
            setDrag({ kind: 'clipMove', id: c.id, x0: px, grabMs: view - c.viewStart, viewMs: view, moved: false });
            return;
        }
        selectClip(c, view - c.viewStart);
    };

    // Item E13: the end of a kept stretch under the pointer on the closed-up timeline, when the stretch is wide enough to grab.
    const pieceEnd = (view: number) => {
        if (!axis.collapsed) return null;
        const hit = pieceEdgeAt(axis, view, EDGE_PX / pxPerMs);
        if (!hit) return null;
        const p = axis.pieces[hit.index];
        return (p.srcEnd - p.srcStart) * pxPerMs >= PIECE_GRAB_PX ? hit : null;
    };

    const pointAt = (e: { clientX: number; clientY: number }) => {
        const r = lanesRef.current!.getBoundingClientRect();
        const px = e.clientX - r.left, py = e.clientY - r.top;
        const view = Math.max(0, Math.min(lengthMs, startMs + px / pxPerMs));
        return { px, py, view, ms: axis.toSrc(view) };
    };
    const laneAt = (py: number) => py < RULER_H ? 'ruler' : py < V1_TOP ? 'v2' : py < CC_TOP ? 'v1' : py < A1_TOP ? 'cc' : py < A1_TOP + a1H ? 'a1' : 'sounds';
    // The caption heard at `ms` of the recording, on the CC lane.
    const captionAt = (ms: number) => captions.find(c => ms >= c.fromMs && ms <= c.toMs);

    // ── Layers (item E5) ──
    const layerTargets = () => [[timeOf(video)], edgesOfWords, splits];
    // Moves or trims the dragged layer to `ms` of the recording, snapped unless Alt (or Snap is off).
    const dragLayerTo = (d: LayerDrag, rawMs: number, alt: boolean): LayerDrag => {
        const s = !alt && snapOn ? snapMs(rawMs, layerTargets(), SNAP_PX / pxPerMs) : { ms: roundToStep(rawMs), to: null };
        const ms = Math.max(0, Math.min(totalMs, s.ms));
        const b = d.base;
        const bounds = layerBounds(b, clips, editedMs);
        if (!bounds) return d;
        const editedAt = timelineTime(clips, ms, true) ?? editedMs;
        let draft: Placed;
        if ('kind' in b && b.kind === 'highlight') {
            // A highlight's anchor is always its words' moment and its length keeps its own limits
            // (lib/reframe.ts); its edges nudge to word boundaries, as teaser trims do (spec 021 M3).
            const clamp = (v: number) => Math.max(HIGHLIGHT_MIN_MS, Math.min(HIGHLIGHT_MAX_MS, Math.round(v)));
            const nearWord = (at: number, edge: 'start' | 'end') => {
                let best: number | null = null;
                for (const w of words) { const v = edge === 'start' ? w.start : w.end; if (best === null || Math.abs(v - at) < Math.abs(best - at)) best = v; }
                return best !== null && Math.abs(best - at) <= 400 ? best : at;
            };
            if (d.mode === 'move') draft = { ...b, anchor: { srcMs: Math.round(nearWord(ms, 'start')) } };
            else if (d.mode === 'end') draft = { ...b, durationMs: clamp(nearWord(sourceTime(clips, editedAt) ?? b.anchor.srcMs + b.durationMs, 'end') - b.anchor.srcMs) };
            else {
                const start = Math.min(editedAt, bounds.span.endMs - HIGHLIGHT_MIN_MS);
                const srcStart = Math.round(nearWord(sourceTime(clips, start) ?? ms, 'start'));
                draft = { ...b, anchor: { srcMs: srcStart }, durationMs: clamp(b.anchor.srcMs + b.durationMs - srcStart) };
            }
        } else {
            const anchorAt = (srcMs: number, at: number) => ('atMs' in b.anchor ? { atMs: Math.round(at) } : { srcMs: Math.round(srcMs) });
            if (d.mode === 'move') draft = { ...b, anchor: anchorAt(ms, editedAt) };
            else if (d.mode === 'end') draft = { ...b, durationMs: Math.max(LAYER_MIN_MS, Math.round(editedAt - bounds.span.startMs)) };
            else if (isSound(b)) {
                // A sound's start cuts into its file (inMs), so the rest stays where it plays.
                const by = startTrimMs(b, Math.min(editedAt, bounds.span.endMs - LAYER_MIN_MS) - bounds.span.startMs);
                const start = bounds.span.startMs + by;
                draft = { ...b, anchor: anchorAt(sourceTime(clips, start) ?? ms, start), durationMs: b.durationMs - by, inMs: b.inMs + by };
            } else {
                const start = Math.min(editedAt, bounds.span.endMs - LAYER_MIN_MS);
                draft = { ...b, anchor: anchorAt(sourceTime(clips, start) ?? ms, start), durationMs: Math.max(LAYER_MIN_MS, Math.round(bounds.span.endMs - start)) };
            }
        }
        // Text and motion graphics on V3 never overlap (lib/textLane.ts): the one dragged stops short of, or moves past,
        // the one it runs into, as it is dragged.
        if (!isSound(draft) && draft.kind !== 'highlight') draft = fitOnLane(draft as Layer, layers, clips, editedMs, d.mode);
        return { ...d, draft, guide: s.to !== null && ms === s.ms ? s.to : null };
    };
    const isSound = (l: Placed): l is Sound => 'gainDb' in l;
    const placedName = (l: Placed) => (isSound(l) ? l.media.name : layerName(l));
    const onLayerDown = (e: React.PointerEvent<HTMLElement>, l: Placed, mode: LayerDrag['mode']) => {
        if (e.button !== 0) return;
        e.stopPropagation();
        onSelectLayer?.(l.id);
        if (!(isSound(l) ? onSounds : onLayers)) return;
        if (atEnd(l)) return;   // the end screen keeps its place at the video's end: selected, never dragged
        e.currentTarget.setPointerCapture(e.pointerId);
        setLayerDrag({ id: l.id, mode, x0: e.clientX, base: l, draft: l, moved: false, guide: null });
    };
    const onLayerMove = (e: React.PointerEvent<HTMLElement>) => {
        const d = layerDragRef.current;
        if (!d) return;
        const moved = d.moved || Math.abs(e.clientX - d.x0) >= CLICK_PX;
        if (!moved) return;
        const bounds = layerBounds(d.base, clips, editedMs);
        if (!bounds) return;
        const delta = (e.clientX - d.x0) / pxPerMs;
        const from = d.mode === 'end' ? bounds.toMs : bounds.fromMs;
        setLayerDrag({ ...dragLayerTo(d, axis.toSrc(axis.toView(from) + delta), e.altKey), moved: true, view: axis.toView(from) + delta });
    };
    const onLayerUp = () => {
        const d = layerDragRef.current;
        if (!d) return;
        // Spec 022: a sound moved off the episode goes onto the clip there.
        const onto = d.moved && d.mode === 'move' && isSound(d.draft) && onAllSounds && d.view !== undefined ? soundPlace(axis, d.view) : null;
        if (onto && 'clip' in onto) {
            onAllSounds!(sounds.filter(s => s.id !== d.id), [...clipSounds, { ...(d.draft as Sound), anchor: onto }]);
            onSelectLayer?.(d.id);
        } else if (d.moved && isSound(d.draft)) onSounds?.(sounds.map(s => (s.id === d.id ? d.draft as Sound : s)));
        else if (d.moved) onLayers?.(layers.map(l => (l.id === d.id ? d.draft as Layer : l)));
        else if (!d.moved) {
            const b = layerBounds(d.base, clips, editedMs);
            if (b) onSeek(b.fromMs);
        }
        setLayerDrag(null);
    };
    const shownLayers = layers.map(l => (layerDrag?.id === l.id ? layerDrag.draft as Layer : l));
    const shownSounds = sounds.map(s => (layerDrag?.id === s.id ? layerDrag.draft as Sound : s));

    // ── Sounds on the other clips (spec 022) ──
    const onClipSoundDown = (e: React.PointerEvent<HTMLElement>, s: ProgrammeSound, mode: ClipSoundDrag['mode']) => {
        if (e.button !== 0) return;
        e.stopPropagation();
        onSelectLayer?.(s.id);
        const v = clipSoundView(axis, s);
        if (!onAllSounds || !v) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        setClipDrag({ id: s.id, mode, x0: e.clientX, base: s, from: v.fromMs, to: v.toMs, moved: false });
    };
    const onClipSoundMove = (e: React.PointerEvent<HTMLElement>) => {
        const d = clipDragRef.current;
        if (!d) return;
        const moved = d.moved || Math.abs(e.clientX - d.x0) >= CLICK_PX;
        if (!moved) return;
        const v = clipSoundView(axis, d.base)!;
        const delta = Math.round((e.clientX - d.x0) / pxPerMs / DRAG_STEP_MS) * DRAG_STEP_MS;
        if (d.mode === 'move') setClipDrag({ ...d, moved, from: Math.max(0, v.fromMs + delta), to: Math.max(0, v.fromMs + delta) + d.base.durationMs });
        else if (d.mode === 'start') setClipDrag({ ...d, moved, from: v.fromMs + startTrimMs(d.base, Math.max(-v.fromMs, Math.min(v.toMs - LAYER_MIN_MS - v.fromMs, delta))), to: v.toMs });
        else setClipDrag({ ...d, moved, from: v.fromMs, to: Math.max(v.fromMs + LAYER_MIN_MS, v.toMs + delta) });
    };
    const onClipSoundUp = () => {
        const d = clipDragRef.current;
        if (!d) return;
        setClipDrag(null);
        if (!d.moved) { seekView(d.from); return; }
        const durationMs = Math.round(d.mode === 'move' ? d.base.durationMs : d.to - d.from);
        // A trimmed start cuts into the file, so the rest plays where it did.
        const inMs = d.mode === 'start' ? d.base.inMs + Math.round(d.from - clipSoundView(axis, d.base)!.fromMs) : d.base.inMs;
        const onto = soundPlace(axis, d.from);
        if ('clip' in onto) {
            onAllSounds!(sounds, clipSounds.map(s => (s.id === d.id ? { ...d.base, anchor: onto, durationMs, inMs } : s)));
            return;
        }
        // Into the episode: music stays at its time in the edit, an effect with its words.
        const at = timelineTime(clips, onto.srcMs, true) ?? 0;
        onAllSounds!([...sounds, { ...d.base, durationMs, inMs, anchor: d.base.track === SOUND_TRACK.music ? { atMs: Math.round(at) } : { srcMs: onto.srcMs } }],
            clipSounds.filter(s => s.id !== d.id));
    };
    const selectedLayerShown: Placed | null = shownLayers.find(l => l.id === selectedLayer) ?? shownSounds.find(s => s.id === selectedLayer) ?? null;
    const selectedBounds = selectedLayerShown ? layerBounds(selectedLayerShown, clips, editedMs) : null;
    const selectedEnd = selectedLayerShown && atEnd(selectedLayerShown) ? selectedLayerShown : null;

    // Where a dragged edge, or the Blade, lands: snapped and kept between heard words, or, with Alt (Option) held or
    // Snap off, exactly where the pointer is on a 10 ms step (within its limits), so a stutter inside one transcribed
    // word ("Go-Good") can be cut.
    const place = (raw: number, alt: boolean, kept: SpokenWord[], limits: [number, number], free: [number, number], targets: number[][]) => {
        const loose = alt || !snapOn;
        const s = !loose ? snapMs(raw, targets, SNAP_PX / pxPerMs) : { ms: roundToStep(raw), to: null };
        const ms = loose ? Math.min(free[1], Math.max(free[0], s.ms)) : clampToWords(s.ms, kept, limits);
        return { ms, guide: s.to !== null && ms === s.ms ? s.to : null };
    };

    const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
        if (e.button !== 0) return;
        const { px, py, ms, view } = pointAt(e);
        const lane = laneAt(py);
        e.currentTarget.setPointerCapture(e.pointerId);
        if (lane === 'ruler') { seekView(view); setDrag({ kind: 'scrub' }); return; }
        // Item E14: the teasers, intro and outro.
        const clip = axis.extras.length ? extraAt(axis, view) : null;
        if (clip) { clipDown(clip, lane, px, view, e.altKey); return; }
        if (lane === 'v2' || lane === 'sounds') { onSelectLayer?.(null); onSeek(ms); return; }
        if (lane === 'cc') { onSelectLayer?.(null); onSelect(null); onSeek(captionAt(ms)?.fromMs ?? ms); return; }
        const targets = [[timeOf(video)], edgesOfWords, edgesOfCuts, splits];
        // The Blade splits where it is clicked, between words unless Alt (Option) is held or Snap is off.
        if (tool === 'blade') {
            if (!locked && split) {
                const p = place(ms, e.altKey, words, [0, totalMs], [0, totalMs], targets);
                if (p.ms > 0 && p.ms < totalMs) split.onSplit(p.ms);
            }
            return;
        }
        // Item E13: on the closed-up timeline, an end of a kept stretch drags out (bringing back what was cut there) or
        // in (cutting more); a press that does not move is a click, which chooses what is cut there.
        const end = !locked && (lane === 'v1' || lane === 'a1') ? pieceEnd(view) : null;
        if (end) {
            const piece = axis.pieces[end.index];
            const from = end.edge === 'start' ? piece.srcStart : piece.srcEnd;
            setDrag({
                kind: 'ripple', piece, edge: end.edge, base: cuts, from, x0: px, moved: false, lane, srcMs: ms,
                limits: rippleLimits(piece, end.edge), targets: [[timeOf(video)], edgesOfWords], ms: from, guide: null, draft: cuts,
            });
            return;
        }
        // On V1, the ends of what a section keeps trim it.
        const trim = !locked && lane === 'v1' ? trimAt(ms) : null;
        if (trim) {
            const { section, kept } = trim.part;
            const from = trim.edge === 'start' ? kept!.startMs : kept!.endMs;
            setDrag({
                kind: 'trim', section, edge: trim.edge, base: cuts, from, targets, ms: from, guide: null, draft: cuts,
                limits: trim.edge === 'start' ? [section.startMs, kept!.endMs - MIN_PART_MS] : [kept!.startMs + MIN_PART_MS, section.endMs],
            });
            if (splits.length) onSelect({ kind: 'section', startMs: section.startMs, endMs: section.endMs });
            return;
        }
        if (!locked) {
            const hit = edgeAt(grabbable, ms, EDGE_PX / pxPerMs);
            if (hit) {
                const kept = keptWords(words, cuts, hit.cut);
                const at = hit.edge === 'start' ? hit.cut.startMs : hit.cut.endMs;
                setDrag({
                    kind: 'edge', cut: hit.cut, edge: hit.edge, base: cuts, kept, targets,
                    limits: edgeLimits(hit.cut, hit.edge, kept, totalMs),
                    free: hit.edge === 'start' ? [0, hit.cut.endMs - MIN_CUT_MS] : [hit.cut.startMs + MIN_CUT_MS, totalMs],
                    ms: at, guide: null, draft: cuts,
                });
                onSelect({ kind: 'cut', startMs: hit.cut.startMs, endMs: hit.cut.endMs });
                return;
            }
        }
        // On V1, once there are splits, a press can drag its section to a new place; a press that does not move is a click.
        if (lane === 'v1' && !locked && split?.onOrder && axis.sections.length > 1) {
            const from = axis.sections.findIndex(sec => sec.viewEnd > sec.viewStart && view < sec.viewEnd);
            const at = from < 0 ? axis.sections.length - 1 : from;
            setDrag({ kind: 'move', from: at, x0: px, grabMs: view - axis.sections[at].viewStart, viewMs: view, moved: false, srcMs: ms });
            return;
        }
        const picked = cutAt(pickable, ms);
        if (picked) { onSelect({ kind: 'cut', startMs: picked.startMs, endMs: picked.endMs }); return; }
        if (lane === 'a1' && !locked) {
            const p = place(ms, e.altKey, keptAll, [0, totalMs], [0, totalMs], targets);
            setDrag({ kind: 'range', anchor: p.ms, ms: p.ms, guide: p.guide, x0: px, moved: false, targets });
            return;
        }
        clickV1(lane, ms);
    };

    // A click on V1 picks a cut there, or selects the section there (once there are splits) and jumps there.
    const clickV1 = (lane: string, ms: number) => {
        const picked = lane === 'v1' ? cutAt(pickable, ms) : undefined;
        if (picked) { onSelect({ kind: 'cut', startMs: picked.startMs, endMs: picked.endMs }); return; }
        const at = sectionAt(splits, ms, totalMs);
        onSelect(lane === 'v1' && splits.length ? { kind: 'section', startMs: at.startMs, endMs: at.endMs } : null);
        onSeek(ms);
    };

    const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
        const { px, py, ms, view } = pointAt(e);
        const drag = dragRef.current;
        if (!drag) {
            // On hover only the cursor changes (and the Blade's line moves).
            const lane = laneAt(py);
            const clip = axis.extras.length ? extraAt(axis, view) : null;
            if (clip) {
                if (tool === 'blade') setBladeAt(null);
                let cursor = 'pointer';
                const name = clipName(clip.id ?? '');
                let title = `${name}: click to see it in the preview; Delete takes it out`;
                if (!locked && (lane === 'v1' || lane === 'a1')) {
                    if (clip.kind === 'teaser' && tool === 'blade') {
                        cursor = 'crosshair';
                        title = `${name}: click to cut it in two there (between words unless Option (Alt) is held or Snap is off)`;
                    } else if (clip.kind === 'teaser' && tool === 'select' && clip.lengthMs * pxPerMs >= PIECE_GRAB_PX && teaserEdgeAt(axis, view, EDGE_PX / pxPerMs)) {
                        cursor = 'ew-resize';
                        title = 'Drag to trim the clip (it stops between words unless Option (Alt) is held or Snap is off)';
                    } else if (lane === 'v1' && tool === 'select') {
                        cursor = 'grab';
                        title = `${name}: click to see it in the preview, drag it anywhere on V1${clip.kind === 'teaser' ? ', drag an end to trim it, the Blade cuts it' : ''}`;
                    }
                }
                e.currentTarget.style.cursor = cursor;
                e.currentTarget.title = title;
                return;
            }
            let cursor = 'pointer';
            if (tool === 'blade' && (lane === 'v1' || lane === 'a1')) {
                cursor = locked ? 'not-allowed' : 'crosshair';
                if (!locked) setBladeAt(place(ms, e.altKey, words, [0, totalMs], [0, totalMs], [[timeOf(video)], edgesOfWords, edgesOfCuts, splits]).ms);
            } else if (lane === 'v1' || lane === 'a1') {
                if (tool === 'blade') setBladeAt(null);
                const end = !locked ? pieceEnd(view) : null;
                if (end) {
                    cursor = 'ew-resize';
                    const hidden = hiddenAt(axis.pieces[end.index], end.edge);
                    e.currentTarget.title = hidden
                        ? `${cutLabel(cuts, hidden.startMs, hidden.endMs)}. Drag the edge to bring it back or cut more (it stops between words unless Option (Alt) is held or Snap is off); click to choose it; double-click to bring it all back.`
                        : 'Drag the edge in to cut more (it stops between words unless Option (Alt) is held or Snap is off).';
                    e.currentTarget.style.cursor = cursor;
                    return;
                }
                if (!locked && ((lane === 'v1' && trimAt(ms)) || edgeAt(grabbable, ms, EDGE_PX / pxPerMs))) cursor = 'ew-resize';
                else if (lane === 'v1' && !locked && split?.onOrder && axis.sections.length > 1) cursor = 'grab';
                else if (!cutAt(pickable, ms) && lane === 'a1' && !locked) cursor = 'text';
            } else if (tool === 'blade') setBladeAt(null);
            e.currentTarget.style.cursor = cursor;
            e.currentTarget.title = lane === 'cc' ? captionAt(ms)?.text ?? '' : '';
            return;
        }
        if (drag.kind === 'scrub') seekView(view);
        else if (drag.kind === 'clipTrim') {
            // As an end of a clip in the episode: it moves as far as the pointer has, between words unless Alt.
            const moved = drag.moved || Math.abs(px - drag.x0) >= CLICK_PX;
            if (!moved) return;
            const p = place(drag.from + (px - drag.x0) / pxPerMs, e.altKey, words, drag.limits, drag.limits, drag.targets);
            if (!drag.moved || p.ms !== drag.ms) setDrag({ ...drag, moved, ms: p.ms, guide: null, draft: trimClip(drag.base, drag.id, drag.edge, p.ms, totalMs) });
        } else if (drag.kind === 'clipMove') {
            const moved = drag.moved || Math.abs(px - drag.x0) >= CLICK_PX;
            if (moved) { e.currentTarget.style.cursor = 'grabbing'; setDrag({ ...drag, moved, viewMs: view }); }
        }
        else if (drag.kind === 'move') {
            const moved = drag.moved || Math.abs(px - drag.x0) >= CLICK_PX;
            if (moved) { e.currentTarget.style.cursor = 'grabbing'; setDrag({ ...drag, moved, viewMs: view }); }
        } else if (drag.kind === 'ripple') {
            // The edge moves as far as the pointer has (everything before it stays where it is), between words unless Alt.
            const moved = drag.moved || Math.abs(px - drag.x0) >= CLICK_PX;
            if (!moved) return;
            const p = place(drag.from + (px - drag.x0) / pxPerMs, e.altKey, words, drag.limits, drag.limits, drag.targets);
            if (!drag.moved || p.ms !== drag.ms || p.guide !== drag.guide) {
                setDrag({ ...drag, moved, ms: p.ms, guide: p.guide, draft: p.ms === drag.from ? drag.base : rippleTrim(drag.base, drag.piece, drag.edge, p.ms, totalMs) });
            }
        } else if (drag.kind === 'trim') {
            const p = place(ms, e.altKey, words, drag.limits, drag.limits, drag.targets);
            if (p.ms !== drag.ms || p.guide !== drag.guide) setDrag({ ...drag, ms: p.ms, guide: p.guide, draft: trimSection(drag.base, drag.section, drag.edge, p.ms) });
        } else if (drag.kind === 'edge') {
            const p = place(ms, e.altKey, drag.kept, drag.limits, drag.free, drag.targets);
            if (p.ms !== drag.ms || p.guide !== drag.guide) setDrag({ ...drag, ms: p.ms, guide: p.guide, draft: moveCutEdge(drag.base, drag.cut, drag.edge, p.ms) });
        } else if (drag.kind === 'range') {
            // Once sections move, a stretch is chosen within one section (the timeline shows them apart).
            const sec = axis.reordered ? sectionAt(splits, drag.anchor, totalMs) : { startMs: 0, endMs: totalMs };
            const p = place(Math.min(sec.endMs, Math.max(sec.startMs, ms)), e.altKey, keptAll, [sec.startMs, sec.endMs], [sec.startMs, sec.endMs], drag.targets);
            setDrag({ ...drag, ms: p.ms, guide: p.guide, moved: drag.moved || Math.abs(px - drag.x0) >= CLICK_PX });
        }
    };

    const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
        const drag = dragRef.current;
        if (!drag) return;
        if (drag.kind === 'edge') {
            const from = drag.edge === 'start' ? drag.cut.startMs : drag.cut.endMs;
            if (drag.ms !== from) {
                onCuts(drag.draft);
                const moved = drag.draft[drag.base.indexOf(drag.cut)];
                onSelect({ kind: 'cut', startMs: moved.startMs, endMs: moved.endMs });
            }
        } else if (drag.kind === 'trim') {
            if (drag.ms !== drag.from) onCuts(drag.draft);
        } else if (drag.kind === 'clipTrim') {
            const c = axis.extras.find(x => x.id === drag.id);
            if (drag.moved && drag.ms !== drag.from) { programme?.onClips(drag.draft); onSelect({ kind: 'clip', id: drag.id }); }
            else if (!drag.moved && c) selectClip(c, drag.atMs);
        } else if (drag.kind === 'clipMove') {
            e.currentTarget.style.cursor = 'grab';
            const c = axis.extras.find(x => x.id === drag.id);
            if (!drag.moved) { if (c) selectClip(c, drag.grabMs); }
            else if (programme) {
                const to = clipDrop(axis, programme.clips.clips.map(x => x.id), drag.id, drag.viewMs);
                programme.onClips(moveClip(programme.clips, drag.id, to));
                onSelect({ kind: 'clip', id: drag.id });
            }
        } else if (drag.kind === 'ripple') {
            if (drag.moved) {
                if (drag.ms !== drag.from) { onCuts(drag.draft); onSelect(null); }
            } else {
                const hidden = hiddenAt(drag.piece, drag.edge);
                if (hidden) onSelect({ kind: 'join', ...hidden });
                else clickV1(drag.lane, drag.srcMs);
            }
        } else if (drag.kind === 'move') {
            e.currentTarget.style.cursor = 'grab';
            if (!drag.moved) clickV1('v1', drag.srcMs);
            else {
                const to = dropPosition(axis, drag.from, drag.viewMs);
                const piece = axis.sections[drag.from];
                if (to !== drag.from) split?.onOrder?.(moveSection(axis.sections.map(sec => sec.section), axis.sections.length, drag.from, to));
                onSelect({ kind: 'section', startMs: piece.srcStart, endMs: piece.srcEnd });
            }
        } else if (drag.kind === 'range') {
            if (!drag.moved) { onSelect(null); onSeek(pointAt(e).ms); }
            else {
                const r = rangeOf(drag.anchor, drag.ms, totalMs);
                onSelect(r && { kind: 'range', ...r });
            }
        }
        setDrag(null);
    };

    // Double-click a cut to bring it back, as in the transcript.
    const onDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
        const { py, ms, view } = pointAt(e);
        if (locked || (laneAt(py) !== 'v1' && laneAt(py) !== 'a1') || (axis.extras.length && extraAt(axis, view))) return;
        // Item E13: at a join, everything cut there comes back.
        const end = pieceEnd(view);
        if (end) {
            const p = axis.pieces[end.index];
            if (hiddenAt(p, end.edge)) { onCuts(rippleTrim(cuts, p, end.edge, end.edge === 'end' ? p.reachEnd : p.reachStart, totalMs)); onSelect(null); }
            return;
        }
        const picked = cutAt(pickable, ms);
        if (picked) { onCuts(cuts.filter(c => c !== picked)); onSelect(null); }
    };

    // The selection as drawn: the range being dragged, or the one chosen.
    const range = drag?.kind === 'range' && drag.moved ? rangeOf(drag.anchor, drag.ms, totalMs)
        : selection?.kind === 'range' ? selection : null;
    const shownCut = drag?.kind === 'edge' ? drag.draft[drag.base.indexOf(drag.cut)] : selectedCut;
    const guide = drag && 'guide' in drag && drag.kind !== 'clipTrim' ? drag.guide : layerDrag?.moved ? layerDrag.guide : null;
    // Where a dragged section would land: its play position, and the line on the timeline where it goes in.
    const moving = drag?.kind === 'move' && drag.moved ? (() => {
        const to = dropPosition(axis, drag.from, drag.viewMs);
        const target = axis.sections[to];
        const lineMs = to <= drag.from ? target.viewStart : target.viewEnd;
        const piece = axis.sections[drag.from];
        return { to, lineMs, leftMs: drag.viewMs - drag.grabMs, lengthMs: piece.viewEnd - piece.viewStart, piece };
    })() : null;

    // The zoom slider runs from the whole recording to the closest, evenly in ratio.
    const span = Math.log(MAX_PX_PER_MS / fit);
    const slider = span > 0 ? Math.round(1000 * Math.log(pxPerMs / fit) / span) : 0;
    const reasonLabel = REASON_LABEL;
    // Item E13: what is cut at a join, chosen on the closed-up timeline; and bringing it all back, as dragging its edge
    // all the way out does (the kept stretch it hides beside, found again on the closed-up timeline).
    const joinSel = selection?.kind === 'join' ? selection : null;
    const bringBackJoin = (j: { startMs: number; endMs: number }) => {
        const atEnd = playAxis.pieces.find(p => p.srcEnd === j.startMs && p.reachEnd === j.endMs);
        const atStart = atEnd ? undefined : playAxis.pieces.find(p => p.srcStart === j.endMs && p.reachStart === j.startMs);
        if (atEnd) onCuts(rippleTrim(cuts, atEnd, 'end', atEnd.reachEnd, totalMs));
        else if (atStart) onCuts(rippleTrim(cuts, atStart, 'start', atStart.reachStart, totalMs));
        onSelect(null);
    };
    // Show cuts on or off, keeping the playhead where it is on screen (or a third of the way in).
    const toggleCuts = (on: boolean) => {
        const next = on ? sectionsAxis : playAxis;
        const t = timeOf(video);
        const nowX = (axis.toView(t) - startMs) * pxPerMs;
        const keepX = nowX >= 0 && nowX <= size.w ? nowX : size.w / 3;
        const nextFit = fitPxPerMs(next.lengthMs, size.w);
        setView(v => {
            const z = v.zoom === null ? nextFit : clampZoom(v.zoom, nextFit);
            return { zoom: v.zoom === null ? null : z, scrollPx: clampScroll(next.toView(t) * z - keepX, next.lengthMs, z, size.w) };
        });
        if (selection?.kind === 'cut' && !on) onSelect(null);
        setShowCuts(on);
    };
    // Item E14: where the second video is on the timeline, at `ms` into programme piece `piece`.
    const pieceView = (piece: number, ms: number) => {
        const c = axis.extras.find(x => pieceOf(x) === piece);
        return c ? c.viewStart + Math.max(0, Math.min(c.lengthMs, ms)) : null;
    };
    // What the chosen clip or label is on (null once it is gone), and taking it out (Delete): a clip with what is on
    // it, or a label.
    const chosenClip = selection && (selection.kind === 'clip' || selection.kind === 'label') ? axis.extras.find(c => c.id === selection.id) ?? null : null;
    const chosen = chosenClip ? programme?.clips.clips.find(c => c.id === chosenClip.id) ?? null : null;
    const chosenLabel = chosen ? programme?.clips.layers.find(l => l.anchor.clip === chosen.id) ?? null : null;
    const removeChosen = () => {
        if (!programme || !selection || locked) return;
        if (selection.kind === 'clip') programme.onClips(removeClip(programme.clips, selection.id));
        else if (selection.kind === 'label') programme.onClips(setLabel(programme.clips, selection.id, { on: false }));
        else return;
        onSelect(null);
    };
    // A dragged end of a kept stretch: how much it brings back (+) or cuts (−).
    const rippleBy = drag?.kind === 'ripple' && drag.moved ? (drag.edge === 'end' ? drag.ms - drag.from : drag.from - drag.ms) : null;

    return (
        <section aria-label="Timeline" className="h-full min-h-[210px] flex flex-col gap-1.5 rounded-lg bg-studio-page border border-studio-hairline p-2 select-none">
            {/* Tools: the tool, zoom, snapping, what is selected, and Split, on one line so the lanes
                never move under the pointer. */}
            <div className="flex items-center gap-2 text-xs whitespace-nowrap overflow-hidden">
                {(['select', 'blade'] as const).map(t => (
                    <button key={t} type="button" aria-pressed={tool === t} onClick={() => { setTool(t); setBladeAt(null); }}
                        title={t === 'select' ? 'Select (V): pick, drag and trim' : 'Blade (B): split where you click, between words unless Option (Alt) is held or Snap is off'}
                        className={tool === t
                            ? 'text-xs px-2 py-0.5 rounded border border-amber-400/60 text-amber-200 bg-amber-500/10 shrink-0'
                            : `${secondary} px-2 py-0.5 shrink-0`}>
                        {t === 'select' ? '▸ Select' : '✂ Blade'}
                    </button>
                ))}
                <button aria-label="Zoom out" title="Zoom out (−)" disabled={view.zoom === null} onClick={() => zoomBy(0.5)} className={`${secondary} px-2 py-0.5 shrink-0`}>−</button>
                <input type="range" aria-label="Zoom" min={0} max={1000} value={slider} disabled={span <= 0}
                    onChange={e => zoomAt(fit * Math.exp(Number(e.target.value) / 1000 * span))}
                    className="w-28 shrink-0 accent-amber-400" />
                <button aria-label="Zoom in" title="Zoom in (+)" disabled={pxPerMs >= MAX_PX_PER_MS} onClick={() => zoomBy(2)} className={`${secondary} px-2 py-0.5 shrink-0`}>+</button>
                <button onClick={() => setView({ zoom: null, scrollPx: 0 })} title={showCuts ? 'Show the whole recording' : 'Show the whole episode'} className={`${secondary} px-2 py-0.5 shrink-0`}>Fit</button>
                <span className="text-gray-400 w-10 shrink-0">{Math.round(pxPerMs / fit) >= 2 ? `${Math.round(pxPerMs / fit)}×` : 'whole'}</span>
                <label className="flex items-center gap-1 text-gray-300 shrink-0" title="On: the Blade and dragged edges snap to the playhead, word edges, cuts and splits, and stay between words. Off, or with Option (Alt) held: exactly where you point, even inside a word.">
                    <input type="checkbox" checked={snapOn} onChange={e => setSnapOn(e.target.checked)} className="accent-amber-400" /> Snap
                </label>
                <label className="flex items-center gap-1 text-gray-300 shrink-0"
                    title={showCuts ? 'Showing the whole recording, with what is cut hatched. Untick to see only what plays.' : 'Showing only what plays, with a marker where something is cut. Tick to see the whole recording, cuts and all.'}>
                    <input type="checkbox" checked={showCuts} onChange={e => toggleCuts(e.target.checked)} className="accent-amber-400" /> Show cuts
                </label>
                {range && (
                    <span className="flex items-center gap-2 pl-2 border-l border-studio-line min-w-0">
                        <span className="text-amber-200 truncate min-w-0">{preciseTime(range.startMs)}–{preciseTime(range.endMs)} ({((range.endMs - range.startMs) / 1000).toFixed(2)} s)</span>
                        <button onClick={() => { onCuts([...cuts, { startMs: range.startMs, endMs: range.endMs, reason: 'manual' }]); onSelect(null); }} className={`${secondary} px-2 py-0.5 shrink-0`} title="Cut this stretch (Delete)">✂ Cut</button>
                        <button onClick={() => onHear(range.startMs, range.endMs)} title="Play this stretch" className={`${secondary} px-2 py-0.5 shrink-0`}>▶ Play</button>
                        {programme && <MakeTeaser programme={programme} stretch={range} disabled={locked} />}
                        <button onClick={() => onSelect(null)} aria-label="Clear the selection" title="Clear the selection (Esc)" className={`${secondary} px-2 py-0.5 shrink-0`}>×</button>
                    </span>
                )}
                {shownCut && (
                    <span className="flex items-center gap-2 pl-2 border-l border-studio-line min-w-0">
                        <span className="text-amber-200 truncate min-w-0">Cut {preciseTime(shownCut.startMs)}–{preciseTime(shownCut.endMs)} ({((shownCut.endMs - shownCut.startMs) / 1000).toFixed(2)} s, {reasonLabel[shownCut.reason]})</span>
                        {selectedCut && !drag && <>
                            <button onClick={() => onHear(Math.max(0, selectedCut.startMs - 2000), selectedCut.endMs + 2000)} title="Play from 2 s before the cut to 2 s after it, the cut included" className={`${secondary} px-2 py-0.5 shrink-0`}>▶ Hear</button>
                            <button onClick={() => { onCuts(cuts.filter(c => c !== selectedCut)); onSelect(null); }} disabled={locked} title="Bring this cut back (or double-click it)" className={`${secondary} px-2 py-0.5 shrink-0`}>Bring back</button>
                            <button onClick={() => onSelect(null)} aria-label="Clear the selection" title="Clear the selection (Esc)" className={`${secondary} px-2 py-0.5 shrink-0`}>×</button>
                        </>}
                    </span>
                )}
                {joinSel && (
                    <span className="flex items-center gap-2 pl-2 border-l border-studio-line min-w-0">
                        <span className="text-amber-200 truncate min-w-0">{cutLabel(cuts, joinSel.startMs, joinSel.endMs)}</span>
                        <button onClick={() => onHear(Math.max(0, joinSel.startMs - 2000), joinSel.endMs + 2000)} title="Play from 2 s before to 2 s after, what is cut included" className={`${secondary} px-2 py-0.5 shrink-0`}>▶ Hear</button>
                        <button onClick={() => bringBackJoin(joinSel)} disabled={locked} title="Bring all of it back (or double-click the marker)" className={`${secondary} px-2 py-0.5 shrink-0`}>Bring back</button>
                        <button onClick={() => onSelect(null)} aria-label="Clear the selection" title="Clear the selection (Esc)" className={`${secondary} px-2 py-0.5 shrink-0`}>×</button>
                    </span>
                )}
                {selectedSection && split && (() => {
                    const share = cutShare(cuts, selectedSection);
                    return (
                        <span className="flex items-center gap-2 pl-2 border-l border-studio-line min-w-0">
                            <span className="text-amber-200 truncate min-w-0">
                                Section {preciseTime(selectedSection.startMs)}–{preciseTime(selectedSection.endMs)} ({((selectedSection.endMs - selectedSection.startMs) / 1000).toFixed(2)} s{share >= 0.999 ? ', cut' : share > 0 ? `, ${Math.round(share * 100)}% cut` : ''})
                            </span>
                            {share < 0.999 && (
                                <button onClick={() => split.onCutSection(selectedSection)} disabled={locked} title="Cut this section (Delete)" className={`${secondary} px-2 py-0.5 shrink-0`}>Cut section</button>
                            )}
                            {share > 0 && (
                                <button onClick={() => split.onRestoreSection(selectedSection)} disabled={locked} title="Bring this section back" className={`${secondary} px-2 py-0.5 shrink-0`}>Bring back</button>
                            )}
                            {programme && <MakeTeaser programme={programme} stretch={selectedSection} disabled={locked} />}
                            <button onClick={() => onSelect(null)} aria-label="Clear the selection" title="Clear the selection (Esc)" className={`${secondary} px-2 py-0.5 shrink-0`}>×</button>
                        </span>
                    );
                })()}
                {/* Spec 022: the chosen clip, or its label. */}
                {programme && chosenClip && chosen?.kind === 'recording' && selection?.kind === 'clip' && (
                    <span className="flex items-center gap-2 pl-2 border-l border-studio-line min-w-0">
                        <span className="text-amber-200 truncate min-w-0">
                            {clipName(chosen.id)} · {preciseTime(chosen.inMs)}–{preciseTime(chosen.outMs)} of the recording ({((chosen.outMs - chosen.inMs) / 1000).toFixed(1)} s)
                        </span>
                        <button onClick={() => cueClip(chosenClip, 0, true)} title="Play this clip" className={`${secondary} px-2 py-0.5 shrink-0`}>▶ Play</button>
                        <button onClick={() => { onSelect(null); onSeek(chosen.inMs); }} title="Go to where it is in the episode" className={`${secondary} px-2 py-0.5 shrink-0`}>In the episode</button>
                        <button onClick={() => { const next = duplicateClip(programme.clips, chosen.id); if (next !== programme.clips) programme.onClips(next); }} disabled={locked || programme.clips.clips.length >= MAX_CLIPS}
                            title="A copy right after it, with its label and sounds (⌘D or Ctrl+D)" className={`${secondary} px-2 py-0.5 shrink-0`}>Duplicate</button>
                        {!chosenLabel && (
                            <button onClick={() => programme.onClips(setLabel(programme.clips, chosen.id, { on: true }))} disabled={locked}
                                title={'Put the "In this episode" label on it'} className={`${secondary} px-2 py-0.5 shrink-0`}>+ Label</button>
                        )}
                        <button onClick={removeChosen} disabled={locked} title="Take this clip out, with what is on it (Delete)" className={`${secondary} px-2 py-0.5 shrink-0`}>Remove</button>
                        <button onClick={() => onSelect(null)} aria-label="Clear the selection" title="Clear the selection (Esc)" className={`${secondary} px-2 py-0.5 shrink-0`}>×</button>
                    </span>
                )}
                {programme && chosen && selection?.kind === 'label' && chosenLabel && (
                    <TagEditor key={`${chosen.id}-${chosenLabel.fields.speaker}`} name={chosenLabel.fields.speaker} on={clipName(chosen.id)} disabled={locked}
                        onName={name => programme.onClips(setLabel(programme.clips, chosen.id, { speaker: name }))}
                        onRemove={removeChosen} onClose={() => onSelect(null)} />
                )}
                {programme && chosenClip && (chosen?.kind === 'intro' || chosen?.kind === 'outro') && selection?.kind === 'clip' && (
                    <span className="flex items-center gap-2 pl-2 border-l border-studio-line min-w-0">
                        <span className="text-violet-200 truncate min-w-0">
                            {clipName(chosen.id)} ({(chosenClip.lengthMs / 1000).toFixed(1)} s)
                        </span>
                        <button onClick={() => cueClip(chosenClip, 0, true)} title={`Play the ${chosen.kind}`} className={`${secondary} px-2 py-0.5 shrink-0`}>▶ Play</button>
                        <button onClick={programme.onParts} title={`Choose another ${chosen.kind} for this episode (the Parts panel)`} className={`${secondary} px-2 py-0.5 shrink-0`}>Change</button>
                        {!chosenLabel && (
                            <button onClick={() => programme.onClips(setLabel(programme.clips, chosen.id, { on: true }))} disabled={locked}
                                title={'Put an "In this episode" label on it'} className={`${secondary} px-2 py-0.5 shrink-0`}>+ Label</button>
                        )}
                        <button onClick={removeChosen} disabled={locked} title={`No ${chosen.kind} in this episode (Delete; the Parts panel puts it back)`} className={`${secondary} px-2 py-0.5 shrink-0`}>Remove</button>
                        <button onClick={() => onSelect(null)} aria-label="Clear the selection" title="Clear the selection (Esc)" className={`${secondary} px-2 py-0.5 shrink-0`}>×</button>
                    </span>
                )}
                {selectedLayerShown && (selectedBounds || selectedEnd) && (
                    <span className="flex items-center gap-2 pl-2 border-l border-studio-line min-w-0">
                        <span className="text-amber-200 truncate min-w-0" title={placedName(selectedLayerShown)}>
                            {isSound(selectedLayerShown) ? (selectedLayerShown.track === SOUND_TRACK.music ? 'Music' : 'Effect') : layerKind(selectedLayerShown)} “{placedName(selectedLayerShown)}”
                            {selectedBounds ? <>{' '}{preciseTime(selectedBounds.span.startMs)}–{preciseTime(selectedBounds.span.endMs)} in the edit ({((selectedBounds.span.endMs - selectedBounds.span.startMs) / 1000).toFixed(1)} s)</>
                                : ` over the video's last ${Math.round(selectedLayerShown.durationMs / 1000)} s`}
                        </span>
                        {(isSound(selectedLayerShown) ? onSounds : onLayers) && !layerDrag && (
                            <button onClick={() => {
                                if (isSound(selectedLayerShown)) onSounds?.(sounds.filter(s => s.id !== selectedLayerShown.id));
                                else onLayers?.(layers.filter(l => l.id !== selectedLayerShown.id));
                                onSelectLayer?.(null);
                            }}
                                title="Remove it (Delete)" className={`${secondary} px-2 py-0.5 shrink-0`}>Remove</button>
                        )}
                        <button onClick={() => onSelectLayer?.(null)} aria-label="Clear the selection" title="Clear the selection (Esc)" className={`${secondary} px-2 py-0.5 shrink-0`}>×</button>
                    </span>
                )}
                <span className="grow" />
                {programme && axis.extras.length > 0 && (
                    <button onClick={() => programme.control.play(0)} title="Play the whole video from the start: teasers, intro, episode and outro" className={`${secondary} px-2 py-0.5 shrink-0`}>▶ Whole video</button>
                )}
                {split && <SplitButton split={split} video={video} totalMs={totalMs} disabled={locked} />}
            </div>

            <div className="flex flex-1 min-h-0">
                {/* Track headers. */}
                <div style={{ width: HEADER_W }} className="shrink-0 text-2xs text-gray-300">
                    <div style={{ height: RULER_H }} />
                    <div style={{ height: LANE_H }} className="flex items-center gap-1 pr-2">
                        <span className="grow truncate" title="Text over the picture (the On screen panel)">V3 Text</span>
                    </div>
                    <div style={{ height: LANE_H }} className="flex items-center gap-1 pr-2">
                        <span className="grow truncate" title="Pictures and video over the episode (the Media and On screen panels)">V2 Pictures</span>
                        <button type="button" aria-pressed={overlaysHidden} onClick={() => onOverlaysHidden?.(!overlaysHidden)}
                            aria-label={overlaysHidden ? 'Show the on-screen items in the preview' : 'Hide the on-screen items in the preview'}
                            title={overlaysHidden ? 'Hidden in the preview (the render still has them)' : 'Hide in the preview'} className={iconButton}>
                            {overlaysHidden ? <EyeOff size={13} /> : <Eye size={13} />}
                        </button>
                    </div>
                    <div style={{ height: V1_H }} className="flex flex-col justify-center gap-0.5 pr-2">
                        <div className="flex items-center gap-1">
                            <span className="grow truncate" title="The video: teasers, intro, the episode and outro">V1 Video</span>
                            <button type="button" aria-pressed={locked} onClick={() => setLocked(l => !l)}
                                aria-label={locked ? 'Unlock the episode' : 'Lock the episode'}
                                title={locked ? 'Locked: cuts cannot be dragged or made on the timeline' : 'Lock, so the timeline cannot change the cuts'} className={iconButton}>
                                {locked ? <Lock size={13} /> : <LockOpen size={13} />}
                            </button>
                        </div>
                        <div className="flex gap-1 flex-wrap">
                            {Object.entries(colors).map(([speaker, color]) => (
                                <span key={speaker} title={speaker} className="inline-block w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: color }} />
                            ))}
                        </div>
                    </div>
                    <div style={{ height: CC_H, marginTop: CC_TOP - V1_TOP - V1_H }} className="flex items-center gap-1 pr-2">
                        <span className="grow truncate" title="The YouTube caption track (the Captions panel): not burned in">CC Captions</span>
                        <button type="button" aria-pressed={captionsShown} onClick={() => onCaptionsShown?.(!captionsShown)}
                            aria-label={captionsShown ? 'Hide the captions on the preview' : 'Show the captions on the preview'}
                            title={captionsShown ? 'Shown on the preview (CC)' : 'Show on the preview (CC)'} className={iconButton}>
                            {captionsShown ? <Captions size={13} /> : <CaptionsOff size={13} />}
                        </button>
                    </div>
                    <div style={{ height: a1H, marginTop: A1_TOP - CC_TOP - CC_H }} className="flex items-start gap-1 pr-2 pt-1">
                        <span className="grow truncate">A1 Voice</span>
                        <button type="button" aria-pressed={muted}
                            onClick={() => toggleMuted(video.current)}
                            aria-label={muted ? 'Unmute the preview' : 'Mute the preview'} title={muted ? 'Muted in the preview' : 'Mute the preview'} className={iconButton}>
                            {muted ? <VolumeX size={13} /> : <Volume2 size={13} />}
                        </button>
                    </div>
                    {SOUND_LANES.map(track => {
                        const off = mutedTracks.includes(track);
                        const label = SOUND_TRACK_LABELS[track];
                        return (
                            <div key={track} style={{ height: LANE_H }} className="flex items-center gap-1 pr-2">
                                <span className="grow truncate" title={track === SOUND_TRACK.music ? 'Music beds (the Media panel)' : 'Effects and stingers (the Media panel)'}>{label}</span>
                                <button type="button" aria-pressed={off}
                                    onClick={() => onMutedTracks?.(off ? mutedTracks.filter(t => t !== track) : [...mutedTracks, track])}
                                    aria-label={off ? `Unmute ${label} in the preview` : `Mute ${label} in the preview`}
                                    title={off ? 'Muted in the preview (the render still has it)' : 'Mute in the preview'} className={iconButton}>
                                    {off ? <VolumeX size={13} /> : <Volume2 size={13} />}
                                </button>
                            </div>
                        );
                    })}
                </div>

                {/* The lanes: a scroller as wide as the recording, with what is in view drawn at its left edge. */}
                <div
                    ref={scrollRef}
                    className="relative flex-1 min-w-0 overflow-x-auto overflow-y-hidden rounded"
                    onScroll={e => {
                        // Scrolled by hand (the scrollbar, a trackpad): the view follows. Scrolls this
                        // component makes itself already match.
                        const left = e.currentTarget.scrollLeft;
                        if (Math.abs(scrollPx - left) < 0.5) return;
                        handScrolledAt.current = Date.now();
                        setView(v => ({ ...v, scrollPx: left }));
                    }}
                >
                    <div style={{ width: contentW, height: A1_TOP + a1H + soundsH }} className="relative">
                        <div className="sticky left-0 top-0" style={{ width: size.w, height: A1_TOP + a1H + soundsH }}>
                            <canvas ref={canvasRef} className="absolute inset-0" style={{ width: size.w, height: A1_TOP + a1H }} />
                            <div
                                ref={lanesRef}
                                role="application"
                                aria-label={showCuts
                                    ? "Timeline lanes: click to jump there, drag on the waveform to select a stretch of time, drag a cut's edge to trim it, double-click a cut to bring it back"
                                    : 'Timeline lanes, only what plays: click to jump there, drag on the waveform to select a stretch of time, drag the end of a clip out to bring back what was cut there or in to cut more, double-click a marker to bring back what was cut there'}
                                className="absolute inset-0 touch-none"
                                onPointerDown={onPointerDown}
                                onPointerMove={onPointerMove}
                                onPointerUp={onPointerUp}
                                onPointerCancel={() => setDrag(null)}
                                onDoubleClick={onDoubleClick}
                                onDragOver={e => { if (onDropMedia && e.dataTransfer.types.includes(BIN_DRAG_TYPE)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } }}
                                onDrop={e => {
                                    const id = e.dataTransfer.getData(BIN_DRAG_TYPE);
                                    if (!id || !onDropMedia) return;
                                    e.preventDefault();
                                    // Spec 022: onto the clip there, when it is not the episode.
                                    const p = pointAt(e), onto = axis.extras.length ? soundPlace(axis, p.view) : null;
                                    onDropMedia(id, p.ms, onto && 'clip' in onto ? onto : undefined);
                                }}
                            >
                                {/* What the transitions overlap: the end of one part and the start of the next. */}
                                {overlaps.filter(o => shown(o.fromMs, o.toMs)).map(o => (
                                    <div key={`${o.fromMs}-${o.toMs}`} aria-hidden className="absolute pointer-events-none bg-amber-300/15 border-x border-amber-300/40"
                                        style={{ left: xs(o.fromMs), width: Math.max(1, spanPx(o.fromMs, o.toMs)), top: V1_TOP, bottom: 0 }} />
                                ))}

                                {/* Each split's transition: click to choose one in the Transitions panel. */}
                                {onJoin && transitions.filter(t => shown(t.splitMs, t.splitMs)).map(t => (
                                    <button
                                        key={t.splitMs}
                                        type="button"
                                        aria-label={`Transition at ${tickLabel(t.splitMs)}: ${t.label ?? 'straight cut'}`}
                                        title={`${t.label ? `${t.label}${t.playing ? '' : ' (no room: plays as a straight cut)'}` : 'Straight cut'}. Click to choose the transition.`}
                                        onPointerDown={e => e.stopPropagation()}
                                        onClick={() => onJoin(t.splitMs)}
                                        className={`absolute w-4 h-4 rounded-full text-[10px] leading-4 text-center ${t.label
                                            ? t.playing ? 'bg-amber-400 text-black' : 'bg-amber-900 text-amber-200 ring-1 ring-amber-400'
                                            : 'bg-studio-sunk text-gray-300 ring-1 ring-white/40 hover:ring-amber-300'}`}
                                        style={{ left: xs(t.splitMs) - 8, top: V1_TOP + 2 }}
                                    >⧓</button>
                                ))}

                                {/* The selected section. */}
                                {selectedSection && (() => {
                                    const sec = axis.sections.find(v => v.srcStart === selectedSection.startMs && v.srcEnd === selectedSection.endMs);
                                    return sec && (
                                        <div aria-hidden className="absolute pointer-events-none rounded-sm ring-2 ring-amber-300/80 bg-amber-300/5"
                                            style={{ left: x(sec.viewStart) - (sec.viewEnd > sec.viewStart ? 0 : 3), width: Math.max(6, (sec.viewEnd - sec.viewStart) * pxPerMs), top: V1_TOP, bottom: 1 }} />
                                    );
                                })()}

                                {/* Item E13: a section cut whole has nothing on the closed-up timeline: a marker where it would play. */}
                                {axis.collapsed && axis.sections.filter(sec => sec.viewEnd <= sec.viewStart && sec.viewStart >= startMs && sec.viewStart <= endMs).map(sec => (
                                    <button
                                        key={`cut-${sec.section}`}
                                        type="button"
                                        aria-label={`Section ${tickLabel(sec.srcStart)}–${tickLabel(sec.srcEnd)} is cut whole: choose it`}
                                        title={`Section ${preciseTime(sec.srcStart)}–${preciseTime(sec.srcEnd)} is cut whole. Click to choose it, then Bring back.`}
                                        onPointerDown={e => e.stopPropagation()}
                                        onClick={() => onSelect({ kind: 'section', startMs: sec.srcStart, endMs: sec.srcEnd })}
                                        className="absolute h-4 px-1 rounded-sm text-[9px] leading-4 bg-red-500/90 text-white hover:bg-red-400"
                                        style={{ left: x(sec.viewStart) - 8, top: V1_TOP + THUMB_H - 18 }}
                                    >✂</button>
                                ))}

                                {/* V3 and V2: the layers. Click to select; drag to move; drag an end to trim. */}
                                {/* A graphic pinned to the whole video's end (the end screen) on V3 over its last seconds:
                                    click to select it, Delete or Remove takes it off. */}
                                {shownLayers.map(l => {
                                    if (!atEnd(l)) return null;
                                    const v = endView(l.anchor, l.durationMs, lengthMs);
                                    if (v.endMs < startMs || v.startMs > endMs) return null;
                                    return (
                                        <div key={l.id} role="button" tabIndex={-1}
                                            aria-label={`${layerKind(l)}: ${layerName(l)} over the video's last seconds`}
                                            title={`${layerName(l)}: over the video's last ${Math.round(l.durationMs / 1000)} s. Click to select; Delete takes it off`}
                                            onPointerDown={e => onLayerDown(e, l, 'move')}
                                            className={`absolute rounded-sm bg-amber-400/80 ${overlaysHidden ? 'opacity-30' : ''} ${l.id === selectedLayer ? 'ring-2 ring-white' : ''} cursor-pointer overflow-hidden`}
                                            style={{ left: x(v.startMs), width: Math.max(4, (v.endMs - v.startMs) * pxPerMs), top: V3_TOP + 3, height: LANE_H - 6 }}>
                                            <span className="pointer-events-none px-1 text-[11px] leading-[12px] text-black font-medium whitespace-nowrap">{layerName(l)}</span>
                                        </div>
                                    );
                                })}
                                {shownLayers.map(l => {
                                    const b = layerBounds(l, clips, editedMs);
                                    if (!b || !shown(b.fromMs, b.toMs)) return null;
                                    // A picture on a higher track (the logo bug, item E6) is a thin strip along the top of V2, so a
                                    // whole-episode logo never covers the b-roll under it.
                                    const thin = l.kind !== 'text' && l.kind !== 'graphic' && l.kind !== 'highlight' && l.track >= TRACK.logo;
                                    // A graphic (spec 021) sits on V3 with the text it stands beside; a highlight (item M3)
                                    // on its own thin lane just above V1, rose, amber while it cannot be saved as it is.
                                    const [top, height] = l.kind === 'highlight' ? [HL_TOP + 2, HL_H - 4]
                                        : l.kind === 'text' || l.kind === 'graphic' ? [V3_TOP + 3, LANE_H - 6] : thin ? [V2_TOP + 1, 4] : [V2_TOP + 6, LANE_H - 8];
                                    const isSel = l.id === selectedLayer;
                                    const issue = l.kind === 'highlight' ? highlightIssues?.get(l.id) : undefined;
                                    const color = l.kind === 'highlight' ? (issue ? 'bg-amber-400/90' : 'bg-rose-400/80') : l.kind === 'graphic' ? 'bg-amber-400/80' : l.kind === 'text' ? 'bg-violet-400/80' : l.kind === 'video' ? 'bg-emerald-400/80' : 'bg-sky-400/80';
                                    const handles = { onPointerMove: onLayerMove, onPointerUp: onLayerUp, onPointerCancel: () => setLayerDrag(null) };
                                    return (
                                        <div
                                            key={l.id}
                                            role="button"
                                            tabIndex={-1}
                                            aria-label={`${layerKind(l)}: ${layerName(l)} at ${tickLabel(b.fromMs)}`}
                                            title={issue ? `${layerName(l)} — ${issue}` : `${layerName(l)}: drag to move, drag an end to trim`}
                                            onPointerDown={e => onLayerDown(e, l, 'move')}
                                            {...handles}
                                            className={`absolute rounded-sm ${color} ${overlaysHidden ? 'opacity-30' : ''} ${isSel ? 'ring-2 ring-white' : ''} ${onLayers ? 'cursor-grab' : 'cursor-pointer'} overflow-hidden`}
                                            style={{ left: xs(b.fromMs), width: Math.max(4, wide(b.fromMs, b.toMs)), top, height }}
                                        >
                                            {!thin && l.kind !== 'highlight' && <span className="pointer-events-none px-1 text-[11px] leading-[12px] text-black font-medium whitespace-nowrap">{layerName(l)}</span>}
                                            {onLayers && (b.toMs - b.fromMs) * pxPerMs >= 14 && (['start', 'end'] as const).map(edge => (
                                                <span key={edge} role="presentation" onPointerDown={e => onLayerDown(e, l, edge)} {...handles}
                                                    className={`absolute top-0 bottom-0 w-1.5 cursor-ew-resize ${isSel ? 'bg-white' : 'hover:bg-white/70'}`}
                                                    style={{ [edge === 'start' ? 'left' : 'right']: 0 }} />
                                            ))}
                                        </div>
                                    );
                                })}

                                {/* A2 and A3: music and effects (item E7). Click to select; drag to move; drag an end to trim. */}
                                {SOUND_LANES.map((track, i) => (
                                    <div key={track} aria-hidden className={`absolute left-0 right-0 pointer-events-none ${i % 2 ? 'bg-white/[0.02]' : 'bg-white/[0.04]'} border-t border-studio-hairline`}
                                        style={{ top: soundTop(track), height: LANE_H }} />
                                ))}
                                {shownSounds.map(s => {
                                    const b = layerBounds(s, clips, editedMs);
                                    if (!b || !shown(b.fromMs, b.toMs)) return null;
                                    const isSel = s.id === selectedLayer;
                                    const handles = { onPointerMove: onLayerMove, onPointerUp: onLayerUp, onPointerCancel: () => setLayerDrag(null) };
                                    const muted = mutedTracks.includes(s.track);
                                    return (
                                        <div
                                            key={s.id}
                                            role="button"
                                            tabIndex={-1}
                                            aria-label={`${s.track === SOUND_TRACK.music ? 'Music' : 'Effect'}: ${s.media.name} at ${tickLabel(b.fromMs)}`}
                                            title={`${s.media.name}${s.duck ? ' (ducked under the voice)' : ''}: drag to move, drag an end to trim`}
                                            onPointerDown={e => onLayerDown(e, s, 'move')}
                                            {...handles}
                                            className={`absolute rounded-sm ${s.track === SOUND_TRACK.music ? 'bg-rose-400/80' : 'bg-orange-300/80'} ${muted ? 'opacity-30' : ''} ${isSel ? 'ring-2 ring-white' : ''} ${onSounds ? 'cursor-grab' : 'cursor-pointer'} overflow-hidden`}
                                            style={{ left: xs(b.fromMs), width: Math.max(4, wide(b.fromMs, b.toMs)), top: soundTop(s.track) + 3, height: LANE_H - 6 }}
                                        >
                                            <span className="pointer-events-none px-1 text-[11px] leading-[14px] text-black font-medium whitespace-nowrap">{s.duck ? '↓ ' : ''}{s.media.name}</span>
                                            {onSounds && (b.toMs - b.fromMs) * pxPerMs >= 14 && (['start', 'end'] as const).map(edge => (
                                                <span key={edge} role="presentation" onPointerDown={e => onLayerDown(e, s, edge)} {...handles}
                                                    className={`absolute top-0 bottom-0 w-1.5 cursor-ew-resize ${isSel ? 'bg-white' : 'hover:bg-white/70'}`}
                                                    style={{ [edge === 'start' ? 'left' : 'right']: 0 }} />
                                            ))}
                                        </div>
                                    );
                                })}

                                {/* Spec 022: the sounds on the other clips, where they play on the whole video. */}
                                {clipSounds.map(s => {
                                    const v = clipDrag?.id === s.id ? { fromMs: clipDrag.from, toMs: clipDrag.to } : clipSoundView(axis, s);
                                    if (!v || v.toMs < startMs || v.fromMs > endMs) return null;
                                    const isSel = s.id === selectedLayer;
                                    const handles = { onPointerMove: onClipSoundMove, onPointerUp: onClipSoundUp, onPointerCancel: () => setClipDrag(null) };
                                    const on = axis.extras.find(c => c.id === s.anchor.clip);
                                    return (
                                        <div
                                            key={s.id}
                                            role="button"
                                            tabIndex={-1}
                                            aria-label={`${s.track === SOUND_TRACK.music ? 'Music' : 'Effect'}: ${s.media.name} on ${on ? clipNames[axis.extras.indexOf(on)] : 'a clip'}`}
                                            title={`${s.media.name}${s.duck ? ' (ducked under the voice)' : ''}, on ${on ? clipNames[axis.extras.indexOf(on)] : 'a clip'}: drag to move (onto any clip, or the episode), drag an end to trim`}
                                            onPointerDown={e => onClipSoundDown(e, s, 'move')}
                                            {...handles}
                                            className={`absolute rounded-sm ${s.track === SOUND_TRACK.music ? 'bg-rose-400/80' : 'bg-orange-300/80'} ${mutedTracks.includes(s.track) ? 'opacity-30' : ''} ${isSel ? 'ring-2 ring-white' : ''} ${onAllSounds ? 'cursor-grab' : 'cursor-pointer'} overflow-hidden`}
                                            style={{ left: x(v.fromMs), width: Math.max(4, (v.toMs - v.fromMs) * pxPerMs), top: soundTop(s.track) + 3, height: LANE_H - 6 }}
                                        >
                                            <span className="pointer-events-none px-1 text-[11px] leading-[14px] text-black font-medium whitespace-nowrap">{s.duck ? '↓ ' : ''}{s.media.name}</span>
                                            {onAllSounds && (v.toMs - v.fromMs) * pxPerMs >= 14 && (['start', 'end'] as const).map(edge => (
                                                <span key={edge} role="presentation" onPointerDown={e => onClipSoundDown(e, s, edge)} {...handles}
                                                    className={`absolute top-0 bottom-0 w-1.5 cursor-ew-resize ${isSel ? 'bg-white' : 'hover:bg-white/70'}`}
                                                    style={{ [edge === 'start' ? 'left' : 'right']: 0 }} />
                                            ))}
                                        </div>
                                    );
                                })}

                                {/* Splits: a handle on the ruler removes one (not while locked). */}
                                {!locked && splits.filter(s => shown(s, s)).map(s => (
                                    <button
                                        key={s}
                                        type="button"
                                        aria-label={`Remove the split at ${tickLabel(s)}`}
                                        title={`Split at ${tickLabel(s)}: click to remove it`}
                                        onPointerDown={e => e.stopPropagation()}
                                        onClick={() => split?.onRemoveSplit(s)}
                                        className="absolute w-3 h-3 rounded-full bg-white text-[8px] leading-3 text-black"
                                        style={{ left: xs(s) - 6, top: RULER_H - 13 }}
                                    >×</button>
                                ))}

                                {/* Spec 022: each clip's "In this episode" label on V3, drawn as the render lays it: click to choose it
                                    (its name can be changed, or it taken off). */}
                                {programme && pclips && pclips.layers.map(l => {
                                    const c = axis.extras.find(x => x.id === l.anchor.clip);
                                    if (!c) return null;
                                    const from = c.viewStart + l.anchor.ms, len = Math.min(l.durationMs, c.lengthMs - l.anchor.ms);
                                    if (len <= 0 || from > endMs || from + len < startMs) return null;
                                    const isSel = selection?.kind === 'label' && selection.id === c.id;
                                    const w = Math.max(6, len * pxPerMs - 2);
                                    return (
                                        <button
                                            key={l.id}
                                            type="button"
                                            aria-label={`The "In this episode" label on ${clipName(c.id ?? '')}: ${l.fields.speaker}`}
                                            title={`"In this episode" label${l.fields.speaker ? `: ${l.fields.speaker}` : ''}. Click to change its words in Properties, or take it off.`}
                                            onPointerDown={e => e.stopPropagation()}
                                            onClick={() => { onSelectLayer?.(null); if (c.id) onSelect({ kind: 'label', id: c.id }); cueClip(c, l.anchor.ms); }}
                                            className={`absolute flex items-stretch overflow-hidden rounded-sm text-left ${isSel ? 'ring-2 ring-white' : 'hover:ring-1 hover:ring-amber-200'}`}
                                            style={{ left: x(from) + 1, width: w, top: V3_TOP + 2, height: LANE_H - 4, background: 'rgba(42,21,82,0.92)' }}
                                        >
                                            <span className="shrink-0 w-[3px]" style={{ background: TEASER }} />
                                            {w > 40 && (
                                                <span className="flex items-center gap-1 px-1 whitespace-nowrap text-[11px] leading-none">
                                                    <span className="font-black tracking-wider" style={{ color: TEASER }}>{l.fields.label ?? LABEL_TEXT}</span>
                                                    {l.fields.speaker && <span className="font-semibold text-white">{l.fields.speaker}</span>}
                                                </span>
                                            )}
                                        </button>
                                    );
                                })}

                                {/* Spec 022: a marker at each change between clips; click it for its transition. */}
                                {programme?.onClipJoin && (programme.pieces ?? []).slice(1).map(p => {
                                    const c = axis.extras.find(x => x.id === p.id);
                                    const at = p.kind === 'episode' ? axis.leadMs : c ? c.viewStart + (c.joinMs ?? 0) / 2 : null;
                                    if (at === null || at < startMs || at > endMs) return null;
                                    const plays = p.transition !== 'cut';
                                    return (
                                        <button key={`change-${p.id}`} type="button" aria-label={`The transition into ${clipName(p.id)}`}
                                            title={`Into ${clipName(p.id)}: ${plays ? TRANSITION_LABELS[p.transition] : 'a straight cut'}. Click to change it.`}
                                            onPointerDown={e => e.stopPropagation()}
                                            onClick={() => programme.onClipJoin?.(p.id)}
                                            className={`absolute w-3 h-3 rotate-45 rounded-[2px] border ${plays ? 'bg-amber-300 border-amber-100' : 'bg-studio-page border-white/60'} hover:scale-125`}
                                            style={{ left: x(at) - 6, top: V1_TOP - 6 }} />
                                    );
                                })}

                                {/* The chosen clip. */}
                                {chosenClip && selection?.kind === 'clip' && (
                                    <div aria-hidden className="absolute pointer-events-none rounded-sm ring-2 ring-amber-300/80 bg-amber-300/5"
                                        style={{ left: x(chosenClip.viewStart), width: Math.max(6, chosenClip.lengthMs * pxPerMs), top: V1_TOP, bottom: 1 }} />
                                )}

                                {/* A clip being moved (where it would go in), or trimmed (where its end is, and the moment of the recording). */}
                                {drag?.kind === 'clipMove' && drag.moved && programme && (() => {
                                    const order = programme.clips.clips.map(c => c.id);
                                    const to = clipDrop(axis, order, drag.id, drag.viewMs);
                                    const rest = order.filter(id => id !== drag.id);
                                    const dragged = axis.extras.find(c => c.id === drag.id);
                                    if (!dragged) return null;
                                    // The line goes at the start of the clip it would go before (the episode's start), or after the last.
                                    const before = rest[to];
                                    const beforeClip = before ? axis.extras.find(c => c.id === before) : null;
                                    const lineMs = before === 'episode' ? axis.leadMs : beforeClip ? beforeClip.viewStart : axis.lengthMs;
                                    return <>
                                        <div aria-hidden className="absolute pointer-events-none w-0.5 bg-amber-300" style={{ left: x(lineMs) - 1, top: RULER_H, bottom: 0 }} />
                                        <div aria-hidden className="absolute pointer-events-none rounded-sm ring-2 ring-amber-300 bg-amber-300/20"
                                            style={{ left: x(drag.viewMs - drag.grabMs), width: Math.max(6, dragged.lengthMs * pxPerMs), top: V1_TOP, height: V1_H }} />
                                        <span aria-hidden className="absolute pointer-events-none rounded bg-black/80 px-1 text-2xs text-amber-200 whitespace-nowrap"
                                            style={{ left: Math.min(size.w - 200, Math.max(0, x(drag.viewMs - drag.grabMs))), top: V2_TOP + 2 }}>
                                            {clipName(drag.id)} → {before ? `before ${before === 'episode' ? 'the episode' : clipName(before)}` : 'at the end'}
                                        </span>
                                    </>;
                                })()}
                                {drag?.kind === 'clipTrim' && drag.moved && (() => {
                                    const c = axis.extras.find(x => x.id === drag.id);
                                    if (!c) return null;
                                    const at = drag.edge === 'start' ? c.viewStart : c.viewStart + c.lengthMs;
                                    const by = drag.edge === 'end' ? drag.ms - drag.from : drag.from - drag.ms;
                                    return <>
                                        <div aria-hidden className="absolute pointer-events-none w-0.5 bg-white" style={{ left: x(at) - 1, top: V1_TOP, bottom: 0 }} />
                                        <span className="absolute pointer-events-none rounded bg-black/80 px-1 text-2xs text-amber-200 whitespace-nowrap"
                                            style={{ left: Math.min(size.w - 190, Math.max(0, x(at) + 6)), top: A1_TOP + 2 }}>
                                            {drag.edge === 'start' ? 'Starts' : 'Ends'} at {preciseTime(drag.ms)} · {(c.lengthMs / 1000).toFixed(2)} s{by ? ` (${by > 0 ? '+' : '−'}${(Math.abs(by) / 1000).toFixed(2)} s)` : ''}
                                        </span>
                                    </>;
                                })()}

                                {/* Where the Blade would split. */}
                                {tool === 'blade' && bladeAt !== null && !drag && (
                                    <div aria-hidden className="absolute pointer-events-none w-px bg-amber-300" style={{ left: xs(bladeAt), top: RULER_H, bottom: 0 }}>
                                        <span className="absolute -top-0 left-1 rounded bg-black/80 px-1 text-2xs text-amber-200 whitespace-nowrap">✂ {preciseTime(bladeAt)}{snapOn ? <span className="text-gray-400"> · between words; ⌥ or Alt for anywhere</span> : null}</span>
                                    </div>
                                )}

                                {/* The chosen stretch of time. */}
                                {range && (
                                    <div aria-hidden className="absolute pointer-events-none bg-white/15 border-x border-white/80"
                                        style={{ left: xs(range.startMs), width: Math.max(1, spanPx(range.startMs, range.endMs)), top: RULER_H, bottom: 0 }} />
                                )}

                                {/* The chosen cut, with its edges marked: drag them to trim it. */}
                                {shownCut && (
                                    <div aria-hidden className="absolute pointer-events-none rounded-sm ring-2 ring-white/85"
                                        style={{ left: xs(shownCut.startMs), width: Math.max(2, spanPx(shownCut.startMs, shownCut.endMs)), top: V1_TOP, bottom: 1 }}>
                                        {!locked && <>
                                            <span className="absolute -left-[3px] top-1/2 -translate-y-1/2 w-1.5 h-6 rounded bg-white" />
                                            <span className="absolute -right-[3px] top-1/2 -translate-y-1/2 w-1.5 h-6 rounded bg-white" />
                                        </>}
                                    </div>
                                )}

                                {/* Item E13: what is cut at the chosen join; on the closed-up timeline, the marker there. */}
                                {joinSel && shown(joinSel.startMs, joinSel.endMs) && (
                                    <div aria-hidden className="absolute pointer-events-none rounded-sm ring-2 ring-white/85"
                                        style={axis.collapsed
                                            ? { left: xs(joinSel.startMs) - 4, width: 8, top: V1_TOP - 2, bottom: 1 }
                                            : { left: xs(joinSel.startMs), width: Math.max(2, spanPx(joinSel.startMs, joinSel.endMs)), top: V1_TOP, bottom: 1 }} />
                                )}

                                {/* Item E13: the end of a kept stretch being dragged, where it is now. */}
                                {drag?.kind === 'ripple' && drag.moved && (
                                    <div aria-hidden className="absolute pointer-events-none w-0.5 bg-white" style={{ left: xs(drag.ms) - 1, top: V1_TOP, bottom: 0 }} />
                                )}

                                {/* Where a drag snapped, and the time it is at. */}
                                {guide !== null && (
                                    <div aria-hidden className="absolute top-0 bottom-0 w-px bg-amber-300 pointer-events-none" style={{ left: xs(guide) }} />
                                )}
                                {drag && (drag.kind === 'edge' || drag.kind === 'trim' || drag.kind === 'range' || (drag.kind === 'ripple' && drag.moved)) && (
                                    <span className="absolute pointer-events-none rounded bg-black/80 px-1 text-2xs text-amber-200 whitespace-nowrap"
                                        style={{ left: Math.min(size.w - (rippleBy === null ? 70 : 100), Math.max(0, xs(drag.ms) + 6)), top: A1_TOP + 2 }}>
                                        {rippleBy === null ? preciseTime(drag.ms)
                                            : rippleBy === 0 ? 'as it was' : `${rippleBy > 0 ? '+' : '−'}${(Math.abs(rippleBy) / 1000).toFixed(2)} s ${rippleBy > 0 ? 'back' : 'cut'}`}
                                    </span>
                                )}

                                {/* What is not there yet. */}
                                {!thumbs && (
                                    <span className="absolute pointer-events-none text-2xs text-gray-500" style={{ left: 8, top: V1_TOP + 14 }}>
                                        {media ? 'Pictures appear here after the next Podcast Ingest run' : 'Loading the pictures…'}
                                    </span>
                                )}
                                {!levels && (
                                    <span className="absolute pointer-events-none text-2xs text-gray-500" style={{ left: 8, top: A1_TOP + a1H / 2 - 6 }}>
                                        {media ? 'The waveform appears here after the next Podcast Ingest run' : 'Loading the waveform…'}
                                    </span>
                                )}

                                {/* A section being dragged (item E11): where it would go in, and the section under the pointer. */}
                                {moving && <>
                                    <div aria-hidden className="absolute pointer-events-none w-0.5 bg-amber-300" style={{ left: x(moving.lineMs) - 1, top: RULER_H, bottom: 0 }} />
                                    <div aria-hidden className="absolute pointer-events-none rounded-sm ring-2 ring-amber-300 bg-amber-300/20"
                                        style={{ left: x(moving.leftMs), width: Math.max(6, moving.lengthMs * pxPerMs), top: V1_TOP, height: V1_H }} />
                                    <span aria-hidden className="absolute pointer-events-none rounded bg-black/80 px-1 text-2xs text-amber-200 whitespace-nowrap"
                                        style={{ left: Math.min(size.w - 230, Math.max(0, x(moving.leftMs))), top: V2_TOP + 2 }}>
                                        Section {preciseTime(moving.piece.srcStart)}–{preciseTime(moving.piece.srcEnd)} → place {moving.to + 1} of {axis.sections.length}
                                    </span>
                                </>}

                                <Playhead video={video} startMs={startMs} pxPerMs={pxPerMs} width={size.w} onFollow={onFollow} toView={axis.toView}
                                    control={programme?.control} pieceView={pieceView} />
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </section>
    );
}
