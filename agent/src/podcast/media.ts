import { spawn } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { DEFAULT_SETTINGS, gradientExpr, type StudioSettings } from '../../../lib/studioSettings';
import { PermanentError } from './errors';

function run(cmd: string, args: string[]): Promise<string> {
    return runWithLog(cmd, args).then(r => r.stdout);
}

// ffmpeg's own AAC encoder with its two-loop search, which every ffmpeg release has used. The pinned build's new
// default ('nmr') never finishes on some speech (29 October 2026: three shorts of "on ufos and spirtuality" hung
// on a few hundred milliseconds of voice between exact silences), so every AAC encode names the coder.
export const AAC = ['-c:a', 'aac', '-aac_coder', 'twoloop'];

// Signed links (the final cut read straight from Storage) grant access through their query
// string; ffmpeg repeats the input URL in its errors, which end up in logs, emails and the Studio.
export const redactUrls = (text: string) => text.replace(/(https?:\/\/[^\s?]+)\?\S+/g, '$1?…');

// A command stopped for running past its time limit: something in its input made it wait for good, which
// running it again will not change.
export class TimedOutError extends PermanentError {
    constructor(message: string) {
        super(message);
        this.name = 'TimedOutError';
    }
}

// Also returns the end of stderr, where ffmpeg's filters print their reports. With `timeoutMs`, a command
// still running then is stopped and rejected with TimedOutError and the end of what it printed; with `echo`,
// what it prints also goes to this process's own stderr as it comes (the shorts job's debug runs).
export function runWithLog(cmd: string, args: string[], timeoutMs?: number, echo = false): Promise<{ stdout: string; stderr: string }> {
    return new Promise((resolve, reject) => {
        const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
        let stdout = '';
        let stderr = '';
        let settled = false;
        const said = () => redactUrls(stderr.split('\n').slice(-5).join(' ').trim());
        // Settled at once, not when the output closes: a child of the command may still hold it open.
        const timer = timeoutMs ? setTimeout(() => {
            settled = true;
            child.kill('SIGKILL');
            const last = said();
            reject(new TimedOutError(`${cmd} was still running after ${Math.round(timeoutMs / 1000)} s, so it was stopped${last ? `: ${last}` : ''}`));
        }, timeoutMs) : null;
        child.stdout.on('data', d => { stdout += d; });
        child.stderr.on('data', d => { stderr = (stderr + d).slice(-4000); if (echo) process.stderr.write(redactUrls(String(d))); });
        child.on('error', error => { if (timer) clearTimeout(timer); if (!settled) reject(error); settled = true; });
        child.on('close', code => {
            if (timer) clearTimeout(timer);
            if (settled) return;
            settled = true;
            if (code === 0) resolve({ stdout, stderr });
            // ffmpeg failing on a file is bad input, not a network blip.
            else reject(new PermanentError(`${cmd} exited with ${code}: ${said()}`));
        });
    });
}

export async function probeDuration(file: string): Promise<number> {
    const out = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]);
    const seconds = parseFloat(out.trim());
    if (!Number.isFinite(seconds) || seconds <= 0) throw new PermanentError(`Could not read duration of ${file}`);
    return seconds;
}

// Whether a file has a sound track (a video layer's own sound is mixed in only when it has one).
export async function hasAudio(file: string): Promise<boolean> {
    const out = await run('ffprobe', ['-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=index', '-of', 'csv=p=0', file]).catch(() => '');
    return out.trim().length > 0;
}

// 720p (never upscaled) H.264 preview for the review page and later AI passes.
export function makeProxy(input: string, output: string) {
    return run('ffmpeg', [
        '-y', '-hide_banner', '-loglevel', 'error', '-i', input,
        '-vf', "scale=-2:'min(720,ih)'",
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '26',
        ...AAC, '-b:a', '128k',
        '-movflags', '+faststart',
        output,
    ]);
}

// Mono speech-quality audio: what gets transcribed and what the review page plays.
export function makeAudio(input: string, output: string) {
    return run('ffmpeg', [
        '-y', '-hide_banner', '-loglevel', 'error', '-i', input,
        '-vn', '-ac', '1', '-ar', '44100', ...AAC, '-b:a', '96k',
        '-movflags', '+faststart',
        output,
    ]);
}

// Width and height as displayed (non-square pixels applied).
export async function videoSize(file: string) {
    const out = await run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,sample_aspect_ratio', '-of', 'csv=p=0', file]);
    const [w, h, sar] = out.trim().split(',');
    const [sn, sd] = (sar && sar.includes(':') ? sar.split(':').map(Number) : [1, 1]);
    const ratio = sn > 0 && sd > 0 ? sn / sd : 1;
    const width = Math.round(Number(w) * ratio), height = Number(h);
    if (!width || !height) throw new PermanentError(`Could not read the frame size of ${file}`);
    return { width, height };
}

// True when a frame is 16:9 to within half a percent: it fits a 1920x1080 frame with no bars.
export const isWidescreen = ({ width, height }: { width: number; height: number }) => Math.abs(width / height / (16 / 9) - 1) < 0.005;

// Fills a 1920x1080 frame without distortion: square the pixels, scale evenly until both
// sides cover the frame, then trim the overflow equally from the edges.
const FILL_1080 = 'scale=iw*sar:ih,setsar=1,scale=1920:1080:force_original_aspect_ratio=increase:flags=lanczos,crop=1920:1080,setsar=1';

// The whole episode, filled to 1920x1080 (for recordings that are not 16:9). Audio untouched.
export function fillFrame(input: string, output: string) {
    return run('ffmpeg', [
        '-y', '-hide_banner', '-loglevel', 'error', '-i', input,
        '-vf', FILL_1080,
        '-c:v', 'libx264', '-preset', 'fast', '-crf', '18', '-pix_fmt', 'yuv420p',
        '-c:a', 'copy',
        '-movflags', '+faststart',
        output,
    ]);
}

// libass loads every file in its fonts folder and complains of each one that is not a font it reads (the
// licences, the readme, the graphics' web fonts), a dozen lines that buried what a stuck short was waiting on.
// So it gets a folder of its own holding copies of the TrueType and OpenType files alone.
export function libassFonts(fontsDir: string): string {
    const dir = path.join(os.tmpdir(), `libass-fonts-${path.resolve(fontsDir).replace(/\W+/g, '-').slice(-60)}`);
    fs.mkdirSync(dir, { recursive: true });
    for (const name of fs.readdirSync(fontsDir)) {
        if (!/\.(ttf|otf)$/i.test(name)) continue;
        const from = path.join(fontsDir, name), to = path.join(dir, name);
        if (!fs.existsSync(to) || fs.statSync(to).size !== fs.statSync(from).size) fs.copyFileSync(from, to);
    }
    return dir;
}

// libass over the picture, with the fonts in `fontsDir`. Paths are quoted for the filter graph.
function assFilter(ass: string, fontsDir: string) {
    const escape = (p: string) => p.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
    return `ass=filename='${escape(ass)}':fontsdir='${escape(libassFonts(fontsDir))}'`;
}

// A still PNG with a transparent background (the generic "In this episode" banner). libass
// keeps the alpha of what it draws on, so `ass` is drawn on black for the colour and `matte`
// (the same drawing all in white) gives the transparency.
export function assStill(ass: string, matte: string, fontsDir: string, output: string, width = 1920, height = 1080) {
    const black = `color=c=black:s=${width}x${height}:d=1`;
    return run('ffmpeg', [
        '-y', '-hide_banner', '-loglevel', 'error',
        '-f', 'lavfi', '-i', black, '-f', 'lavfi', '-i', black,
        '-filter_complex',
        `[0:v]format=rgb24,${assFilter(ass, fontsDir)}[c];[1:v]format=rgb24,${assFilter(matte, fontsDir)},format=gray[m];` +
        '[c][m]alphamerge,unpremultiply=inplace=1,format=rgba[out]',
        '-map', '[out]', '-frames:v', '1',
        output,
    ]);
}

// B-roll with movement (spec 005, option A): a still made into a 1920x1080 clip with a slow
// zoom or pan, so it can go straight on the timeline. The image is cropped to 16:9 and blown
// up four times first, because zoompan moves in whole input pixels: at 4x that is a quarter of
// an output pixel per step, which keeps the motion from juddering. The movement eases in and
// out. Zooms go between 100% and 125%; pans cross the image at 120-125%, about a fifth of the
// frame, zooming in a little as they go.
// Lays a clip with alpha (a motion graphic, spec 021) over a video, full frame, keeping the video's
// sound: the "In this episode" tag onto a cut teaser.
export async function overlayClip(input: string, overlay: string, out: string): Promise<void> {
    await run('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-i', input, '-i', overlay,
        '-filter_complex', '[1:v]format=rgba[g];[0:v][g]overlay=x=0:y=0:eof_action=pass,format=yuv420p[v]',
        '-map', '[v]', '-map', '0:a?', '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-c:a', 'copy', out]);
}

export type BrollMotion = 'in' | 'out' | 'left' | 'right';
export const BROLL_MOTIONS: BrollMotion[] = ['in', 'right', 'out', 'left'];
const ZOOM = 0.25;
const PAN_ZOOM = 1.2;

export function kenBurns(image: string, output: string, seconds: number, motion: BrollMotion, fps = 30) {
    const frames = Math.max(2, Math.round(seconds * fps));
    const e = `(0.5-0.5*cos(PI*on/${frames - 1}))`;     // 0 → 1, eased
    const pan = `${PAN_ZOOM}+0.05*${e}`;
    const z = { in: `1+${ZOOM}*${e}`, out: `${1 + ZOOM}-${ZOOM}*${e}`, left: pan, right: pan }[motion];
    const x = { in: 'iw/2-iw/zoom/2', out: 'iw/2-iw/zoom/2', right: `(iw-iw/zoom)*${e}`, left: `(iw-iw/zoom)*(1-${e})` }[motion];
    return run('ffmpeg', [
        '-y', '-hide_banner', '-loglevel', 'error', '-i', image,
        '-vf', `scale=7680:4320:force_original_aspect_ratio=increase,crop=7680:4320,` +
            `zoompan=z='${z}':x='${x}':y='ih/2-ih/zoom/2':d=${frames}:s=1920x1080:fps=${fps},format=yuv420p`,
        '-frames:v', String(frames),
        '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-an',
        '-movflags', '+faststart',
        output,
    ]);
}

// The still at exactly the video's size (1920x1080), cropped from the middle, so it fills the
// frame in Descript with no border (the AI images are 3:2).
export function stillForVideo(image: string, output: string) {
    return run('ffmpeg', [
        '-y', '-hide_banner', '-loglevel', 'error', '-i', image,
        '-vf', 'scale=1920:1080:force_original_aspect_ratio=increase:flags=lanczos,crop=1920:1080',
        '-frames:v', '1',
        output,
    ]);
}

// One clip from the original at full quality, re-encoded so it starts exactly on time
// (a stream copy can only cut on keyframes). `fill` crops it like fillFrame; `burn` draws an
// ASS file over it (the "In this episode" tag).
export function cutClip(input: string, output: string, startSeconds: number, durationSeconds: number, fill = false,
    burn?: { ass: string; fontsDir: string }) {
    const filters = [...(fill ? [FILL_1080] : []), ...(burn ? [assFilter(burn.ass, burn.fontsDir)] : [])];
    return run('ffmpeg', [
        '-y', '-hide_banner', '-loglevel', 'error',
        '-ss', startSeconds.toFixed(3), '-i', input, '-t', durationSeconds.toFixed(3),
        ...(filters.length ? ['-vf', filters.join(',')] : []),
        '-c:v', 'libx264', '-preset', 'medium', '-crf', '17', '-pix_fmt', 'yuv420p',
        ...AAC, '-b:a', '192k',
        '-movflags', '+faststart',
        output,
    ]);
}

// One still, filled to 1280x720, for a thumbnail. `input` may be a URL: seeking before -i
// reads only the part of the file around that moment.
export function grabFrame(input: string, output: string, seconds: number) {
    return run('ffmpeg', [
        '-y', '-hide_banner', '-loglevel', 'error',
        '-ss', seconds.toFixed(3), '-i', input, '-frames:v', '1',
        '-vf', 'scale=iw*sar:ih,setsar=1,scale=1280:720:force_original_aspect_ratio=increase:flags=lanczos,crop=1280:720',
        '-q:v', '2',
        output,
    ]);
}

// Loudness for the finished episode: -14 LUFS integrated with peaks under -1 dBTP, what
// YouTube and Spotify play at, so nothing is turned down or sounds quiet beside other shows.
export const LOUDNESS = { integrated: -14, truePeak: -1, range: 11 };

interface LoudnormReport { input_i: string; input_tp: string; input_lra: string; input_thresh: string; target_offset: string; output_i: string; output_tp: string; normalization_type?: string }

export function loudnormReport(stderr: string): LoudnormReport {
    const json = stderr.slice(stderr.lastIndexOf('{'), stderr.lastIndexOf('}') + 1);
    try {
        return JSON.parse(json) as LoudnormReport;
    } catch {
        throw new PermanentError(`Could not read the loudness measurement: ${stderr.slice(-300)}`);
    }
}

// Two passes of ffmpeg's loudnorm: measure, then correct in one linear gain change (no
// pumping). The picture is copied untouched. Returns the loudness before and after, in LUFS, and
// how the second pass worked: 'linear' as asked, or 'dynamic' when the peak limit forced it.
// `to`: another target (the podcast feed's −16 LUFS, spec 019 item 5.1); YouTube's by default.
export async function normalizeLoudness(input: string, output: string, to: { integrated: number; truePeak: number; range: number } = LOUDNESS) {
    const target = `I=${to.integrated}:TP=${to.truePeak}:LRA=${to.range}`;
    const measured = loudnormReport((await runWithLog('ffmpeg', [
        '-hide_banner', '-nostats', '-i', input, '-vn', '-af', `loudnorm=${target}:print_format=json`, '-f', 'null', '-',
    ])).stderr);
    const done = loudnormReport((await runWithLog('ffmpeg', [
        '-y', '-hide_banner', '-nostats', '-i', input,
        '-af', `loudnorm=${target}:measured_I=${measured.input_i}:measured_TP=${measured.input_tp}` +
            `:measured_LRA=${measured.input_lra}:measured_thresh=${measured.input_thresh}` +
            `:offset=${measured.target_offset}:linear=true:print_format=json`,
        '-c:v', 'copy', ...AAC, '-b:a', '192k', '-ar', '48000',
        '-movflags', '+faststart',
        output,
    ])).stderr);
    return {
        beforeLufs: Number(measured.input_i), afterLufs: Number(done.output_i), truePeak: Number(done.output_tp),
        normalization: done.normalization_type ?? null,
    };
}

// A short's still backdrop (docs/specs/013-shorts.md): the brand's deep violet, the logo at the
// top and a thin gold rule above and below where the video goes. `colors` are the Studio
// settings' brand colours (lib/studioSettings.ts); the defaults are the violet and gold.
export function shortBackground(logo: string, output: string, l: { width: number; height: number; logoSize: number; logoTop: number; videoTop: number; videoHeight: number },
    colors: StudioSettings['colors'] = DEFAULT_SETTINGS.colors) {
    const rule = (y: number) => `drawbox=x=0:y=${y}:w=iw:h=4:color=0x${colors.accent.slice(1).toLowerCase()}@0.85:t=fill`;
    return run('ffmpeg', [
        '-y', '-hide_banner', '-loglevel', 'error',
        // The background colour at the top to the bottom colour (#140a2e to #2a1552 by default).
        '-f', 'lavfi', '-i', `color=c=black:s=${l.width}x${l.height}:d=1,format=rgb24,geq=${gradientExpr(colors.background, colors.backgroundBottom)}`,
        '-i', logo,
        '-filter_complex',
        `[1:v]scale=${l.logoSize}:${l.logoSize}:flags=lanczos[logo];` +
        `[0:v][logo]overlay=(W-w)/2:${l.logoTop},${rule(l.videoTop - 4)},${rule(l.videoTop + l.videoHeight)}`,
        '-frames:v', '1',
        output,
    ]);
}

// A URL read by ffmpeg (the final cut, straight from Storage) gets a time limit on each read and reconnects:
// without them one stalled connection hangs ffmpeg for good (the shorts job of 28 October 2026 sat 59 minutes on
// one short until the workflow's limit cancelled it). `readTimeoutSeconds` is for the tests.
export const URL_READ_TIMEOUT_S = 60;
const isUrl = (input: string) => /^https?:\/\//i.test(input);
export function urlInputOptions(input: string, readTimeoutSeconds = URL_READ_TIMEOUT_S): string[] {
    if (!isUrl(input)) return [];
    return ['-rw_timeout', String(Math.round(readTimeoutSeconds * 1_000_000)), '-reconnect', '1', '-reconnect_on_network_error', '1', '-reconnect_delay_max', '10'];
}

// How long one short may take to make: it renders at about its own length on a runner, so two minutes plus four
// times its length is far past a slow run; one still going then is stuck (28-29 October 2026: one short of
// "on ufos and spirtuality" hung ffmpeg three runs running until the workflow's hour was up).
export const shortTimeLimitMs = (durationSeconds: number) => Math.round((120 + 4 * durationSeconds) * 1000);

// One vertical short: the final cut from `startSeconds`, its sides trimmed to `aspect` (width
// over height), scaled to the frame's width and placed on the backdrop at `videoTop`, with the
// headline, speaker and captions burned in from an ASS file. `input` may be a URL; reading it can
// fail on the network, so that failure is retried (withRetry) rather than taken as bad input.
export function renderShort(input: string, output: string, o: {
    startSeconds: number; durationSeconds: number; aspect: number; background: string; ass: string; fontsDir: string;
    width: number; videoTop: number; readTimeoutSeconds?: number; timeLimitMs?: number;
    verbose?: boolean;              // ffmpeg's own detail and progress every 5 s, into the log as it comes (debug runs)
    // The audio's fades; by default 0.05 s in and the last 0.25 s out. Shorts with room around the words
    // (lib/shortConcepts.ts fadesFor) fade out only after the last word.
    fades?: { fadeInSeconds: number; fadeOutStart: number; fadeOutSeconds: number };
}) {
    const fadeIn = (o.fades?.fadeInSeconds ?? 0.05).toFixed(3);
    const fadeOut = (o.fades?.fadeOutStart ?? Math.max(0, o.durationSeconds - 0.25)).toFixed(3);
    const fadeOutFor = (o.fades?.fadeOutSeconds ?? 0.25).toFixed(3);
    return runWithLog('ffmpeg', [
        // Warnings too, so a short stopped at its time limit says what ffmpeg was waiting on.
        '-y', '-hide_banner', '-loglevel', o.verbose ? 'verbose' : 'warning', ...(o.verbose ? ['-stats_period', '5'] : []),
        '-loop', '1', '-framerate', '30', '-i', o.background,
        ...urlInputOptions(input, o.readTimeoutSeconds),
        '-ss', o.startSeconds.toFixed(3), '-t', o.durationSeconds.toFixed(3), '-i', input,
        '-filter_complex',
        // A short rarely starts exactly on a frame, so the first frame after the seek comes a few
        // milliseconds in; without restarting its clock at zero, the first frame of the short
        // (the still the Studio and YouTube show) would have an empty space where the video goes.
        `[1:v]setpts=PTS-STARTPTS,scale=iw*sar:ih,setsar=1,crop='min(iw,trunc(ih*${o.aspect.toFixed(6)}/2)*2)':ih,scale=${o.width}:-2:flags=lanczos,fps=30[v];` +
        `[0:v][v]overlay=0:${o.videoTop}:shortest=1,${assFilter(o.ass, o.fontsDir)},format=yuv420p[out];` +
        `[1:a]asetpts=PTS-STARTPTS,afade=t=in:d=${fadeIn},afade=t=out:st=${fadeOut}:d=${fadeOutFor}[a]`,
        '-map', '[out]', '-map', '[a]',
        '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-profile:v', 'high',
        ...AAC, '-b:a', '192k', '-ar', '48000',
        '-t', o.durationSeconds.toFixed(3),
        '-movflags', '+faststart',
        output,
    ], o.timeLimitMs ?? shortTimeLimitMs(o.durationSeconds), o.verbose).then(r => r.stdout).catch(error => {
        if (!isUrl(input) || error instanceof TimedOutError) throw error;
        throw Object.assign(new Error((error as Error).message), { code: 'ETIMEDOUT' });
    });
}
