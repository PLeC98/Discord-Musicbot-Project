// 프로세스 수준에서 새어 나온 오류. 기동이 installErrorHandlers로 핸들러를 건다.
//
// 방침: 봇 전체를 내리지 않고 서버 하나로 가둔다.
// - 아는 오류는 난 위치에서 구분한다(오류 목록). 여기까지 오는 것 가운데 디스코드가 거절한 요청(rules/discord-rejection)은 로그만 남긴다(다시 시작해도 똑같이 거절된다).
// - 서버 문맥(infra/guild-context)이 있으면 그 서버의 오류다. 그 서버만 다시 시작한다(guildFault).
// - 서버를 모르면 경계가 빠진 위치다. 로그로 남기고 계속 돈다. 서버를 가리지 않고 쏟아질 때만 내린다(전역 폭주).
// 네트워크 복구는 음성 연결 상태 기계(player/voice-link)와 discord.js가 맡는다. 여기서 플레이어를 복구하지 않는다.

import logger from "../infra/log/logger.ts";
import { Events } from "discord.js";
import { currentGuild } from "../infra/guild-context.ts";
import { errorKind, messageOf } from "../rules/error-kind.ts";
import { discordRejection, rejectionLine } from "../rules/discord-rejection.ts";
import { EXIT } from "./exit-codes.ts";
import { runRecord } from "./run-record.ts";
import type { GuildFault } from "./guild-fault.ts";
import { L } from "../infra/log/text.ts";
import type { LogText } from "../infra/log/log-text.ts";

const flog = logger.child({ category: "core", sub: "fatal" });
const coreLog = logger.child({ category: "core" });

/** 치명적 오류로 내릴 때 세션을 저장하고 연결을 정리할 플레이어 */
type Savable = { persistence: { saveNow(reason: string): unknown }; voice: { release(reason: LogText): unknown }; recorder?: { finish(o: { reason: string }): void } };
/** 서버마다의 플레이어 */
type Savables = Pick<Map<string, Savable | null>, "forEach">;
/** 오류 핸들러를 걸 클라이언트 */
type WatchedClient = { on(event: "error", listener: (error: Error) => void): unknown };
/** 처리되지 않은 거부, 예외를 알리는 곳(프로세스) */
type Proc = { on(event: "unhandledRejection" | "uncaughtException", listener: (error: unknown) => void): unknown };

// 전역 폭주 판정. 이 시간창에 서버를 모르는 오류가 이보다 많으면 내린다
const FLOOD_WINDOW_MS = 60_000;
const FLOOD_MAX = 8;

// 빈도 가드. 시간창 안에 max 번을 넘으면 true
function makeFloodGuard(windowMs = FLOOD_WINDOW_MS, max = FLOOD_MAX) {
  let times: number[] = [];
  return function flooding(now = Date.now()) {
    times = times.filter((t) => now - t < windowMs);
    times.push(now);
    return times.length > max;
  };
}

/**
 * 디스코드가 거절한 요청이면 로그만 남기고 true. 여기까지 왔으면 호출한 곳이 받지 않은 것이라, 고칠 곳을 찾게 요청, 서버, 어디서를 남긴다.
 * 스택은 error(권한, 그 밖)면 같은 줄에, warn(상호작용 수명, 사라진 대상)이면 debug로.
 * 이벤트 경계(app/main의 onFault)와 프로세스 수준(loose)이 같이 쓴다. guildId: 그 서버(모르면 null), where: 어디서 새어 나왔나
 */
function logRejection(error: unknown, guildId: string | null, where: LogText): boolean {
  const rejected = discordRejection(error);
  if (!rejected) return false;
  const line = rejectionLine(rejected, guildId, where);
  if (rejected.level === "error") {
    if (error instanceof Error) coreLog.error({ err: error }, line);
    else coreLog.error(line);
    return true;
  }
  coreLog.warn(line);
  const stack = error instanceof Error ? error.stack : null;
  if (stack) coreLog.debug(L.core.rejectionStack({ where, stack }));
  return true;
}

// 치명적 오류: 세션을 저장하고 나가기 요청 없이 연결을 정리한 뒤 내린다(다시 시작하면 세션 복원이 이어 튼다).
// 세션이 원인이라 켤 때마다 다시 죽는 것은 실행 기록이 막는다(짧게 끊긴 실행이 이어지면 복원하지 않는다, app/run-record).
// exit, record는 테스트가 넘긴다. 기본은 전역 폭주 코드로 나가기와 봇의 실행 기록
function fatalShutdown(players: Savables | null | undefined, error: unknown, { exit = () => process.exit(EXIT.globalFlood), record = runRecord }: { exit?: () => void; record?: Pick<typeof runRecord, "end"> } = {}) {
  players?.forEach((player, guildId) => {
    if (!player) return;
    try {
      player.persistence.saveNow("shutdown");
      player.recorder?.finish({ reason: "shutdown" }); // 청취 기록. 세션이 재생 id를 가져간 뒤에 동기로 닫는다
    } catch (e) {
      flog.error(L.core.floodSessionSaveFailed({ guildId, error: messageOf(e) }));
    }
    try {
      player.voice.release(L.core.fatalErrorReason());
    } catch {
      // 내리는 중이다. 연결은 프로세스와 함께 닫힌다
    }
  });
  record.end("global-flood");
  // 이 줄 다음에 프로세스가 죽는다. 레벨로 필터링할 때 "봇이 죽은 순간"만 추출할 수 있어야 한다
  const stack = error && typeof error === "object" && "stack" in error ? error.stack : undefined;
  flog.fatal(L.core.errorFloodShutdown({ stack: String(stack || error) }));
  exit();
}

/** 핸들러에 넘기는 것. players: 내릴 때 세션을 저장할 플레이어, fault: 서버 하나 다시 시작(없으면 로그만), proc, exit, record: 테스트가 넘긴다 */
type Options = { players?: Savables; fault?: GuildFault; proc?: Proc; exit?: () => void; record?: Pick<typeof runRecord, "end"> };

// 클라이언트 오류, 처리되지 않은 거부, 잡히지 않은 예외에 핸들러를 건다. 기동이 한 번 부른다
function installErrorHandlers(client: WatchedClient, { players, fault, proc = process, exit, record }: Options = {}) {
  const flooding = makeFloodGuard();

  const loose = (error: unknown, source: LogText) => {
    const guildId = currentGuild();
    if (logRejection(error, guildId, source)) return;
    if (guildId && fault) {
      fault(guildId, error, source).catch((e: unknown) => coreLog.error(L.core.guildFaultHandleFailed({ guildId }), e));
      return;
    }
    // 서버를 모른다: 경계가 빠진 위치다. 게이트웨이, 네트워크 오류는 discord.js가 알아서 재연결한다
    if (errorKind(error) === "network-error") coreLog.warn(L.core.looseNetworkError({ source, error: messageOf(error) }));
    else coreLog.error(L.core.looseUnhandledError({ source }), error);
    if (flooding()) {
      coreLog.error(L.core.errorFloodDetected({ seconds: FLOOD_WINDOW_MS / 1000, limit: FLOOD_MAX }));
      fatalShutdown(players, error, { exit, record });
    }
  };

  // discord.js가 알리는 오류. 핸들러의 거부는 경계(app/event-boundary)가 받으므로 여기는 라이브러리 안의 오류다
  client.on(Events.Error, (error) => loose(error, L.core.looseFromClient()));
  proc.on("unhandledRejection", (reason) => loose(reason, L.core.looseFromRejection()));
  proc.on("uncaughtException", (error) => loose(error, L.core.looseFromException()));
}

export { installErrorHandlers, fatalShutdown, makeFloodGuard, logRejection, FLOOD_WINDOW_MS, FLOOD_MAX };
