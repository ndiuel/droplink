/**
 * Assembles the recorded CDP screencast frames + narration audio into the final MP4 demo.
 * Run after scripts/record-demo.mjs.
 * Output: docs/demo/droplink-demo.mp4
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const demoDir = path.join(root, "docs", "demo");
const framesDir = path.join(demoDir, "frames");
const { frames, endEpochMs } = JSON.parse(fs.readFileSync(path.join(demoDir, "frames.json"), "utf8"));
const timeline = JSON.parse(fs.readFileSync(path.join(demoDir, "timeline.json"), "utf8"));

if (!frames || frames.length === 0) throw new Error("No frames captured");
const firstEpoch = frames[0].epochMs;

function run(cmd, args, label) {
  const res = spawnSync(cmd, args, { encoding: "utf8" });
  if (res.status !== 0) {
    console.error(res.stderr);
    throw new Error(`${label} failed`);
  }
  return res.stdout;
}

// --- 1. Build video-only.mp4 from frames (variable frame durations) ---
const audioSegments = timeline.map((seg) => {
  const delayMs = Math.max(0, seg.startEpochMs - firstEpoch);
  return { ...seg, delayMs, wav: path.join(demoDir, seg.audio), endMs: delayMs + (seg.durationMs || 0) };
});
const lastAudioEnd = Math.max(...audioSegments.map((s) => s.endMs), 0);
const videoEndMs = Math.max(endEpochMs - firstEpoch, lastAudioEnd + 700);

const concatLines = [];
for (let i = 0; i < frames.length; i++) {
  const cur = frames[i];
  const next = frames[i + 1];
  const durMs = next ? Math.max(20, next.epochMs - cur.epochMs) : Math.max(200, videoEndMs - (cur.epochMs - firstEpoch));
  const file = path.join(framesDir, cur.file).replace(/\\/g, "/").replace(/'/g, "'\\''");
  concatLines.push(`file '${file}'`);
  concatLines.push(`duration ${(durMs / 1000).toFixed(3)}`);
}
const lastFile = path.join(framesDir, frames[frames.length - 1].file).replace(/\\/g, "/").replace(/'/g, "'\\''");
concatLines.push(`file '${lastFile}'`);
const listPath = path.join(framesDir, "concat.txt");
fs.writeFileSync(listPath, concatLines.join("\n"));

const videoOnly = path.join(demoDir, "video-only.mp4");
run(
  "ffmpeg",
  [
    "-y",
    "-loglevel",
    "error",
    "-f",
    "concat",
    "-safe",
    "0",
    "-i",
    listPath,
    "-vf",
    "fps=30,format=yuv420p",
    "-c:v",
    "libx264",
    "-preset",
    "medium",
    "-crf",
    "20",
    "-movflags",
    "+faststart",
    videoOnly,
  ],
  "video encode",
);

// --- 2. Mix narration segments at their scene start times and mux with video ---
const inputs = ["-i", videoOnly];
for (const seg of audioSegments) {
  if (!fs.existsSync(seg.wav)) throw new Error(`Missing narration audio: ${seg.wav}`);
  inputs.push("-i", seg.wav);
}
const filters = audioSegments.map((seg, i) => `[${i + 1}:a]aresample=44100,adelay=${seg.delayMs}|${seg.delayMs}[a${i}]`);
const mixInputs = audioSegments.map((_, i) => `[a${i}]`).join("");
filters.push(`${mixInputs}amix=inputs=${audioSegments.length}:normalize=0:duration=longest,loudnorm=I=-16:TP=-1.5:LRA=11[mix]`);

const output = path.join(demoDir, "droplink-demo.mp4");
run(
  "ffmpeg",
  [
    "-y",
    "-loglevel",
    "error",
    ...inputs,
    "-filter_complex",
    filters.join(";"),
    "-map",
    "0:v",
    "-map",
    "[mix]",
    "-c:v",
    "copy",
    "-c:a",
    "aac",
    "-b:a",
    "160k",
    "-ar",
    "44100",
    "-t",
    (videoEndMs / 1000).toFixed(2),
    "-movflags",
    "+faststart",
    output,
  ],
  "audio mix + mux",
);

const duration = run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", output], "probe").trim();
const sizeMb = (fs.statSync(output).size / (1024 * 1024)).toFixed(1);
console.log(`Demo video written: ${output}`);
console.log(`Duration: ${Number(duration).toFixed(1)}s, size: ${sizeMb} MB, frames: ${frames.length}`);

// Clean up bulky intermediates.
fs.rmSync(framesDir, { recursive: true, force: true });
fs.rmSync(videoOnly, { force: true });
