// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * yt-dlp를 업데이트 탭에서 정한 채널과 고정(설정 DB가 없으면 기본값)에 맞춘다.
 * 대시보드를 쓸 수 없을 때(봇이 켜지지 않음, 새 버전 때문에 추출이 깨짐)를 위한 길이다. 처음 설치는 봇이 기동할 때 한다.
 *
 * 모드와 상관없이 목표 버전으로 받고, 실패하면 1로 끝난다. 설정 DB가 있는데 읽지 못하면 고정을 무시하지 않게 받지 않고 1로 끝난다.
 * --pin <태그>, --unpin, --channel <채널>: 받은 뒤 고정과 채널을 저장한다. 켜진 봇은 설정을 메모리에 들고 있어 봇이 꺼져 있을 때만 하고, 그동안 실행 잠금을 쥔다.
 *   고정이 있는데 채널만 바꾸면 거절한다(고정한 태그는 지금 채널의 릴리스다). --channel과 --pin, --unpin은 함께 쓴다.
 * --skip-signature: 이 실행에서만 서명 확인을 건너뛴다(체크섬은 본다). yt-dlp가 서명 키를 바꿨고 그것을 확인했을 때만 쓴다.
 * 봇 모듈을 import하면 로거가 콘솔을 가로채므로 콘솔이 아니라 로거로 남긴다(봇과 같은 모양).
 */
import "../src/app/env-bootstrap.ts"; // 설정을 읽기 전에 .env를 읽는다(없으면 만든다)
import path from "node:path";
import logger from "../src/infra/log/logger.ts";
import { asText, logTextError, type LogText } from "../src/infra/log/log-text.ts";
import config from "../src/config/index.ts";
import { PROJECT } from "../src/infra/project-paths.ts";
import { acquireInstanceLock, heldByBot, holderText } from "../src/infra/instance-lock.ts";
import { ytdlpBinary, describe, type YtdlpOutcome } from "../src/sources/ytdlp-binary.ts";
import { parseUpdateArgs } from "../src/sources/ytdlp-cli-args.ts";
import type { YtdlpChannelName } from "../src/rules/ytdlp-tag.ts";
import { messageOf } from "../src/rules/error-kind.ts";
import { L } from "../src/infra/log/text.ts";

const SETTINGS_DB = path.join(PROJECT.database, "settings.db");

const log = logger.child({ category: "ytdlp" });
const say = (level: "info" | "warn", line: LogText) => log[level](line);

// 설정 DB의 채널과 버전 고정을 설정 객체에 올린다. 읽지 못했으면 false
async function loadTarget(): Promise<boolean> {
  try {
    const tunables = await import("../src/store/tunables.ts");
    tunables.loadReadOnly(SETTINGS_DB, { strict: true });
    return true;
  } catch (error) {
    say("warn", L.ytdlp.settingsUnread({ error: messageOf(error) }));
    return false;
  }
}

// 설정대로(또는 바꾼 고정으로) 맞춘다. 결과 줄을 남기고 맞췄는지 돌려준다
async function converge(skipSignature: boolean): Promise<boolean> {
  const { version, outcome: first } = await ytdlpBinary.prepare({ force: true, skipSignature });
  const outcome: YtdlpOutcome | null = first ?? (await ytdlpBinary.check({ force: true, skipSignature }));
  if (!outcome) {
    say("info", L.ytdlp.installedKept({ version: version ?? null }));
    return true;
  }
  const { level, line } = describe(outcome);
  say(level, line);
  if ((outcome.kind === "installed" || outcome.kind === "reused") && outcome.from) say("info", L.ytdlp.botUsesNextRun());
  return outcome.kind === "installed" || outcome.kind === "reused" || outcome.kind === "current";
}

/** 바꿀 것. pin, channel이 undefined면 그 값을 그대로 둔다 */
type Change = { pin: string | null | undefined; channel: YtdlpChannelName | undefined };

// --pin, --unpin, --channel: 봇이 꺼져 있을 때만 한다. 설정 DB를 쓰기로 열고, 바꾼 설정으로 받은 뒤 저장한다
async function changeSettings(change: Change, skipSignature: boolean): Promise<boolean> {
  const held = await acquireInstanceLock(PROJECT.database, "scripts/update-ytdlp.ts");
  if (!held.ok) throw logTextError(L.ytdlp.settingsLockHeld({ holder: holderText(held), bot: heldByBot(held) }));
  const { settingsDb } = await import("../src/store/settings-db.ts");
  const tunables = await import("../src/store/tunables.ts");
  try {
    settingsDb.open(SETTINGS_DB);
    tunables.load();
    const was = { pin: config.ytdlp.version, channel: config.ytdlp.channel };
    const pin = change.pin === undefined ? was.pin : change.pin;
    const channel = change.channel ?? was.channel;
    if (change.pin === undefined && was.pin && channel !== was.channel) throw logTextError(L.ytdlp.channelChangeWhilePinned({ pin: was.pin }));
    Object.assign(config.ytdlp, { version: pin, channel });
    if (!(await converge(skipSignature))) {
      say("warn", L.ytdlp.settingsKept({ pin: was.pin ?? null, channel: was.channel }));
      return false;
    }
    // 채널은 고정과 함께 저장한다(고정이 잠그는 값이라 카드 저장이 둘을 같이 받는다)
    tunables.saveCard({ YTDLP_VERSION: pin, ...(channel !== was.channel ? { YTDLP_CHANNEL: channel } : {}) });
    if (pin !== was.pin) say("warn", L.ytdlp.pinChanged({ from: was.pin ?? null, to: pin ?? null }));
    if (channel !== was.channel) say("warn", L.ytdlp.channelChanged({ from: was.channel, to: channel }));
    return true;
  } finally {
    settingsDb.close();
    await held.release();
  }
}

try {
  const args = parseUpdateArgs(process.argv);
  if ("error" in args) throw new Error(asText(args.error));
  if (args.skipSignature) say("warn", L.ytdlp.signatureSkipped());
  if (args.pin !== undefined || args.channel !== undefined) {
    if (!(await changeSettings({ pin: args.pin, channel: args.channel }, args.skipSignature))) process.exitCode = 1;
  } else {
    const loaded = await loadTarget();
    if (!loaded) throw logTextError(L.ytdlp.settingsUnreadNoDownload());
    if (!(await converge(args.skipSignature))) process.exitCode = 1;
  }
} catch (error) {
  say("warn", L.ytdlp.alignFailed({ error: messageOf(error) }));
  process.exitCode = 1;
}
