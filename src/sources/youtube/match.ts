// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// Spotify/외부 곡의 YouTube 동등물을 점수로 선택하는 순수 로직과 검색어 구성.
// 검색 함수는 호출부가 넘긴다.

import { youtubeWatchUrl } from "../../rules/links.ts";
import logger from "../../infra/log/logger.ts";
import { briefError } from "./errors.ts";
import { L } from "../../infra/log/text.ts";
const log = logger.child({ category: "youtube" });

/** 채점할 후보(유튜브 검색 결과). rank는 병합한 순위, listOrder는 주 쿼리 0, 보조 1 */
type Candidate = { id?: string | number | null; url?: string | null; title?: string | null; channel?: string | null; durationSec?: number | null; isLive?: boolean; rank?: number; listOrder?: number };
/** 찾는 곡. artistChannels: 아티스트만 검색해 알아본 그 아티스트의 채널 이름(searchCandidates) */
type Target = { title?: string | null; artist?: string | null; durationSec?: number | null; artistChannels?: readonly string[] | null };
type Breakdown = { rank: number; channel: number; duration: number; junk: number; version: number; reupload: number; title: number; artistInTitle: number; officialTag: number };

// ── 튜닝 가능한 가중치 ─────────────────────────────────────────────────────
const RANK_BASE = 8; // 순위 점수 = max(0, RANK_BASE - rank) * rankPerPosition
const SECONDARY_OFFSET = 8; // 보조 쿼리(제목만)에서만 나온 후보는 순위를 이만큼 뒤로 밀어 오염을 억제
const W = {
  rankPerPosition: 12, // 유튜브 순위 1칸당 (지배적 신호)
  channelMatch: 12, // 채널명이 아티스트와 일치 (타이브레이커. 흔한 이름의 우연 일치가 순위를 못 뒤집게)
  channelOfficialBonus: 4, // 일치 + "- Topic"/VEVO면 추가
  channelOfficialStandalone: 12, // 이름 불일치여도 "- Topic"/VEVO(공식 아트트랙 계열)면 가점 (스크립트/로마자 차이)
  durNear: 22, // 길이 차 ≤ 4초 (같은 마스터. 강한 신호, 정크 면제까지)
  durNearPerSec: 2, // 그 안에서 1초 다를 때마다 덜 준다. 같은 채널의 비슷한 길이 곡(1초 차, 3초 차)을 구분한다
  durClose: 8, // 길이 차 ≤ 12초 (MV 인트로/아웃트로 여유)
  durLoose: 0, // 길이 차 ≤ 30초 (중립)
  durFar: -20, // 그 이상 (의심스럽지만 실격 아님)
  durFarLong: -8, // 그중 후보가 더 긴 경우. 공식 MV는 인트로/아웃트로로 30~50초 길다.
  //                 짧은 쪽(클립, TV size)이 훨씬 의심스러우므로 둘을 구분해 본다.
  durGross: -400, // 명백한 불일치(1시간 루프/확장본/짤) → 사실상 실격
  junkEach: -12, // 커버 등 제3자 파생 용어 1개당 (약한 타이브레이커; 길이 정확/본인채널이면 면제)
  versionEach: -30, // 다른 버전(영어 버전/라이브/인스트) 1개당. 면제 없음, 아래 설명 참조
  reuploadEach: -20, // 가사, 자막 재배포 영상 (공식 채널이면 면제. 공식 Lyric Video가 정답인 경우가 있다)
  titleHasTrack: 3, // 후보 제목에 곡 제목 포함
  titleHasArtist: 3, // 후보 제목에 아티스트명 포함
  titleOfficialTag: 4, // 후보 제목에 "official video/audio/mv" 등
};

// 제3자가 만든 파생물(곡 제목 자체에 들어 있으면 감점하지 않는다).
// 공식 채널이 올릴 리 없는 것들이라, 업로더가 본인이면 감점을 면제해도 안전하다.
const JUNK_TERMS = [
  "cover",
  "covered",
  "nightcore",
  "sped up",
  "sped-up",
  "slowed",
  "reverb",
  "8bit",
  "8 bit",
  "chiptune",
  "reaction",
  "mashup",
  "1 hour",
  "one hour",
  "loop",
  "tutorial",
  "lesson",
  "歌ってみた", // 우타이테 커버
  "弾いてみた", // 연주해봄
  "叩いてみた",
  "カバー",
  "作業用",
  "耳コピ",
  "커버",
];

// 같은 곡의 다른 버전(곡 제목 자체에 들어 있으면 감점하지 않는다).
// 공식 채널이 원곡 옆에 함께 올리는 것들이라 "공식 업로더면 면제"를 적용하면 영어 버전, 인스트, 라이브가 원곡을 이긴다.
// 그래서 업로더가 누구든, 길이가 얼마나 맞든 면제하지 않는다.
const VERSION_TERMS = [
  // 언어 버전. 가사도 보컬도 다른 곡이다
  "english ver",
  "english version",
  "eng ver",
  "japanese ver",
  "japanese version",
  "jp ver",
  "korean ver",
  "korean version",
  "kr ver",
  "chinese ver",
  "chinese version",
  "mandarin ver",
  "spanish ver",
  "英語版",
  "英語ver",
  "日本語版",
  "日本語ver",
  "韓国語版",
  "中国語版",
  "영어버전",
  "영어판",
  "일본어버전",
  "일본어판",
  "한국어버전",
  "한국어판",
  // 편곡, 연주 형태
  "remix",
  "リミックス",
  "리믹스",
  "instrumental",
  "off vocal",
  "backing track",
  "karaoke",
  "노래방",
  "acoustic",
  "extended",
  // 라이브. 스튜디오 마스터가 아니다
  "live",
  "ライブ",
  "라이브",
  // 음악방송 무대. 제목에 "live"가 없어도 라이브 공연이고, 길이가 음원과 거의 같아
  // 길이 신호만으로는 공식 MV를 이긴다.
  "tvpp",
  "music core",
  "show champion",
  "music bank",
  "inkigayo",
  "m countdown",
  "음악중심",
  "쇼챔피언",
  "뮤직뱅크",
  "인기가요",
  "엠카운트다운",
  "ミュージックステーション",
];

// 남의 영상에 가사, 자막을 얹어 다시 올린 것. 원곡과 같은 음원이라 길이가 정확히 맞는 일이 잦아,
// 인트로/아웃트로로 길어진 공식 MV를 길이 신호만으로 이겨버린다.
//
// 다만 공식 채널이 직접 올린 가사 영상은 정답인 경우가 있으므로(AKASAKI "Bunny Girl"의
// 정답이 공식 Lyric Video다) 업로더가 본인이면 면제한다. 정크와 같은 취급.
const REUPLOAD_TERMS = ["lyrics", "lyric video", "color coded", "가사", "발음", "해석", "자막", "번역", "歌詞", "字幕"];

const ZERO_WIDTH = /\p{Cf}/gu; // 제로폭, 서식 문자(U+200B 등)는 전부 유니코드 카테고리 Cf

// 느슨한 정규화. 소문자화, 제로폭 문자는 삭제, 괄호, 구두점은 공백으로, 유니코드 글자/숫자는 보존(일본어/한국어).
function normLoose(s: unknown): string {
  return String(s || "")
    .toLowerCase()
    .replace(ZERO_WIDTH, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

// 채널명 정규화. 매칭 방해 접미사 제거(topic/vevo/official/music/records/channel/tv).
function normChannel(s: unknown): string {
  return normLoose(s)
    .replace(/\b(?:topic|vevo|official|officialchannel|channel|music|records?|tv)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// 다중 아티스트 분해: "A, B & C feat. D" → [a, b, c, d]
// feat, ft, with는 단어일 때만 나눈다. 안 그러면 "Daft Punk"가 da, punk, "Drift"가 dri로 잘린다
function splitArtists(artist: unknown): string[] {
  return String(artist || "")
    .split(/\s*(?:,|&|×|＋|\+|;|\/|\bfeat\b\.?|\bft\b\.?|\bwith\b)\s*/i)
    .map(normLoose)
    .filter((a) => a.length >= 2);
}

const despace = (s: string) => s.replace(/\s+/g, "");

// 부분 포함 최소 길이. "찾는 문자열(needle)"이 이보다 짧으면 부분일치로 인정하지 않는다.
// ('a', 'the' 같은 짧은 조각이 긴 아티스트명에 우연히 들어가 매칭되는 오탐 방지. 예: 채널 "a." → "a")
const CH_SUBSTR_MIN = 3;

// 채널이 아티스트를 나타내는가 + 공식 계열(topic/vevo) 여부.
function analyzeChannel(channel: unknown, artist: unknown) {
  const raw = normLoose(channel);
  const isTopic = /(?:^|\s)topic$/.test(raw) || raw.endsWith(" topic");
  const isVevo = raw.endsWith("vevo");

  const nc = normChannel(channel);
  const ncTight = despace(nc);
  const exactly = { match: true, exact: true, isTopic, isVevo };
  let match = false;
  if (nc) {
    // 아티스트 전체(분해 전)를 붙여 쓴 것과 정확히 일치. 구분자(&, 등)가 든 한 이름이 쪼개지는 경우 대응
    const fullTight = despace(normLoose(artist));
    if (fullTight.length >= 2 && ncTight === fullTight) return exactly;
    for (const part of splitArtists(artist)) {
      const hit = partMatch(nc, ncTight, part);
      if (hit === "exact") return exactly;
      if (hit) match = true;
    }
  }
  return { match, exact: false, isTopic, isVevo };
}

// 채널 이름과 가수 이름 한 조각. 같으면 exact, 한쪽이 다른 쪽을 품으면 partial
function partMatch(nc: string, ncTight: string, part: string): "exact" | "partial" | null {
  const pTight = despace(part);
  if (nc === part || ncTight === pTight) return "exact";
  // 부분 포함(양방향, 공백 유무 모두). 단, "찾는 문자열"이 3자 이상일 때만 (짧은 조각 우연일치 방지)
  const holds = (hay: string, needle: string) => needle.length >= CH_SUBSTR_MIN && hay.includes(needle);
  return holds(nc, part) || holds(part, nc) || holds(ncTight, pTight) || holds(pTight, ncTight) ? "partial" : null;
}

// 라틴 문자로만 된 용어인가. 단어 경계를 요구할지 정한다.
const LATIN_TERM = /^[a-z0-9 ]+$/;

/**
 * 용어 목록 중 후보 제목에 나타나는 개수. 곡 제목 자체에 든 용어는 세지 않는다.
 *
 * 라틴 용어는 단어 경계로 찾는다. 부분 문자열로 찾으면 "Discovery"가 `cover`에,
 * "Loophole"이 `loop`에, "Alive"가 `live`에 걸린다(전부 실제 제목에서 나는 오탐).
 * normLoose가 구두점을 공백으로 바꾸므로 앞뒤에 공백을 붙이면 그게 곧 단어 경계다.
 * 일본어, 한국어 용어는 띄어쓰기가 없으므로 부분 문자열이 맞다.
 */
function countTerms(terms: string[], candidateTitle: unknown, targetTitle: unknown): number {
  const t = " " + normLoose(candidateTitle) + " ";
  const target = " " + normLoose(targetTitle) + " ";
  let n = 0;
  for (const term of terms) {
    const nt = normLoose(term);
    if (!nt) continue;
    const hit = LATIN_TERM.test(nt) ? (s: string) => s.includes(" " + nt + " ") : (s: string) => s.includes(nt);
    if (hit(target)) continue; // 곡 제목 자체에 있으면 감점 대상이 아니다
    if (hit(t)) n++;
  }
  return n;
}

const countJunk = (candidateTitle: unknown, targetTitle: unknown) => countTerms(JUNK_TERMS, candidateTitle, targetTitle);
const countVersion = (candidateTitle: unknown, targetTitle: unknown) => countTerms(VERSION_TERMS, candidateTitle, targetTitle);
// 재배포는 "몇 개나 걸렸나"가 아니라 "재배포인가"라는 한 가지 사실이다. 여러 개 걸려도 1회만 센다.
const isReupload = (candidateTitle: unknown, targetTitle: unknown) => countTerms(REUPLOAD_TERMS, candidateTitle, targetTitle) > 0;

function durationScore(candSec: unknown, targetSec: unknown): { score: number; label: string } {
  const c = Number(candSec) || 0;
  const t = Number(targetSec) || 0;
  if (c <= 0 || t <= 0) return { score: 0, label: "unknown" };

  const diff = Math.abs(c - t);
  const gross = c > t * 2.5 || c < t * 0.4 || (diff > 45 && (c > t * 1.6 || c < t * 0.5));
  if (gross) return { score: W.durGross, label: `gross(${c}s vs ${t}s)` };
  if (diff <= 4) return { score: W.durNear - Math.round(W.durNearPerSec * diff), label: `near(${diff}s)` };
  if (diff <= 12) return { score: W.durClose, label: `close(${diff}s)` };
  if (diff <= 30) return { score: W.durLoose, label: `loose(${diff}s)` };
  // 더 긴 쪽은 덜 의심한다. 공식 MV의 인트로/아웃트로가 정확히 이 모양이다.
  // 짧은 쪽은 클립, TV size일 가능성이 높아 원래 감점을 유지한다.
  if (c > t) return { score: W.durFarLong, label: `farLong(${diff}s)` };
  return { score: W.durFar, label: `far(${diff}s)` };
}

const OFFICIAL_TAG = /official\s*(?:video|audio|music\s*video|mv|m\/v|hd)|\bm\/v\b/i;

// 스포티파이 제목의 "버전 태그" 감지. 괄호/대시로 감쌌거나 size/ver가 붙은 형태만(오탐 방지).
// 애니송 TV size/short는 공식이 유튜브에 다른 표기로 올리는 일이 많아, 스포티파이 제목 그대로 검색하면 못 찾는다 → 동의어 확장 대상.
function detectVersionKind(title: unknown): "tv" | "short" | null {
  const t = String(title || "");
  // 괄호나 대시로 연 표시("(TV)", "- TV Size -")는 단어만 있어도 버전이다. 공백 뒤의 단어는 size, ver 따위가 붙었을 때만 본다
  // ("Love on TV - Live", "Life is Short - Live"는 제목의 단어다). 끝에 닫는 표시 없이 끝나는 형태("Idol - TV Size")도 같다
  const marked = (word: string, suffix: string) => new RegExp(`[-–—([（【]\\s*${word}\\s*(?:${suffix})?\\s*[-–—)\\]）】]`, "i").test(t) || new RegExp(`\\s${word}\\s*(?:${suffix})\\s*[-–—)\\]）】]`, "i").test(t) || new RegExp(`[-–—([（【]\\s*${word}\\s*(?:${suffix})\\s*$`, "i").test(t);
  if (marked("tv", "size|ver\\.?|version|anime|edit") || /tvサイズ|テレビサイズ|tvバージョン/i.test(t)) return "tv";
  if (marked("short", "size|ver\\.?|version|edit") || /ショート(?:サイズ|バージョン|ver)?/.test(t)) return "short";
  return null;
}

// 버전 태그를 제거한 기본 제목 (동의어 확장 쿼리의 베이스).
function stripVersionTag(title: unknown): string {
  return (
    String(title || "")
      .replace(/[([（【]\s*(?:tv|short|テレビ|ショート)[^)\]）】]*[)\]）】]/gi, " ") // (TV size), 【TVサイズ】
      .replace(/[-–—]\s*(?:tv|short|テレビ|ショート)[^-–—]*[-–—]?/gi, " ") // -TV ver.-, - Short version -
      // 가나 뒤에는 \b가 서지 않는다(가나는 \w 문자가 아니다). 붙여 쓴 "TVサイズ"도 뗀다
      .replace(/tvサイズ|テレビサイズ|ショート(?:サイズ|バージョン)?/gi, " ")
      .replace(/\s+/g, " ")
      .trim()
  );
}

const dedupe = (arr: string[]) => [...new Set(arr.map(plainQuery).filter(Boolean))];

// 유튜브 검색은 단어 앞의 "-"를 빼기로 읽는다("-TV ver.-"가 TV 버전을 뺀다). 단어 안, 뒤의 대시와 띄어 쓴 대시는 그대로 둔다
function plainQuery(query: string): string {
  return query
    .replace(/(^|\s)-+(?=\S)/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * 사람이 검색하듯 따옴표 없는 쿼리들. { primary, secondary }로 반환한다.
 *  - primary: `제목 아티스트` + (버전 태그면) 동의어 확장 쿼리. 병합할 때 뒤로 밀지 않는다
 *  - secondary: `제목`만. 동명 다른 곡, 우연 채널 오염을 막으려 병합할 때 뒤로 민다
 * 따옴표 쿼리는 유튜브에서 과도하게 좁아져 정답을 누락시키므로 쓰지 않는다.
 */
function buildSearchQueries(target: Target): { primary: string[]; secondary: string[] } {
  const title = String(target.title || "").trim();
  const artist = String(target.artist || "").trim();
  const primary: string[] = [];
  const secondary: string[] = [];

  if (title && artist) primary.push(`${title} ${artist}`);

  // 버전 태그 동의어 확장 (TV/Short 한정). 공식이 다른 표기로 올린 경우를 잡는다
  const vkind = detectVersionKind(title);
  if (vkind === "tv") {
    const base = stripVersionTag(title) || title;
    if (artist) primary.push(`${base} ${artist} tv size`);
    primary.push(`${base} tv size`);
    if (artist) primary.push(`${base} ${artist} tvサイズ`);
  } else if (vkind === "short") {
    const base = stripVersionTag(title) || title;
    if (artist) primary.push(`${base} ${artist} short ver`);
    primary.push(`${base} short version`);
  }

  if (title) secondary.push(title);
  return { primary: dedupe(primary), secondary: dedupe(secondary) };
}

type CandidateLists<C> = Array<C[] | null | undefined> | null | undefined;

/**
 * 검색 결과 리스트들을 병합(id로 중복 제거). rank = 어느 쿼리에서든 가장 높았던 순위.
 * primaryLists(주 쿼리들): 그대로. secondaryLists(제목만 쿼리): 오프셋만큼 뒤로 밀어 오염 억제.
 * C: 호출부 후보의 형식. 붙여 온 필드가 그대로 돌아간다
 */
function mergeCandidateLists<C extends Candidate>(primaryLists: CandidateLists<C>, secondaryLists: CandidateLists<C> = []) {
  const byId = new Map<string | number, C & { rank: number; listOrder: number }>();
  const absorb = (lists: CandidateLists<C>, isSecondary: boolean) => {
    (lists || []).forEach((list) => {
      (list || []).forEach((c, i) => {
        if (!c || !c.id) return;
        const rank = i + (isSecondary ? SECONDARY_OFFSET : 0);
        const listOrder = isSecondary ? 1 : 0;
        const ex = byId.get(c.id);
        if (!ex) byId.set(c.id, { ...c, rank, listOrder });
        else if (rank < ex.rank) {
          ex.rank = rank;
          ex.listOrder = listOrder;
        }
      });
    });
  };
  absorb(primaryLists, false);
  absorb(secondaryLists, true);
  return [...byId.values()];
}

// 후보 제목이 feat. 로 아티스트가 아닌 사람을 올리는가(곡 제목에 든 이름은 뺀다). feat. 마다 괄호나 " - ", " | " 앞까지가 이름이다
function featOthers(candidateTitle: unknown, target: Target): boolean {
  const clauses = String(candidateTitle || "")
    .split(/\b(?:feat|ft|featuring)\b\.?/i)
    .slice(1);
  const names = clauses.flatMap((part) => splitArtists(part.split(/[)\]）】([（【]|\s[-–—|]\s/)[0]));
  const artists = splitArtists(target.artist);
  const inTitle = normLoose(target.title);
  return names.some((n) => !inTitle.includes(n) && !artists.some((a) => a.includes(n) || n.includes(a)));
}

// 남의 녹음인 토픽계, VEVO: 채널 이름이 아티스트와 다르고 후보 제목이 feat. 로 다른 사람을 올린다(프로세카 유닛이 부른 보카로 곡)
function othersRecordingOf(candidate: Candidate, target: Target, ch: { match: boolean; isTopic: boolean; isVevo: boolean }): boolean {
  return !ch.match && (ch.isTopic || ch.isVevo) && featOthers(candidate.title, target);
}

// 후보 채널: 아티스트 채널인가, 공식 계열(토픽계, VEVO)인가, 남의 녹음인가
function channelOf(candidate: Candidate, target: Target) {
  const ch = artistChannelOf(candidate.channel, target);
  const others = othersRecordingOf(candidate, target, ch);
  return { ...ch, official: (ch.isTopic || ch.isVevo) && !others, others };
}

// 채널 점수. 가수 채널이면서 공식 계열이면 가점을 더 준다
function channelScore(match: boolean, official: boolean) {
  if (match) return W.channelMatch + (official ? W.channelOfficialBonus : 0);
  return official ? W.channelOfficialStandalone : 0;
}

/**
 * 채널이 그 아티스트의 것인가. 이름이 맞거나, 아티스트 검색으로 알아본 채널이면.
 * 알아본 채널은 이름 그대로 비교한다(보이지 않는 문자뿐인 이름, 표기가 다른 이름이 있어 정규화하면 빈 이름끼리 맞는다)
 */
function artistChannelOf(channel: unknown, target: Target) {
  const named = analyzeChannel(channel, target.artist);
  if (named.match || typeof channel !== "string" || !channel || !target.artistChannels?.includes(channel)) return named;
  return { ...named, match: true };
}

// 아티스트 채널의 영상이 곡보다 이만큼 안으로 길면 MV 인트로, 아웃트로로 보고 길이를 '가까움'으로 친다
const MV_LONGER_SEC = 60;

// 제목 점수. 곡 이름, 가수 이름, 공식 표시가 제목에 있나
function titleScores(candidateTitle: string | null | undefined, target: Target) {
  const nTitle = normLoose(candidateTitle);
  const nTrack = normLoose(target.title);
  return {
    title: nTrack && nTitle.includes(nTrack) ? W.titleHasTrack : 0,
    artistInTitle: splitArtists(target.artist).some((a) => nTitle.includes(a)) ? W.titleHasArtist : 0,
    officialTag: OFFICIAL_TAG.test(candidateTitle || "") ? W.titleOfficialTag : 0,
  };
}

/**
 * 후보 하나 채점. candidate.rank가 없으면 0으로 본다
 */
function scoreCandidate<C extends Candidate>(candidate: C, target: Target) {
  const rank = candidate.rank !== undefined && Number.isInteger(candidate.rank) ? candidate.rank : 0;
  const b: Breakdown = { rank: 0, channel: 0, duration: 0, junk: 0, version: 0, reupload: 0, title: 0, artistInTitle: 0, officialTag: 0 };
  b.rank = Math.max(0, RANK_BASE - rank) * W.rankPerPosition;

  const ch = channelOf(candidate, target);
  const official = ch.official;
  const officialUploader = ch.match || official;
  b.channel = channelScore(ch.match, official);

  const d = durationScore(candidate.durationSec, target.durationSec);
  // 아티스트 채널의 MV는 인트로, 아웃트로로 길다. 길이가 딱 맞는 남의 재업로드, 무대가 순위 한 칸 차이로 이기지 않게(버전, 정크 감점은 그대로)
  const longer = Number(candidate.durationSec) - Number(target.durationSec);
  const mvLength = ch.match && longer > 4 && longer <= MV_LONGER_SEC && d.score < W.durClose && !d.label.startsWith("gross");
  b.duration = mvLength ? W.durClose : d.score;
  const durNear = d.label.startsWith("near");
  const junk = countJunk(candidate.title, target.title);
  const junkWaived = (officialUploader || durNear) && junk > 0;
  // 남의 녹음은 정크 하나를 더한다(길이로 면제하지 않는다)
  b.junk = (junkWaived ? 0 : junk * W.junkEach) + (ch.others ? W.junkEach : 0);

  // 다른 버전은 면제하지 않는다(VERSION_TERMS 설명 참고).
  const version = countVersion(candidate.title, target.title);
  b.version = version * W.versionEach;

  // 가사, 자막 재배포는 정크와 같은 취급. 공식 업로더면 면제한다.
  const reupload = !officialUploader && isReupload(candidate.title, target.title);
  b.reupload = reupload ? W.reuploadEach : 0;

  Object.assign(b, titleScores(candidate.title, target));

  const score = b.rank + b.channel + b.duration + b.junk + b.version + b.reupload + b.title + b.artistInTitle + b.officialTag;

  return {
    candidate,
    rank,
    score,
    breakdown: b,
    flags: { channelMatch: ch.match, channelExact: ch.exact, official, junk, junkSuppressed: junkWaived, version, reupload, duration: d.label },
  };
}

/**
 * 후보 배열을 점수순으로 정렬(각 항목에 breakdown 포함). 동점은 순위→리스트 우선순위 순.
 * candidate.rank가 있으면 그 값(병합 결과)을 순위로, 없으면 배열 인덱스를 순위로 사용.
 */
function rankCandidates<C extends Candidate>(candidates: C[], target: Target) {
  const withRank = sharedChannelRank(
    candidates.map((c, i): C => (Number.isInteger(c.rank) ? c : { ...c, rank: i })),
    target,
  );
  const scored = withRank.map((c) => scoreCandidate(c, target));
  scored.sort((a, b) => b.score - a.score || a.rank - b.rank || (a.candidate.listOrder ?? 0) - (b.candidate.listOrder ?? 0));

  let confidence = "low";
  const top = scored[0];
  if (top) {
    // 다른 버전이 걸린 후보는 확신할 수 없다. 곡은 맞지만 찾던 녹음이 아니다.
    // (다른 버전을 보지 않으면 "공식 채널 + 정크 없음"만으로 영어 버전에 high가 붙는다.)
    const clean = top.breakdown.junk === 0 && top.breakdown.version === 0 && top.breakdown.reupload === 0;
    if (top.flags.channelMatch && clean) confidence = "high";
    else if (top.flags.official && top.flags.duration.startsWith("near") && top.breakdown.version === 0) confidence = "high";
    else if (top.flags.duration.startsWith("near") && clean) confidence = "high";
    else if (clean && top.rank === 0) confidence = "medium";
  }
  return { ranked: scored, best: top ? top.candidate : null, confidence };
}

/**
 * 제목에 글자가 없는 곡(기호뿐)은 아티스트 채널 후보끼리 검색 순위를 그중 가장 높은 것으로 같게 둔다.
 * 검색이 제목으로 구분할 수 없어 순위가 채널 인기일 뿐이다. 길이, 다른 신호로 구분한다
 */
function sharedChannelRank<C extends Candidate>(candidates: C[], target: Target): C[] {
  if (normLoose(target.title)) return candidates;
  const own = (c: C) => artistChannelOf(c.channel, target).match;
  const ranks = candidates.filter(own).map((c) => c.rank ?? 0);
  if (!ranks.length) return candidates;
  const best = Math.min(...ranks);
  return candidates.map((c) => (own(c) ? { ...c, rank: best } : c));
}

// ── 검색해서 후보 모으기 ─────────────────────────────────────────────

/**
 * 같은 곡을 찾는 검색 방식. 둘 다 검색어마다 6개씩 불러온다.
 *  - exact: 동등물(스포티파이 곡 → 유튜브). 사용자가 선택한 곡이라 정확도가 먼저다. 1차 검색어 전부, 2차도 늘 합친다.
 *    아티스트 이름만으로도 15개를 검색해 그 아티스트의 채널을 알아본다(artistSearch)
 *  - cheap: 자동재생. 한 번 선택하는 데 후보를 여럿 찾아 yt-dlp 호출 수가 먼저다. 1차 앞 둘, 1차가 비었을 때만 2차. 아티스트 검색은 하지 않는다(곡을 선택할 때마다 검색이 여럿 든다)
 */
const SEARCH_PROFILES = {
  exact: { queries: Infinity, perQuery: 6, secondary: "always", artistSearch: 15 },
  cheap: { queries: 2, perQuery: 6, secondary: "if-empty", artistSearch: 0 },
} as const;
// 아티스트 검색의 앞쪽 이만큼에서 채널을 센다
const ARTIST_SAMPLE = 6;
type SearchProfile = keyof typeof SEARCH_PROFILES;
/** 유튜브 검색 결과 하나. 여기서 읽는 필드만(검색은 채널명을 artist에 담는다) */
type Found = { id?: string | number | null; audioUrl?: string | null; title?: string | null; artist?: string | null; duration?: number | null; isLive?: boolean; thumbnail?: string | null };
type Search = (query: string, limit: number) => Promise<Found[] | null | undefined>;

/** 아티스트 검색의 앞쪽에서 3개 이상, 절반 넘게 나온 채널(그 아티스트의 채널로 본다). 없으면 null */
function dominantChannel(list: Array<{ channel?: string | null }>): string | null {
  const sample = list.slice(0, ARTIST_SAMPLE);
  const counts = new Map<string, number>();
  for (const c of sample) if (c.channel) counts.set(c.channel, (counts.get(c.channel) ?? 0) + 1);
  const [top] = [...counts].sort((x, y) => y[1] - x[1]);
  return top && top[1] >= 3 && top[1] * 2 > sample.length ? top[0] : null;
}

/** 아티스트 채널의 영상 중 이 곡일 수 있는 것: 제목이 곡 제목을 품거나 글자가 없다(같은 채널의 다른 곡은 빼고) */
function ownUploads<C extends { channel?: string | null; title?: string | null }>(list: C[], channel: string, target: Target): C[] {
  const title = normLoose(target.title);
  return list.filter((c) => c.channel === channel && (!normLoose(c.title) || (title !== "" && normLoose(c.title).includes(title))));
}

/**
 * target을 검색해 후보를 모은다. 합친 순서(순위) 그대로, 주소가 없거나 라이브인 것은 뺀다
 * (라이브는 같은 곡으로서 언제나 오답이고, 선택해 두면 캐시 다운로드가 끝나지 않는다). 한 검색어가 실패해도 나머지로 간다.
 * 검색어는 한꺼번에 요청한다. exact는 1차, 2차, 아티스트 검색을 함께, cheap의 2차는 1차가 빈 것을 본 뒤에 요청한다.
 * artistChannels: 아티스트 검색으로 알아본 채널. 채점할 때 target에 담아 넘긴다(rankCandidates)
 * failed: 검색어가 하나도 되지 않았으면 마지막 오류. 후보가 없는 이유가 "없다"가 아니라 "못 찾았다"다(망 끊김 등)
 */
async function searchCandidates(target: Target, search: Search, profile: SearchProfile) {
  const p = SEARCH_PROFILES[profile];
  const { primary, secondary } = buildSearchQueries(target);
  let answered = false;
  let failed: unknown = null;
  const one = async (query: string, limit: number = p.perQuery) => {
    try {
      const results = (await search(query, limit)) || [];
      answered = true;
      return results.map((r) => ({ id: r.id, url: r.audioUrl || (r.id ? youtubeWatchUrl(String(r.id)) : null), title: r.title, channel: r.artist, durationSec: r.duration, isLive: r.isLive, thumbnail: r.thumbnail }));
    } catch (error) {
      log.debug(L.youtube.queryVariantSearchFailed({ query, error: briefError(error, 1) }));
      failed = error;
      return [];
    }
  };
  // 결과는 검색어 순서대로 둔다(병합 순위가 그 순서다)
  const run = (queries: string[]) => Promise.all(queries.slice(0, p.queries).map((query) => one(query)));
  const both = p.secondary === "always";
  const artist = p.artistSearch ? plainQuery(String(target.artist || "").split(",")[0] ?? "") : "";
  const [primaryLists, alongside, artistList] = await Promise.all([run(primary), both ? run(secondary) : null, artist ? one(artist, p.artistSearch) : null]);
  const secondaryLists = alongside ?? (primaryLists.some((l) => l.length) ? [] : await run(secondary));
  const channel = artistList ? dominantChannel(artistList) : null;
  // 아티스트 채널의 영상은 2차와 같은 자리(순위를 뒤로 민다)에 더한다
  const extra = channel && artistList ? [ownUploads(artistList, channel, target)] : [];
  // 1차가 비면 2차 검색이 유일한 검색 결과라 1차 자리에 둔다(아티스트 채널 영상은 그대로 2차 자리).
  // 제목이 기호뿐이면 2차 검색어가 기호 그 자체라 결과가 아무 영상이어서 그대로 민다
  const asPrimary = !primaryLists.some((l) => l.length) && normLoose(target.title) !== "";
  const merged = asPrimary ? mergeCandidateLists(secondaryLists, extra) : mergeCandidateLists(primaryLists, [...secondaryLists, ...extra]);
  const candidates = merged.filter((c): c is typeof c & { url: string } => !!c.url && !c.isLive);
  // 잘못 고른 매칭은 그때 받은 검색 결과가 없으면 추적할 수 없다. 검색 결과는 세션마다 달라진다
  const listed = (queries: string[], lists: Array<Array<{ id?: unknown }>>) => lists.map((list, i) => [`"${queries[i]}" (${list.length})`, ...list.map((c) => String(c.id))].join(" "));
  log.debug(L.youtube.candidatesSearched({ profile, lists: [...listed(primary, primaryLists), ...listed(secondary, secondaryLists)].join(" | "), artistChannel: channel }));
  return { candidates, artistChannels: channel ? [channel] : [], failed: answered ? null : failed };
}

export { buildSearchQueries, mergeCandidateLists, rankCandidates, scoreCandidate, searchCandidates, SEARCH_PROFILES, W, JUNK_TERMS, VERSION_TERMS, REUPLOAD_TERMS };
export const _internal = { plainQuery, featOthers, othersRecordingOf, normLoose, normChannel, analyzeChannel, artistChannelOf, durationScore, countJunk, countVersion, isReupload, splitArtists, detectVersionKind, stripVersionTag, dominantChannel, ownUploads };
export type { Candidate, Target, SearchProfile };
