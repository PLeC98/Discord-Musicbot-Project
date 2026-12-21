// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 서버 목록, 서버 아이콘

import { formatNumber } from "../../../dashboard/src/utils/locale.ts";
import { josa } from "../../../src/infra/josa.ts";
import type { FolderColor } from "../../../src/rules/guild-layout.ts";

/** 서버 아이콘의 상태 표 */
const playing = "재생 중";
const paused = "일시정지";
const waitingInVoice = "음성 채널에서 대기 중";

// 모든 서버 화면
const title = "모든 서버";
const count = (n: number) => `${n}곳`;
const empty = { title: "함께 있는 서버가 없어요", body: "봇을 서버에 초대하거나, 봇이 있는 서버에 참여하세요." };
const members = (n: number) => `멤버 ${formatNumber(n)}명`;
const listening = "듣는 중";
/** 디스코드에서 서버 목록을 받지 못해 이미 확인한 서버만 보일 때(다시 로그인하면 풀린다) */
const relogin = { body: "디스코드에서 서버 목록을 받지 못해 일부 서버가 안 보일 수 있어요. 다시 로그인하면 모두 보여요.", action: "다시 로그인" };
/** 디스코드가 잠시 응답하지 않을 때(요청 한도, 장애). 다시 로그인해도 풀리지 않는다 */
const unavailable = { body: "디스코드가 잠시 응답하지 않아 일부 서버가 안 보일 수 있어요. 잠시 뒤 자동으로 다시 시도해요." };
/** 원인을 알릴 수 있게 작은 글씨로: 디스코드가 반환한 HTTP 상태(응답이 없으면 null) */
const upstream = (status: number | null) => (status === null ? "디스코드 응답 없음" : `디스코드 응답: HTTP ${status}`);
/** 봇 서버의 서버 목록 요청이 실패했을 때(목록이 없을 때와 다르다) */
const loadFailed = { title: "서버 목록을 불러오지 못했어요", body: "잠시 뒤 다시 시도해 주세요.", retry: "다시 시도" };
/** 봇의 Server Members Intent가 꺼져 서버 화면을 쓸 수 없을 때. body는 사용자에게, owner는 운영자에게 body 대신 보이는 고칠 방법 */
const membersOff = {
  title: "서버 화면을 쓸 수 없어요",
  body: "봇 설정상 서버 화면이 비활성화돼 있어요. 재생이나 서버 설정은 디스코드 명령어로 할 수 있어요. 서버 화면이 필요하면 봇 운영자에게 요청해 주세요.",
  owner: "개발자 포털의 Bot → Privileged Gateway Intents에서 Server Members Intent를 켜고 봇을 다시 시작하면 서버 화면을 쓸 수 있어요.",
  action: "운영자 패널",
};
const waitingInVoiceLong = "음성 채널에서 대기 중이에요";
const resting = "봇이 쉬고 있어요";
/** 인사(시각에 따라) */
const greeting = (hour: number, name: string) => `${hour < 6 ? "늦은 밤이에요" : hour < 12 ? "좋은 아침이에요" : hour < 18 ? "좋은 오후예요" : "좋은 저녁이에요"}, ${name}님`;

/** 안내에서 폴더를 부르는 이름. "게임 폴더"처럼 이미 "폴더"로 끝나는 이름에는 "폴더"를 한 번 더 붙이지 않는다 */
const folderCalled = (name: string) => (name.endsWith("폴더") ? name : `${name} 폴더`);

/** 서버 배치(순서, 폴더): 사이드바와 모든 서버 화면의 메뉴, 폴더 설정 창, 화면 낭독기가 읽어 주는 결과 */
const layout = {
  saveFailed: "서버 배치를 저장하지 못했어요.",
  /** 이름을 정하지 않은 폴더는 앞 서버 이름 몇 개로 부른다 */
  unnamed: (names: string[]) => names.join(", "),
  /** 화면 낭독기가 읽는 안내에서 폴더를 서버와 구별해 부른다 */
  called: folderCalled,
  folderLabel: (name: string, count: number) => `${folderCalled(name)}, 서버 ${count}곳`,
  move: "옮기기",
  top: "맨 위로",
  up: "위로",
  down: "아래로",
  bottom: "맨 아래로",
  /** 폴더 안 서버의 끝으로 옮기기 */
  folderFirst: "폴더 맨 앞",
  folderLast: "폴더 맨 뒤",
  newFolder: "새 폴더 만들기",
  /** 옮기기 안의 하위 메뉴: 폴더에서 빼기, 다른 폴더로 옮기기 */
  folders: "폴더",
  takeOut: "폴더에서 빼기",
  editFolder: "폴더 설정",
  dissolve: "폴더 해제",
  /** 폴더 카드 아래 줄: 안의 서버 중 재생 중인 곳 수 */
  playingIn: (count: number) => `${count}곳에서 재생 중`,
  dialog: { title: "폴더 설정", name: "이름", color: "색", noColor: "기본 색", save: "저장" },
  colors: { red: "빨강", orange: "주황", amber: "노랑", lime: "연두", green: "초록", teal: "청록", cyan: "하늘", blue: "파랑", indigo: "남색", violet: "보라", pink: "분홍", brown: "갈색" } satisfies Record<FolderColor, string>,
  /** 옮긴 뒤 읽어 주는 결과. before, after 는 옮긴 자리의 앞, 뒤 항목 이름(끝이면 null), folder 는 들어간 폴더 이름(맨 바깥이면 null) */
  moved: (name: string, before: string | null, after: string | null, folder: string | null) => {
    const where = folder ? `${folderCalled(folder)} 안 ` : "";
    if (before && after) return `${name}${josa(name, "을")} ${where}${before}${josa(before, "과")} ${after} 사이로 옮겼어요.`;
    if (after) return folder ? `${name}${josa(name, "을")} ${folderCalled(folder)} 맨 앞으로 옮겼어요.` : `${name}${josa(name, "을")} 맨 위로 옮겼어요.`;
    if (before) return folder ? `${name}${josa(name, "을")} ${folderCalled(folder)} 맨 뒤로 옮겼어요.` : `${name}${josa(name, "을")} 맨 아래로 옮겼어요.`;
    return folder ? `${name}${josa(name, "을")} ${folderCalled(folder)}로 옮겼어요.` : `${name}${josa(name, "을")} 옮겼어요.`;
  },
  made: (names: string[]) => `${names.join(", ")}${josa(names.at(-1) ?? "", "으로")} 새 폴더를 만들었어요.`,
  dissolved: (name: string) => `${folderCalled(name)}를 해제했어요.`,
  edited: (name: string) => `${folderCalled(name)}의 이름과 색을 바꿨어요.`,
};

export { playing, paused, waitingInVoice, title, count, empty, members, listening, relogin, unavailable, upstream, loadFailed, membersOff, waitingInVoiceLong, resting, greeting, layout };
