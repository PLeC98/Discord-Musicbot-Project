// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 봇 정보(/api/bot) 읽기. 봇이 디스코드에 로그인하기 전(기동 직후, 다시 시작 중)이면 이름과 프로필 이미지가 비어 와, 이름이 올 때까지 다시 읽는다.
// 프로필 이미지가 없는 봇도 있어 준비 여부는 이름으로 본다

import axios, { type AxiosInstance } from "axios";
import type { BotInfo } from "../../../src/dashboard/contract/identity.ts";

/** 다시 읽는 간격(ms)과 횟수(합쳐 1분) */
const RETRY_MS = 2000;
const RETRIES = 30;

/**
 * 읽을 때마다 onInfo로 넘긴다. 첫 읽기가 실패하면 예외를 던진다.
 * 봇이 준비되기 전이면 백그라운드에서 다시 읽고, 그 읽기의 실패는 조용히 넘긴다. http는 테스트가 넘긴다
 */
async function followBotInfo(onInfo: (info: BotInfo) => void, { quietSession = false, left = RETRIES, http = axios }: { quietSession?: boolean; left?: number; http?: AxiosInstance } = {}): Promise<void> {
  const { data } = await http.get<BotInfo>("/api/bot", { quietSession });
  onInfo(data);
  if (data.name !== null || left <= 0) return;
  setTimeout(() => void followBotInfo(onInfo, { quietSession, left: left - 1, http }).catch(() => undefined), RETRY_MS);
}

export { followBotInfo };
