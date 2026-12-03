// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 로그인 배경의 원본: 링크에서 다운로드하고(직접 링크는 infra/safe-url), 무엇인지 읽어 본다(다운로드 단계). 올린 파일의 Content-Type은 믿지 않는다.
// 정지 이미지는 sharp로 읽고(픽셀 수 상한), 움직이는 것(영상, 움짤)은 ffmpeg로 읽는다. ffmpeg에는 늘 READ_ARGS를 붙인다:
// 재생 목록, 이어 붙이기 목록처럼 다른 파일, 주소를 읽는 형식을 막고(형식 필터링) 파일 말고는 열지 않는다(프로토콜 필터링).
// 터무니없는 값(작은 파일이 거대한 해상도를 적은 것 등)은 여기서 막는다

import fs from "node:fs";
import { pipeline } from "node:stream/promises";
import sharp from "sharp";
import { codeOf, codedError, messageOf } from "../../rules/error-kind.ts";
import { ffmpeg } from "./ffmpeg.ts";
import * as safeUrl from "../../infra/safe-url.ts";
import type { StageJob, StageResult } from "./runner.ts";
import * as store from "./store.ts";
import { frameRate, stacked } from "./ladder.ts";
import { inputFilter, VIDEO_FORMATS } from "../../media/ffmpeg/input-filter.ts";
import { L } from "../../infra/log/text.ts";
import type { LogText } from "../../infra/log/log-text.ts";

/** 원본을 읽는 ffmpeg에 늘 붙이는 것(영상 컨테이너와 움직이는 이미지만, 파일만) */
const READ_ARGS = inputFilter(VIDEO_FORMATS, "file");
/** sharp로 읽는 정지 이미지 형식 */
const STILL_FORMATS = ["jpeg", "png", "webp", "gif", "avif", "heif", "tiff"];
/** 받는 크기, 길이, 초당 프레임 수의 범위 */
const MIN_SIDE = 16;
const MAX_SIDE = 16384;
const MAX_FPS = 240;
/** sharp가 읽는 픽셀 수 상한(16K × 12K 남짓) */
const MAX_PIXELS = 200_000_000;
/** 원본을 읽는 시간 상한 */
const INSPECT_MS = 60_000;
/** 링크에서 다운로드할 것: 이미지, 영상(Content-Type이 없으면 다운로드해서 읽어 본다), 홉마다의 응답 대기 */
const LINK_TYPES = /^\s*(image\/|video\/|application\/octet-stream|binary\/octet-stream)/i;
const LINK_HOP_MS = 15_000;

// libvips가 연 파일을 캐시에 쥐고 있으면 Windows에서 배경 폴더를 삭제하지 못한다(EPERM). 파일 핸들 캐시만 끈다(연산 캐시는 그대로)
sharp.cache({ files: 0 });

/** 원본을 읽은 것 */
type Inspected = Required<Pick<StageResult, "kind" | "width" | "height" | "duration" | "fps">>;

const badSource = (why: LogText) => codedError("background-bad-source", why);
const sideOk = (side: number) => Number.isFinite(side) && side >= MIN_SIDE && side <= MAX_SIDE;

/** PNG가 움직이는 것(APNG)인지: 이미지 데이터(IDAT) 앞에 acTL 청크가 있다. sharp는 APNG를 한 장으로 읽는다 */
function isApng(file: string): boolean {
  const head = Buffer.alloc(64 * 1024);
  const fd = fs.openSync(file, "r");
  try {
    const read = fs.readSync(fd, head, 0, head.length, 0);
    const text = head.subarray(0, read).toString("latin1");
    const actl = text.indexOf("acTL");
    return actl >= 0 && (text.indexOf("IDAT") < 0 || actl < text.indexOf("IDAT"));
  } finally {
    fs.closeSync(fd);
  }
}

/** 정지 이미지면 그 크기를, 움직이는 이미지거나 이미지가 아니면 null을 돌려준다 */
async function inspectStill(file: string): Promise<Inspected | null> {
  const meta = await sharp(file, { pages: -1, limitInputPixels: MAX_PIXELS })
    .metadata()
    .catch(() => null);
  if (!meta?.format || !STILL_FORMATS.includes(meta.format)) return null;
  if ((meta.pages ?? 1) > 1 || (meta.format === "png" && isApng(file))) return null;
  // EXIF 방향을 따른 크기
  const { width, height } = meta.autoOrient;
  if (!sideOk(width) || !sideOk(height)) throw badSource(L.dashboard.backgroundImageSizeOut({ width, height }));
  return { kind: "image", width, height, duration: 0, fps: 0 };
}

/**
 * ffmpeg가 연 입력의 헤더. 크기는 보이는 크기(90도 돌려 보이는 영상은 가로세로를 바꾼다), alpha는 투명이 있는 픽셀 형식(움짤),
 * hdr은 PQ, HLG 전달 함수(SDR로 톤 매핑해 인코딩한다)
 */
type Probed = { format: string; duration: number | null; width: number; height: number; fps: number | null; alpha: boolean; hdr: boolean };

/** 영상 스트림의 크기를 보이는 크기로(회전 정보가 90도면 가로세로를 바꾼다) */
function visibleSize(video: string, stderr: string) {
  const size = /, (\d{2,5})x(\d{2,5})[ ,[]/.exec(video);
  const [width, height] = [Number(size?.[1] ?? 0), Number(size?.[2] ?? 0)];
  const rotation = Number(/rotation of (-?[\d.]+) degrees/.exec(stderr)?.[1] ?? 0);
  return Math.abs(Math.round(rotation / 90)) % 2 === 1 ? { width: height, height: width } : { width, height };
}
function parseInput(stderr: string): Probed | null {
  const format = /Input #0, ([^ ]+), from/.exec(stderr)?.[1];
  const video = /Stream #0:\d+[^\n]*?: Video: [^\n]*/.exec(stderr)?.[0];
  if (!format || !video) return null;
  const fps = /, ([\d.]+) fps/.exec(video)?.[1] ?? /, ([\d.]+) tbr/.exec(video)?.[1];
  const time = /Duration: (\d+):(\d{2}):(\d{2}(?:\.\d+)?)/.exec(stderr);
  return {
    format: format.replace(/,$/, ""),
    duration: time ? Number(time[1]) * 3600 + Number(time[2]) * 60 + Number(time[3]) : null,
    ...visibleSize(video, stderr),
    fps: fps ? Number(fps) : null,
    alpha: /\b(yuva\w*|rgba\w*|bgra|argb|abgr|ya\d+\w*|pal8|gbrap\w*)\b/.test(video),
    hdr: /smpte2084|arib-std-b67/.test(video),
  };
}

/** 영상, 움직이는 이미지의 헤더를 읽는다. 읽지 못하면 background-bad-source */
async function probeVideo(file: string, signal: AbortSignal): Promise<Probed> {
  // 출력 없이 열기만 하면 헤더를 적고 "출력이 없다"로 끝난다(끝난 코드는 보지 않는다)
  const { stderr, aborted } = await ffmpeg([...READ_ARGS, "-i", file], { signal, timeoutMs: INSPECT_MS });
  if (aborted) throw codedError("aborted", L.dashboard.backgroundAborted());
  const input = parseInput(stderr);
  if (!input) throw badSource(L.dashboard.backgroundFfmpegUnreadable({ line: stderr.split("\n").filter(Boolean).at(-1) ?? "" }));
  return input;
}

/** 길이를 적지 않은 입력(움직이는 WebP, APNG): 영상 패킷을 풀지 않고 세어 마지막 장면의 끝 */
async function countedDuration(file: string, signal: AbortSignal): Promise<number | null> {
  const { code, stdout } = await ffmpeg(["-v", "error", ...READ_ARGS, "-i", file, "-map", "0:v:0", "-c", "copy", "-f", "framecrc", "-"], { signal, timeoutMs: INSPECT_MS });
  if (code !== 0) return null;
  const tb = /#tb 0: (\d+)\/(\d+)/.exec(stdout);
  const last = stdout
    .split("\n")
    .filter((line) => line && !line.startsWith("#"))
    .at(-1)
    ?.split(",")
    .map((value) => Number(value.trim()));
  if (!tb || !last) return null;
  return ((last[2] + last[3]) * Number(tb[1])) / Number(tb[2]);
}

async function inspectMoving(file: string, signal: AbortSignal): Promise<Inspected> {
  const input = await probeVideo(file, signal);
  if (!sideOk(input.width) || !sideOk(input.height)) throw badSource(L.dashboard.backgroundVideoSizeOut({ width: input.width, height: input.height }));
  const fps = input.fps ?? 30;
  if (!(fps > 0 && fps <= MAX_FPS)) throw badSource(L.dashboard.backgroundFpsOut({ fps }));
  const duration = input.duration ?? (await countedDuration(file, signal));
  if (!duration || !Number.isFinite(duration) || duration <= 0) throw badSource(L.dashboard.backgroundDurationUnknown());
  // 장면이 하나뿐인 것(sharp가 못 읽은 정지 이미지가 영상 형식으로 열린 것 등)은 영상이 아니다
  if (duration * fps < 1.5) throw badSource(L.dashboard.backgroundNoMotion({ seconds: duration }));
  // 움직이는 이미지의 fps는 고르게 편 초당 프레임 수다(편집 창의 미리보기, 한 프레임 이동이 그것을 쓴다)
  return { kind: "video", width: input.width, height: input.height, duration: Math.round(duration * 1000) / 1000, fps: stacked(input) ? frameRate(input) : fps };
}

/** 원본이 무엇인지. 쓸 수 없으면 background-bad-source를 던진다 */
async function inspectSource(file: string, signal: AbortSignal): Promise<Inspected> {
  return (await inspectStill(file)) ?? (await inspectMoving(file, signal));
}

/** 링크의 이미지, 영상을 다운로드한다(내부 주소, 리다이렉트, 형식은 safe-url이 막는다). room을 넘으면 background-no-space */
async function download(url: string, file: string, room: number, signal: AbortSignal, deps?: safeUrl.RequestDeps) {
  const part = `${file}.part`;
  try {
    const body = await safeUrl.getStream(url, deps, { accept: { contentType: LINK_TYPES, maxBytes: room, timeoutMs: LINK_HOP_MS } });
    await pipeline(body, fs.createWriteStream(part), { signal });
    fs.renameSync(part, file);
  } catch (error) {
    fs.rmSync(part, { force: true });
    if (signal.aborted) throw error;
    if (codeOf(error) === safeUrl.TOO_LARGE) throw codedError("background-no-space", L.dashboard.backgroundFileOverRoom({ error: messageOf(error) }), { cause: error });
    throw codedError("background-link-failed", L.dashboard.backgroundLinkDownloadFailed({ error: messageOf(error) }), { cause: error });
  }
}

/** 다운로드 단계: 링크면 다운로드하고, 원본을 읽어 종류, 크기, 길이를 적는다 */
async function receive({ item, signal }: StageJob): Promise<StageResult> {
  const file = store.sourceOf(item.id);
  if (item.from === "link" && item.link) await download(item.link, file, store.room(), signal);
  if (!fs.existsSync(file)) throw codedError("background-failed", L.dashboard.backgroundSourceMissing());
  return inspectSource(file, signal);
}

export { receive, inspectSource, probeVideo, download, parseInput, READ_ARGS, MAX_PIXELS };
export type { Inspected, Probed };
