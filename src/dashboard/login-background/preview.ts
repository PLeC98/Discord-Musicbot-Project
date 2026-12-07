// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 로그인 배경의 미리보기 단계: 편집 창이 표시할 미리보기와 세트 크기 추산.
// 영상은 원본을 한 번 풀어 둘로 나눠 미리보기를 쓰고, 같은 장면을 AV1로 인코딩해 패킷 크기만 받고 버린다(framecrc, 디스크를 쓰지 않는다).
// 초마다의 크기에 미리 잰 세트 비율을 곱해 둔다. 크롭을 정하면 그 크롭, 구간만 다시 센다(recount).
// 이미지는 긴 변 1280 WebP 미리보기와, 가장 작은 폭을 실제로 인코딩해 넓이 비율로 늘린 정지 이미지 세트의 추산

import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { codedError } from "../../rules/error-kind.ts";
import { ffmpeg, longJob, PROGRESS_ARGS } from "./ffmpeg.ts";
import type { Estimate, Stored } from "./store.ts";
import * as store from "./store.ts";
import type { Recounter, StageJob, StageResult } from "./runner.ts";
import { canToneMapHdr, encoderFor, encodersReady } from "./encoders.ts";
import { enoughMemory, needOf } from "./memory.ts";
import { MAX_PIXELS, probeVideo, READ_ARGS } from "./source.ts";
import { cropped, fitShort, scaleTo, seekArgs, sourceFilter, stillWidths, TRANSPARENT_FILL, UHD } from "./ladder.ts";
import type { LoginBackgroundCrop } from "../contract/login-background.ts";
import { L } from "../../infra/log/text.ts";

/** 미리보기, 추산의 짧은 변 */
const PREVIEW_SHORT = 480;
const PROBE_SHORT = 1080;
/** 이미지 미리보기의 긴 변 */
const PREVIEW_LONG = 1280;
/** 세트(AV1, VP9 단계)의 크기 / 추산의 크기. full은 4K까지, fhd는 1080p만. 영상마다 달라 어림값이다 */
const SET_RATIO = { full: 9.5, fhd: 3.1 };
/** 세트를 인코딩하는 시간 / 추산 시간. 한 번 풀어 나눠 인코딩하는 이득을 뺀 어림값이다 */
const SET_TIME = { full: 20, fhd: 7 };
/** H.264 720p 단계(2.5Mbps 고정)의 초당 크기 */
const H264_BYTES_PER_SECOND = 2_500_000 / 8;
/** 영상 썸네일 세트의 추산(품질 95 WebP의 화소당 크기) */
const STILL_BYTES_PER_PIXEL = 0.12;
/** 미리보기의 인코더별 옵션(H.264는 인코딩의 720p와 같은 비트레이트, VP9는 빠르게). 편집 창의 <video>가 MP4 파일 하나만 재생해 hls.js의 B 프레임 문제가 없으므로, 인코딩과 달리 B 프레임을 쓴다 */
const PREVIEW_OPTIONS: Record<string, string[]> = {
  h264_nvenc: ["-preset", "p7", "-tune", "hq", "-rc", "vbr", "-b:v", "2200k", "-maxrate", "2200k", "-bufsize", "2200k", "-bf", "2"],
  libopenh264: ["-rc_mode", "bitrate", "-b:v", "2500k", "-qmin", "1", "-qmax", "51"],
  libx264: ["-preset", "veryfast", "-b:v", "2500k", "-maxrate", "2500k", "-bufsize", "2500k"],
  "libvpx-vp9": ["-deadline", "realtime", "-cpu-used", "8", "-row-mt", "1", "-b:v", "2500k"],
};
const FULL: LoginBackgroundCrop = { x: 0, y: 0, w: 1, h: 1 };

const previewVideo = (id: string, ext: "mp4" | "webm") => path.join(store.folderOf(id), `preview.${ext}`);
const previewImage = (id: string) => path.join(store.folderOf(id), "preview.webp");
/** 편집 창의 미리보기 파일(없으면 null) */
const previewOf = (id: string) => [previewVideo(id, "mp4"), previewVideo(id, "webm"), previewImage(id)].find((file) => fs.existsSync(file)) ?? null;

/** framecrc의 패킷 크기를 초마다 더한다(장면이 없는 초는 0) */
function perSecondOf(framecrc: string): number[] {
  const tb = /#tb 0: (\d+)\/(\d+)/.exec(framecrc);
  const unit = tb ? Number(tb[1]) / Number(tb[2]) : 1 / 1000;
  const out: number[] = [];
  for (const line of framecrc.split("\n")) {
    if (!line || line.startsWith("#")) continue;
    const [, , pts, , size] = line.split(",").map((value) => Number(value.trim()));
    const second = Math.floor(pts * unit);
    out[second] = (out[second] ?? 0) + size;
  }
  return Array.from(out, (bytes) => bytes ?? 0);
}

/** 추산 크기 → 세트 크기(초마다). 4K 단계가 있을 크기면 4K 까지의 비율 */
const toSet = (probe: number[], width: number, height: number) => probe.map((bytes) => Math.round(bytes * (Math.min(width, height) >= UHD ? SET_RATIO.full : SET_RATIO.fhd) + H264_BYTES_PER_SECOND));
const setTime = (width: number, height: number) => (Math.min(width, height) >= UHD ? SET_TIME.full : SET_TIME.fhd);
/** 정지 이미지 세트(폭별)의 화소 수, 크기 추산 */
const stillPixels = (width: number, height: number) => stillWidths(width).reduce((sum, w) => sum + w * Math.round((height * w) / width), 0);
const stillBytesOf = (width: number, height: number, perPixel = STILL_BYTES_PER_PIXEL) => Math.round(stillPixels(width, height) * perPixel);

/**
 * 추산을 잰 크기가 인코딩할 원본보다 작을 때(유튜브: 480p로 재고 고해상도로 인코딩한다) 추산 크기, 시간에 곱할 배율. 1080p로 줄인 넓이의 비로 추산한다(화소 수에 비례한다고 친다)
 */
function upscale(item: Readonly<Stored>, probed: { width: number; height: number }, crop: LoginBackgroundCrop): number {
  const area = (size: { width: number; height: number }) => size.width * size.height;
  const real = cropped(item.width, item.height, crop);
  const measured = cropped(probed.width, probed.height, crop);
  return Math.max(1, area(fitShort(real.width, real.height, PROBE_SHORT)) / area(fitShort(measured.width, measured.height, PROBE_SHORT)));
}

/** 추산을 인코딩하는 분기(AV1이 SVT-AV1일 때만, 아니면 추산을 건너뛴다) */
const probeOutput = (label: string) => ["-map", label, "-c:v", "libsvtav1", "-preset", "12", "-crf", "40", "-g", "60", "-f", "framecrc", "-"];
const canProbe = () => encoderFor("av1") === "libsvtav1";

async function previewOfImage(item: Readonly<Stored>): Promise<StageResult> {
  const image = sharp(store.sourceOf(item.id), { limitInputPixels: MAX_PIXELS }).autoOrient();
  const part = `${previewImage(item.id)}.part`;
  await image.clone().resize({ width: PREVIEW_LONG, height: PREVIEW_LONG, fit: "inside", withoutEnlargement: true }).flatten({ background: TRANSPARENT_FILL }).webp({ quality: 90 }).toFile(part);
  fs.renameSync(part, previewImage(item.id));
  // 가장 작은 폭을 실제 품질로 인코딩해 화소당 크기를 재고, 나머지 폭은 넓이로 늘린다
  const first = stillWidths(item.width)[0];
  const sample = await image.clone().resize({ width: first }).flatten({ background: TRANSPARENT_FILL }).webp({ quality: 95 }).toBuffer();
  const perPixel = sample.length / (first * Math.round((item.height * first) / item.width));
  return { estimate: { perSecond: [], stillBytes: stillBytesOf(item.width, item.height, perPixel), crop: FULL, counted: null, encodeRatio: 0, rough: false } };
}

/**
 * 편집 창이 트는 미리보기의 인코더와 담을 형식: H.264(MP4), 없으면 VP9(WebM). 둘 다 없으면 영상 배경을 만들 수 없다(이미지는 된다).
 * HDR 원본인데 SDR로 톤 매핑할 수 없으면(zscale이 없는 ffmpeg) 거절한다
 */
function previewTarget(hdr: boolean): { encoder: string; ext: "mp4" | "webm"; container: string[] } {
  const h264 = encoderFor("h264");
  const encoder = h264 ?? encoderFor("vp9");
  if (!encoder) throw codedError("background-no-video-encoder", L.dashboard.backgroundNoVideoEncoder());
  if (hdr && !canToneMapHdr()) throw codedError("background-hdr-unsupported", L.dashboard.backgroundHdrUnsupported());
  return h264 ? { encoder, ext: "mp4", container: ["-movflags", "+faststart", "-f", "mp4"] } : { encoder, ext: "webm", container: ["-f", "webm"] };
}

async function previewOfVideo(item: Readonly<Stored>, signal: AbortSignal, progress: (value: number) => void): Promise<StageResult> {
  await encodersReady();
  const source = store.sourceOf(item.id);
  const probed = await probeVideo(source, signal);
  const { encoder, ext, container } = previewTarget(probed.hdr);
  const probe = canProbe();
  const view = fitShort(probed.width, probed.height, PREVIEW_SHORT);
  const measure = fitShort(probed.width, probed.height, PROBE_SHORT);
  const graph = `${sourceFilter(probed)},split=${probe ? 2 : 1}[a]${probe ? "[b]" : ""};[a]${scaleTo(view)}[p]${probe ? `;[b]${scaleTo(measure)}[e]` : ""}`;
  const part = `${previewVideo(item.id, ext)}.part`;
  // 이어 하기: 끊긴 파일이 남아 있으면 ffmpeg가 덮어쓰지 않는다
  fs.rmSync(part, { force: true });
  // 추산(AV1 preset 12)은 1.5GB 남짓: 다른 배경을 인코딩하는 중이면 남은 메모리를 기다린다
  if (probe) await enoughMemory(needOf({ codec: "probe" }), L.dashboard.backgroundSizeEstimate(), signal);
  const started = Date.now();
  const run = await ffmpeg([...["-v", "error", ...PROGRESS_ARGS, ...READ_ARGS, "-i", source, "-filter_complex", graph, "-an", "-sn", "-dn"], ...["-map", "[p]", "-c:v", encoder, ...(PREVIEW_OPTIONS[encoder] ?? []), "-g", "60", ...container, part], ...(probe ? probeOutput("[e]") : [])], {
    signal,
    ...longJob(item.duration),
    onStderrLine: (line) => {
      const time = /^out_time_us=(\d+)/.exec(line);
      if (time) progress(Number(time[1]) / 1e6 / item.duration);
    },
  });
  if (run.aborted) throw codedError("aborted", L.dashboard.backgroundAborted());
  if (run.code !== 0) {
    fs.rmSync(part, { force: true });
    throw codedError("background-failed", L.dashboard.backgroundPreviewFailed({ reason: run.timedOut ? L.dashboard.backgroundTimedOut() : run.stderr.split("\n").filter(Boolean).slice(-3).join(" ") }));
  }
  fs.renameSync(part, previewVideo(item.id, ext));
  if (!probe) return {};
  const seconds = (Date.now() - started) / 1000;
  const scale = upscale(item, probed, FULL);
  const estimate: Estimate = {
    // 비율, 정지 이미지는 인코딩할 원본의 크기로 센다(유튜브는 480p로 재고 고해상도로 인코딩한다)
    perSecond: toSet(
      perSecondOf(run.stdout).map((bytes) => bytes * scale),
      item.width,
      item.height,
    ),
    stillBytes: stillBytesOf(item.width, item.height),
    crop: FULL,
    counted: null,
    encodeRatio: (seconds / item.duration) * setTime(item.width, item.height) * scale,
    rough: item.from === "youtube",
  };
  return { estimate };
}

/** 미리보기 단계 */
async function preview({ item, signal, progress }: StageJob): Promise<StageResult> {
  return item.kind === "image" ? previewOfImage(item) : previewOfVideo(item, signal, progress);
}

/** 크기 추산 다시 세기: 그 크롭, 구간만 인코딩해 그 초의 크기를 바꾼다(영상만, 이미지는 넓이로 다시 계산) */
const recount: Recounter = async ({ item, crop, range, signal }) => {
  const before = item.estimate;
  if (!before) throw codedError("background-failed", L.dashboard.backgroundNoEstimate());
  const size = cropped(item.width, item.height, crop);
  // 이미지는 잰 화소당 크기 그대로 넓이만 다시 센다
  if (item.kind === "image") return { ...before, crop, stillBytes: stillBytesOf(size.width, size.height, before.stillBytes / stillPixels(item.width, item.height)) };
  if (!canProbe()) return before;
  const source = store.sourceOf(item.id);
  const probed = await probeVideo(source, signal);
  const [from, to] = range ?? [0, item.duration];
  const graph = `${sourceFilter(probed, crop, { from, to })},${scaleTo(fitShort(size.width, size.height, PROBE_SHORT))}[e]`;
  const run = await ffmpeg(["-v", "error", ...PROGRESS_ARGS, ...seekArgs(probed, { from, to }), ...READ_ARGS, "-i", source, "-filter_complex", graph, "-an", ...probeOutput("[e]")], { signal, ...longJob(to - from) });
  if (run.code !== 0) throw codedError("background-failed", L.dashboard.backgroundEstimateFailed({ stderr: run.stderr.split("\n").filter(Boolean).at(-1) ?? "" }));
  // 이 구간의 초만 새 크롭의 크기로(구간 밖은 앞선 추산 그대로, 넓히면 화면이 다시 세게 한다)
  const scale = upscale(item, probed, crop);
  const counted = toSet(
    perSecondOf(run.stdout).map((bytes) => bytes * scale),
    size.width,
    size.height,
  );
  const perSecond = [...before.perSecond];
  counted.forEach((bytes, i) => (perSecond[Math.floor(from) + i] = bytes));
  return { ...before, perSecond, crop, counted: [from, to], stillBytes: stillBytesOf(size.width, size.height) };
};

export { preview, recount, previewOf, perSecondOf };
