// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 업데이트 탭의 "외부 프로그램 이전 버전" 카드: 외부 프로그램마다 삭제할 수 있는 이전 버전과 크기. /api/admin/vendor/old-versions.
// 지금 쓰는 버전은 다루지 않는다(yt-dlp 카드, 봇 정보 탭에 있다). 봇과 화면이 같이 읽으므로 Node를 import하지 않는다

/** 이전 버전을 남기는 외부 프로그램 */
const OLD_TOOLS = ["ytdlp", "ffmpeg", "bgutil"] as const;
type OldTool = (typeof OLD_TOOLS)[number];
/**
 * 남기는 사유. in-use: 봇이 쓰는 중(다시 시작하면 삭제할 수 있다), starting: 봇이 아직 쓸 ffmpeg를 정하지 않았다, broken: 기록을 읽지 못했다,
 * only-build: 지금 설치본이 없어 이전 설치본이 하나뿐인 빌드다, busy: 다른 프로세스(터미널의 설치 명령 등)가 폴더를 쓰는 중, failed: 삭제하지 못했다
 */
type OldToolKept = "in-use" | "starting" | "broken" | "only-build" | "busy" | "failed";
/** 한 도구. versions: 삭제할(삭제한) 이전 버전(yt-dlp 태그, ffmpeg 릴리스, bgutil 태그), bytes: 크기 합, kept: 남기는 것의 사유(같은 사유는 한 번) */
type OldToolView = { tool: OldTool; versions: string[]; bytes: number; kept: OldToolKept[] };
/** 삭제한 결과. deferred: 돌고 있는 yt-dlp가 쓰는 폴더라 다음 정리 때 삭제한다 */
type OldToolDone = OldToolView & { deferred: boolean };

export { OLD_TOOLS };
export type { OldTool, OldToolKept, OldToolView, OldToolDone };
