// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 디스코드 쪽 아이콘 표. 키마다 머티리얼 기호(Material Symbols Rounded, data/discord-icons), 모양, 바탕색, 유니코드(앱 이모지를 동기화하기 전, 동기화하지 못했을 때).
// 앱 이모지(봇이 자기 디스코드 앱에 올린 이모지)는 app/app-emojis가 동기화하고 여기에 담는다. 쓰는 곳은 키로 찾고(icon, buttonEmoji), 직접 덧칠하지 않는다.
// 대시보드 화면 빌드가 이 파일을 거쳐 갈 수 있어 아무것도 import하지 않는다

/**
 * 모양. tile: 둥근 사각형 타일 + 기호(회색 버튼, 문장 안), white: 타일 없이 흰 기호(색 버튼), spin: 도는 타일(진행 중),
 * logo: 회사의 공식 흰 아이콘(glyph에 data/discord-icons의 파일 이름)을 그 회사(brand)의 브랜드 색 타일 위에 얹는다. 바탕색은 운영자 색을 따르지 않는다
 * 기호 "sponsorblock"은 SponsorBlock의 하이라이트 방패(data/discord-icons/skipIcon.svg)
 */
type Shape = "tile" | "white" | "spin" | "logo";
/** 타일의 바탕색. brand: 운영자 색(EMBED_COLOR), 나머지는 응답 색(ui/palette의 FIXED_COLORS) */
type Tint = "brand" | "error" | "warning" | "done" | "notice";
/** scale: 글꼴 칸(960)이 이모지 칸에서 차지하는 비율(기본 0.88). tints: 그려 둘 바탕색(기본 brand 하나). brand: logo의 브랜드(타일 색은 ui/palette의 BRAND_COLORS) */
type IconSpec = { glyph: string; unicode: string; shape?: Shape; tints?: readonly Tint[]; scale?: number; brand?: "youtube" | "spotify" };

const SEVERITY = ["error", "warning"] as const;

const ICONS = {
  // 버튼(지금 재생 패널, 도움말, 시스템, 검색, 대기열 보기). 색 버튼(초록, 블러플, 빨강) 위는 흰 기호
  prev: { glyph: "skip_previous", unicode: "⏮️" },
  play: { glyph: "play_arrow", unicode: "▶️" },
  pause: { glyph: "pause", unicode: "⏸️" },
  next: { glyph: "skip_next", unicode: "⏭️" },
  // 아이콘만 있는 빨강 버튼: 배경이 비어 기호가 작아 보여 키운다
  stop: { glyph: "stop", unicode: "⏹️", shape: "white", scale: 1.2 },
  volume: { glyph: "volume_up", unicode: "🔊" },
  shuffle: { glyph: "shuffle", unicode: "🔀" },
  repeat: { glyph: "repeat", unicode: "🔁" },
  repeat_off: { glyph: "repeat", unicode: "➡️" },
  repeat_one: { glyph: "repeat_one", unicode: "🔂" },
  repeat_on: { glyph: "repeat", unicode: "🔁", shape: "white" },
  repeat_one_on: { glyph: "repeat_one", unicode: "🔂", shape: "white" },
  queue_button: { glyph: "queue_music", unicode: "📋", shape: "white" },
  autoplay: { glyph: "radio", unicode: "📻", tints: ["brand", "warning"] },
  autoplay_on: { glyph: "radio", unicode: "📻", shape: "white" },
  highlight: { glyph: "sponsorblock", unicode: "💡" },
  web: { glyph: "public", unicode: "🌐" },
  refresh: { glyph: "refresh", unicode: "🔄" },
  cancel: { glyph: "close", unicode: "❌", shape: "white" },
  page_prev: { glyph: "chevron_left", unicode: "◀" },
  page_next: { glyph: "chevron_right", unicode: "▶" },
  // 대기열 편집(편집 버튼, 편집 화면 제목, 곡 버튼 줄. 지금 재생은 블러플, 삭제는 빨강 버튼)
  edit: { glyph: "edit", unicode: "✏️" },
  play_now: { glyph: "play_arrow", unicode: "▶️", shape: "white" },
  move_up: { glyph: "arrow_upward", unicode: "🔼" },
  move_down: { glyph: "arrow_downward", unicode: "🔽" },
  remove: { glyph: "delete", unicode: "🗑️", shape: "white" },

  // 응답 헤더 줄의 주제(오류, 경고 안내, ui/frame). 헤더 줄 크기라 기호 안의 기호를 쓰고, 타일은 그 응답 색.
  // 그려 두는 경고 수준은 그 주제로 안내를 만드는 곳이 쓰는 것만(테스트가 확인한다)
  failed: { glyph: "error", unicode: "❌", tints: ["error"] },
  permission: { glyph: "block", unicode: "🚫", tints: SEVERITY },
  voice: { glyph: "headphones", unicode: "🎧", tints: SEVERITY },
  stale: { glyph: "hourglass_disabled", unicode: "⌛", tints: ["warning"] },
  input: { glyph: "edit", unicode: "✏️", tints: ["warning"] },
  not_found: { glyph: "search_off", unicode: "🔍", tints: ["warning"] },
  link_off: { glyph: "link_off", unicode: "🔗", tints: ["warning"] },
  blocked: { glyph: "lock", unicode: "🔒", tints: SEVERITY },
  waiting: { glyph: "hourglass_top", unicode: "⏳", tints: ["brand", ...SEVERITY] },
  muted: { glyph: "volume_off", unicode: "🔇", tints: ["brand", "warning"] },
  state: { glyph: "warning", unicode: "⚠️", tints: ["warning"] },

  // 성공 응답의 헤더 줄
  done: { glyph: "check_circle", unicode: "✅", tints: ["brand", "done"] },
  first_added: { glyph: "playlist_play", unicode: "⏫" },
  stopped: { glyph: "stop", unicode: "⏹️" },
  highlight_jump: { glyph: "sponsorblock", unicode: "✨" },
  replay: { glyph: "replay", unicode: "🔄" },
  seek: { glyph: "fast_forward", unicode: "⏩" },
  cleared: { glyph: "delete_sweep", unicode: "🗑️" },
  progress: { glyph: "progress_activity", unicode: "🔄", shape: "spin" },
  search: { glyph: "search", unicode: "🔍" },
  queue: { glyph: "queue_music", unicode: "📋" },
  channel: { glyph: "tag", unicode: "🔧", tints: ["done"] },
  dj_role: { glyph: "headphones", unicode: "🎧", tints: ["brand", "done"] },
  sponsorblock: { glyph: "sponsorblock", unicode: "⏭️", tints: ["brand", "done"] },
  playlist_add: { glyph: "playlist_add", unicode: "📃", tints: ["brand", "done"] },
  age_restricted: { glyph: "no_adult_content", unicode: "🔞" },
  restored: { glyph: "restart_alt", unicode: "🔄" },
  music: { glyph: "music_note", unicode: "🎵" },

  // 곡의 출처(검색 결과). 각 회사 가이드가 보여 주는 흰 아이콘과 브랜드 색 배경의 짝이다. 유니코드는 /help의 플랫폼 점과 같다
  youtube: { glyph: "youtube-icon-white.png", unicode: "🔴", shape: "logo", brand: "youtube" },
  spotify: { glyph: "spotify-icon-white.svg", unicode: "🟢", shape: "logo", brand: "spotify" },

  // 정보, 도움말 화면의 제목, 필드 이름
  system: { glyph: "computer", unicode: "🖥️" },
  album: { glyph: "album", unicode: "💿" },
  stats: { glyph: "bar_chart", unicode: "📊" },
  incognito: { glyph: "domino_mask", unicode: "🕶️" },
  license: { glyph: "license", unicode: "📜" },
  link: { glyph: "link", unicode: "🔗" },
  artist: { glyph: "mic", unicode: "🎤" },
  modes: { glyph: "tune", unicode: "🎛️" },
  session: { glyph: "hub", unicode: "📡" },
  inputs: { glyph: "list", unicode: "📋" },
  shield: { glyph: "shield", unicode: "🛡️" },

  // 문장 안(본문, 작은 글씨, 상태). 본문 크기라 기호 안의 기호(check_circle 등)는 쓰지 않는다
  ok: { glyph: "check", unicode: "✅" },
  person: { glyph: "person", unicode: "👤" },
  idle: { glyph: "bedtime", unicode: "💤" },
  stay: { glyph: "local_convenience_store", unicode: "🏪" },
  position: { glyph: "format_list_numbered", unicode: "📍" },
  time: { glyph: "schedule", unicode: "⏱️" },
  resume: { glyph: "history", unicode: "💾" },
  alone: { glyph: "person_off", unicode: "⏳" },
  dashboard: { glyph: "dashboard", unicode: "🔗" },
  invite: { glyph: "person_add", unicode: "📨" },
  // /help의 권한 표시: DJ, 봇 운영자, 지금 해당 사용자가 쓸 수 없는 명령
  dj: { glyph: "album", unicode: "💿" },
  owner: { glyph: "key", unicode: "🔑" },
  locked: { glyph: "lock", unicode: "🔒" },

  // /recap 상세 보기의 장 이름과 카드 제목(시간, 곡, 가수, 순위, 사람, 자동재생은 위에서 정한 아이콘을 쓴다)
  recap_genre: { glyph: "library_music", unicode: "🎼" },
  recap_decade: { glyph: "date_range", unicode: "📆" },
  recap_broadcast: { glyph: "podcasts", unicode: "🎙️" },
  recap_channel: { glyph: "smart_display", unicode: "📺" },
  recap_habits: { glyph: "insights", unicode: "📈" },
  recap_together: { glyph: "group", unicode: "👥" },
  recap_top: { glyph: "trophy", unicode: "🏆" },
  recap_new: { glyph: "fiber_new", unicode: "🆕" },
  recap_once: { glyph: "looks_one", unicode: "1️⃣" },
  recap_faded: { glyph: "trending_down", unicode: "📉" },
  recap_months: { glyph: "calendar_month", unicode: "🗓️" },
  recap_mood: { glyph: "psychology", unicode: "🧠" },
  recap_day: { glyph: "event", unicode: "📅" },
  recap_milestone: { glyph: "flag", unicode: "🚩" },
  recap_award: { glyph: "military_tech", unicode: "🏅" },
  // 리캡 공지 제목
  recap_notice: { glyph: "celebration", unicode: "🎉" },
  // 리캡 자체(대시보드의 리캡 아이콘과 같은 기호)
  recap: { glyph: "music_history", unicode: "🎵" },

  // 운영자 공지(대시보드에서 보내는 임베드의 제목)
  announce_maintenance: { glyph: "build", unicode: "🔧", tints: ["warning"] },
  announce_update: { glyph: "new_releases", unicode: "🆕", tints: ["done"] },
  announce_alert: { glyph: "warning", unicode: "⚠️", tints: ["error"] },
  announce_info: { glyph: "info", unicode: "ℹ️", tints: ["notice"] },
} as const satisfies Record<string, IconSpec>;

type IconKey = keyof typeof ICONS;

/** 앱 이모지 이름: 키, 운영자 색이 아닌 바탕색이면 뒤에 붙인다(앱 안에서 하나뿐이어야 한다. 2 ~ 32자 [A-Za-z0-9_]) */
const emojiName = (key: IconKey, tint: Tint = "brand") => (tint === "brand" ? key : `${key}_${tint}`);

/** 그려 둘 앱 이모지 전부: 이름, 키, 바탕색, 표의 값 */
function iconEntries(): Array<{ name: string; key: IconKey; tint: Tint; spec: IconSpec }> {
  return (Object.entries(ICONS) as Array<[IconKey, IconSpec]>).flatMap(([key, spec]) => (spec.tints ?? ["brand"]).map((tint) => ({ name: emojiName(key, tint), key, tint, spec })));
}

/**
 * 아이콘 표에서 빠지거나 이름이 바뀐 앱 이모지 이름. 설정에 적힌 토큰을 찾을 때 따라가고, 동기화가 그 이름의 이모지를 삭제한다.
 * 아이콘을 빼거나 이름을 바꾸면 여기에 더한다(빠뜨리면 테스트가 잡는다). renamed: 새 이름, unicode: 빠진 아이콘의 유니코드
 */
const FORMER_EMOJIS: Readonly<Record<string, { renamed: string } | { unicode: string }>> = {
  cache: { unicode: "📦" },
  channel: { unicode: "🔧" },
  cpu: { unicode: "⚙️" },
  input_error: { unicode: "✏️" },
  license_summary: { unicode: "📑" },
  license_terms: { unicode: "⚖️" },
  license_text: { unicode: "📚" },
  link_off_error: { unicode: "🔗" },
  memory: { unicode: "💾" },
  misc: { unicode: "🔧" },
  muted_error: { unicode: "🔇" },
  not_found_error: { unicode: "🔍" },
  platform_animethemes: { unicode: "🎌" },
  platform_anisongdb: { unicode: "🎏" },
  platform_direct: { unicode: "🔗" },
  platform_lastfm: { unicode: "🔺" },
  platform_lbradio: { unicode: "🧠" },
  platform_soundcloud_warning: { unicode: "🟠" },
  platform_spotify_done: { unicode: "🟢" },
  platform_touhoudb: { unicode: "⛩️" },
  platform_utaitedb: { unicode: "🎤" },
  platform_vocadb: { unicode: "🎹" },
  platform_youtube_error: { unicode: "🔴" },
  players: { unicode: "🎵" },
  recent: { unicode: "🆕" },
  runtime: { unicode: "🔧" },
  servers: { unicode: "🏠" },
  stale_error: { unicode: "⌛" },
  state_error: { unicode: "⚠️" },
  top: { unicode: "🏆" },
  uptime: { unicode: "⏱️" },
  users: { unicode: "👥" },
  voice: { unicode: "🎧" },
};

/**
 * 동기화가 관리하는 앱 이모지 이름인가: 지금 아이콘 이름, 옛 이름, 그 임시 이름(동기화가 이미지를 바꿀 때 쓰는 이름_숫자, 32자로 잘림).
 * 동기화는 이 이름만 지우거나 바꾸고, 운영자 패널은 이 이름으로 올리지 못한다
 */
function isManagedEmojiName(name: string): boolean {
  const bases = [...iconEntries().map((entry) => entry.name), ...Object.keys(FORMER_EMOJIS)];
  if (bases.includes(name)) return true;
  const temp = /^(.+)(_\d+)$/.exec(name);
  return temp !== null && bases.some((base) => base.slice(0, 32 - temp[2].length) === temp[1]);
}

/** 동기화한 앱 이모지(이름 → id, 움직이는가). app/app-emojis가 담는다 */
const uploaded = new Map<string, { id: string; animated: boolean }>();

/** 동기화한 목록을 통째로 교체한다 */
function useUploaded(next: ReadonlyMap<string, { id: string; animated: boolean }>) {
  uploaded.clear();
  for (const [name, value] of next) uploaded.set(name, value);
}

/** 그 바탕색으로 그려 두지 않은 키면 운영자 색으로 */
const tintOf = (key: IconKey, tint: Tint): Tint => (((ICONS[key] as IconSpec).tints ?? ["brand"]).includes(tint) ? tint : ((ICONS[key] as IconSpec).tints ?? ["brand"])[0]);

/** 문장 안의 아이콘: 앱 이모지(<:이름:id>, 움직이면 <a:…>) 또는 유니코드 */
function icon(key: IconKey, tint: Tint = "brand"): string {
  const name = emojiName(key, tintOf(key, tint));
  const found = uploaded.get(name);
  return found ? `<${found.animated ? "a" : ""}:${name}:${found.id}>` : ICONS[key].unicode;
}

/** 버튼의 이모지: 앱 이모지면 { id, name, animated }, 아니면 유니코드 { name } */
function buttonEmoji(key: IconKey, tint: Tint = "brand"): { id: string; name: string; animated: boolean } | { name: string } {
  const name = emojiName(key, tintOf(key, tint));
  const found = uploaded.get(name);
  return found ? { id: found.id, name, animated: found.animated } : { name: ICONS[key].unicode };
}

export { ICONS, FORMER_EMOJIS, emojiName, iconEntries, isManagedEmojiName, useUploaded, icon, buttonEmoji };
export type { IconKey, IconSpec, Shape, Tint };
