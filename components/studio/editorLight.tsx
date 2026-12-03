// Why: Editor Light (spec 015) panel moved out of the show notes page, so the show
// notes page imports it and the full-page editor reuses it with workspace. It loads
// the edit via GET, saves via PUT with useAutosave, and renders the Editor component.
// `workspace` is the Studio editor (spec 020 item E1), with `heading` for its bar: there saving and
// Render sit in the bar, and the render's result is a panel beside the preview.
// Part I: it also loads the Studio's captions setting and the overlay image links for the full-page
// editor, and gives the editor Claude's suggestions for a tighter edit (retakes and more, spec 019 item 1.3)
// as a toolbar tool. The Studio editor also loads its timeline's waveform and thumbnails (item E2).
// Words retyped in the editor (spec 019 item 2.3) are saved through the words route, which publishes
// them to the accepted transcript; the editor's words are swapped for the corrected ones.
// Spec 019 item 2.6: unsaved changes are also kept in this browser, and offered back on the next load
// when the saved edit has not moved on since (lib/localDraft.ts).
// Spec 020 item E5: the Studio editor loads the episode's media bin with the edit, and before the editor
// first draws, turns an edit without layers into one with them: its overlays, and the notes plan's b-roll
// (as the render draws it). That is saved only with the producer's next change. Without the bin, layers
// cannot be changed, so a save could never drop the b-roll.
// Spec 020 item E10: an episode with no saved edit opens with one set up (lib/programme.ts firstEdit): every filler word,
// stammer, missed "um" and long pause cut (each a cut that can be brought back), the teasers from the approved notes, and
// in the Studio editor the b-roll as layers; it is saved straight away, so the render uses what is on screen. The
// Studio editor also gets the teasers and the Studio's intro for its timeline and preview.

"use client";

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Editor } from '@/components/studio/editor';
import { hint as small, primary, secondary } from '@/components/studio/ui';
import { useAutosave } from '@/components/studio/useAutosave';
import { mmss, type SpokenWord } from '@/lib/showNotes';
import { withoutEmptyCuts, type EpisodeEdit, type Silence } from '@/lib/edit';
import type { EditRenderView } from '@/lib/server/editRender';
import { studioFetch, studioFetchBytes } from '@/lib/studioClient';
import type { ThumbSheets } from '@/lib/thumbs';
import type { TimelineMedia } from '@/components/studio/timeline';
import type { SectionJoins } from '@/lib/transitions';
import type { CaptionChoice } from '@/lib/onScreen';
import { addRetakes, kindCounts, retakeNotes } from '@/lib/retakes';
import { suggestedCount } from '@/lib/highlights';
import { brandOf, DEFAULT_BRAND, type StudioSettings } from '@/lib/studioSettings';
import type { HighlightsView, RetakesView, WordFixResult } from '@/types/studio';
import { spliceWords, type FixOp } from '@/lib/wordFixes';
import { draftToOffer, localDrafts, type LocalDraft } from '@/lib/localDraft';
import { layersOf, motionGraphics, withLayers, type BinItem, type Brand } from '@/lib/layers';
import { spaceFirstEdit } from '@/lib/textLane';
import { firstEdit, withBuiltOpening, type Teaser } from '@/lib/programme';
import { openingMusicDefault } from '@/lib/audio';
import type { ProgrammeSetup } from '@/components/studio/programme';

// What an edit was set up with (item E10), in a line: "Set up for you: 214 filler words, 87 long pauses ...".
function setUpNote(counts: Partial<Record<'filler' | 'repeat' | 'pause', number>>, teasers: number, broll: boolean, intro: boolean): string {
    const n = (count: number | undefined, one: string, many: string) => (count ? [`${count} ${count === 1 ? one : many}`] : []);
    const cut = [...n(counts.filler, 'filler word', 'filler words'), ...n(counts.repeat, 'stammer', 'stammers'), ...n(counts.pause, 'long pause', 'long pauses')];
    const placed = [...n(teasers, 'teaser', 'teasers'), ...(intro ? ['the intro and outro'] : []), ...(broll ? ['the b-roll'] : [])];
    return [
        'Set up for you:',
        cut.length ? `${cut.join(', ')} cut (bring any back: double-click it in the script, or select it on the timeline).` : 'nothing needed cutting.',
        placed.length ? `${placed.join(', ')} placed, as the render will make them.` : '',
    ].join(' ').trim();
}
import { QualityReport } from '@/components/studio/qualityReport';
import { VoiceChoice } from '@/components/studio/voice';
import { EditFiles } from '@/components/studio/editFiles';
import { SpeakerTracks } from '@/components/studio/speakerTracks';

// "Suggest a tighter edit" in the toolbar: ask Claude to read the transcript, then add what it found as
// suggested cuts to review (kind Retakes in the counts). `onNotes` gets each suggestion's kind and why,
// for the review row.
function TightenTool({ episodeId, edit, onAdd, onNotes }: {
    episodeId: string; edit: EpisodeEdit; onAdd: (e: EpisodeEdit) => void; onNotes: (notes: Record<string, string>) => void;
}) {
    const [view, setView] = useState<RetakesView | null>(null);
    const [error, setError] = useState('');
    const load = useCallback(() => {
        studioFetch<RetakesView>(`/api/studio/episodes/${episodeId}/retakes`).then(setView).catch(e => setError((e as Error).message));
    }, [episodeId]);
    useEffect(() => { load(); }, [load]);
    useEffect(() => { onNotes(retakeNotes(view?.found ?? [])); }, [view, onNotes]);
    const running = view?.status === 'queued' || view?.status === 'working';
    useEffect(() => {
        if (!running) return;
        const timer = setInterval(load, 15_000);
        return () => clearInterval(timer);
    }, [running, load]);
    const start = async () => {
        setError('');
        try {
            await studioFetch(`/api/studio/episodes/${episodeId}/retakes`, { method: 'POST' });
            load();
        } catch (e) {
            setError((e as Error).message);
        }
    };
    const have = new Set(edit.cuts.map(c => `${c.startMs}-${c.endMs}`));
    const fresh = (view?.found ?? []).filter(r => !have.has(`${r.startMs}-${r.endMs}`));
    return (
        <>
            <button type="button" onClick={() => void start()} disabled={running} className={secondary}
                title="Claude reads the transcript for retakes, false starts, restarts, verbal tics, housekeeping and tangents, leaving key quotes and teaser clips alone (up to about $0.50)">
                {running ? 'Claude is reading for a tighter edit…' : view?.status === 'ready' ? 'Suggest a tighter edit again' : 'Suggest a tighter edit'}
            </button>
            {view?.status === 'ready' && fresh.length > 0 && (
                <button type="button" className={primary} onClick={() => onAdd({ ...edit, cuts: addRetakes(edit.cuts, fresh) })}
                    title={kindCounts(fresh)}>
                    Add {fresh.length} suggestion{fresh.length === 1 ? '' : 's'} to review
                </button>
            )}
            {view?.status === 'ready' && fresh.length > 0 && <span className={small}>{kindCounts(fresh)}</span>}
            {view?.status === 'ready' && view.found.length === 0 && <span className={small}>Claude found nothing to tighten.</span>}
            {view?.status === 'failed' && <span className="text-sm text-red-300">Tighter edit: {view.error}</span>}
            {error && <span className="text-sm text-red-300">{error}</span>}
        </>
    );
}

// "Suggest highlights" in the toolbar (spec 021 item M4): Claude reads the transcript for quotable
// lines and stressed words; the job writes them into the SAVED edit as `suggested: true` layers, so
// when it finishes this editor pulls the fresh edit in (or, with unsaved changes open, says to save or
// discard first — a save would be refused anyway, since the job moved the version on). Clear removes
// what is still only suggested; a suggestion the producer touched stays (lib/highlights.ts).
function HighlightsTool({ episodeId, edit, unsaved, onClear, onReload }: {
    episodeId: string; edit: EpisodeEdit; unsaved: boolean; onClear: () => void; onReload: () => Promise<void>;
}) {
    const [view, setView] = useState<HighlightsView | null>(null);
    const [error, setError] = useState('');
    const [stale, setStale] = useState(false);   // the run finished while unsaved changes were open
    // When a run this editor watched turns ready, bring the suggestions in (decided as each poll lands,
    // with the latest unsaved state and reload from refs, so the poll timer never restarts).
    const wasRunning = useRef(false);
    const unsavedRef = useRef(unsaved);
    useEffect(() => { unsavedRef.current = unsaved; }, [unsaved]);
    const onReloadRef = useRef(onReload);
    useEffect(() => { onReloadRef.current = onReload; }, [onReload]);
    const load = useCallback(() => {
        studioFetch<HighlightsView>(`/api/studio/episodes/${episodeId}/highlights`).then(v => {
            setView(v);
            if (v.status === 'queued' || v.status === 'working') { wasRunning.current = true; return; }
            if (!wasRunning.current || v.status !== 'ready') return;
            wasRunning.current = false;
            if (unsavedRef.current) setStale(true);
            else onReloadRef.current().catch(e => setError((e as Error).message));
        }).catch(e => setError((e as Error).message));
    }, [episodeId]);
    useEffect(() => { load(); }, [load]);
    const running = view?.status === 'queued' || view?.status === 'working';
    useEffect(() => {
        if (!running) return;
        const timer = setInterval(load, 10_000);
        return () => clearInterval(timer);
    }, [running, load]);
    const start = async () => {
        setError('');
        setStale(false);
        try {
            await studioFetch(`/api/studio/episodes/${episodeId}/highlights`, { method: 'POST' });
            load();
        } catch (e) {
            setError((e as Error).message);
        }
    };
    const suggested = suggestedCount(layersOf(edit));
    const counts = view?.status === 'ready'
        ? [`${view.suggested} highlight${view.suggested === 1 ? '' : 's'} suggested`,
            ...(view.unverified ? [`${view.unverified} not found word for word`] : []),
            ...(view.dropped ? [`${view.dropped} paced out`] : [])].join(' · ')
        : '';
    return (
        <>
            <button type="button" onClick={() => void start()} disabled={running} className={secondary}
                title="Claude reads the transcript for quotable lines and stressed words; verified word for word and paced by rule, they land on the timeline as suggestions (up to about $0.50)">
                {running ? 'Claude is picking highlights…' : view?.status === 'ready' ? 'Suggest highlights again' : 'Suggest highlights'}
            </button>
            {suggested > 0 && (
                <button type="button" className={secondary} onClick={onClear} title="Removes the highlights still marked as suggestions; any you changed stay">
                    Clear {suggested} suggested
                </button>
            )}
            {stale && view?.status === 'ready' && (
                <span className="text-sm text-amber-300">{view.suggested} highlights suggested — save or discard your changes, then reload to see them.</span>
            )}
            {!stale && counts && <span className={small}>{counts}</span>}
            {view?.status === 'failed' && <span className="text-sm text-red-300">Highlights: {view.error}</span>}
            {error && <span className="text-sm text-red-300">{error}</span>}
        </>
    );
}

// Where a working render has got to (agent/src/podcast/renderStages.ts): "Encoding the video, 3 of 8".
function renderStage(r: EditRenderView | null | undefined): string | null {
    const s = r?.stage;
    if (!s) return null;
    return s.total ? `${s.label}, ${s.done ?? 0} of ${s.total}.` : `${s.label}…`;
}

export function EditorLightStage({ episodeId, words: accepted, videoUrl, workspace = false, heading }: {
    episodeId: string; words: SpokenWord[]; videoUrl: string; workspace?: boolean; heading?: React.ReactNode;
}) {
    // The accepted transcript's words, with the corrections made here since the page loaded.
    const [words, setWords] = useState(accepted);
    const [fixBusy, setFixBusy] = useState(false);
    const [fixNote, setFixNote] = useState('');
    const fixWords = useCallback(async (ops: FixOp[]): Promise<FixOp[] | null> => {
        setFixBusy(true);
        setFixNote('');
        try {
            const res = await studioFetch<WordFixResult>(`/api/studio/episodes/${episodeId}/words`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ ops }),
            });
            setWords(w => spliceWords(w, res.spans));
            setFixNote(res.docError ? `Corrected; the transcript Doc was not updated: ${res.docError}` : 'Corrected; render again to put it in the captions.');
            return res.undo;
        } catch (e) {
            setFixNote(`⚠️ Not corrected: ${(e as Error).message}`);
            return null;
        } finally {
            setFixBusy(false);
        }
    }, [episodeId]);
    const [edit, setEdit] = useState<EpisodeEdit>({ cuts: [], version: 0 });
    // Why editing is held: the b-roll images are neither made nor skipped (lib/brollGate.ts).
    const [brollHeld, setBrollHeld] = useState<string | null>(null);
    const [loaded, setLoaded] = useState(false);
    // Links to the overlay images, and the Studio's captions setting, for the full-page editor's preview.
    const [overlayUrls, setOverlayUrls] = useState<Record<string, string>>({});
    const [studioCaptions, setStudioCaptions] = useState<CaptionChoice | undefined>(undefined);
    // The Studio's transitions between sections (spec 020 item E4), for the Transitions panel.
    const [studioJoins, setStudioJoins] = useState<SectionJoins | null>(null);
    // The Studio's colours, font and hosts, for titles, lower thirds and the logo bug (spec 020 item E6).
    const [brand, setBrand] = useState<Brand | undefined>(undefined);
    // The latest brand for work done inside load callbacks (the settings may land before or after the edit).
    const brandRef = useRef<Brand | null>(null);
    // The audio's silences measured at ingest (null before then), for the pause suggestions.
    const [silences, setSilences] = useState<Silence[] | null>(null);
    // Claude's kind and why for each suggestion it made, shown in the review row.
    const [cutNotes, setCutNotes] = useState<Record<string, string>>({});
    // The episode's media bin (Studio editor only): null while loading or when it failed (`binError`).
    const [bin, setBin] = useState<BinItem[] | null>(null);
    const [binError, setBinError] = useState('');
    // Item E10: the teasers and the Studio's intro for the timeline, and what was set up on opening a new edit.
    const [programme, setProgramme] = useState<ProgrammeSetup | null>(null);
    // The highlight density setting turned off hides Suggest highlights (spec 021 item M5).
    const [highlightsOff, setHighlightsOff] = useState(false);
    const [setupNote, setSetupNote] = useState('');
    // Unsaved changes found in this browser from an earlier visit (spec 019 item 2.6), and a note when
    // some were dropped because a newer save overtook them.
    const draftKey = `swc-studio-edit:${episodeId}`;
    const [localDraft, setLocalDraft] = useState<LocalDraft<EpisodeEdit> | null>(null);
    const [draftNote, setDraftNote] = useState('');
    const { change, reset, flush, saveState, saveError } = useAutosave<EpisodeEdit>(
        async (value, version) => {
            const res = await studioFetch<{ version: number }>(`/api/studio/episodes/${episodeId}/edit`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ edit: value, version }),
            });
            return res.version;
        },
        800,
        draftKey,
    );

    useEffect(() => {
        const binLoad = workspace
            ? studioFetch<{ items: BinItem[] }>(`/api/studio/episodes/${episodeId}/media`).then(v => v.items, e => { setBinError(`The media did not load: ${(e as Error).message}`); return null; })
            : Promise.resolve(null);
        Promise.all([
            studioFetch<{
                edit: EpisodeEdit; overlayUrls?: Record<string, string>; silences?: Silence[] | null; brollBlock?: string | null;
                fresh?: boolean; teasers?: Teaser[]; studioIntro?: ProgrammeSetup['studioIntro']; oldSounds?: ProgrammeSetup['oldSounds']; opening?: ProgrammeSetup['opening'];
                graphics?: { title: string; show: string; chapters: { title: string; startMs: number }[]; hosts?: string[]; logoBug?: boolean } | null;
                highlightsOff?: boolean;
            }>(`/api/studio/episodes/${episodeId}/edit`),
            binLoad,
        ])
            .then(([data, items]) => {
                setBin(items);
                setBrollHeld(data.brollBlock ?? null);
                setProgramme({ teasers: data.teasers ?? [], studioIntro: data.studioIntro ?? null, oldSounds: data.oldSounds ?? null, opening: data.opening ?? null });
                setHighlightsOff(data.highlightsOff ?? false);
                // No saved edit yet: set one up (item E10), and save it.
                const setUp = data.fresh && !data.brollBlock
                    ? firstEdit(data.edit, { words: accepted, silences: data.silences ?? null, teasers: data.teasers ?? [] }) : null;
                let opened = withoutEmptyCuts(setUp?.edit ?? data.edit);
                // Spec 022 stage 3b: a new edit's opening is built (clips, dissolves, labels, wind, music) when the
                // Studio plays teasers, with the music Build would pick.
                if (setUp && data.opening && data.teasers?.length) {
                    const library = (items ?? []).flatMap(i => (i.source === 'library' && i.sound ? [{ id: i.id.replace(/^lib-/, ''), kind: i.sound.kind, path: i.path, name: i.name, checked: i.sound.checked }] : []));
                    const music = items ? openingMusicDefault({ remembered: data.opening.remembered, old: data.opening.old, library }) : data.opening.remembered;
                    opened = withBuiltOpening(opened, { teasers: data.teasers, sections: data.opening.sections, music });
                }
                let shown = workspace && items ? withLayers(opened, items) : opened;
                // The motion graphics (spec 021 M2, Tom's D2: on), placed once with the b-roll on a fresh
                // edit; one that already has any ("Build for Studio editor" placed them) gets none again.
                if (setUp && workspace && items && data.graphics && !(shown.layers ?? []).some(l => l.kind === 'graphic')) {
                    const placed = [...(shown.layers ?? []), ...motionGraphics({
                        ...data.graphics, words: accepted,
                        hosts: data.graphics.hosts ?? (brandRef.current ?? DEFAULT_BRAND).hosts,
                    })];
                    // None overlaps another on V3 once the first cuts close the gaps (lib/textLane.ts).
                    shown = { ...shown, layers: spaceFirstEdit(shown, placed, accepted) };
                }
                setEdit(shown);
                setOverlayUrls(data.overlayUrls ?? {});
                setSilences(data.silences ?? null);
                reset(data.edit.version);
                if (setUp) {
                    change(shown);
                    setSetupNote(setUpNote(setUp.counts, shown.teasers?.length ?? 0, (shown.layers?.length ?? 0) > 0, !!data.studioIntro || !!shown.intro));
                }
                const found = setUp ? null : draftToOffer<EpisodeEdit>(localDrafts.read(draftKey), data.edit.version);
                if (found === 'stale') {
                    localDrafts.clear(draftKey);
                    setDraftNote('Changes left unsaved in this browser were older than the saved edit, so the saved edit is shown.');
                } else if (found) setLocalDraft(found);
                setLoaded(true);
            })
            .catch(() => { setLoaded(true); });
    }, [episodeId, reset, change, draftKey, workspace, accepted]);

    // The saved edit again, after the highlights job wrote into it (spec 021 M4): the fresh layers and
    // version replace what is open, and any local copy of the old version is dropped so it cannot
    // resurrect over the suggestions.
    const reloadEdit = useCallback(async () => {
        const data = await studioFetch<{ edit: EpisodeEdit; overlayUrls?: Record<string, string> }>(`/api/studio/episodes/${episodeId}/edit`);
        const opened = withoutEmptyCuts(data.edit);
        setEdit(workspace && bin ? withLayers(opened, bin) : opened);
        setOverlayUrls(data.overlayUrls ?? {});
        reset(data.edit.version);
        localDrafts.clear(draftKey);
        setLocalDraft(null);
    }, [episodeId, workspace, bin, reset, draftKey]);

    // The Studio editor's timeline media, made at ingest: thumbnail links, then the waveform's peaks.
    // Either may be missing on an episode the ingest catch-up has not reached yet.
    const [timelineMedia, setTimelineMedia] = useState<TimelineMedia | null>(null);
    useEffect(() => {
        if (!workspace) return;
        let gone = false;
        studioFetch<{ thumbs: ThumbSheets | null; peaks: boolean }>(`/api/studio/episodes/${episodeId}/timeline`)
            .then(async v => {
                const peaks = v.peaks
                    ? await studioFetchBytes(`/api/studio/episodes/${episodeId}/peaks`).then(b => new Int8Array(b), () => null)
                    : null;
                if (!gone) setTimelineMedia({ thumbs: v.thumbs, peaks });
            })
            .catch(() => { if (!gone) setTimelineMedia({ thumbs: null, peaks: null }); });
        return () => { gone = true; };
    }, [workspace, episodeId]);

    // The Studio's captions setting, read once for the full-page editor.
    useEffect(() => {
        if (!workspace) return;
        studioFetch<{ settings: StudioSettings }>('/api/studio/settings')
            .then(v => { setStudioCaptions({ on: v.settings.burnCaptions, style: v.settings.captionStyle }); setStudioJoins(v.settings.joins); const b = brandOf(v.settings); brandRef.current = b; setBrand(b); })
            .catch(() => {});
    }, [workspace]);

    // The render of the saved edit: checked on load and every 15 s while it runs.
    const [render, setRender] = useState<EditRenderView | null>(null);
    const [renderError, setRenderError] = useState('');
    const loadRender = useCallback(() => {
        studioFetch<EditRenderView>(`/api/studio/episodes/${episodeId}/edit-render`)
            .then(setRender)
            .catch(e => setRenderError((e as Error).message));
    }, [episodeId]);
    useEffect(() => { loadRender(); }, [loadRender]);
    const rendering = !!render?.status && ['queued', 'downloading', 'rendering', 'saving'].includes(render.status);
    useEffect(() => {
        if (!rendering) return;
        const timer = setInterval(loadRender, 15_000);
        return () => clearInterval(timer);
    }, [rendering, loadRender]);

    // Saves any pending change first, so the render uses the edit as it is on screen.
    const startRender = async () => {
        setRenderError('');
        if (!(await flush())) return;
        try {
            await studioFetch(`/api/studio/episodes/${episodeId}/edit-render`, { method: 'POST' });
            loadRender();
        } catch (e) {
            setRenderError((e as Error).message);
        }
    };

    // Stop: cancels the render's run on GitHub, if one is still going, and frees the episode to render again.
    const [stopping, setStopping] = useState(false);
    const stopRender = async () => {
        if (!window.confirm('Stop this render? Its run on GitHub is cancelled, and you can render again straight away.')) return;
        setStopping(true);
        try {
            await studioFetch(`/api/studio/episodes/${episodeId}/edit-render`, { method: 'DELETE' });
            loadRender();
        } catch (e) {
            setRenderError((e as Error).message);
        } finally {
            setStopping(false);
        }
    };

    // Watch the finished render: toggles a video player for the render's video.
    const [watching, setWatching] = useState(false);

    if (!loaded) return <p className={small}>Loading editor…</p>;

    // A local copy from an earlier visit: put it back (it saves against the version it was made on), or drop it.
    const restoreDraft = () => {
        if (!localDraft) return;
        const restored = withoutEmptyCuts({ ...(workspace && bin ? withLayers(localDraft.value, bin) : localDraft.value), version: edit.version });
        setEdit(restored);
        change(restored);
        setLocalDraft(null);
    };
    const draftBanner = (localDraft || draftNote) && (
        <div role="status" className={`${workspace ? 'inline-flex' : 'flex mb-2'} flex-wrap items-center gap-2 rounded-lg border border-amber-400/40 bg-amber-500/10 px-2 py-1 text-xs text-amber-100`}>
            {localDraft ? (
                <>
                    <span>This browser has changes to this edit that were not saved ({new Date(localDraft.at).toLocaleString()}).</span>
                    <button type="button" onClick={restoreDraft} className={primary}>Restore them</button>
                    <button type="button" onClick={() => { localDrafts.clear(draftKey); setLocalDraft(null); }} className={secondary}>Discard</button>
                </>
            ) : (
                <>
                    <span>{draftNote}</span>
                    <button type="button" onClick={() => setDraftNote('')} className={secondary}>OK</button>
                </>
            )}
        </div>
    );

    // What was set up on opening (item E10), until it is put away.
    const setupBanner = setupNote && (
        <div role="status" className={`${workspace ? 'inline-flex' : 'flex mb-2'} flex-wrap items-center gap-2 rounded-lg border border-sky-400/40 bg-sky-500/10 px-2 py-1 text-xs text-sky-100`}>
            <span>{setupNote}</span>
            <button type="button" onClick={() => setSetupNote('')} className={secondary}>OK</button>
        </div>
    );

    // Save status in plain words, same labels and colours as the show notes autosave.
    const saveStatus = (
        <p className={`${small} ${workspace ? '' : 'mb-2'} ${saveState === 'error' ? 'text-red-300 font-bold' : saveState === 'saved' ? 'text-green-300' : 'text-gray-400'}`}>
            {{ saved: '✓ Saved', unsaved: 'Unsaved changes…', saving: 'Saving…', error: 'Not saved' }[saveState]}
            {saveState === 'error' && `: ${saveError}`}
            {fixNote && <span className={`ml-2 ${fixNote.startsWith('⚠️') ? 'text-red-300' : 'text-sky-300'}`}>{fixNote}</span>}
        </p>
    );

    // Render this edit: GitHub Actions makes the finished video and saves it to "04 Final".
    const renderControls = (
        <div className={`${workspace ? '' : 'mt-4'} flex flex-wrap items-center gap-3`}>
            {/* In the Studio editor the button is in the bar. */}
            {!workspace && (
                <button onClick={() => { void startRender(); }} disabled={rendering || render?.canStart === false} className={primary}>
                    {render?.status === 'ready' ? 'Render this edit again' : 'Render this edit'}
                </button>
            )}
            {render?.status === 'ready' && render.videoUrl && (
                <button onClick={() => setWatching(w => !w)} className={secondary}>
                    {watching ? 'Hide the render' : '▶ Watch the render'}
                </button>
            )}
            {rendering && <span className={small}>Rendering: {renderStage(render) ?? `${render?.status}…`} This can take a few hours for a long episode.</span>}
            {render?.status === 'ready' && (render.driveUrl || render.videoUrl) && (
                <span className={small}>
                    Rendered{render.durationSeconds !== null && ` (${mmss(render.durationSeconds * 1000)}, ${render.cuts ?? 0} cuts)`}:{' '}
                    {/* Drive when it is set up; otherwise a short-lived link to the video in Cloud Storage. */}
                    <a href={render.driveUrl ?? render.videoUrl ?? undefined} target="_blank" rel="noreferrer" className="text-amber-300 underline">
                        {render.driveUrl ? 'open in Drive' : 'watch or download'}
                    </a>
                    {render.stale && ' · the edit or its words have changed since; render again to include the changes'}
                </span>
            )}
            {render?.status === 'failed' && <span className="text-sm text-red-300">Render failed: {render.error}</span>}
            {renderError && <span className="text-sm text-red-300">{renderError}</span>}
        </div>
    );

    // This episode's voice clean-up (spec 019 item 3.2), saved with the edit like its other choices.
    const voiceChoice = render && (
        <VoiceChoice voice={edit.voice} view={render} disabled={rendering}
            onChange={voice => { const e = { ...edit, voice }; setEdit(e); change(e); }} />
    );

    // Speaker tracks (spec 019 item 3.3), whether the render uses them saved with the edit.
    const speakerTracks = (
        <SpeakerTracks episodeId={episodeId} use={edit.speakerTracks !== false} rendered={render?.tracks ?? null}
            onUse={use => { const e = { ...edit, speakerTracks: use }; setEdit(e); change(e); }} />
    );

    // The Studio editor's bar: the Render button and a few words on where the render stands; the
    // rest is in the Render panel.
    const renderBar = (
        <>
            {rendering && <span className={small}>Rendering: {renderStage(render) ?? "starting…"}</span>}
            {rendering && (
                <button onClick={() => { void stopRender(); }} disabled={stopping} className={secondary} title="Cancel the render on GitHub and free the episode to render again">
                    {stopping ? 'Stopping…' : 'Stop'}
                </button>
            )}
            {render?.status === 'ready' && <span className={small}>{render.stale ? 'Rendered, before the latest changes' : 'Rendered'}</span>}
            {render?.status === 'failed' && <span className="text-sm text-red-300">Render failed (see the Render panel)</span>}
            {renderError && <span className="text-sm text-red-300">{renderError}</span>}
            <button onClick={() => { void startRender(); }} disabled={rendering || render?.canStart === false} className={primary}>
                {render?.status === 'ready' ? 'Render again ▸' : 'Render ▸'}
            </button>
        </>
    );

    // The render player and the warnings list.
    const renderResult = (
        <>
            {watching && render?.status === 'ready' && render.videoUrl && (
                <video src={render.videoUrl} controls preload="metadata" aria-label="The finished render" className="mt-3 w-full max-w-3xl rounded-lg bg-black" />
            )}
            {render?.status === 'ready' && render.warnings.length > 0 && (
                <ul className={`${small} mt-2 list-disc pl-5`}>
                    {render.warnings.map(w => <li key={w}>{w}</li>)}
                </ul>
            )}
            {render?.status === 'ready' && <QualityReport qc={render.qc} />}
            {render?.status === 'ready' && <EditFiles files={render.exports} />}
        </>
    );

    // The Studio editor's Render panel: the render's state and links, the player and the report.
    const renderPanel = (
        <div className="flex flex-col gap-2">
            <h2 className="text-sm font-semibold text-gray-200">Render</h2>
            <p className={small}>GitHub Actions makes the finished video from the saved edit{render?.status === 'ready' ? '' : ': press Render ▸ in the bar'}.</p>
            {voiceChoice}
            {speakerTracks}
            {renderControls}
            {renderResult}
        </div>
    );

    // The editor component.
    const editor = (
        <Editor
            words={words}
            videoUrl={videoUrl}
            edit={edit}
            workspace={workspace}
            studioCaptions={studioCaptions}
            overlayUrls={overlayUrls}
            cutNotes={cutNotes}
            silences={silences}
            tools={<>
                <TightenTool episodeId={episodeId} edit={edit} onAdd={e => { setEdit(e); change(e); }} onNotes={setCutNotes} />
                {/* Needs the bin, as every layers change does: saving layers without it could drop the b-roll. */}
                {workspace && !!bin && !highlightsOff && (
                    <HighlightsTool episodeId={episodeId} edit={edit} unsaved={saveState !== 'saved'} onReload={reloadEdit}
                        onClear={() => {
                            const e = { ...edit, layers: layersOf(edit).filter(l => !(l.kind === 'highlight' && l.suggested)), overlays: [] };
                            setEdit(e);
                            change(e);
                        }} />
                )}
            </>}
            onChange={(next) => { const e = withoutEmptyCuts(next); setEdit(e); change(e); }}
            heading={heading}
            status={<>{saveStatus}{workspace && draftBanner}{workspace && setupBanner}</>}
            actions={workspace ? renderBar : undefined}
            panels={workspace ? [{ id: 'render', label: 'Render', node: renderPanel }] : []}
            timelineMedia={timelineMedia}
            studioJoins={studioJoins}
            brand={brand}
            onFixWords={fixWords}
            media={workspace ? { episodeId, items: bin, error: binError, onItems: setBin } : undefined}
            layersEditable={!workspace || !!bin}
            fixBusy={fixBusy}
            programme={workspace ? programme : null}
        />
    );

    // Held until the b-roll images are made or skipped: what to do instead of the editor.
    if (brollHeld) {
        const note = (
            <div className="rounded-xl border border-amber-400/40 bg-amber-500/5 p-4 flex flex-col gap-2 text-sm text-gray-200 max-w-2xl">
                <p className="font-semibold text-amber-300">Finish or skip the b-roll first</p>
                <p>{brollHeld}</p>
                <Link href={`/admin/podcast/${episodeId}/notes#broll`} className="text-amber-300 hover:underline self-start">Go to the b-roll →</Link>
            </div>
        );
        if (!workspace) return note;
        return (
            <div className="min-h-screen bg-studio-deep text-gray-100 p-4 sm:p-6">
                <div className="border-b border-studio-line pb-3 mb-4 flex items-center gap-3 flex-wrap">{heading}</div>
                {note}
            </div>
        );
    }

    if (workspace) return editor;

    return (
        <>
            {saveStatus}
            {draftBanner}
            {setupBanner}
            {editor}
            <div className="mt-4 flex flex-col gap-3">{voiceChoice}{speakerTracks}</div>
            {renderControls}
            {renderResult}
        </>
    );
}
