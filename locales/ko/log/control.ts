// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 로그 문구: 재생 조작(control 분류)

const control = {
  seekRejectedLive: ({ track, reason }: { track: string; reason: string }) => `위치 이동 거부: ${track} | 라이브 | 원인=${reason}`,
  seeked: ({ track, fromSeconds, toSeconds, reason }: { track: string; fromSeconds: number; toSeconds: number; reason: string }) => `위치 이동: ${track} | ${fromSeconds}초 → ${toSeconds}초 | 원인=${reason}`,
  trackSkipped: ({ track, reason, queued }: { track: string; reason: string; queued: number }) => `스킵: ${track} | 원인=${reason} | 대기열 ${queued}곡`,
  previousTrackPlayed: ({ track, history, loop }: { track: string; history: number; loop: string }) => `이전곡: ${track} | 이전 기록 ${history}곡 | 반복=${loop}`,
  queueShuffled: ({ count }: { count: number }) => `대기열 섞음: ${count}곡`,
  loopReleasedForLive: ({ mode }: { mode: string }) => `반복 해제: 라이브가 들어와 반복(${mode}) 해제`,
  loopRejectedLive: ({ mode }: { mode: string }) => `반복 거부: 라이브가 있어 반복(${mode})을 켜지 않음`,
  loopChanged: ({ from, to }: { from: string; to: string }) => `반복: ${from} → ${to}`,
  autoplayChanged: ({ from, to }: { from: string; to: string }) => `자동재생: ${from} → ${to}`,
  autoplayPrefetchDropped: ({ count }: { count: number }) => `미리 선택해 둔 자동재생 곡 ${count}곡을 대기열에서 뺌`,
  queueCleared: ({ count }: { count: number }) => `대기열 비움: ${count}곡`,
  queueTrackRemoved: ({ position, title, remaining }: { position: number; title: string; remaining: number }) => `대기열 제거: ${position}번 "${title}" | 남은 ${remaining}곡`,
  queueTracksRemoved: ({ count, position, remaining }: { count: number; position: number; remaining: number }) => `대기열 제거: ${count}곡(${position}번부터) | 남은 ${remaining}곡`,
  queueMoved: ({ title, from, to }: { title: string; from: number; to: number }) => `대기열 이동: "${title}" ${from}번 → ${to}번`,
  autoplayPicked: ({ title, artist, genre, source, how }: { title: string; artist: string; genre: string; source: string; how: string }) => `자동재생 선택: "${title}" / ${artist} (장르 ${genre}, 소스 ${source} → ${how})`,
  autoplayFromPinned: ({ url }: { url: string }) => `직접 지정한 음원 ${url}`,
  /** 자동재생 곡의 소리가 온 곳. kind: 음원 주소의 종류(youtube, soundcloud, direct. 그 밖은 유튜브로 적는다), ledger: 링크 데이터를 다시 써 검색을 건너뛰었다 */
  autoplayAudioFrom: ({ kind, url, ledger }: { kind: string; url: string; ledger: boolean }) => `${kind === "soundcloud" ? "사운드클라우드" : kind === "direct" ? "음원 직접" : "유튜브"}${kind === "direct" ? "" : ` ${url}`}${ledger ? " (링크 데이터 재사용, 검색 생략)" : ""}`,
  noticeTemplateVarsMissing: ({ code, names }: { code: string; names: string }) => `안내 문구 템플릿 변수가 누락되어 기본 오류 메시지로 대체: ${code} (${names})`,
  panelRefreshAfterControlFailed: ({ error }: { error: string }) => `조작 뒤 패널 갱신 실패: ${error}`,
  dormantReopenFailed: ({ error }: { error: string }) => `휴면 스트림 다시 열기 실패: ${error}`,
  stopWorkFailed: ({ what, error }: { what: string; error: string }) => `${what} 실패: ${error}`,
  stoppedStaying: ({ track, cleared }: { track: string; cleared: number }) => `정지(상주 모드라 채널에 남음): ${track} | 대기열 ${cleared}곡 비움`,
  stopped: ({ track, cleared }: { track: string; cleared: number }) => `정지: ${track} | 대기열 ${cleared}곡 비움`,
  volumeChanged: ({ from, volume }: { from: number; volume: number }) => `볼륨: ${from}% → ${volume}%`,
  autoplayFirstPickFailed: ({ error }: { error: string }) => `자동재생 첫 곡 선택 실패: ${error}`,
  lingeringVoiceLeft: ({ how, guild }: { how: string; guild: string }) => `플레이어 없이 남은 음성 채널에서 나감(${how}): ${guild}`,
  normalizeChanged: ({ on, guild, tag }: { on: boolean; guild: string; tag: string }) => `볼륨 정규화 ${on ? "켬" : "끔"}: ${guild} | 실행 ${tag}`,
  normalizeSaveFailed: ({ name, id, error }: { name: string; id: string; error: string }) => `볼륨 정규화 설정 저장 실패: ${name} (${id}) | ${error}`,
  stopStayingLabel: () => `상주 모드 정지`,
  stopReason: () => `정지`,
  panelRefreshAfterVolume: () => `볼륨 뒤 패널 갱신`,
  serverVolumeSave: ({ guildId }: { guildId: string }) => `서버 볼륨 저장(서버 ${guildId})`,
  disposeLeaveSaved: () => `나가며 저장`,
  leaveLabel: () => `나가기`,
};

export { control };
