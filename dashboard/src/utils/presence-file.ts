// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 상태 문구 설정 전체(변경 주기, 기본 문구, 일정)를 파일로 주고받는 형식. 켜고 끄는 스위치는 담지 않는다.
// 파일은 { musicbotStatus: 형식 번호, interval, messages, special }. 불러온 뒤에는 편집기, 저장 검사(schema/status)가 평소처럼 본다

import type { MessageData, SpecialData } from "./presence-rows.ts";
import { isTable, parseJson } from "./json.ts";

const FORMAT = 1;

type StatusFile = { interval: number | null; messages: MessageData[]; special: Record<string, SpecialData> };

/** 받을 파일 이름과 내용 */
function statusFile({ interval, messages, special }: StatusFile): { name: string; body: string } {
  return { name: "status.json", body: `${JSON.stringify({ musicbotStatus: FORMAT, interval, messages, special }, null, 2)}\n` };
}

const textOf = (v: unknown) => (typeof v === "string" ? v : "");

// 문자열이 아닌 문구는 빈 문구로 둔다(편집기가 문제로 보여 준다)
const messagesOf = (list: unknown): MessageData[] => (Array.isArray(list) ? list.map((one): MessageData => (isTable(one) ? { text: textOf(one.text), type: textOf(one.type) as "" } : textOf(one))) : []);

/** 상태 문구 파일이면 그 내용, 아니면 null(JSON이 아님, 다른 파일, 모르는 형식 번호) */
function parseStatusFile(text: string): StatusFile | null {
  const file = parseJson(text);
  if (!isTable(file) || file.musicbotStatus !== FORMAT || !Array.isArray(file.messages)) return null;
  const special = isTable(file.special) ? file.special : {};
  return {
    interval: typeof file.interval === "number" ? file.interval : null,
    messages: messagesOf(file.messages),
    special: Object.fromEntries(Object.entries(special).flatMap(([name, one]) => (isTable(one) ? [[name, { date: textOf(one.date), lunar: textOf(one.lunar), time: textOf(one.time), messages: messagesOf(one.messages) }]] : []))),
  };
}

export { statusFile, parseStatusFile };
