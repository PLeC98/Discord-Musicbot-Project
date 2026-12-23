// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 개인 데이터 받기(내보내기). 진입점(디스코드 /privacy, 대시보드)이 같은 묶음을 만든다: data.json(정본), personal-plays.csv, README.txt.
// 대시보드 로그인 기기 기록은 대시보드 진입점이 복호화해 넘길 때만 넣는다(디스코드로 보낸 파일은 디스코드 CDN에 올라가기 때문).
// 개인 기록 부분은 조회 워커가 문자열로 만든다. 받기 간격은 진입점마다 따로 센다(대시보드 파일에만 기기 기록이 들어 있어 디스코드에서 받았어도 대시보드는 막지 않는다)

import * as userSettings from "../store/user-settings.ts";
import { queryExportPlays } from "../store/listening-query.ts";
import { requestedTracks } from "../store/player-sessions.ts";
import { writeZip, type ZipEntry } from "../infra/zip.ts";

/** README.txt 의 글. 진입점이 보는 사람의 언어로 만든다. generatedAt: 만든 시각(ISO), dashboard: 기기 기록을 넣었나 */
type ExportReadme = (generatedAt: string, dashboard: boolean) => string;
/** 받는 진입점 */
type ExportVia = "discord" | "dashboard";
/** 대시보드 로그인 기기 하나(대시보드 진입점이 푼 것) */
type ExportDevice = { signedInAt: number | null; seenAt: number | null; browser: string | null; ip: string | null };

/** 받기 간격(밀리초). 진입점과 사용자마다 받기 시작한 뒤 이만큼 지나야 다시 받을 수 있다(받을 때마다 모든 기록을 읽고 묶는다) */
const EXPORT_EVERY_MS = 10 * 60_000;
// 진입점과 사용자마다 마지막으로 받기 시작한 때(키는 "진입점:사용자 id")
const lastExport = new Map<string, number>();
const keyOf = (via: ExportVia, userId: string) => `${via}:${userId}`;
// data.json에서 워커가 만든 personalPlays 문자열로 바꿔 넣을 자리. JSON에서는 \u0000으로 적혀 사용자 값과 겹치지 않는다
const PLAYS_SLOT = "\u0000plays\u0000";
const SLOT_TEXT = `"personalPlays": ${JSON.stringify(PLAYS_SLOT)}`;

const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());

/** 그 진입점에서 다시 받을 수 있을 때까지 남은 시간(밀리초, 0이면 지금 받을 수 있다) */
function exportWait(userId: string, via: ExportVia, now = Date.now()): number {
  for (const [key, at] of lastExport) if (at + EXPORT_EVERY_MS <= now) lastExport.delete(key);
  return Math.max(0, (lastExport.get(keyOf(via, userId)) ?? -Infinity) + EXPORT_EVERY_MS - now);
}

/** 해당 사용자의 받기 간격을 지운다. via 가 있으면 그 진입점만(봇 쪽 실패로 받지 못했을 때), 없으면 모두(계정을 지울 때) */
function forgetExport(userId: string, via?: ExportVia) {
  for (const one of via ? [via] : (["discord", "dashboard"] as const)) lastExport.delete(keyOf(one, userId));
}

/**
 * 해당 사용자의 데이터를 묶을 항목. via: 받는 진입점(이 진입점 기준으로 간격을 센다), readme: README 의 글(진입점이 만든다), devices: 대시보드 로그인 기기(대시보드 진입점만, 없으면 넣지 않는다), now: 만든 시각.
 * 봇이 가진 것을 그대로 담는다(설정과 상관없이 남아 있는 개인 기록까지). 호출하면 받기 간격을 센다(실패하면 되돌린다).
 * 워커가 바쁘거나 실패하면 STATS_BUSY, STATS_FAILED 예외
 */
async function exportAccount(userId: string, { via, readme, devices = null, now = Date.now() }: { via: ExportVia; readme: ExportReadme; devices?: ExportDevice[] | null; now?: number }): Promise<ZipEntry[]> {
  lastExport.set(keyOf(via, userId), now);
  try {
    const plays = await queryExportPlays(userId);
    const listening = userSettings.listeningOf(userId);
    const offer = userSettings.offerOf(userId);
    const data = {
      format: 1,
      generatedAt: iso(now),
      userId,
      account: {
        language: userSettings.languageOf(userId),
        timeZone: userSettings.timeZoneSetOf(userId),
        retentionMonths: userSettings.retentionOf(userId),
        listening: listening && { on: listening.on, deletedAt: iso(listening.deletedAt), agreedAt: iso(userSettings.agreedAtOf(userId)) },
        listeningOffer: offer && { at: iso(offer.at), declined: offer.declined },
        guildLayout: userSettings.guildLayoutOf(userId)?.items ?? null,
      },
      personalPlays: PLAYS_SLOT,
      queue: requestedTracks(userId),
      ...(devices ? { sessions: devices.map((one) => ({ ...one, signedInAt: iso(one.signedInAt), seenAt: iso(one.seenAt) })) } : {}),
    };
    const json = JSON.stringify(data, null, 2).replace(SLOT_TEXT, () => `"personalPlays": ${plays.json}`);
    return [
      { name: "data.json", data: Buffer.from(`${json}\n`, "utf8") },
      { name: "personal-plays.csv", data: Buffer.from(plays.csv, "utf8") },
      { name: "README.txt", data: Buffer.from(readme(iso(now) ?? "", devices !== null), "utf8") },
    ];
  } catch (error) {
    forgetExport(userId, via);
    throw error;
  }
}

/** 묶음을 ZIP 바이트로(디스코드 첨부). 인자는 exportAccount와 같다 */
async function exportZip(...args: Parameters<typeof exportAccount>): Promise<Buffer> {
  const chunks: Buffer[] = [];
  await writeZip(await exportAccount(...args), async (chunk) => {
    chunks.push(chunk);
  });
  return Buffer.concat(chunks);
}

export { exportAccount, exportZip, exportWait, forgetExport, EXPORT_EVERY_MS };
export type { ExportDevice, ExportReadme, ExportVia };
