// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// /nowplaying의 화면. 재생 패널과 같은 헤더(현재 재생 중, 곡 링크, 아티스트와 앨범, 썸네일)에 진행 바, 그 아래 작은 글씨 두 그룹:
// 이 곡(상태, 요청, 출처, 음원)과 이어질 것(다음 곡, 대기열, 자동재생). 재생 패널과는 따로 그린다

import { ContainerBuilder, SectionBuilder, SeparatorBuilder, SeparatorSpacingSize, TextDisplayBuilder, ThumbnailBuilder, resolveColor } from "discord.js";
import * as genreConfig from "../config/genres.ts";
import { platformName } from "../rules/platforms.ts";
import { colorOf } from "./colors.ts";
import * as discordArt from "./discord-art.ts";
import { formatDuration } from "./format.ts";
import { knownTotal } from "../rules/duration-shown.ts";
import { escapeMd, linkLabel } from "./mentions.ts";
import { playbackStatus } from "./player-status.ts";
import { progressBar } from "./progress-bar.ts";
import { playingLengthSec } from "../player/current-playback.ts";
import type { BotText } from "./text/index.ts";
import type { Player } from "../player/player.ts";
import type { QueuedTrack } from "../player/track.ts";
import type { DiscordArt } from "./discord-art.ts";
import { autoplayGenre } from "../rules/autoplay-mode.ts";

const divider = () => new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small);

/** 음원 주소가 어느 곳의 것인지(링크 이름). 모르면 주소의 호스트 */
function audioHost(url: string) {
  const host = new URL(url).hostname.replace(/^www\.|^m\./, "");
  if (/(^|\.)youtube\.com$|^youtu\.be$/.test(host)) return platformName("youtube");
  if (/(^|\.)soundcloud\.com$/.test(host)) return platformName("soundcloud");
  return host;
}

/** 이 곡: 상태(멈춘 원인 포함), 요청, 출처, 음원(요청 그대로가 아닐 때) */
function aboutTrack(T: BotText, player: Player, track: QueuedTrack) {
  const N = T.info.nowPlaying();
  const held = player.pause?.heldBy;
  const status = [T.info.nowPlayingStatus(playbackStatus(player)), held ? T.panel.pausedStatus(held) : null].filter(Boolean).join(" • ");
  const platform = String(track.platform || "").toLowerCase();
  const requester = track.autoplay ? N.autoplayPick : track.requestedBy?.id ? `<@${track.requestedBy.id}>` : null;
  const audioUrl = track.audioUrl;
  // 요청 그대로(given)인 음원은 따로 적지 않는다
  const foundBy = audioUrl && track.audioFoundBy && track.audioFoundBy !== "given" ? N.foundBy[track.audioFoundBy] : null;
  return [N.line("stats", N.status, status), requester ? N.line("person", N.requester, requester) : null, N.line("web", N.source, T.labels.platform(platform)), audioUrl && foundBy ? N.line("link", N.audio, `[${audioHost(audioUrl)}](${audioUrl}) · ${foundBy}`) : null].filter(Boolean);
}

/** 다음 곡. 대기열이 비면 자동재생이 고르는지, 아니면 없음 */
function nextValue(T: BotText, player: Player) {
  const N = T.info.nowPlaying();
  const next = player.queue?.[0];
  if (!next) return autoplayGenre(player.autoplay) ? N.nextByAutoplay : N.nextNone;
  return `[${linkLabel(T.labels.songTitle(next.title))}](${next.pageUrl})${next.artist ? ` · ${escapeMd(next.artist)}` : ""}`;
}

/** 이어질 것: 다음 곡, 대기열(곡 수, 남은 길이), 자동재생(켜져 있을 때만) */
function whatsNext(T: BotText, player: Player) {
  const N = T.info.nowPlaying();
  const queue = player.queue ?? [];
  const { seconds, partial } = knownTotal(queue);
  return [N.line("next", N.next, nextValue(T, player)), queue.length ? N.line("queue", N.queue, N.queued(queue.length, formatDuration(seconds, "") || null, partial)) : null, player.autoplay ? N.line("autoplay", N.autoplay, N.autoplayOn(genreConfig.labelOf(player.autoplay))) : null].filter(Boolean);
}

/** T는 보는 사람의 문구표. art: 붙일 썸네일(첨부면 호출부가 그 파일을 함께 보낸다). 주지 않으면 곡의 썸네일 주소 */
function nowPlayingView(T: BotText, player: Player, track: QueuedTrack, art?: DiscordArt | null) {
  const N = T.info.nowPlaying();
  // 제목은 링크 라벨이라 escapeMd가 아니라 linkLabel을 쓴다
  const byline = [track.artist ? `${N.artist} ${escapeMd(track.artist)}` : null, track.album ? `${N.album} ${escapeMd(track.album)}` : null].filter(Boolean).join(" · ");
  const head = [`### ${N.title}`, `**[${linkLabel(T.labels.songTitle(track.title))}](${track.pageUrl})**`, byline ? `-# ${byline}` : null].filter(Boolean).join("\n");

  const container = new ContainerBuilder().setAccentColor(resolveColor(colorOf("brand")));
  const text = new TextDisplayBuilder().setContent(head);
  const thumbnail = discordArt.urlOf(art === undefined ? track.thumbnail : (art?.url ?? null));
  // 썸네일 없는 Section은 보낼 때 거절된다
  if (thumbnail) container.addSectionComponents(new SectionBuilder().addTextDisplayComponents(text).setThumbnailAccessory(new ThumbnailBuilder().setURL(thumbnail)));
  else container.addTextDisplayComponents(text);

  // 길이를 모르는 곡(라이브 아님)은 진행을 뺀다
  const live = Boolean(player.isLive ?? track.isLive);
  if (live || track.duration > 0) container.addTextDisplayComponents(new TextDisplayBuilder().setContent(progressBar(Math.floor(player.getCurrentTime() / 1000), track.duration || 0, { live, lengthSec: playingLengthSec(player, track) })));

  container.addSeparatorComponents(divider()).addTextDisplayComponents(new TextDisplayBuilder().setContent(aboutTrack(T, player, track).join("\n")));
  container.addSeparatorComponents(divider()).addTextDisplayComponents(new TextDisplayBuilder().setContent(whatsNext(T, player).join("\n")));
  return container;
}

export { nowPlayingView };
