// 내 데이터 받기(내보내기). 입구(디스코드 /privacy, 대시보드)가 같은 묶음을 만든다: data.json(정본), personal-plays.csv, README.txt.
// 대시보드 로그인 기기 기록은 대시보드 입구가 복호화해 넘길 때만 넣는다(디스코드로 보낸 파일은 디스코드 CDN에 올라가기 때문)

import * as userSettings from "../store/user-settings.ts";
import { personalForExport, type ExportPlay } from "../store/listening-personal.ts";
import { savedRecapsRaw } from "../store/listening-recaps.ts";
import { requestedTracks } from "../store/player-sessions.ts";
import { writeZip, type ZipEntry } from "../infra/zip.ts";

/** README.txt 의 글. 입구가 보는 사람의 언어로 만든다. generatedAt: 만든 시각(ISO), dashboard: 기기 기록을 넣었나 */
type ExportReadme = (generatedAt: string, dashboard: boolean) => string;
/** 대시보드 로그인 기기 하나(대시보드 입구가 푼 것) */
type ExportDevice = { signedInAt: number | null; seenAt: number | null; browser: string | null; ip: string | null };

const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());

// CSV 셀 하나. 쉼표, 따옴표, 줄바꿈이 있으면 따옴표로 감싼다(RFC 4180)
const cell = (value: unknown) => {
  const text = value === null || value === undefined ? "" : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

const CSV_COLUMNS: ReadonlyArray<keyof ExportPlay> = ["playId", "guildId", "startedAt", "endedAt", "playedMs", "heardMs", "togetherMs", "endReason", "addedVia", "itemKey", "requestKey", "title", "uploader", "platform"];

function csvOf(plays: ExportPlay[]): string {
  const lines = [CSV_COLUMNS.join(",")];
  for (const play of plays) lines.push(CSV_COLUMNS.map((key) => cell(key === "startedAt" || key === "endedAt" ? iso(play[key] as number | null) : play[key])).join(","));
  // 스프레드시트 프로그램이 UTF-8로 열 수 있게 BOM을 붙인다
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

/**
 * 그 사람의 데이터를 묶을 항목. readme: README 의 글(입구가 만든다), devices: 대시보드 로그인 기기(대시보드 입구만, 없으면 넣지 않는다), now: 만든 시각.
 * 봇이 가진 것을 그대로 담는다(설정과 상관없이 남아 있는 개인 기록까지)
 */
function exportAccount(userId: string, { readme, devices = null, now = Date.now() }: { readme: ExportReadme; devices?: ExportDevice[] | null; now?: number }): ZipEntry[] {
  const plays = personalForExport(userId);
  const listening = userSettings.listeningOf(userId);
  const data = {
    format: 1,
    generatedAt: iso(now),
    userId,
    account: {
      language: userSettings.languageOf(userId),
      timeZone: userSettings.timeZoneSetOf(userId),
      retentionMonths: userSettings.retentionOf(userId),
      listening: listening && { on: listening.on, deletedAt: iso(listening.deletedAt), agreedAt: iso(userSettings.agreedAtOf(userId)) },
    },
    personalPlays: plays.map((play) => ({ ...play, startedAt: iso(play.startedAt), endedAt: iso(play.endedAt) })),
    savedRecaps: savedRecapsRaw("user", userId).map((one) => ({ ...one, createdAt: iso(one.createdAt) })),
    queue: requestedTracks(userId),
    ...(devices ? { sessions: devices.map((one) => ({ ...one, signedInAt: iso(one.signedInAt), seenAt: iso(one.seenAt) })) } : {}),
  };
  return [
    { name: "data.json", data: Buffer.from(`${JSON.stringify(data, null, 2)}\n`, "utf8") },
    { name: "personal-plays.csv", data: Buffer.from(csvOf(plays), "utf8") },
    { name: "README.txt", data: Buffer.from(readme(iso(now) ?? "", devices !== null), "utf8") },
  ];
}

/** 묶음을 ZIP 바이트로(디스코드 첨부). 인자는 exportAccount와 같다 */
async function exportZip(...args: Parameters<typeof exportAccount>): Promise<Buffer> {
  const chunks: Buffer[] = [];
  await writeZip(exportAccount(...args), async (chunk) => {
    chunks.push(chunk);
  });
  return Buffer.concat(chunks);
}

export { exportAccount, exportZip };
export type { ExportDevice, ExportReadme };
