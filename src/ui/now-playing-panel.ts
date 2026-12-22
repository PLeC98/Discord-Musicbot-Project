// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, SectionBuilder, TextDisplayBuilder, SeparatorBuilder, ThumbnailBuilder, MessageFlags, SeparatorSpacingSize, resolveColor, StringSelectMenuBuilder, WebhookClient, RESTJSONErrorCodes, SnowflakeUtil } from "discord.js";
import { readsMessageContent, tracksMembers } from "../infra/gateway-intents.ts";
import logger from "../infra/log/logger.ts";
const log = logger.child({ category: "player" });
import config from "../config/index.ts";
import { progressBar, emptyProgressBar } from "./progress-bar.ts";
import { playingLengthSec } from "../player/current-playback.ts";

/** 추가 안내를 그리는 함수. 문구표는 알리는 매체가 넣는다(채널에 보이는 안내라 서버 언어) */
type DrawAdded = (T: BotText) => ContainerBuilder;
/** 곡을 추가한 결과를 알리는 매체(usecases/responders) */
type Responder = { notifyQueued(draw: DrawAdded): Promise<unknown>; dismissPlaceholder(): Promise<unknown> };

// 알릴 곳이 없는 매체. 호출부가 매체를 넘기지 않았을 때 쓴다
const NO_RESPONDER: Responder = {
  async notifyQueued() {
    // 알릴 곳이 없다
  },
  async dismissPlaceholder() {
    // 치울 플레이스홀더가 없다
  },
};
import * as playerEvents from "../player/events.ts";
import { buttonEmoji, icon, type IconKey } from "./icons.ts";
import { addedView, type AdditionNotice } from "./added-notice.ts";
import { announceLine } from "./recap-announce.ts";
import { frame, post } from "./frame.ts";
import { ALLOWED_MENTIONS, escapeMd, linkLabel } from "./mentions.ts";
import { commandMention } from "./command-mentions.ts";
import * as guildSettings from "../store/guild-settings.ts";
import { hasTracks, sessions } from "../store/player-sessions.ts";
import * as trackState from "../player/track-state.ts";
import { codeOf, errorKind, messageOf } from "../rules/error-kind.ts";
import { repeatingFailure } from "../infra/repeating-failure.ts";
import { canSend, canWrite } from "./channels.ts";
import type { Client, Guild, GuildBasedChannel, GuildTextBasedChannel, StringSelectMenuOptionBuilder, Webhook, WebhookType } from "discord.js";
import type { Player, PanelMessage } from "../player/player.ts";
import type { PlayerSeats } from "../player/registry.ts";
import type { QueuedTrack } from "../player/track.ts";

// 편집 대상이 사라진 경우. 사용자가 메시지를 삭제했거나 웹훅이 삭제됐다. 다시 올려야 한다.
const { UnknownMessage: UNKNOWN_MESSAGE, UnknownWebhook: UNKNOWN_WEBHOOK } = RESTJSONErrorCodes;
const isGone = (error: unknown) => codeOf(error) === UNKNOWN_MESSAGE || codeOf(error) === UNKNOWN_WEBHOOK;
// 패널을 올린 텍스트 채널이 삭제됐다. 다시 올릴 곳이 없다
const UNKNOWN_CHANNEL = RESTJSONErrorCodes.UnknownChannel;

// 패널을 올리는 웹훅의 이름. 메시지는 봇 이름, 아바타로 보내므로 이 이름은 채널 설정의 웹훅 목록에만 보인다
const WEBHOOK_NAME = "Now Playing";
// 디스코드 REST가 제한 시간 안에 끝나지 않아 요청을 끊었다(우리는 REST 요청을 끊지 않는다). 다음 갱신이 다시 한다
const isRestTimeout = (error: unknown) => error instanceof Error && error.name === "AbortError";

// 패널 메시지가 있는 채널. 웹훅으로 올린 것은 API 모양이다
const channelIdOf = (message: PanelMessage) => ("channelId" in message ? message.channelId : message.channel_id);

/**
 * 패널 내용. 채널, 웹훅으로 보내고 고칠 때 같이 쓴다. 끝난 패널은 투명 썸네일을, 앨범 아트가 없는 곡은 음표 썸네일을 첨부한다.
 * attachments: []는 붙어 있던 첨부를 떼고 files만 남긴다(고칠 때 첨부를 보내지 않으면 붙어 있던 것이 그대로 남는다)
 */
type Payload = {
  components: Array<ContainerBuilder | ActionRowBuilder<StringSelectMenuBuilder>>;
  flags: MessageFlags.IsComponentsV2;
  files?: Array<{ attachment: Buffer; name: string }>;
  attachments?: [];
};
/** 끝난 패널의 문구 */
type IdleView = { reason: string; leavesAt?: number | null; staying?: boolean };
/** 조작 버튼을 그릴 때 읽는 필드. 끝난 패널은 플레이어 없이 그린다 */
type Controls = Pick<Player, "sessionId" | "previousTracks" | "queue" | "loop" | "autoplay"> & { pause: Pick<Player["pause"], "userPaused"> } & Partial<Pick<Player, "sponsor">>;

// 전용 채널에서 패널 아래의 다른 메시지가 이만큼(ms) 남아 있어야 묻힌 것으로 본다. 사람이 금방 지운 메시지로는 패널을 다시 올리지 않는다
const PIN_SETTLE_MS = 12000;
/** 패널에 붙여 둔 썸네일이 음표(앨범 아트 없는 곡)라는 표시. 그 밖은 파일 태그 이미지의 fingerprint */
const NO_ART = "no-art";
import { isTransient, scheduleDelete } from "./transient-messages.ts";
import { LIFETIME, unlessGone } from "./delivery.ts";
import { panelId, IDLE_SESSION } from "./custom-ids.ts";
import * as blankThumbnail from "./blank-thumbnail.ts";
import * as noArtThumbnail from "./no-art-thumbnail.ts";
import * as discordArt from "./discord-art.ts";
import { JUMP_SEPARATOR, jumpParts, menuEntries } from "./queue-display.ts";
import { fitMenu } from "./menu-fit.ts";
import { clipWidth } from "../rules/clip-text.ts";
import { PanelLocation, type PanelStore } from "./panel-location.ts";
import { bestEffort } from "../infra/best-effort.ts";
import { colorOf } from "./colors.ts";
import { isPublicUrl } from "../infra/public-address.ts";
import { publicText } from "./language.ts";
import type { BotText } from "./text/index.ts";
import { COMPONENTS_BYTES_MAX, componentsBytes } from "./message-size.ts";
import { canGoBack, canGoNext } from "../rules/controls.ts";
import { L } from "../infra/log/text.ts";
import type { LogText } from "../infra/log/log-text.ts";
import { autoplayReady } from "../config/genres.ts";
import { AUTOPLAY_OFF, autoplayGenre } from "../rules/autoplay-mode.ts";

// 끝난 패널의 버튼. 플레이어가 없어도 같은 모양을 그린다.
// 자동재생만 살아 있고, 그 버튼은 쉬는 중의 표식(idle)을 세션 필드에 달고 나간다.
const IDLE_CONTROLS: Controls = { sessionId: IDLE_SESSION, previousTracks: [], queue: [], loop: "off", pause: { userPaused: false }, autoplay: AUTOPLAY_OFF };

// 반복 버튼의 모양. 아이콘은 표의 키(그릴 때 앱 이모지로), 색 버튼 위는 흰 기호
const LOOP_LOOKS = {
  track: { icon: "repeat_one_on", style: ButtonStyle.Success },
  queue: { icon: "repeat_on", style: ButtonStyle.Success },
  off: { icon: "repeat_off", style: ButtonStyle.Secondary },
} as const satisfies Record<string, { icon: IconKey; style: ButtonStyle }>;
const AUTOPLAY_LOOKS = {
  on: { icon: "autoplay_on", style: ButtonStyle.Success },
  off: { icon: "autoplay", style: ButtonStyle.Secondary },
} as const satisfies Record<string, { icon: IconKey; style: ButtonStyle }>;

// 이전, 다음 곡 버튼을 켤지(대시보드와 같은 규칙)
const canBack = (p: Controls) => canGoBack({ history: p.previousTracks.length, loop: p.loop });
const canSkip = (p: Controls) => canGoNext({ queue: p.queue.length, loop: p.loop, autoplay: autoplayGenre(p.autoplay) !== null });
// 대기열 화면은 다음 곡만 표시한다. 다음 곡이 없으면 대기열 버튼을 끈다
const queueOff = (p: Controls, disabled: boolean) => disabled || p.queue.length === 0;

/** 패널의 문구표. 채널에 남는 공개 메시지라 그 서버의 언어 */
const textOfPanel = (player: { guild?: { id: string } | null }) => publicText(player.guild?.id);

// 상태 줄에는 라이브 표식을 내지 않는다. 진행 바의 경과 시간 자리에 있다
function statusOf(T: BotText, player: Player) {
  const parts: string[] = [];
  // 억제 중에 사람도 일시정지했으면 표식을 더 붙인다(사유가 풀려도 멈춘 채다)
  const held = player.pause.heldBy;
  if (held) parts.push(T.panel.pausedStatus(held));
  if (player.pause.userPaused) parts.push(held ? T.panel.userPausedMark() : T.panel.pausedStatus("other"));
  if (player.queue.length > 0) parts.push(T.panel.queuedStatus(player.queue.length));
  if (player.idle?.seated()) parts.push(T.panel.stayStatus());
  if (player.sponsor?.skipSegments?.length) parts.push(T.panel.segmentsStatus(player.sponsor.skipSegments.length));
  return parts;
}

// 패널 아래의 대시보드 링크. DASHBOARD_URL이 공개 주소이고(localhost, 사설 주소는 다른 사람이 열 수 없다) Server Members Intent가 켜져 있을 때만 단다
const dashboardLink = (T: BotText) => (isPublicUrl(config.dashboard.url) && tracksMembers() ? T.panel.dashboardLink(config.dashboard.url) : null);

// 재생 중 패널의 맨 아래: 구분선 뒤에 대시보드 링크와 플랫폼, 그 아래 새 리캡 알림(분기, 연간 리캡이 열린 동안과 12월 끝 무렵의 연간 리캡 예고, ui/recap-announce)
function addFooter(T: BotText, container: ContainerBuilder, platform: string, guildId: string) {
  const link = dashboardLink(T);
  container.addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small)).addTextDisplayComponents(new TextDisplayBuilder().setContent(`-# ${link ? `${link}  |  ` : ""}${icon("system")} ${platform}`));
  const announce = announceLine(T, guildId);
  if (announce) container.addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small)).addTextDisplayComponents(new TextDisplayBuilder().setContent(announce));
}

// 진행 바를 고치는 간격. 앞 갱신이 끝난 뒤부터 잰다
const PROGRESS_MS = 5000;

// 끝난 패널 가운데 음성에 남아 기다리는 모양. 나갈 시각을 붙인다
const WAITING = new Set(["queue-end", "joined", "stay-stop"]);

// 끝난 패널의 문구. 음성에 잠시 남을 때만 나갈 시각을 붙인다
function idleViewOf(reason: string, player: { idle?: Pick<Player["idle"], "upcomingLeave" | "seated"> }): IdleView {
  if (!WAITING.has(reason)) return { reason, leavesAt: null };
  return { reason, leavesAt: player.idle?.upcomingLeave() ?? null, staying: Boolean(player.idle?.seated()) };
}

/** 곡으로 건너뛰기 메뉴의 항목 수 상한 */
const JUMP_MAX = 20;
/** 지금 곡 제목, 아티스트의 화면 폭 상한(rules/clip-text). PC 화면에서 정한 줄 수 안에 보이는 폭이다 */
const TITLE_WIDTH = 136;
const ARTIST_WIDTH = 78;
/** 지금 곡 제목에 거는 주소의 상한(글자). 넘는 주소는 메시지 크기만 차지해 링크를 빼고 제목만 쓴다 */
const LINK_MAX = 2047;

// 지금 곡 제목. 링크는 음원을 직접 트는 곡도 음원 파일이 아니라 출처 페이지(pageUrl)다.
// 링크 라벨은 escapeMd가 아니라 linkLabel로 이스케이프한다
function titleOf(T: BotText, track: Pick<QueuedTrack, "title" | "pageUrl">, byWebhook: boolean) {
  const title = clipWidth(T.labels.songTitle(track.title), TITLE_WIDTH);
  return track.pageUrl && track.pageUrl.length <= LINK_MAX ? `[${linkLabel(title, { emojiLinks: byWebhook })}](${track.pageUrl})` : escapeMd(title);
}

class NowPlayingPanel {
  client: Client;
  players: Pick<PlayerSeats, "get">; // 서버마다의 플레이어. 패널이 지금 재생 중인지 본다
  progressTimers = new Map<string, NodeJS.Timeout>(); // guildId -> 다음 진행 바 갱신
  heldProgress = new Set<string>(); // 멈춰 있어 진행 바 갱신을 쉬는 서버. 소리가 다시 나면 updatePlaying이 다시 건다
  webhookCache = new Map<string, WebhookClient>(); // channelId -> 그 채널에 패널을 올리는 웹훅
  reposting = new Set<string>(); // 현재 재생 메시지를 다시 올리는 중인 guildId
  location: PanelLocation;
  idleViews = new Map<string, IdleView>(); // guildId → 끝난 패널의 문구 { reason, leavesAt }. 맨 아래로 다시 올릴 때 같은 모양으로
  repinTimers = new Map<string, NodeJS.Timeout>(); // guildId → 전용 채널 재고정 디바운스
  editFailures = new Map<string, ReturnType<typeof repeatingFailure>>(); // guildId → 연속 갱신 실패(네트워크)
  attachedArt = new Map<string, string>(); // guildId → 지금 패널 메시지에 첨부해 둔 썸네일("no-art" 음표, 파일 태그 이미지의 fingerprint)
  drawing = new Map<string, { player: Player; again: boolean; done: Promise<void> }>(); // guildId → 그리는 중인 재생 패널. again: 그사이 갱신 요청이 왔다
  startedAt = Date.now(); // 이번 실행에서 채널 메시지를 받기 시작한 시각. 그 전에 올라온 메시지는 채널 캐시에 없다

  // panelStore: 패널 위치 기록. 테스트는 메모리 가짜를 준다
  constructor(client: Client, players: Pick<PlayerSeats, "get">, { panelStore }: { panelStore?: PanelStore } = {}) {
    this.client = client;
    this.players = players;
    this.location = new PanelLocation(this, panelStore);
  }

  deleteWebhookCache(channelId: string) {
    const webhookClient = this.webhookCache.get(channelId);
    if (webhookClient) {
      try {
        webhookClient.destroy();
      } catch {
        /* 버리는 웹훅이다. 다시 쓰지 않는다 */
      }
      this.webhookCache.delete(channelId);
    }
  }

  // 웹훅을 달 수 없는 채널(스레드 등)은 채널로 보낸다
  async getOrCreateWebhook(channel: GuildBasedChannel) {
    const cached = this.webhookCache.get(channel.id);
    if (cached) return cached;
    if (!("fetchWebhooks" in channel)) return null;
    try {
      const webhooks = await channel.fetchWebhooks();
      const ours = (wh: Webhook): wh is Webhook<WebhookType.Incoming> => wh.isIncoming() && wh.owner?.id === this.client.user?.id && wh.name === WEBHOOK_NAME;
      let webhook = webhooks.find(ours);
      if (!webhook) {
        webhook = await channel.createWebhook({ name: WEBHOOK_NAME });
      }
      const client = new WebhookClient({ id: webhook.id, token: webhook.token }, { allowedMentions: ALLOWED_MENTIONS });
      this.webhookCache.set(channel.id, client);
      return client;
    } catch (error) {
      // 채널이 삭제됐다. 그 채널로 보내는 쪽이 같은 오류를 받아 패널을 놓는다
      if (codeOf(error) !== UNKNOWN_CHANNEL) log.error(L.player.webhookFetchFailed({ error: messageOf(error) }));
      return null;
    }
  }

  /** 여러 곡을 넣어 첫 곡이 시작된 뒤 남은 곡을 대기열에 추가했다고 알린다. 잠깐 표시하고 삭제한다 */
  async postAddedNotice(player: Player, queued: QueuedTrack[], collection: string | null, insertFirst = false, notice: AdditionNotice = {}) {
    const view = addedView(textOfPanel(player), { tracks: queued, collection, insertFirst, notice });

    // 진입점의 응답이 아니라 항상 텍스트 채널로. 채널이 없는 경로(대시보드)는 생략
    if (!player.textChannel || typeof player.textChannel.send !== "function") return;

    try {
      scheduleDelete(await player.textChannel.send(post(view)), LIFETIME.glance);
    } catch (error) {
      log.error(L.player.playlistAddNoticeFailed(), error);
    }
  }

  /** 새 곡을 틀기 시작할 때 재생 패널을 올린다(전용 채널 맨 아래의 끝난 패널은 고쳐 쓴다) */
  async postPlaying(player: Player, track: QueuedTrack, responder: Responder = NO_RESPONDER, { reuse = true } = {}): Promise<{ success: true }> {
    if (player?.guild?.id) playerEvents.touched(player.guild.id); // 대시보드 SSE 넛지 (새로 틀기 시작함)
    const channel = await this.panelChannel(player);
    // 보낼 채널이 없으면 재생은 계속하되 패널만 건너뛴다
    if (!canSend(channel)) {
      return { success: true };
    }

    this.idleViews.delete(player.guild.id);

    // 전용 채널 맨 아래의 끝난 패널은 그 패널을 재생 화면으로 고친다. 아니면 새로 올리고 지난 패널을 치운다.
    const reused = reuse ? await this._reuseIdlePanel(player, channel, track) : null;
    const { message, webhook } = reused ?? (await this._sendNowPlaying(player, track, channel));
    player.nowPlayingWebhook = webhook;
    if (!reused) await this.location.commit(player.guild, channel, message, webhook);

    // 진입점이 표시한 "검색 중…" 플레이스홀더 제거. 채널에 중복/정지 메시지를 남기지 않는다
    await responder.dismissPlaceholder();

    player.nowPlayingMessage = message;

    this.startProgressUpdate(player);

    return { success: true };
  }

  /**
   * 현재 재생 메시지를 채널에 보낸다. 참조 갱신은 호출부가 맡는다.
   *
   * 상호작용이 있어도 늘 채널 웹훅(없으면 일반 채널 메시지)으로 보낸다. 상호작용 응답(@original)으로 보내면 이후 편집이
   * 상호작용 토큰을 쓰는데, 토큰은 15분 뒤 만료되어 긴 세션의 진행 바, 곡 갱신이 50027(Invalid Webhook Token)로 실패한다.
   * 웹훅, 봇 토큰은 만료되지 않는다.
   */
  async _sendNowPlaying(player: Player, track: QueuedTrack, channel: GuildTextBasedChannel) {
    return this._sendPanel(channel, (byWebhook) => this._playingPayload(player, track, true, byWebhook));
  }

  // 캐시해 둔 웹훅이 디스코드에서 삭제됐으면(10015) 캐시에서 지우고 새로 만들어 한 번 더 보낸다.
  // content가 함수면 웹훅으로 보내는지(byWebhook)를 넘겨 내용을 받는다
  async _sendPanel(channel: GuildTextBasedChannel, content: Payload | ((byWebhook: boolean) => Promise<Payload>), retried = false): Promise<{ message: PanelMessage; webhook: WebhookClient | null }> {
    const webhook = await this.getOrCreateWebhook(channel);
    const payload = typeof content === "function" ? await content(Boolean(webhook)) : content;
    if (!webhook) return { message: await channel.send(payload), webhook: null };

    const me = this.client.user;
    try {
      const message = await webhook.send({
        ...payload,
        username: me?.displayName || me?.username,
        avatarURL: me?.displayAvatarURL(),
      });
      return { message, webhook };
    } catch (error) {
      if (retried || codeOf(error) !== UNKNOWN_WEBHOOK) throw error;
      this.deleteWebhookCache(channel.id);
      return this._sendPanel(channel, content, true);
    }
  }

  /**
   * 재생 중 패널 내용. 첨부 썸네일(음표, 파일 태그 이미지)은 새 패널(fresh)이거나 붙어 있는 것과 다를 때만 올리고, 주소로 거는 곡으로 바뀌면 뗀다.
   * byWebhook: 웹훅으로 보내거나 고치는 패널. 아니면(채널 메시지) 디스코드가 라벨 안의 이모지를 받지 않아 제목의 이모지를 글자 모양으로 바꾼다
   */
  async _playingPayload(player: Player, track: QueuedTrack, fresh = false, byWebhook?: boolean): Promise<Payload> {
    const art = await discordArt.artFor(track);
    const container = await this.createNowPlayingContainer(player, track, false, art, byWebhook);
    const jumpToRow = await this.createJumpToRow(textOfPanel(player), player, COMPONENTS_BYTES_MAX - componentsBytes(container));
    const payload: Payload = { components: jumpToRow ? [container, jumpToRow] : [container], flags: MessageFlags.IsComponentsV2 };
    const guildId = player.guild?.id ?? "";
    const attached = fresh ? undefined : this.attachedArt.get(guildId);
    const wanted = art?.file ? art.fingerprint : art ? null : NO_ART;
    if (wanted === null) {
      if (attached) payload.attachments = [];
      this.attachedArt.delete(guildId);
    } else if (wanted !== attached) {
      payload.files = [art?.file ?? (await noArtThumbnail.file(colorOf("brand")))];
      payload.attachments = [];
      this.attachedArt.set(guildId, wanted ?? NO_ART);
    }
    return payload;
  }

  /** 이 서버의 전용 채널. 설정돼 있고 찾을 수 있을 때만 */
  async _dedicatedChannel(guild: Guild | null | undefined, fallback: GuildTextBasedChannel | null = null): Promise<GuildBasedChannel | null> {
    if (!guild?.id) return null;
    const id = await guildSettings.getBotChannel(guild.id);
    if (!id) return null;
    return guild.channels?.cache?.get(id) ?? (fallback?.id === id ? fallback : null);
  }

  /** 패널을 둘 채널. 전용 채널이 있으면 늘 거기, 없으면 요청한 채널 */
  async panelChannel(player: Player) {
    return (await this._dedicatedChannel(player.guild, player.textChannel)) ?? player.textChannel;
  }

  /** 봇이 서버에 보내는 알림(운영자 공지, 다시 시작 안내, 대시보드 조작)의 채널. 전용 채널, 재생 중인 채널, 마지막 패널 채널, 시스템 채널 차례로 봇이 메시지를 보낼 수 있는 첫 채널. 없으면 null */
  async noticeChannel(guild: Guild, player?: Player | null): Promise<GuildTextBasedChannel | null> {
    const last = (await this.location.store.getPanel(guild.id))?.channelId;
    const candidates = [await this._dedicatedChannel(guild, player?.textChannel), player?.textChannel, last ? guild.channels.cache.get(last) : null, guild.systemChannel];
    return candidates.find(canWrite) ?? null;
  }

  // 전용 채널 맨 아래에 끝난 패널이 있으면 재생 화면으로 고친다. 고쳤으면 { message, webhook }
  async _reuseIdlePanel(player: Player, channel: GuildTextBasedChannel, track: QueuedTrack) {
    if ((await this._dedicatedChannel(player.guild, channel))?.id !== channel.id) return null;
    const record = await this.location.store.getPanel(player.guild.id);
    if (record?.channelId !== channel.id || this._buriedAt(channel, record.messageId)) return null;
    // 종료 모양이 붙여 둔 투명 썸네일 첨부를 뗀다. 기록된 패널은 웹훅으로만 고친다
    const edited = await this.location.edit(player.guild, { ...(await this._playingPayload(player, track, true, true)), attachments: [] });
    return edited ? { message: { id: edited.messageId, channel_id: channel.id }, webhook: edited.webhook } : null;
  }

  /** 현재 재생 메시지를 삭제한다. 이미 없거나 권한이 없으면 넘어간다 */
  async _removeNowPlaying(channel: GuildTextBasedChannel, webhook: WebhookClient | null, messageId: string | undefined) {
    if (!messageId) return;
    try {
      if (webhook) await webhook.deleteMessage(messageId);
      else await channel.messages.delete(messageId);
    } catch (error) {
      unlessGone(log, L.player.nowPlayingDelete())(error);
    }
  }

  /**
   * 현재 재생 메시지를 채널 맨 아래에 다시 올린다(기존 것은 삭제).
   * 사용자가 삭제했을 때의 자가 복구와 전용 채널에서 묻혔을 때의 재고정이 같은 경로를 쓴다.
   *
   * 서버당 한 번만 돈다. 5초 갱신과 명령, 버튼 경로가 동시에 들어온다.
   * 보내는 사이에 재생이 끝나거나 다른 경로가 새 메시지를 올렸으면 방금 보낸 것을 도로 삭제한다.
   */
  async _repostNowPlaying(player: Player, reason: LogText) {
    const guildId = player.guild?.id;
    if (!guildId || this.reposting.has(guildId) || !player.currentTrack) return;

    this.reposting.add(guildId);
    const previous = player.nowPlayingMessage;
    try {
      const channel = await this.panelChannel(player);
      if (!canSend(channel)) return;
      const { message, webhook } = await this._sendNowPlaying(player, player.currentTrack, channel);

      if (player.nowPlayingMessage !== previous || !player.currentTrack) {
        await this._removeNowPlaying(channel, webhook, message?.id);
        return;
      }

      player.nowPlayingMessage = message;
      player.nowPlayingWebhook = webhook;
      await this.location.commit(player.guild, channel, message, webhook);
      log.info({ tags: ["recovered"] }, L.player.panelReposted({ reason }));
    } catch (error) {
      // 다시 올리지 못하면 참조를 버린다. 5초마다 같은 실패를 반복하면 그게 도배다
      if (codeOf(error) === UNKNOWN_CHANNEL) this._dropPanel(player);
      else {
        player.nowPlayingMessage = null;
        this.stopProgressUpdate(guildId);
        if (errorKind(error) === "network-error") log.warn(L.player.panelRepostFailed({ error: messageOf(error) }));
        else log.error(L.player.panelRepostFailed({ error: messageOf(error) }));
      }
    } finally {
      this.reposting.delete(guildId);
    }
  }

  /**
   * 전용 채널에서 현재 재생 메시지가 다른 메시지 밑에 묻혔는지 본다.
   *
   * 채널 캐시만 읽는다(추가 API 호출 없음). 삭제된 메시지는 캐시에서도 빠지므로
   * 잠깐 떴다 사라지는 안내는 세는 대상이 아니다. 전용 채널이 아니면 건드리지 않는다.
   */
  async _isBuried(player: Player, now = Date.now()) {
    const channel = await this._dedicatedChannel(player.guild, player.textChannel);
    return channel ? this._buriedAt(channel, player.nowPlayingMessage?.id, now) : false;
  }

  // 채널 캐시만 읽는다. PIN_SETTLE_MS(12초) 넘게 남은 메시지가 패널 아래에 있으면 묻힌 것
  _buriedAt(channel: GuildBasedChannel, messageId: string | undefined, now = Date.now()) {
    if (!messageId || !("messages" in channel) || !channel.messages?.cache) return false;
    if (this._buriedBeforeStart(channel, messageId)) return true;

    const cutoff = now - PIN_SETTLE_MS;
    // 자동으로 삭제될 봇 메시지(더 넣기 메뉴 등)는 세지 않는다. 조작 중에 위치가 바뀌면 거슬린다
    return channel.messages.cache.some((m) => m.createdTimestamp <= cutoff && BigInt(m.id) > BigInt(messageId) && !isTransient(m.id, now));
  }

  // 이번 실행 전에 올라온 메시지는 채널 캐시에 없어, 기동할 때 받은 채널의 마지막 메시지 ID가 패널보다 뒤이고 이번 실행 전 것이면 묻힌 것으로 본다.
  // 그 메시지가 지워졌어도 ID는 남아 패널을 한 번 더 올릴 수 있다
  _buriedBeforeStart(channel: GuildBasedChannel, messageId: string) {
    const last = "lastMessageId" in channel ? channel.lastMessageId : null;
    if (!last) return false;
    return BigInt(last) > BigInt(messageId) && SnowflakeUtil.timestampFrom(last) < this.startedAt;
  }

  /** 재생 중 패널의 화면(Components V2). art: 붙일 썸네일(ui/discord-art, 주지 않으면 여기서 구한다), byWebhook: 웹훅으로 보내는 패널 */
  async createNowPlayingContainer(player: Player, track: QueuedTrack, buttonsDisabled = false, art?: discordArt.DiscordArt | null, byWebhook = false) {
    const T = textOfPanel(player);
    const nowPlayingTitle = T.panel.playingTitle();

    const currentMs = player.getCurrentTime ? player.getCurrentTime() : 0;
    const currentSec = Math.floor(currentMs / 1000);
    const totalSec = track.duration || 0;
    const bar = progressBar(currentSec, totalSec, { live: Boolean(player.isLive ?? track.isLive), lengthSec: playingLengthSec(player, track) });

    const artistValue = track.artist || "-";
    const platformValue = T.labels.platform(track.platform);

    const artistLine = artistValue && artistValue !== "-" ? `\n-# ${icon("person")} ${escapeMd(clipWidth(artistValue, ARTIST_WIDTH))}` : "";
    const linkText = `### ${nowPlayingTitle}\n**${titleOf(T, track, byWebhook)}**${artistLine}`;

    // Section은 액세서리(썸네일/버튼)가 없으면 전송 시 검증에서 거부된다. 앨범 아트가 없는 곡은 음표 썸네일(_playingPayload가 첨부한다).
    // 디스코드는 눌러서 크게 보여 주므로 큰 이미지를 붙인다(썸네일 주소의 큰 것, 직접 링크 곡은 첨부한 파일 태그 이미지)
    const shown = art === undefined ? await discordArt.artFor(track) : art;
    const titleComponent = new SectionBuilder().addTextDisplayComponents(new TextDisplayBuilder().setContent(linkText)).setThumbnailAccessory(new ThumbnailBuilder().setURL(shown?.url ?? noArtThumbnail.url));

    const statusParts = statusOf(T, player);

    const container = new ContainerBuilder().setAccentColor(resolveColor(colorOf("brand")));
    container.addSectionComponents(titleComponent);
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(bar));

    if (statusParts.length > 0) {
      container.addTextDisplayComponents(new TextDisplayBuilder().setContent(`-# ${statusParts.join(" • ")}`));
    }

    // 구분선 뒤에 조작 버튼
    container.addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small));
    const buttons = await this.controlRows(T, player, buttonsDisabled);
    for (const row of buttons) {
      container.addActionRowComponents(row);
    }

    addFooter(T, container, platformValue, player.guild.id);

    return container;
  }

  /**
   * 재생 중 패널을 제자리에서 다시 그린다. 서버마다 한 번에 하나만 그린다: 썸네일 확인과 REST를 기다리는 동안 온 갱신(조작, 5초 갱신)은
   * 표시만 하고 끝난 뒤 지금 상태로 한 번 더 그린다. 그래서 같은 메시지에 대한 갱신이 순서대로 나가고, 낡은 모양이 마지막에 덮지 않는다
   */
  updatePlaying(player: Player): Promise<void> {
    const guildId = player?.guild?.id;
    if (guildId) playerEvents.touched(guildId); // 대시보드 SSE 넛지 (재생 패널 유무와 무관하게 발신)
    if (!guildId) return this._drawPlaying(player);
    const running = this.drawing.get(guildId);
    if (running) {
      running.player = player;
      running.again = true;
      return running.done;
    }
    const state = { player, again: false, done: Promise.resolve() };
    state.done = (async () => {
      try {
        do {
          state.again = false;
          await this._drawPlaying(state.player);
        } while (state.again);
      } finally {
        this.drawing.delete(guildId);
      }
    })();
    this.drawing.set(guildId, state);
    return state.done;
  }

  async _drawPlaying(player: Player) {
    const panel = player.nowPlayingMessage;
    const track = player.currentTrack;
    if (!panel || !track) return;
    if (this.reposting.has(player.guild.id)) return; // 다시 올리는 중. 그쪽이 최신 내용으로 보낸다
    if (!player.paused && this.heldProgress.delete(player.guild.id)) this.startProgressUpdate(player);

    try {
      const payload = await this._playingPayload(player, track, false, Boolean(player.nowPlayingWebhook));
      // 썸네일을 기다린 사이 정리됐거나 곡, 패널이 바뀌었거나 다시 올리는 중이면 보내지 않는다(늦은 재생 모양이 끝난 패널, 새 곡을 덮지 않게).
      // 만들며 적은 첨부 기록은 보내지 않았으니 지운다
      if (player.lifecycle?.disposed || player.currentTrack !== track || player.nowPlayingMessage !== panel || this.reposting.has(player.guild.id)) {
        this.attachedArt.delete(player.guild.id);
        return;
      }
      // 웹훅이 없으면 채널로 보낸 Message다
      if (player.nowPlayingWebhook) await player.nowPlayingWebhook.editMessage(panel.id, payload);
      else if ("edit" in panel) await panel.edit(payload);
      this.editFailures.get(player.guild.id)?.ok();
    } catch (error) {
      // 첨부가 담겼는지 모르니 다음에 다시 올린다
      this.attachedArt.delete(player.guild.id);
      await this._onEditFailed(player, error);
    }
  }

  // 패널 고치기가 실패했다. 원인마다 할 일이 다르다
  async _onEditFailed(player: Player, error: unknown) {
    // 편집 대상이 없어졌다. 참조를 붙든 채 5초마다 같은 오류를 찍는 대신 다시 올린다
    if (isGone(error)) {
      if (codeOf(error) === UNKNOWN_WEBHOOK) {
        const channel = await this.panelChannel(player);
        if (channel?.id) this.deleteWebhookCache(channel.id);
        player.nowPlayingWebhook = null;
      }
      const channelId = player.nowPlayingMessage ? channelIdOf(player.nowPlayingMessage) : null;
      await this._repostNowPlaying(player, channelId && !player.guild.channels?.cache?.has(channelId) ? L.player.repostChannelDeleted() : L.player.repostMessageDeleted());
      return;
    }
    const where = player.guild.name ?? player.guild.id;
    if (codeOf(error) === UNKNOWN_CHANNEL) {
      this._dropPanel(player);
      return;
    }
    if (isRestTimeout(error)) {
      log.warn(L.player.panelEditTimedOut({ where }));
      return;
    }
    // 네트워크가 끊겼다. 5초마다 같은 실패를 찍지 않고 처음 한 번과 풀린 때만
    if (errorKind(error) === "network-error") {
      this._editFailure(player).fail(messageOf(error));
      return;
    }
    log.error(L.player.panelEditFailed(), error);
  }

  _editFailure(player: Player) {
    const guildId = player.guild.id;
    let failure = this.editFailures.get(guildId);
    if (!failure) {
      failure = repeatingFailure({ error: (line) => log.warn(line), info: (line) => log.info(line) }, L.player.panelEditLabel({ guild: player.guild.name ?? guildId }));
      this.editFailures.set(guildId, failure);
    }
    return failure;
  }

  // 패널을 올린 텍스트 채널이 삭제됐다. 다시 올릴 곳이 없어 패널을 놓는다
  _dropPanel(player: Player) {
    log.info(L.player.panelChannelDeleted({ guild: player.guild.name ?? player.guild.id }));
    this.stopProgressUpdate(player.guild.id);
    player.nowPlayingMessage = null;
    player.nowPlayingWebhook = null;
    player.textChannel = null;
  }

  /**
   * 끝난 패널. 재생 화면과 같은 구조에 버튼만 끈다. 썸네일 슬롯은 투명 이미지로 채워 줄 구성을 맞춘다.
   * 곡 정보는 쓰지 않는다. 호출하는 곳이 현재 곡을 먼저 비운다.
   * reason: queue-end(음성에 잠시 남음) | stop, disconnected(나감) | leave(세션 저장됨) | restore-skipped(세션 저장됨, 기동이 이어 틀지 않음) | joined(/join만 함).
   * guildId는 패널의 서버
   */
  async createIdleContainer(T: BotText, guildId: string | null | undefined, { reason = "stop", dedicated = false, leavesAt = null, staying = false }: IdleView & { dedicated?: boolean } = { reason: "stop" }) {
    // 메시지 내용을 읽지 못하면(Message Content Intent 꺼짐) 전용 채널에서도 곡 이름만 적어서는 곡을 요청할 수 없다
    const typed = dedicated && readsMessageContent();
    const heading = new SectionBuilder().addTextDisplayComponents(new TextDisplayBuilder().setContent(T.panel.idle({ reason, leavesAt, staying, dedicated: typed, join: commandMention("join", guildId), play: commandMention("play", guildId) }))).setThumbnailAccessory(new ThumbnailBuilder().setURL(blankThumbnail.url));

    const container = new ContainerBuilder()
      .setAccentColor(resolveColor(colorOf("brand")))
      .addSectionComponents(heading)
      .addTextDisplayComponents(new TextDisplayBuilder().setContent(emptyProgressBar()))
      .addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small));
    for (const row of await this.controlRows(T, IDLE_CONTROLS, true, { keepAutoplay: true })) container.addActionRowComponents(row);
    const link = dashboardLink(T);
    if (link) container.addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small)).addTextDisplayComponents(new TextDisplayBuilder().setContent(`-# ${link}`));

    // 붙어 있던 첨부(앨범 아트 없는 곡의 음표 썸네일)는 떼고 투명 썸네일만
    return { components: [container], files: [blankThumbnail.file()], attachments: [] as [] };
  }

  /**
   * 재생이 끝났을 때. 패널을 종료 모양으로 바꾼다. 살아 있는 패널이 없으면 기록된 끝난 패널의 문구만 고친다
   * (대기 중에 음성에서 나감 등). 종료 메시지는 전용 채널 밖에서, 방금까지 재생하던 때만 올린다.
   */
  async drawEndedPanel(player: Player, { reason = "stop", cause }: { reason?: string; cause?: string } = {}) {
    const guild = player.guild;
    if (guild?.id) playerEvents.touched(guild.id); // 대시보드 SSE 넛지 (종료/정지)
    this.stopProgressUpdate(guild?.id);

    const live = player.nowPlayingMessage;
    const before = player.currentTrack;
    const textChannel = player.textChannel;
    const dedicated = await this._panelIsDedicated(player, live);

    const view = idleViewOf(reason, player);
    if (guild?.id) this.idleViews.set(guild.id, view);
    await this._showIdle(player, live, { ...view, dedicated });

    // 전용 채널 밖의 패널은 대화에 밀려 어디까지 올라갔을지 모른다. 다 틀었거나 끊겼으면 따로 알린다.
    // 사람이 멈추거나 내보낸 것(/stop, /leave)은 명령 응답이, 연달아 실패는 채널 알림이 이미 말한다
    const T = textOfPanel(player);
    const mention = (name: string) => commandMention(name, guild?.id);
    const ended = reason === "queue-end" ? T.panel.ended(mention("play")) : cause ? T.panel.cutOff(cause, { join: mention("join"), play: mention("play") }) : null;
    if (ended && live && !dedicated && canSend(textChannel)) await bestEffort(log, textChannel.send(post(frame({ icon: ended.icon, title: ended.title, body: ended.body }))), L.player.endNoticeSend(), "warn");

    this._releaseEnded(player, before, live);
  }

  /**
   * 끝난 패널을 그린 뒤: 플레이어는 이제 재생 중인 곡, 패널이 없다. before, live는 그리기 시작할 때의 곡, 패널.
   * 그리는 사이 새 곡, 새 패널이 생겼으면(정지 직후의 /play, 상주 모드는 같은 플레이어) 그것은 두고,
   * 이미 비운 지금 곡을 다시 비우지 않는다(정리한 플레이어의 세션 미러가 새 플레이어가 쓴 세션 행을 삭제하지 않게)
   */
  _releaseEnded(player: Player, before: QueuedTrack | null, live: PanelMessage | null) {
    if (before && player.currentTrack === before) trackState.setCurrent(player, null);
    if (player.nowPlayingMessage === live) {
      player.nowPlayingMessage = null;
      player.nowPlayingWebhook = null;
    }
  }

  // 패널이 전용 채널에 있나. 패널은 요청한 채널이 아니라 전용 채널에 있을 수 있다. textChannel로 판단하면 엉뚱한 채널에 종료 메시지가 간다
  async _panelIsDedicated(player: Player, live: PanelMessage | null) {
    const guildId = player.guild?.id;
    if (!guildId) return false;
    const panelChannelId = live ? (channelIdOf(live) ?? (await this.panelChannel(player))?.id) : (await this.location.store.getPanel(guildId))?.channelId;
    return Boolean(panelChannelId) && panelChannelId === (await guildSettings.getBotChannel(guildId));
  }

  // 패널을 종료 모양으로 바꾼다. 살아 있는 패널이 없으면 기록된 패널을 고친다
  async _showIdle(player: Player, live: PanelMessage | null, look: IdleView & { dedicated: boolean }) {
    try {
      const payload: Payload = { ...(await this.createIdleContainer(textOfPanel(player), player.guild?.id, look)), flags: MessageFlags.IsComponentsV2 };
      if (live && player.nowPlayingWebhook) await player.nowPlayingWebhook.editMessage(live.id, payload);
      else if (live && "edit" in live) await live.edit(payload);
      else if (player.guild?.id) await this.location.edit(player.guild, payload);
    } catch (error) {
      // 이미 삭제된 패널을 못 바꿨다는 것은 알릴 일이 아니다
      if (errorKind(error) === "network-error") log.warn(L.player.endPanelEditNetworkFailed({ error: messageOf(error) }));
      else if (!isGone(error)) log.error(L.player.endPanelEditFailed(), error);
    }
  }

  /**
   * 곡이 없을 때 나갈 시각이 바뀌었다(혼자 남음, 복귀). 음성에 남아 기다리는 끝난 패널만 고친다.
   * 재생 중이거나 이미 음성을 떠난 모양이면 할 일이 없다
   */
  async updateIdleLeave(player: Player, leavesAt: number | null) {
    const guildId = player.guild?.id;
    const view = guildId ? this.idleViews.get(guildId) : undefined;
    const staying = Boolean(player.idle?.seated());
    if (!guildId || !view || player.currentTrack || !WAITING.has(view.reason) || (view.leavesAt === leavesAt && Boolean(view.staying) === staying)) return;
    const next: IdleView = { ...view, leavesAt, staying };
    this.idleViews.set(guildId, next);
    await this._showIdle(player, null, { ...next, dedicated: await this._panelIsDedicated(player, null) });
  }

  /** 전용 채널에 메시지가 올라오면 끝난 패널, 멈춘 재생 패널이 묻혔는지 잠시 뒤에 본다. 재생 중인 패널은 5초 갱신이 맡는다. */
  async scheduleIdleRepin(guild: Guild | null | undefined, channelId: string) {
    if (!guild?.id || (await guildSettings.getBotChannel(guild.id)) !== channelId) return;
    clearTimeout(this.repinTimers.get(guild.id));
    const timer = setTimeout(() => {
      this.repinTimers.delete(guild.id);
      this.repinIdlePanel(guild, channelId).catch((error) => log.warn(L.player.endedPanelRepostFailed({ error: messageOf(error) })));
    }, PIN_SETTLE_MS + 1000);
    timer.unref?.();
    this.repinTimers.set(guild.id, timer);
  }

  async repinIdlePanel(guild: Guild, channelId: string, now = Date.now()) {
    const player = this.players.get(guild.id);
    if (player?.currentTrack && player.nowPlayingMessage) {
      if (this.heldProgress.has(guild.id) && (await this._isBuried(player, now))) await this._repostNowPlaying(player, L.player.repostBuried());
      return;
    }
    const channel = await this._dedicatedChannel(guild);
    if (!canSend(channel) || channel.id !== channelId) return;
    const record = await this.location.store.getPanel(guild.id);
    if (record?.channelId !== channel.id || !this._buriedAt(channel, record.messageId, now)) return;

    await this._postIdle(guild, channel);
  }

  // 끝난 패널의 모양. 이번 실행에서 그린 적이 없으면(재시작 뒤) 음성 밖이다. 되살릴 곡이 저장돼 있으면 /join으로 이어 들을 수 있다고 적는다
  _idleView(guild: Guild): IdleView {
    return this.idleViews.get(guild.id) ?? { reason: hasTracks(sessions().load(guild.id)) ? "leave" : "stop" };
  }

  // 끝난 패널을 이 채널 맨 아래에 올리고 이 서버의 패널로 삼는다
  async _postIdle(guild: Guild, channel: GuildTextBasedChannel, { dedicated = true } = {}) {
    const view = this._idleView(guild);
    const payload: Payload = { ...(await this.createIdleContainer(publicText(guild.id), guild.id, { ...view, dedicated })), flags: MessageFlags.IsComponentsV2 };
    const { message, webhook } = await this._sendPanel(channel, payload);
    await this.location.commit(guild, channel, message, webhook);
  }

  /** 전용 채널을 정했거나 바꿨거나 풀었을 때. 재생 중이면 패널을 옮기고, 아니면 끝난 패널을 새 채널에 올리거나 치운다 */
  async onBotChannelChanged(guild: Guild) {
    const channel = await this._dedicatedChannel(guild);
    const player = this.players.get(guild.id);
    if (player?.currentTrack && player.nowPlayingMessage) {
      if (channel) await this._repostNowPlaying(player, L.player.repostChannelChanged());
      return; // 풀었으면 재생 중인 패널은 그 자리에 둔다. 끝나면 전용 채널 밖 규칙을 따른다
    }
    if (canSend(channel)) await this._postIdle(guild, channel);
    else await this.location.remove(guild);
  }

  /** 곡이 없을 때 /dashboard. 끝난 패널을 이 채널에 다시 올린다 */
  async repostIdlePanel(guild: Guild, channel: GuildTextBasedChannel) {
    const dedicated = (await this._dedicatedChannel(guild))?.id === channel.id;
    await this._postIdle(guild, channel, { dedicated });
  }

  /**
   * 아이콘(앱 이모지)이 바뀌었을 때. 재생 중인 패널은 5초 갱신이 새 아이콘으로 다시 그리므로 끝난 패널만,
   * 같은 모양으로 그 자리에서 고친다(새로 올리지 않는다)
   */
  async redrawIdlePanels() {
    for (const guild of this.client.guilds?.cache?.values() ?? []) {
      try {
        if (this.players.get(guild.id)?.nowPlayingMessage) continue;
        await this._redrawIdle(guild);
      } catch (error) {
        log.warn(L.player.endedPanelEditFailed({ guild: guild.name ?? guild.id, error: messageOf(error) }));
      }
    }
  }

  // 기록된 끝난 패널을 같은 모양으로 그 자리에서 고친다(새로 올리지 않는다). 기록이 없으면 그대로 둔다
  async _redrawIdle(guild: Guild) {
    const record = await this.location.store.getPanel(guild.id);
    if (!record) return;
    const dedicated = record.channelId === (await guildSettings.getBotChannel(guild.id));
    const payload: Payload = { ...(await this.createIdleContainer(publicText(guild.id), guild.id, { ...this._idleView(guild), dedicated })), flags: MessageFlags.IsComponentsV2 };
    await this.location.edit(guild, payload);
  }

  /**
   * 패널에 보이는 설정이 바뀌었을 때(서버 언어, 봇 기본 언어, 쓸 수 있는 언어, 자동재생을 쓸 수 있는지). guildIds를 주지 않으면 모든 서버.
   * 재생 중이면 지금 곡 패널을 다시 그리고(멈춘 패널은 5초 갱신을 하지 않는다), 끝난 패널은 그 자리에서 고친다. 이미 보낸 다른 메시지는 고치지 않는다
   */
  async redraw(guildIds?: Iterable<string>) {
    const wanted = guildIds ? new Set(guildIds) : null;
    for (const guild of this.client.guilds?.cache?.values() ?? []) {
      if (wanted && !wanted.has(guild.id)) continue;
      try {
        const player = this.players.get(guild.id);
        if (player?.nowPlayingMessage) await this.updatePlaying(player);
        else await this._redrawIdle(guild);
      } catch (error) {
        log.warn(L.player.panelRedrawFailed({ guild: guild.name ?? guild.id, error: messageOf(error) }));
      }
    }
  }

  /**
   * 시작할 때 한 번. 기록된 패널을 지금 상태(음성 밖)로 고친다. 재생 중에 꺼졌으면 재생 모양과 살아 있는 버튼이 남아 있다.
   * 전용 채널에 패널이 없으면 올린다. 세션을 복원해 새 패널을 올린 서버는 건너뛴다.
   * skip: 이번 기동은 세션 복원을 건너뛰었다(짧게 끊긴 실행이 이어졌다, app/run-record)
   */
  async restorePanels({ skip = false }: { skip?: boolean } = {}) {
    for (const guild of this.client.guilds?.cache?.values() ?? []) {
      try {
        await this._restorePanel(guild, { skip });
      } catch (error) {
        log.warn(L.player.panelCheckFailed({ guild: guild.name ?? guild.id, error: messageOf(error) }));
      }
    }
  }

  async _restorePanel(guild: Guild, { skip = false }: { skip?: boolean } = {}) {
    const player = this.players.get(guild.id);
    if (player?.nowPlayingMessage) return;
    // 음성에 붙어 곡을 기다리는 서버(24/7 자리, 이어받기)는 기다리는 모양으로 그린다. 이번 실행에서 이미 그렸으면 그대로 둔다(음성 밖 모양으로 덮지 않게)
    if (player?.voice.isAlive()) {
      if (!this.idleViews.has(guild.id)) await this.drawEndedPanel(player, { reason: "joined" });
      return;
    }
    const channel = await this._dedicatedChannel(guild);
    if (skip && !player) await this._explainRestoreSkipped(guild, Boolean(channel));
    if (await this._editRecordedIdle(guild, channel)) return;
    if (canSend(channel)) await this._postIdle(guild, channel);
  }

  // 기록된 패널을 음성 밖 모양으로 제자리에서 고친다. 고쳤으면 true.
  // 전용 채널에서 꺼져 있던 동안 올라온 메시지에 패널이 묻혔으면 고쳐 쓰지 않는다(호출부가 맨 아래에 새로 올리고 옛 패널은 지운다)
  async _editRecordedIdle(guild: Guild, channel: GuildBasedChannel | null) {
    const record = await this.location.store.getPanel(guild.id);
    if (!record) return false;
    if (channel && (record.channelId !== channel.id || this._buriedAt(channel, record.messageId))) return false;
    const payload: Payload = { ...(await this.createIdleContainer(publicText(guild.id), guild.id, { ...this._idleView(guild), dedicated: Boolean(channel) })), flags: MessageFlags.IsComponentsV2 };
    return Boolean(await this.location.edit(guild, payload));
  }

  /**
   * 복원을 건너뛰어 이어 틀지 않은 서버(곡이 든 세션이 있다)에 이유를 알린다. 패널에 적고, 전용 채널 밖이면 패널이 묻혀 있을 수 있어 세션을 시작한 글 채널에도 보낸다.
   * 살아 있는 패널이 없어도 알린다(이 기동 말고는 알릴 곳이 없다). 글 채널이 없으면 보내지 않는다
   */
  async _explainRestoreSkipped(guild: Guild, dedicated: boolean) {
    const saved = sessions().load(guild.id);
    if (!hasTracks(saved)) return;
    this.idleViews.set(guild.id, { reason: "restore-skipped" });
    if (dedicated) return;
    const textChannelId = saved.session.textChannelId;
    const target = textChannelId ? guild.channels?.cache?.get(textChannelId) : null;
    if (!canSend(target)) return void log.info(L.player.skipNoticeNoChannel({ guild: guild.name ?? guild.id }));
    const notice = publicText(guild.id).panel.restoreSkipped(commandMention("join", guild.id));
    await bestEffort(log, target.send(post(frame({ title: notice.title, body: notice.body }))), L.player.skipNoticeSend(), "warn");
  }

  // 패널의 조작 버튼 두 줄. keepAutoplay: 나머지를 죽여도 자동재생만 살린다. 끝난 패널에서 다시 틀 수 있는 유일한 길이다.
  async controlRows(T: BotText, player: Controls, disabled = false, { keepAutoplay = false } = {}) {
    const id = (action: string) => panelId(action, player.sessionId);

    // 첫째 줄: 이전 곡, 일시정지, 건너뛰기, 정지, 볼륨
    const previousButton = new ButtonBuilder()
      .setCustomId(id("previous"))
      .setStyle(ButtonStyle.Secondary)
      .setEmoji(buttonEmoji("prev"))
      .setDisabled(disabled || !canBack(player));

    const pauseButton = new ButtonBuilder()
      .setCustomId(id("pause"))
      .setStyle(ButtonStyle.Secondary)
      // 버튼은 사람의 일시정지만 본다. 억제로 소리가 멈춰 있어도 사람이 일시정지하지 않았으면 일시정지 버튼이다
      .setEmoji(buttonEmoji(player.pause.userPaused ? "play" : "pause"))
      .setDisabled(disabled);

    const skipButton = new ButtonBuilder()
      .setCustomId(id("skip"))
      .setStyle(ButtonStyle.Secondary)
      .setEmoji(buttonEmoji("next"))
      .setDisabled(disabled || !canSkip(player));

    const stopButton = new ButtonBuilder().setCustomId(id("stop")).setStyle(ButtonStyle.Danger).setEmoji(buttonEmoji("stop")).setDisabled(disabled);

    const volumeButton = new ButtonBuilder().setCustomId(id("volume")).setStyle(ButtonStyle.Secondary).setEmoji(buttonEmoji("volume")).setDisabled(disabled);

    // 둘째 줄: (하이라이트), 섞기(아이콘만), 반복, 대기열, (자동재생)
    const shuffleButton = new ButtonBuilder().setCustomId(id("shuffle")).setStyle(ButtonStyle.Secondary).setEmoji(buttonEmoji("shuffle")).setDisabled(disabled);

    // 반복 버튼은 끔 → 한 곡 반복 → 대기열 반복 차례로 돈다
    const loopLook = LOOP_LOOKS[player.loop];
    const loopButton = new ButtonBuilder().setCustomId(id("loop")).setLabel(T.panel.loopLabel(player.loop)).setStyle(loopLook.style).setEmoji(buttonEmoji(loopLook.icon)).setDisabled(disabled);

    const labels = T.panel.buttons();
    const queueButton = new ButtonBuilder().setCustomId(id("queue")).setLabel(labels.queue).setStyle(ButtonStyle.Primary).setEmoji(buttonEmoji("queue_button")).setDisabled(queueOff(player, disabled));

    const autoplayLook = AUTOPLAY_LOOKS[autoplayGenre(player.autoplay) ? "on" : "off"];
    const autoplayButton = new ButtonBuilder()
      .setCustomId(id("autoplay"))
      .setLabel(labels.autoplay)
      .setStyle(autoplayLook.style)
      .setEmoji(buttonEmoji(autoplayLook.icon))
      .setDisabled(disabled && !keepAutoplay);

    // SponsorBlock 하이라이트로 건너뛰기. 지점이 없으면 끄고, 봇 전체에서 SponsorBlock을 껐으면 두지 않는다
    const highlightAt = player.sponsor?.highlightAt;
    const hasHighlight = highlightAt !== null && highlightAt !== undefined;
    const highlightButton = new ButtonBuilder()
      .setCustomId(id("highlight"))
      .setStyle(ButtonStyle.Secondary)
      .setEmoji(buttonEmoji("highlight"))
      .setDisabled(disabled || !hasHighlight);

    const playbackRow = new ActionRowBuilder<ButtonBuilder>().addComponents(previousButton, pauseButton, skipButton, stopButton, volumeButton);
    const optionsRow = new ActionRowBuilder<ButtonBuilder>().addComponents(...(config.sponsorblock.enabled ? [highlightButton] : []), shuffleButton, loopButton, queueButton, ...(autoplayReady() ? [autoplayButton] : []));

    return [playbackRow, optionsRow];
  }

  /**
   * 곡으로 건너뛰기 메뉴 줄. 디스코드가 컨테이너 안의 선택 메뉴 줄을 무시해서 컨테이너 밖 맨 위 줄로 둔다.
   * 항목의 값은 대기열 ID다. 대기열이 비었거나 세션 id가 없으면 null.
   * budget: 메뉴 줄이 쓸 수 있는 컴포넌트 바이트. 넘으면 설명, 그다음 항목 수를 줄이고, 그래도 넘으면 null(메뉴 없이 패널을 올린다)
   */
  async createJumpToRow(T: BotText, player: Pick<Player, "sessionId" | "queue">, budget = COMPONENTS_BYTES_MAX) {
    const sessionId = player.sessionId;
    if (!sessionId) return null;
    const entries = menuEntries(T, player.queue.slice(0, JUMP_MAX), { parts: (track) => jumpParts(T, track) });
    if (entries.length === 0) return null;
    const placeholder = T.panel.jumpPlaceholder();
    const build = (options: StringSelectMenuOptionBuilder[]) => new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(new StringSelectMenuBuilder().setCustomId(panelId("jump", sessionId)).setPlaceholder(placeholder).addOptions(options));
    return fitMenu(entries, { separator: JUMP_SEPARATOR, budget, least: 1, build });
  }

  /** 진행 바를 PROGRESS_MS마다 다시 그리기 시작한다 */
  startProgressUpdate(player: Player) {
    const guildId = player.guild.id;
    this.stopProgressUpdate(guildId);
    // 앞 갱신이 끝난 뒤에 다음을 건다. 디스코드가 5초 넘게 걸려도 두 갱신이 겹치지 않는다
    const schedule = () => {
      const timer: NodeJS.Timeout = setTimeout(() => void this._progressTick(player, timer, schedule), PROGRESS_MS);
      this.progressTimers.set(guildId, timer);
    };
    schedule();
  }

  // 진행 바 갱신 한 번과 다음 예약. 예외를 던지지 않는다
  async _progressTick(player: Player, timer: NodeJS.Timeout, schedule: () => void) {
    const guildId = player.guild.id;
    if (!player.currentTrack || !player.nowPlayingMessage) {
      this.stopProgressUpdate(guildId);
      return;
    }
    // 멈춘 동안은 같은 내용이라 고치지 않는다. 묻힘은 scheduleIdleRepin이 본다
    if (player.paused) {
      this.progressTimers.delete(guildId);
      this.heldProgress.add(guildId);
      return;
    }
    try {
      await this._tickProgress(player);
    } catch (error) {
      // 고치기 실패는 _onEditFailed가 구분한다. 여기까지 온 것은 모르는 오류라 남기고 이 곡의 갱신을 멈춘다(5초마다 같은 줄을 찍지 않게)
      log.error(L.player.progressUpdateStopped({ guild: player.guild.name ?? guildId }), error);
      this.stopProgressUpdate(guildId);
      return;
    }
    // 갱신하는 동안 멈췄거나 새로 걸었으면 잇지 않는다(걸려 있던 것은 stopProgressUpdate가 지운다)
    if (this.progressTimers.get(guildId) === timer) schedule();
  }

  // 진행 바 한 번. 전용 채널에서 묻혔으면 맨 아래로 다시 올린다
  async _tickProgress(player: Player) {
    if (await this._isBuried(player)) await this._repostNowPlaying(player, L.player.repostBuried());
    else await this.updatePlaying(player);
  }

  /** 그 서버의 진행 바 다시 그리기를 멈춘다 */
  stopProgressUpdate(guildId: string | undefined) {
    if (!guildId) return;
    const timer = this.progressTimers.get(guildId);
    if (timer) {
      clearTimeout(timer);
      this.progressTimers.delete(guildId);
    }
    this.heldProgress.delete(guildId);
    this.editFailures.delete(guildId);
  }
}

export { NowPlayingPanel };
export type { DrawAdded, Responder };
