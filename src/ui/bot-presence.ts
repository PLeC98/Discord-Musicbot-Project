// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

import { ActivityType } from "discord.js";
import lunarCalendar from "korean-lunar-calendar";
import * as statusConfig from "../config/status.ts";
import type { ActivityMessage, StatusConfig } from "../config/status.ts";
import { INTERVAL_DEFAULT, INTERVAL_MIN } from "../config/schema/status.ts";

// 라이브러리가 ESM 빌드(.mjs)에도 CJS로 읽히는 타입 파일(.d.ts)을 붙여 TS는 기본값을 모듈 전체로 본다.
// Node는 .mjs를 열고 그 기본값이 클래스다
const KoreanLunarCalendar = lunarCalendar as unknown as typeof lunarCalendar.default;

// Custom은 말머리("듣는 중" 같은 것) 없이 문구만 보여준다.
// discord.js가 알아서 state로 옮겨 주므로 여기서는 이름만 넘기면 된다(ClientPresence 참고).
const TYPE_MAP: Record<string, ActivityType> = {
  Playing: ActivityType.Playing,
  Listening: ActivityType.Listening,
  Watching: ActivityType.Watching,
  Competing: ActivityType.Competing,
  Custom: ActivityType.Custom,
};

type Range = { start: string; end: string };
/** 풀어 적은 문구 */
type Message = Exclude<ActivityMessage, string>;

// "12-24 ~ 12-26" → { start, end }. 손으로 적는 파일이라 공백은 있든 없든 받는다.
function parseRange(value: unknown): Range | null {
  if (typeof value !== "string") return null;
  const [start, end] = value.split("~").map((part) => part.trim());
  return start && end ? { start, end } : null;
}

// 문구는 그냥 한 줄로 적어도 되고, 활동 종류가 필요할 때만 text/type으로 풀어 적는다.
function toMessage(item: ActivityMessage): Message | null {
  if (typeof item === "string") return { text: item };
  return item && typeof item === "object" ? item : null;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** 오늘(MM-DD), 음력 오늘, 지금(HH:MM). 테스트는 지정한 날을 준다 */
type Calendar = { today(): string; todayLunar(): string; now(): string };
const CALENDAR: Calendar = {
  today() {
    const now = new Date();
    return `${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  },
  // 오늘 양력 → 음력으로 바꿔 비교한다
  todayLunar() {
    const now = new Date();
    const cal = new KoreanLunarCalendar();
    cal.setSolarDate(now.getFullYear(), now.getMonth() + 1, now.getDate());
    const lunar = cal.getLunarCalendar();
    return `${pad(lunar.month)}-${pad(lunar.day)}`;
  },
  now() {
    const now = new Date();
    return `${pad(now.getHours())}:${pad(now.getMinutes())}`;
  },
};

/** 활동을 설정하는 클라이언트다. 로그인 전에는 user가 없다. isReady는 게이트웨이 준비 여부다(종료를 시작하면 곧바로 false가 된다) */
type PresenceClient = { isReady(): boolean; user?: { setActivity(activity?: { name: string; type: ActivityType }): unknown } | null };
type Deps = { load?: () => StatusConfig; calendar?: Calendar };

class BotPresence {
  static TYPE_MAP = TYPE_MAP;
  static parseRange = parseRange;
  static toMessage = toMessage;
  static CALENDAR = CALENDAR;

  client: PresenceClient;
  // 호출할 때마다 읽는다(메모리의 설정 문서)
  load: () => StatusConfig;
  calendar: Calendar;
  rotationIndex = 0;
  intervalId: NodeJS.Timeout | null = null;
  // 지금 활동을 걸어 두었는가
  shown = false;

  constructor(client: PresenceClient, { load = statusConfig.status, calendar = CALENDAR }: Deps = {}) {
    this.client = client;
    this.load = load;
    this.calendar = calendar;
  }

  // 시작이 끝보다 크면 자정, 연말을 걸친 범위다 (22:00~06:00, 12-28~01-05)
  inRange(cur: string, range: Range | null) {
    if (!range) return true;
    return range.start <= range.end ? cur >= range.start && cur <= range.end : cur >= range.start || cur <= range.end;
  }

  // 위에서부터 먼저 맞는 항목 하나. 조건을 둘 이상 적었으면 전부 맞아야 한다.
  getCurrentEntry(config: StatusConfig) {
    for (const entry of Object.values(config.special ?? {})) {
      if (!entry || typeof entry !== "object") continue;
      if (!this.inRange(this.calendar.today(), parseRange(entry.date))) continue;
      if (!this.inRange(this.calendar.todayLunar(), parseRange(entry.lunar))) continue;
      if (!this.inRange(this.calendar.now(), parseRange(entry.time))) continue;

      const picked = this.pick(entry.messages);
      if (picked) return picked;
    }
    return this.pick(config.messages);
  }

  pick(messages: ActivityMessage[] | null | undefined) {
    const list = (Array.isArray(messages) ? messages : []).map(toMessage).filter((m): m is Message => Boolean(m?.text));
    if (!list.length) return null;
    return list[this.rotationIndex % list.length];
  }

  apply() {
    // 종료 중(client.destroy를 시작한 뒤)에 보내면 discord.js가 처리하지 않는 rejection을 낸다(샤드가 끊겼거나 없다)
    if (!this.client.isReady()) return;
    if (!this.client.user) return;
    const config = this.load();
    const entry = config.enabled === false ? null : this.getCurrentEntry(config);
    // 상태 문구를 껐거나 걸 문구가 없으면 걸어 둔 활동을 지운다
    if (!entry) {
      if (this.shown) this.client.user.setActivity();
      this.shown = false;
      return;
    }
    this.shown = true;
    const type = (entry.type ? TYPE_MAP[entry.type] : undefined) ?? ActivityType.Listening;
    this.client.user.setActivity({ name: entry.text, type });
  }

  start() {
    const config = this.load();
    const intervalSec = Math.max(Number(config.interval ?? INTERVAL_DEFAULT), INTERVAL_MIN);

    this.apply();

    this.intervalId = setInterval(() => {
      this.rotationIndex++;
      this.apply();
    }, intervalSec * 1000);
  }

  /** 설정이 바뀌었다. 활동을 곧바로 맞추고 새 주기로 다시 돈다. 시작하기 전이면 아무것도 안 한다 */
  restart() {
    if (!this.intervalId) return;
    this.stop();
    this.start();
  }

  stop() {
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }
  }
}

export { BotPresence };
