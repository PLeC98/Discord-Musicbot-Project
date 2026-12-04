// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 판정: 청취 기록의 재생 항목 키와 요청 키. 디스코드 첨부 파일은 링크를 받을 때마다 바뀌는 서명을 떼고 집계한다.
// 직접 링크는 주소에 토큰이 들어 있을 수 있어 요청 키에도 주소 대신 해시를 남긴다

import { audioKeyOf, md5 } from "./audio-key-of.ts";
import { inputKind } from "./input-kind.ts";

const DISCORD_CDN = new Set(["cdn.discordapp.com", "media.discordapp.net"]);
const SIGNED_PARAMS = ["ex", "is", "hm"];

// 디스코드 첨부 파일 주소에서 서명을 뗀 것. 그 밖의 주소와 주소가 아닌 것은 그대로
function unsigned(url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return url;
  }
  if (!DISCORD_CDN.has(parsed.hostname)) return url;
  for (const name of SIGNED_PARAMS) parsed.searchParams.delete(name);
  return parsed.toString();
}

/** 재생 항목 키. 모르면 null */
function itemKeyOf(audioUrl: string | null | undefined): string | null {
  if (inputKind(audioUrl) === "direct") return `dl:${md5(unsigned(String(audioUrl)))}`;
  return audioKeyOf(audioUrl);
}

/** 기록에 남길 요청 키. 직접 링크는 항목 키와 같은 해시, 나머지(유튜브, 스포티파이 링크, 자동재생의 소스:id)는 그대로 */
function requestKeyOf(requestKey: string | null | undefined): string | null {
  if (!requestKey) return null;
  return inputKind(requestKey) === "direct" ? `dl:${md5(unsigned(requestKey))}` : requestKey;
}

/** 곡 구간의 제목으로 찾는 곡 정보 대상 키의 접두사 */
const SEGMENT_PREFIX = "seg:";

/** 곡 구간의 제목(라디오가 보낸 제목, 챕터 제목)으로 곡 정보를 찾는 키. 같은 제목은 어느 방송, 어느 영상에서 나와도 같은 키다 */
function segmentKeyOf(text: string): string {
  return `${SEGMENT_PREFIX}${text.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim()}`;
}

// 앨범 챕터 제목 앞의 곡 번호("01. ", "1) ", "03 - "). 구두점이 없는 숫자("7 Rings")는 곡 이름이라 두고, 숫자로만 된 제목도 둔다
const TRACK_NO = /^\s*\d{1,3}\s*[.)\]:-]\s*(?=\S)/;

/** 앨범 통째 영상의 챕터 제목에서 앞의 곡 번호를 뗀 곡 이름 */
const chapterSongOf = (title: string) => title.replace(TRACK_NO, "").trim();

/**
 * 앨범 통째 영상의 챕터 하나를 판정하는 열쇠. 영상마다 따로라 다른 앨범의 같은 제목(Intro)이 판정과 수정을 나눠 쓰지 않는다.
 * 같은 곡끼리는 집계 때 가수와 곡 제목으로 합친다
 */
function albumSegmentKeyOf(itemKey: string, chapter: string): string {
  return `${SEGMENT_PREFIX}album:${itemKey}:${chapterSongOf(chapter).normalize("NFKC").toLowerCase().replace(/\s+/g, " ")}`;
}

export { itemKeyOf, requestKeyOf, segmentKeyOf, albumSegmentKeyOf, chapterSongOf, SEGMENT_PREFIX };
