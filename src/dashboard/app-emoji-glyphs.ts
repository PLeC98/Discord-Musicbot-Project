// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 대시보드가 쓰는 앱 이모지: 목록(입력란 문자를 붙여서), 이미지, 입력란용 이미지 글꼴.
// 이미지는 database/dashboard/app-emojis/<id>.<png|gif>에 캐시한다. 아무 id로나 받아 저장하지 않게 지금 앱 목록에 있는 id만 CDN에서 한 번 받는다(디스코드에서 이미지가 바뀌지 않는다). 캐시라 백업하지 않는다.
// 글꼴은 목록이 바뀌면 다시 만들어 메모리에 둔다(이모지마다 64px PNG, 움직이는 것은 첫 프레임)

import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import sharp from "sharp";
import logger from "../infra/log/logger.ts";
import { httpFor } from "../infra/http.ts";
import { PROJECT } from "../infra/project-paths.ts";
import { codeOf, messageOf } from "../rules/error-kind.ts";
import { appEmojis } from "../store/app-emoji-book.ts";
import { iconEntries } from "../ui/icons.ts";
import { charsFor } from "../store/app-emoji-records.ts";
import { buildEmojiFont, type EmojiFontFormat } from "./app-emoji-font.ts";
import type { AppEmojiItem } from "./contract/app-emojis.ts";
import { L } from "../infra/log/text.ts";
import { logTextError } from "../infra/log/log-text.ts";
const log = logger.child({ category: "dashboard" });

let dir = path.join(PROJECT.dashboardData, "app-emojis");
const cdn = httpFor("discord");
const CDN_TIMEOUT_MS = 15_000;
/** 글꼴에 담는 이미지의 한 변(px). 입력란 글자 크기(14 ~ 18px)의 3배쯤 */
const GLYPH_SIZE = 64;
const FAMILY = "Musicbot App Emoji";

type Image = { data: Buffer; animated: boolean };
const downloading = new Map<string, Promise<Image | null>>();

const fileOf = (id: string, animated: boolean) => path.join(dir, `${id}.${animated ? "gif" : "png"}`);

/** 앱 이모지의 이미지. 지금 앱 목록에 없는 id면 null */
async function imageOf(id: string): Promise<Image | null> {
  const emoji = appEmojis().find((one) => one.id === id);
  if (!emoji) return null;
  // 경로와 CDN 주소에는 요청의 id가 아니라 목록의 id를 쓴다
  const file = fileOf(emoji.id, emoji.animated);
  const cached = await readCached(file);
  if (cached) return { data: cached, animated: emoji.animated };
  const pending = downloading.get(emoji.id) ?? download(emoji.id, emoji.animated, file).finally(() => downloading.delete(emoji.id));
  downloading.set(emoji.id, pending);
  return pending;
}

/** 캐시한 이미지. 없으면 null. 앱 이모지 탭이 백 장 넘게 한꺼번에 요청하므로, 음성 송출이 밀리지 않게 비동기로 읽는다 */
async function readCached(file: string): Promise<Buffer | null> {
  try {
    return await fs.promises.readFile(file);
  } catch (error) {
    if (codeOf(error) === "ENOENT") return null;
    throw error;
  }
}

async function download(id: string, animated: boolean, file: string): Promise<Image | null> {
  try {
    const res = await cdn.fetch(`https://cdn.discordapp.com/emojis/${id}.${animated ? "gif" : "png"}`, { signal: AbortSignal.timeout(CDN_TIMEOUT_MS) });
    if (!res.ok) throw logTextError(L.net.httpStatus({ status: res.status }));
    const data = Buffer.from(await res.arrayBuffer());
    fs.mkdirSync(dir, { recursive: true });
    // 다른 요청이 비동기로 읽는 중에 쓰다 만 파일을 보지 않게 이름을 바꿔 넣는다
    fs.writeFileSync(`${file}.tmp`, data);
    fs.renameSync(`${file}.tmp`, file);
    return { data, animated };
  } catch (error) {
    log.warn(L.dashboard.appEmojiDownloadFailed({ id, error: messageOf(error) }));
    return null;
  }
}

/** 앱 목록에 없는 id의 캐시 파일을 지운다 */
function pruneImages() {
  if (!fs.existsSync(dir)) return;
  const ids = new Set(appEmojis().map((one) => one.id));
  for (const name of fs.readdirSync(dir)) {
    const id = /^(\d{17,20})\.(png|gif)$/.exec(name)?.[1];
    if (id && !ids.has(id)) fs.rmSync(path.join(dir, name), { force: true });
  }
}

/** 목록: 앱 이모지마다 입력란 문자를 붙인다. 아이콘은 이름으로(운영자 색이 바뀌어 id가 바뀌어도 같은 문자), 그 밖은 id로 정한다 */
function emojiItems(): AppEmojiItem[] {
  const icons = new Set(iconEntries().map((entry) => entry.name));
  const keyOf = (emoji: { id: string; name: string }) => (icons.has(emoji.name) ? `icon:${emoji.name}` : `id:${emoji.id}`);
  const list = appEmojis();
  const chars = charsFor(list.map(keyOf));
  return list.flatMap((emoji) => {
    const codepoint = chars.get(keyOf(emoji));
    return codepoint === undefined ? [] : [{ id: emoji.id, name: emoji.name, animated: emoji.animated, icon: icons.has(emoji.name), char: String.fromCodePoint(codepoint) }];
  });
}

/** 목록의 버전: 글꼴 주소의 ETag. 이모지, 문자가 바뀌면 바뀐다 */
const versionOf = (items: readonly AppEmojiItem[]) =>
  createHash("sha256")
    .update(items.map((one) => `${one.id}:${String(one.char.codePointAt(0))}`).join(","))
    .digest("hex")
    .slice(0, 16);

let fonts: { version: string; sbix: Buffer; svg: Buffer } | null = null;
let building: { version: string; done: Promise<void> } | null = null;

/** 입력란용 이미지 글꼴과 그 버전. 지금 목록으로 만든 것이 없으면 만든다 */
async function emojiFont(format: EmojiFontFormat): Promise<{ version: string; data: Buffer }> {
  const items = emojiItems();
  const version = versionOf(items);
  if (fonts?.version !== version) {
    if (building?.version !== version) building = { version, done: buildFonts(items, version).catch((error: unknown) => ((building = null), Promise.reject(error))) };
    await building.done;
  }
  return { version, data: fonts![format] };
}

async function buildFonts(items: readonly AppEmojiItem[], version: string) {
  const glyphs = [];
  for (const item of items) {
    const image = await imageOf(item.id);
    if (!image) continue;
    const png = await sharp(image.data, { pages: 1 })
      .resize(GLYPH_SIZE, GLYPH_SIZE, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .png({ palette: true })
      .toBuffer();
    glyphs.push({ codepoint: item.char.codePointAt(0)!, png });
  }
  fonts = { version, sbix: buildEmojiFont(FAMILY, glyphs, GLYPH_SIZE, "sbix"), svg: buildEmojiFont(FAMILY, glyphs, GLYPH_SIZE, "svg") };
  pruneImages();
  log.debug(L.dashboard.appEmojiFontBuilt({ glyphs: glyphs.length, sbix: fonts.sbix.length, svg: fonts.svg.length }));
}

/** 테스트용: 캐시 폴더를 바꾸고 만들어 둔 글꼴을 비운다 */
function _useDir(folder: string) {
  dir = folder;
  fonts = null;
  building = null;
}

export { imageOf, emojiItems, emojiFont, versionOf, GLYPH_SIZE, FAMILY, _useDir };
