// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 상호작용 진입점 하나. 슬래시 명령과 그 자동완성은 이름으로 명령 모듈을, 버튼, 메뉴, 모달은 종류와 custom_id 접두사로 핸들러를 선택한다(discord/interactions/).
// 처리가 예외를 던지면 여기서 한 번 남기고 알린다(명령, 핸들러는 제 catch를 두지 않는다).

import { Events, type AutocompleteInteraction, type ChatInputCommandInteraction, type Interaction, type RepliableInteraction } from "discord.js";
import logger from "../../infra/log/logger.ts";
const log = logger.child({ category: "events" });
import { isDeadInteraction } from "../../rules/dead-interaction.ts";
import { describeError, errorKind, messageOf } from "../../rules/error-kind.ts";
import type { Notice } from "../../ui/text/notice.ts";
import { errorMessage } from "../../ui/error-messages.ts";
import { failureShow } from "../../ui/failure-notice.ts";
import { noticeSelf } from "../../ui/delivery.ts";
import { isServerManager } from "../../usecases/permissions.ts";
import { ROUTES } from "../interactions/index.ts";
import { componentOf, routeOf, type Route } from "../interactions/route.ts";
import type { ClientEvent } from "../../app/main.ts";
import type { BotContext } from "../../app/bot-context.ts";
import { isShuttingDown } from "../../infra/shutdown-state.ts";
import { privateText } from "../../ui/language.ts";
import { L } from "../../infra/log/text.ts";
import type { LogText } from "../../infra/log/log-text.ts";

/**
 * 처리가 예외를 던졌다. 종류와 함께 남기고, 상호작용이 살아 있으면 알린다. 종류를 구분할 수 있는 오류(네트워크, 봇 감지 등)는
 * 그 문장으로, 아니면 fallback. 자리표시자를 표시한 핸들러가 선언했으면 그 자리표시자에(ui/failure-notice), 미뤄 둔 명령이면
 * 그 답 메시지에, 아니면 본인에게만(이미 응답했으면 이어서).
 * 토큰이 죽었거나(10062) 이미 응답한 곳이 있으면(40060) 알리지 않는다(rules/dead-interaction)
 */
async function failed(interaction: RepliableInteraction, what: string, error: unknown, fallback: Notice) {
  const kind = errorKind(error);
  log.error({ kind }, L.events.handlingFailed({ what }), error);
  if (isDeadInteraction(error)) return;
  const notice = kind === "unknown-error" ? fallback : errorMessage(privateText(interaction), error);
  // 안내 실패는 여기서 끝낸다. 리스너 밖으로 예외를 던지면 client "error"를 거쳐 uncaughtException이 된다
  await tell(interaction, notice).catch((err: unknown) => log.error(L.events.errorNoticeFailed({ error: messageOf(err) })));
}

function tell(interaction: RepliableInteraction, notice: Notice): Promise<unknown> {
  const show = failureShow(interaction);
  if (show) return show(notice);
  return noticeSelf(interaction, notice);
}

async function runCommand(bot: BotContext, interaction: ChatInputCommandInteraction) {
  const command = bot.commands.get(interaction.commandName);
  if (!command) {
    log.warn(L.events.unknownCommand({ commandName: interaction.commandName }));
    return noticeSelf(interaction, privateText(interaction).errors.notice("unknown-command")).catch((err: unknown) => log.error(L.events.errorNoticeFailed({ error: messageOf(err) })));
  }
  try {
    // 서버 명령은 서버 안에서만 실행한다. DM에서도 쓰는 명령은 그대로 실행한다
    if (command.anywhere) await command.execute(interaction, bot);
    else if (!interaction.inCachedGuild()) await noticeSelf(interaction, privateText(interaction).errors.notice(interaction.inGuild() ? "bot-not-in-server" : "guild-only"));
    // 서버 관리 계층은 디스코드 기본 권한에 기대지 않고 다시 본다(연동 탭에서 다른 역할에 열어 줄 수 있다)
    else if (command.help?.tier === "server-manager" && !isServerManager(interaction.member)) await noticeSelf(interaction, privateText(interaction).errors.notice("must-server-manager"));
    else await command.execute(interaction, bot);
  } catch (error) {
    await failed(interaction, `/${interaction.commandName}`, error, privateText(interaction).errors.notice("command-failed"));
  }
}

// 자동완성. 응답할 메시지가 없어 실패를 알릴 곳이 없으니, 무엇이 예외를 던져도 빈 목록으로 응답해 둔다(처리 경계로 새면 그 서버의 오류로 센다).
// 자동완성이 없는 명령, 서버 명령을 서버 밖(DM)에서 부른 것도 빈 목록으로 응답한다
async function runAutocomplete(bot: BotContext, interaction: AutocompleteInteraction) {
  const command = bot.commands.get(interaction.commandName);
  let lateLogged = false;
  try {
    if (command?.anywhere && command.autocomplete) await command.autocomplete(interaction);
    else if (command && !command.anywhere && command.autocomplete && interaction.inCachedGuild()) await command.autocomplete(interaction, bot);
  } catch (error) {
    // 마감(3초)을 넘겨 토큰이 죽었거나 이미 응답했다. 봇 쪽 사정이라 남기되, 입력할 때마다 오므로 묶는다
    if (isDeadInteraction(error)) {
      lateLogged = true;
      const now = Date.now();
      lateAnswer(now, (skipped) => L.events.autocompleteAnswerLate({ commandName: interaction.commandName, ms: now - interaction.createdTimestamp, skipped, error: describeError(error) }));
    } else log.error(L.events.autocompleteFailed({ commandName: interaction.commandName }), error);
  }
  if (!interaction.responded)
    await interaction.respond([]).catch((error: unknown) => {
      const dead = isDeadInteraction(error);
      if (dead && lateLogged) return;
      const now = Date.now();
      const line = (skipped: number) => L.events.autocompleteFallbackFailed({ commandName: interaction.commandName, ms: now - interaction.createdTimestamp, skipped, error: describeError(error) });
      if (dead) lateAnswer(now, line);
      else log.warn(line(0));
    });
}

// 버튼, 메뉴, 모달. 서버 안의 것만 받는다
async function runComponent(bot: BotContext, input: Interaction, routes: readonly Route[]) {
  const component = componentOf(input);
  if (!component) return;
  const { kind, interaction } = component;
  const route = routeOf(routes, kind, interaction.customId);
  if (!route) {
    log.warn(L.events.unknownInteraction({ kind, customId: interaction.customId }));
    return noticeSelf(interaction, privateText(interaction).errors.notice("unknown-interaction")).catch((err: unknown) => log.error(L.events.errorNoticeFailed({ error: messageOf(err) })));
  }
  try {
    await route.handle(interaction, bot);
  } catch (error) {
    await failed(interaction, `${kind} ${interaction.customId}`, error, privateText(interaction).errors.notice("processing-failed"));
  }
}

/** 받았을 때 상호작용이 만들어진 뒤 이만큼 지났으면 남긴다(ms). 디스코드는 3초 안에 응답해야 받는다 */
const LATE_MS = 2000;
/** 늦게 받은 것, 늦게 응답한 것을 남기는 간격(ms). 봇 PC의 시계가 어긋나 있으면 상호작용마다 늦게 보인다 */
const LATE_LOG_EVERY_MS = 60_000;

// warn은 LATE_LOG_EVERY_MS마다 한 줄만 남긴다. 그 사이의 것은 세어 다음 줄에 붙인다
function oncePerInterval() {
  const state = { loggedAt: -Infinity, skipped: 0 };
  return (now: number, line: (skipped: number) => LogText) => {
    if (now - state.loggedAt < LATE_LOG_EVERY_MS) {
      state.skipped++;
      return;
    }
    log.warn(line(state.skipped));
    state.loggedAt = now;
    state.skipped = 0;
  };
}
const lateReceive = oncePerInterval();
const lateAnswer = oncePerInterval();

const nameOf = (interaction: Interaction) => {
  if (interaction.isChatInputCommand()) return `/${interaction.commandName}`;
  if (interaction.isAutocomplete()) return L.events.autocompleteName({ commandName: interaction.commandName });
  return "customId" in interaction ? String(interaction.customId) : L.events.interactionName();
};

// 늦게 받은 상호작용. 응답하지 못한 것(10062)이 받기 전에 늦었는지(디스코드, 네트워크, 봇 처리 지연) 응답하다 늦었는지 구분하려고 받은 때의 경과 시간을 남긴다
function noteLate(interaction: Interaction, now: number) {
  const age = now - interaction.createdTimestamp;
  if (!Number.isFinite(age) || age < LATE_MS) return;
  lateReceive(now, (skipped) => L.events.interactionReceivedLate({ name: nameOf(interaction), age, skipped }));
}

// 종료 중에 온 상호작용. 새 작업을 시작하지 않고 알린다(자동완성은 빈 목록). 응답은 상호작용 토큰으로 가서 봇 토큰을 비운 뒤에도 닿는다
async function refuseWhileStopping(interaction: Interaction) {
  if (interaction.isAutocomplete()) return interaction.respond([]).catch((error: unknown) => log.warn(L.events.stoppingAutocompleteFailed({ error: describeError(error) })));
  if (interaction.isRepliable()) return noticeSelf(interaction, privateText(interaction).errors.notice("bot-shutting-down")).catch((error: unknown) => log.warn(L.events.stoppingNoticeFailed({ error: describeError(error) })));
}

/** 상호작용 하나를 맡는다. routes는 테스트가 가짜 표를 넘기는 슬롯, now는 받은 시각 */
async function route(bot: BotContext, interaction: Interaction, routes: readonly Route[] = ROUTES, now = Date.now()) {
  noteLate(interaction, now);
  if (isShuttingDown()) return refuseWhileStopping(interaction);
  if (interaction.isChatInputCommand()) return runCommand(bot, interaction);
  if (interaction.isAutocomplete()) return runAutocomplete(bot, interaction);
  return runComponent(bot, interaction, routes);
}

const exported: ClientEvent<Events.InteractionCreate> = {
  name: Events.InteractionCreate,
  execute: (bot, interaction) => route(bot, interaction),
};
export default exported;
export { route };
