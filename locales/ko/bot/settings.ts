// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 서버 설정 화면(/setting, /setchannel, /setplaylistlimit)의 문구. icon은 헤더 줄 아이콘의 키

import { icon } from "../../../src/ui/icons.ts";

const roleMentions = (roleIds: string[]) => roleIds.map((id) => `<@&${id}>`).join(" ");

/** 전용 채널을 풀었다 */
const channelRemoved = () => ({ icon: "channel" as const, title: "전용 채널 해제됨", description: "이제 명령어로만 곡을 재생할 수 있어요." });
/** 전용 채널을 정했다. channel은 채널 멘션, typed는 그 채널에 채팅으로 곡을 넣을 수 있는지(아니면 입력 목록을 보이지 않는다), play는 명령 멘션 */
const channelSet = (channel: string, typed: boolean, play: string) => ({
  icon: "done" as const,
  title: "전용 채널 설정됨",
  description: `${channel} 채널을 봇 전용 채널로 설정했어요.\n\n` + (typed ? `이 채널에 링크나 검색어를 적으면 바로 재생해요.\n` : `다만 이 봇은 채팅 내용을 읽을 수 없게 설정돼 있어서 ${play}로 곡을 넣어야 해요.\n`) + `대시보드의 공지도 이 채널로 발송돼요.`,
  inputs: `${icon("inputs")} 입력할 수 있는 것`,
  inputsValue: "• 지원하는 플랫폼 링크 (유튜브, 스포티파이, 사운드클라우드)\n• 재생 가능한 미디어 링크\n• 곡 이름이나 아티스트 이름 등의 검색어",
});

const onOff = (enabled: boolean) => (enabled ? "켬" : "끔");

/** 재생목록 한 번에 넣는 곡 수를 기본값으로 되돌렸다. count는 되돌린 값 */
const playlistLimitReset = (count: number) => ({ icon: "playlist_add" as const, title: "기본값으로 되돌렸어요", description: `재생목록을 넣으면 한 번에 **${count}곡**씩 들어가요.` });
/** 현재 값. isDefault는 서버가 정하지 않아 기본값인지 */
const playlistLimitNow = ({ count, isDefault, min, max }: { count: number; isDefault: boolean; min: number; max: number }) => ({
  icon: "playlist_add" as const,
  title: "재생목록에 한 번에 넣을 곡 수",
  description: `지금은 **${count}곡**이에요${isDefault ? " (기본값)" : ""}.\n\`/setplaylistlimit count:<곡 수>\`로 바꿀 수 있어요 (${min}~${max}곡).`,
});
const playlistLimitSet = (count: number) => ({ icon: "done" as const, title: "재생목록에 한 번에 넣을 곡 수를 바꿨어요", description: `이제 재생목록을 넣으면 한 번에 **${count}곡**씩 들어가요.\n남은 곡은 "더 넣기"로 이어 넣을 수 있어요.` });

/** /normalize 상태 보기: 현재 상태 */
const normalizeNow = (on: boolean) => ({ icon: "volume" as const, title: on ? "볼륨 정규화가 켜져 있어요" : "볼륨 정규화가 꺼져 있어요", description: "곡과 영상마다 제각각인 볼륨을 비슷하게 맞추는 기능이에요." });

/** /setting 한 화면: DJ 역할, SponsorBlock, 연령 제한 콘텐츠, 서버 청취 기록. 선택하면 바로 저장한다(청취 기록 끄기만 확인을 한 번 받는다) */
const panel = {
  icon: "modes" as const,
  title: "서버 설정",
  description: "고르거나 누르면 바로 저장돼요.",
  /** 부분마다 굵은 이름 줄 + 현재 값. roleIds는 지금 DJ 역할 */
  dj: (roleIds: string[]) => `${icon("dj_role")} **DJ 역할**\n${roleIds.length ? `현재 DJ 역할: ${roleMentions(roleIds)}\n재생 조작은 이 역할이 있는 사람과 서버 관리자만 할 수 있어요.` : "DJ 역할이 없어 **모두**가 재생을 조작할 수 있어요."}`,
  djPlaceholder: "DJ로 지정할 역할 선택",
  sponsor: (enabled: boolean) => `${icon("sponsorblock")} **SponsorBlock 자동 건너뛰기**\n현재 설정: **${onOff(enabled)}**`,
  sponsorToggle: (enabled: boolean) => (enabled ? "끄기" : "켜기"),
  sponsorPlaceholder: "건너뛸 구간 종류 선택",
  age: () => `${icon("age_restricted")} **연령 제한 콘텐츠**\n연령 제한이 걸린 곡을 어떤 음성 채널에서 재생 가능하게 할지 정해요.`,
  ageChannel: "연령 제한 채널에서만",
  ageAll: "모든 채널에서",
  listening: (on: boolean) => `${icon("stats")} **청취 기록**\n이 서버에서 재생한 곡과 청취 시간을 기록해 서버 통계에 써요. 누가 들었는지는 남기지 않아요.\n현재 설정: **${onOff(on)}**`,
  listeningToggle: (on: boolean) => (on ? "끄기" : "켜기"),
  listeningConfirm: "끄면 이 서버의 청취 기록을 모두 삭제해요. 되돌릴 수 없어요.",
  listeningOff: "끄고 삭제",
  listeningCancel: "취소",
  retentionPlaceholder: "기록 보관 기간",
  retentionConfirm: (months: number) => `보관 기간을 ${months}개월로 줄이면 다음 정리 때 이 서버에서 그보다 오래된 기록이 지워져요. 지우기 전에 연간 리캡을 저장해 둬요. 지운 기록은 되돌릴 수 없어요.`,
  retentionConfirmOk: "줄이기",
  /** 서버 기록 보관 기간 메뉴의 항목(개월, null이면 무기한) */
  retention: (months: number | null) => (months === null ? "기록 보관 기간: 무기한" : `기록 보관 기간: ${months}개월`),
  recapAnnounce: () => `${icon("recap_notice")} **리캡 공지**\n리캡이 준비되면 메시지를 전송해요. 재생 패널 하단의 알림도 이 주기를 따라요.`,
  /** 리캡 공지 주기 메뉴의 항목과 설명 */
  recapCadence: { month: "매달", quarter: "분기마다", year: "매년", off: "끄기" } as Record<string, string>,
  recapCadenceDesc: { month: "월간, 분기, 연간 리캡을 알려요", quarter: "분기, 연간 리캡을 알려요", year: "연간 리캡만 알려요", off: "알리지 않아요" } as Record<string, string>,
  close: "닫기",
  ageAllWarning: "-# 이 서버의 모든 음성 채널에서 연령 제한이 걸린 곡을 재생할 수 있어요. 봇은 청취자의 연령을 확인하지 않아요.",
};

export { panel, channelRemoved, channelSet, playlistLimitReset, playlistLimitNow, playlistLimitSet, normalizeNow };
