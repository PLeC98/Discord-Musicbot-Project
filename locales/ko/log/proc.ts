// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 로그 문구: 외부 프로세스(proc 분류)

const proc = {
  codePageMissing: () => `콘솔 코드 페이지 확인 실패: OEMCP 값 없음. 외부 프로세스의 오류 메시지가 깨질 수 있음`,
  codePageCheckFailed: ({ error }: { error: string }) => `콘솔 코드 페이지 확인 실패(외부 프로세스의 오류 메시지가 깨질 수 있음): ${error}`,
  leftoverKillFailed: ({ pid, error }: { pid: number; error: string }) => `pid ${pid} 종료 실패: ${error}`,
  leftoverDirReadFailed: ({ dir, error }: { dir: string; error: string }) => `기동 시 자식 프로세스 기록 폴더 읽기 실패(이전 실행의 잔류 프로세스 정리 건너뜀): ${dir} | ${error}`,
  leftoverRecordReadFailed: ({ file, error, code }: { file: string; error: string; code: string }) => `잔류 자식 프로세스 정리 중 기록 파일 읽기 실패(파일 삭제, 해당 자식 프로세스 확인 건너뜀): ${file} | ${error} (${code})`,
  leftoverRecordParseFailed: ({ name, reason }: { name: string; reason: string }) => `잔류 자식 프로세스 정리 중 기록 파일 파싱 실패(파일 삭제, 해당 자식 프로세스 확인 건너뜀): ${name} | 원인=${reason}`,
  leftoverOwnerAlive: ({ pid }: { pid: number }) => `기록을 남긴 봇 프로세스(pid ${pid})가 아직 실행 중이라 그 기록의 잔류 자식 프로세스 정리를 건너뜀. 봇이 중복 실행 중인지 확인하세요`,
  leftoverKilled: ({ count, pids }: { count: number; pids: string }) => `이전 실행의 잔류 자식 프로세스 ${count}개 종료: ${pids}`,
  childMemoryRead: () => `자식 프로세스 메모리 읽기`,
  registryFileWrite: () => `자식 프로세스 레지스트리 기록 파일 쓰기`,
  exitCleanupKilled: ({ count, children }: { count: number; children: string }) => `종료 처리를 거치지 않고 나가며 외부 프로세스 ${count}개 정리: ${children}`,
  childKillFailed: ({ names, why }: { names: string; why: string }) => `${names} 종료 실패: ${why}`,
  childStopFailed: ({ error }: { error: string }) => `자식 프로세스 종료 실패: ${error}`,
  snapshotProcReadFailed: ({ action, file, error, code }: { action: string; file: string; error: string; code: string }) => `프로세스 스냅샷 /proc 읽기 실패(${action}): ${file} | ${error} (${code})`,
  processListProcFailed: ({ error }: { error: string }) => `프로세스 목록 읽기 실패(/proc): ${error}`,
  processListFailed: ({ what, error }: { what: string; error: string }) => `프로세스 목록 읽기 실패(${what}): ${error}`,
  processListExit: ({ what, code, detail }: { what: string; code: string; detail: string }) => `프로세스 목록 읽기 실패(${what} 종료 코드 ${code})${detail}`,
  systemUploadRead: () => `시스템 업로드 읽기`,
  uploadHelperIdleExit: ({ exit, seconds, retrySeconds, stderr }: { exit: string; seconds: number; retrySeconds: number; stderr: string }) => `시스템 업로드 측정 PowerShell 헬퍼 유휴 중 종료(대기 중인 쿼리 없음): 종료=${exit} | 실행 시간=${seconds}초 | 재실행 대기=${retrySeconds}초 | stderr=${stderr}`,
  /** taskkill로 잔류 자식 프로세스를 끝내지 못했다. error: 실행 오류의 메시지(없으면 종료 코드 status와 stderr를 쓴다) */
  leftoverTaskkillFailed: ({ pid, error, status, stderr }: { pid: number; error: string | null; status: string; stderr: string }) => `pid ${pid} 종료 실패: ${error ?? `taskkill 종료 코드 ${status} · ${stderr}`}`,
  /** 프로세스 목록을 읽지 못해 잔류 자식 프로세스 기록을 두었다. kept: 둔 기록 수, removed: 7일 넘어 지운 기록 수 */
  leftoverUncheckedKept: ({ kept, removed }: { kept: number; removed: number }) => `잔류 자식 프로세스를 확인하지 못해 기록 ${kept}개를 두고 다음 기동에서 다시 확인${removed ? `(7일 넘은 기록 ${removed}개는 삭제)` : ""}`,
  /** Windows 우선순위 클래스의 이름(작업 관리자에 나오는 그대로) */
  priorityRealtime: () => `실시간`,
  priorityHigh: () => `높음`,
  priorityAboveNormal: () => `높은 우선순위`,
  priorityNormal: () => `보통`,
  priorityBelowNormal: () => `낮은 우선순위`,
  priorityLow: () => `낮음`,
  /** 봇의 프로세스 우선순위. now: 지금 우선순위의 이름 */
  priorityNow: ({ now }: { now: string }) => `프로세스 우선순위: ${now}`,
  /** 유닉스에서 권한이 없어 올리지 못했다(알리기만). target: 올리려던 우선순위, why: 원인(없으면 빈 글) */
  priorityNotRaised: ({ now, target, why }: { now: string; target: string; why: string }) => `프로세스 우선순위: ${now}(${target} 설정 불가${why ? `, ${why}` : ""})`,
  /** Windows에서 우선순위를 올리지 못했다. why: 원인(없으면 빈 글) */
  priorityRaiseFailed: ({ now, why }: { now: string; why: string }) => `프로세스 우선순위 설정 실패(현재 "${now}"${why ? `, ${why}` : ""}). 다른 프로그램이 CPU를 많이 쓰면 재생이 끊길 수 있음`,
  /** 낮은 우선순위로 띄워졌다(작업 스케줄러) */
  priorityStartedLow: () => `낮은 우선순위로 실행됨(I/O, 메모리 우선순위는 낮게 남음). 작업 스케줄러라면 작업 XML의 Priority를 4로 변경 필요`,
  toolRunFailed: ({ label, error }: { label: string; error: string }) => `${label} 실행 실패: ${error}`,
  toolTimedOut: ({ label, seconds }: { label: string; seconds: number }) => `${label}: 시간 상한(${seconds}초)을 넘겨 강제 종료함`,
  toolOutputTooBig: ({ label, megabytes }: { label: string; megabytes: number }) => `${label}: 출력이 상한(${megabytes}MB)을 넘어 강제 종료함`,
  toolExitFailed: ({ label, code, detail }: { label: string; code: number | string; detail: string }) => `${label} 실패(종료 코드 ${code})${detail}`,
  cpuAffinityFailed: ({ pid, reason }: { pid: number; reason: string }) => `CPU 선호도 설정 실패(pid ${pid}): ${reason}`,
  recordBadJson: () => `유효하지 않은 JSON`,
  recordNoOwnerPid: () => `owner.pid 필드 누락`,
  recordChildrenNotArray: () => `children 필드가 배열이 아님`,
  memoryExitCode: ({ code, detail }: { code: number; detail: string }) => `종료 코드 ${code}${detail}`,
  registryStepWrite: () => `임시 파일 쓰기`,
  registryStepRename: () => `이름 변경`,
  registrySaveFailed: ({ file, step, error, code }: { file: string; step: string; error: string; code: string }) => `${file} | 단계=${step} | ${error} (${code}) (비정상 종료 시 잔류 프로세스 정리 불가)`,
  childPriorityFailed: ({ label, error }: { label: string; error: string }) => `자식 프로세스 우선순위 설정 실패(${label}, 재생 중 소리가 잠깐 밀릴 수 있음): ${error}`,
  taskkillExit: ({ code, stderr }: { code: string; stderr: string }) => `taskkill 종료 코드 ${code} · ${stderr}`,
  snapshotSkipIdentity: () => `프로세스 식별 검증 생략`,
  snapshotSkipProcess: () => `해당 프로세스 확인 건너뜀`,
  uploadNoAnswer: ({ seconds }: { seconds: number }) => `${seconds}초 안에 응답이 없어 종료`,
  uploadNoInterface: () => `측정할 수 있는 네트워크 인터페이스가 없음`,
  /** 외부 명령이 실패했다. file: 명령, reason: 원인 */
  commandFailed: ({ file, reason }: { file: string; reason: string }) => `${file}: ${reason}`,
  /** 메모리 읽기 명령이 시간 상한을 넘겨 끊겼다 */
  memoryTimedOut: ({ seconds, signal }: { seconds: number; signal: string | null }) => `${seconds}초 초과로 강제 종료(${signal ?? "신호 모름"})`,
  /** 업로드 측정 PowerShell이 끝났다. signal: 끝낸 신호(없으면 null, 그때는 종료 코드 code), stderr: 마지막 오류 출력(없으면 빈 글) */
  uploadShellExited: ({ signal, code, stderr }: { signal: string | null; code: string; stderr: string }) => `PowerShell 종료(${signal ?? `종료 코드 ${code}`})${stderr ? ` · ${stderr}` : ""}`,
  /** 잔류 자식 프로세스의 라벨. 프로세스 그룹 */
  leftoverGroup: ({ label, pid }: { label: string; pid: number }) => `${label}#${pid}의 그룹`,
  /** 잔류 자식 프로세스의 라벨. 그 자식의 자식(image: 실행 파일 이름, child: 그 pid) */
  leftoverDescendant: ({ label, pid, image, child }: { label: string; pid: number; image: string; child: number }) => `${label}#${pid}의 ${image}#${child}`,
};

export { proc };
