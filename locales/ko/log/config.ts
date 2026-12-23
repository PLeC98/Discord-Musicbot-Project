// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 로그 문구: 설정(config 분류)

import { josa } from "../../../src/infra/josa.ts";

const config = {
  /** 적은 LOG_LANGUAGE를 쓸 수 없어 다른 언어로 찍는다. malformed: 언어 태그 형식이 아님(아니면 그 언어의 로그 문구가 없음) */
  logLanguageIgnored: ({ value, malformed, language }: { value: string; malformed: boolean; language: string }) => `LOG_LANGUAGE 무시(${value}): ${malformed ? "언어 태그 형식이 아님" : "그 언어의 로그 문구가 없음"}. 로그 언어: ${language}`,
  tunableInvalid: ({ problem }: { problem: string }) => `운영 설정값 ${problem}. 해당 값은 기본값으로 적용. 운영자 패널에서 수정하세요`,
  tunablesApplyFailed: ({ error }: { error: string }) => `운영 설정값을 저장했지만 적용하지 못한 곳이 있음: ${error}`,
  aiModelInfoLoadFailed: ({ error }: { error: string }) => `AI 모델 정보 불러오기 실패(PocketRisu 레지스트리): ${error}. 기존 정보를 씀`,
  aiPricesLoadFailed: ({ error }: { error: string }) => `AI 가격표 불러오기 실패(models.dev): ${error}. 기존 가격표로 비용 계산`,
  aiModelInfoReadFailed: ({ file, error }: { file: string; error: string }) => `AI 모델 정보 읽기 실패(${file}): ${error}`,
  aiPricesReadFailed: ({ file, error }: { file: string; error: string }) => `AI 가격표 읽기 실패(${file}): ${error}`,
  aiAssistSettings: ({ lines }: { lines: string }) => `AI 보조 설정: ${lines}`,
  /** AI 모델 정보가 우리가 정하는 필드(모델, 프롬프트)를 바꾸려 했다. items: 앞의 몇 개, more: 더 있다 */
  aiModelInfoTouchingOurs: ({ count, items, more }: { count: number; items: string; more: boolean }) => `AI 모델 정보가 모델, 프롬프트 필드를 바꾸려 해 그 값은 쓰지 않음(${count}곳): ${items}${more ? " 등" : ""}`,
  /** AI 모델 정보에서 형식이 맞지 않는 프로필을 뺐다. items: 앞의 몇 개, more: 더 있다 */
  aiModelInfoProfilesSkipped: ({ count, items, more }: { count: number; items: string; more: boolean }) => `AI 모델 정보에서 형식이 맞지 않는 프로필 ${count}개를 빼고 저장: ${items}${more ? " 등" : ""}`,
  /** 설정 문서가 바뀐 것을 반영하다 예외가 났다(저장은 됐다). names: 바뀐 문서 이름(쉼표로 이음) */
  docListenerFailed: ({ names, error }: { names: string; error: string }) => `바뀐 설정(${names}) 반영 실패: ${error}`,
  /** 자동재생 장르 설정이 잘못됐다. kept: 이전 정상 설정으로 동작한다(아니면 장르가 없다) */
  genresInvalid: ({ error, kept }: { error: string; kept: boolean }) => `${error}\n   ${kept ? "고칠 때까지 이전 정상 설정으로 동작" : "고칠 때까지 자동재생 장르가 없음. 운영자 패널의 자동재생 탭에서 고치세요"}`,
  /** 활동 문구 설정이 잘못됐다. kept: 이전 정상 설정으로 동작한다(아니면 활동 문구를 걸지 않는다) */
  statusInvalid: ({ error, kept }: { error: string; kept: boolean }) => `${error}\n   ${kept ? "고칠 때까지 이전 정상 설정으로 동작" : "고칠 때까지 활동 문구를 걸지 않음. 운영자 패널의 상태 문구 탭에서 고치세요"}`,
  /** AI 모델 정보 레지스트리(PocketRisu)가 HTTP 오류로 답했다. at: 받은 주소 */
  registryHttpFailed: ({ status, at }: { status: number; at: string }) => `레지스트리 ${status}: ${at}`,
  registryNoHash: () => `레지스트리 인덱스에 해시가 없음`,
  /** version: 받은 카탈로그 형식, supported: 읽을 수 있는 형식 */
  registryFormatUnsupported: ({ version, supported }: { version: string; supported: number }) => `지원하지 않는 레지스트리 카탈로그 형식: ${version}(${supported}만 지원)`,
  registryHashMismatch: () => `레지스트리 인덱스와 카탈로그의 해시가 다름(원격에서 갱신 중, 다음에 다시 불러옴)`,
  /** 모델 필드가 통째로 빈 레지스트리. registries: 이름(쉼표로 이음) */
  registryFieldsLost: ({ registries }: { registries: string }) => `${registries}의 모델 필드가 통째로 비어 있음. 원격 형식이 바뀐 것으로 보여 쓰지 않음`,
  pricesHttpFailed: ({ status, source }: { status: number; source: string }) => `가격표 ${status}: ${source}`,
  pricesNoneRead: () => `가격표에서 우리 프로바이더의 가격을 하나도 읽지 못함(저쪽 형식이 바뀐 것으로 보여 쓰지 않음)`,
  genreEmpty: ({ name }: { name: string }) => `자동재생 장르 ${name}에 소스와 키워드가 하나도 없음. 운영자 패널의 자동재생 탭에서 확인하세요`,
  /** ownerId: 형식이 틀린 값(쉼표로 여럿), all: 적힌 값이 모두 틀렸다 */
  ownerIdInvalid: ({ ownerId, all }: { ownerId: string; all: boolean }) => `OWNER_ID 값이 디스코드 사용자 ID 형식(17 ~ 20자리 숫자)이 아님(${ownerId}). ${all ? "대시보드 운영자 패널과 /system에 아무도 들어갈 수 없음" : "그 값은 아무와도 맞지 않음"}`,
  envValueInvalid: ({ key, value, reason }: { key: string; value: string; reason: string }) => `.env의 ${key} 값이 잘못됨(${value}): ${reason}. 고친 뒤 다시 실행하세요`,
  tabSettings: () => `일반`,
  tabAppearance: () => `디스플레이`,
  tabPlayback: () => `재생`,
  tabUpdate: () => `업데이트`,
  tabAge: () => `연령 제한(일반 탭에서 연령 제한 콘텐츠를 켜면 생긴다)`,
  tabAi: () => `AI 보조`,
  tabDev: () => `개발자 옵션`,
  /** 봇을 켜지 않는 명령이 토큰 없이 실행됐다 */
  tokenMissing: () => `디스코드 봇 토큰이 없음. 봇을 한 번 실행해 첫 설정을 마치거나 userdata/.env에 DISCORD_TOKEN을 입력하세요`,
  /** 토큰이나 시크릿이 없는데 터미널이 없어(pm2, systemd, 도커) 첫 설정을 할 수 없다 */
  setupNeedsTerminal: ({ why }: { why: "token" | "rejected" | "secret" }) => `${{ token: "디스코드 봇 토큰이 없음", rejected: "디스코드가 저장된 봇 토큰을 거절함", secret: "대시보드 로그인에 쓰는 클라이언트 시크릿이 없음" }[why]}. 터미널에서 pnpm run setup:bot을 실행해 설정한 뒤 봇을 다시 실행하세요`,
  tokenPresetRejected: () => `디스코드가 봇 토큰을 거절함. .env 또는 환경 변수의 DISCORD_TOKEN을 새 토큰으로 바꾸세요`,
  /** 토큰과 시크릿이 서로 다른 곳(환경 변수와 연결 파일)에서 왔고 앱이 다르다 */
  connectionAppMismatch: ({ app, stored }: { app: string; stored: string }) => `봇 토큰은 애플리케이션 ${app}의 것인데 저장된 클라이언트 시크릿은 애플리케이션 ${stored}의 것. .env 또는 환경 변수의 DISCORD_TOKEN을 확인하거나 CLIENT_SECRET도 같은 곳에 입력하세요`,
  setupSaved: ({ app, address }: { app: string; address: string }) => `설정 저장됨. 애플리케이션 ID: ${app}, 대시보드 주소: ${address}`,
  userInstallOff: () => `디스코드 앱의 사용자 설치를 끔(봇은 서버에서만 동작함)`,
  /** error: 디스코드가 거절한 까닭. null이면 요청을 받고도 끄지 않았다 */
  userInstallKept: ({ error }: { error: string | null }) => `디스코드 앱의 사용자 설치를 끄지 못함${error === null ? "" : `: ${error}`}. 개발자 포털의 설치 메뉴에서 끌 수 있음`,
  setupCommandNoTerminal: () => `pnpm run setup:bot은 키보드로 입력할 수 있는 터미널에서 실행해야 함. 도커에서는 같은 볼륨으로 docker run -it --rm을 사용하세요`,
  setupFailed: ({ error }: { error: string }) => `설정을 끝내지 못함: ${error}`,
  setupChoicesFailed: ({ error }: { error: string }) => `첫 설정에서 고른 기본 설정을 저장하지 못함: ${error}. 운영자 패널에서 다시 설정하세요`,
  tunnelDownloadFailed: ({ file, error }: { file: string; error: string }) => `${file} 다운로드 실패: ${error}`,
  tunnelFileTooBig: ({ bytes }: { bytes: number }) => `파일이 너무 큼(상한 ${bytes / 1024 / 1024}MB)`,
  tunnelSumMismatch: ({ file }: { file: string }) => `${file}의 SHA-256이 서명된 목록과 다름`,
  /** status: Windows의 판정(NotSigned, HashMismatch 등), signer: 서명자(서명이 없으면 null) */
  tunnelSignatureWrong: ({ status, signer }: { status: string; signer: string | null }) => `cloudflared의 코드 서명이 유효하지 않거나 Cloudflare의 것이 아님(${status}, 서명자: ${signer ?? "없음"})`,
  /** last: cloudflared가 마지막으로 남긴 오류 한 줄(없으면 null) */
  tunnelExited: ({ code, last }: { code: string; last: string | null }) => `cloudflared 종료됨(${code})${last ? `: ${last}` : ""}`,
  tunnelTimeout: ({ seconds, last }: { seconds: number; last: string | null }) => `${seconds}초 안에 터널이 열리지 않음${last ? `: ${last}` : ""}`,
  /** 터널은 열렸지만 주소의 이름이 DNS에 생기지 않는다 */
  tunnelNotNamed: ({ minutes }: { minutes: number }) => `Cloudflare가 ${minutes}분 안에 주소를 등록하지 않음`,
  secretKeyMade: () => `비밀 키 생성됨: userdata/secret.key. 이 파일이 없으면 저장된 토큰과 API 키를 복호화할 수 없으므로, 봇을 옮길 때 userdata 폴더 전체를 옮기세요`,
  /** 키가 없는데 그 키로 암호화한 것이 남아 있다. names: 남은 파일(쉼표로 이음) */
  secretKeyMissing: ({ names }: { names: string }) => `비밀 키(userdata/secret.key 또는 .env의 SECRETS_KEY)가 없는데 이 키로 암호화한 데이터가 남아 있음(${names}). 사용하던 키를 되돌려 놓으세요. 되돌릴 수 없으면 pnpm run setup:bot으로 새 키를 만들 수 있음`,
  secretsKeyInvalid: () => `SECRETS_KEY가 base64로 인코딩한 32바이트가 아님. 사용하던 키로 고치세요. 처음 설정하는 것이면 SECRETS_KEY를 지우면 봇이 키를 만듦`,
  secretKeyFileInvalid: () => `userdata/secret.key의 내용이 base64로 인코딩한 32바이트가 아님. 백업해 둔 파일로 되돌려 놓으세요. 되돌릴 수 없으면 pnpm run setup:bot으로 새 키를 만들 수 있음`,
  secretKeyUnreadable: () => `userdata/secret.key를 읽지 못함. 봇을 실행하는 계정에 읽기 권한이 있는지 확인하세요`,
  /** 토큰과 대시보드 주소를 담은 파일을 사용하지 못한다. no-key: 비밀 키가 없거나 형식이 잘못됨, other-key: 다른 비밀 키로 암호화함, broken: 읽지 못하거나 손상됨 */
  connectionLocked: ({ state }: { state: "no-key" | "other-key" | "broken" }) =>
    ({
      "no-key": `userdata/connection.dat를 복호화할 비밀 키가 없음. 이 파일을 만들 때 쓰던 userdata/secret.key(또는 .env의 SECRETS_KEY)를 되돌려 놓으세요. 되돌릴 수 없으면 pnpm run setup:bot으로 다시 설정하세요`,
      "other-key": `userdata/connection.dat가 지금과 다른 비밀 키로 암호화되어 있음. 이 파일을 만들 때 쓰던 userdata/secret.key(또는 .env의 SECRETS_KEY)를 되돌려 놓으세요. 되돌릴 수 없으면 pnpm run setup:bot으로 다시 설정하세요`,
      broken: `userdata/connection.dat를 읽지 못함(손상되었거나 변경됨). 백업해 둔 파일로 되돌려 놓거나 pnpm run setup:bot으로 다시 설정하세요`,
    })[state],
  genreSourcesDropped: ({ genres, missing }: { genres: string; missing: string }) => `자동재생 장르 ${genres}: ${missing} 키가 없어 그 소스를 빼고 나머지 소스만 사용`,
  genreSourcesNone: ({ genres, missing }: { genres: string; missing: string }) => `자동재생 장르 ${genres}: ${missing} 키가 없어 쓸 소스가 없음. 키를 입력하기 전까지 이 장르는 선택할 수 없음`,
  nodeUnsupported: ({ version, range }: { version: string; range: string }) => `지원 범위 밖의 Node(지금 ${version}, 지원 ${range}). 알려진 보안 취약점이 고쳐진 버전으로 업데이트 필요`,
  /** .env에 적은, 운영자 패널에서 입력하는 운영 설정값 이름. names: 이름(쉼표로 이음), last: 마지막 이름(조사를 고른다), tab: 입력할 탭 */
  envNamesMoved: ({ names, last, tab }: { names: string; last: string; tab: string }) => `.env의 ${names}${josa(last, "은")} 이제 쓰지 않음. 운영자 패널의 ${tab} 탭에서 입력하고 .env에서 삭제하세요`,
  /** .env에 적은, 봇이 읽지 않는 이름. last: 마지막 이름(조사를 고른다) */
  envNamesUnknown: ({ names, last }: { names: string; last: string }) => `.env의 ${names}${josa(last, "은")} 봇이 읽지 않는 이름. 오타이거나 예전 설정이면 .env에서 삭제하세요(쓰는 이름은 .env.example 참고)`,
  /** 우리가 정하는 필드를 바꾸려는 AI 모델 정보의 위치(기본값 또는 모델의 필드) */
  modelDefaultTouched: ({ id, key }: { id: string; key: string }) => `${id} 기본값 ${key}`,
  modelFieldTouched: ({ id, key }: { id: string; key: string }) => `${id} 필드 ${key}`,
  /** 자동재생 장르 설정을 읽지 못했다. problems: 문제(줄마다 들여쓴 글, 줄바꿈으로 이음) */
  genresReadFailed: ({ problems }: { problems: string }) => `자동재생 장르 설정 읽기 실패:\n${problems}`,
  /** 활동 문구 설정을 읽지 못했다. problems: 문제(줄마다 들여쓴 글, 줄바꿈으로 이음) */
  statusReadFailed: ({ problems }: { problems: string }) => `활동 문구 설정 읽기 실패:\n${problems}`,
  secretsUnavailable: () => `비밀 키가 없어 비밀값을 다룰 수 없음`,
  secretValueInvalid: ({ name }: { name: string }) => `비밀값 ${name}: 비어 있으면 안 되고 1MB 이하여야 함`,
  secretDecryptFailed: ({ name }: { name: string }) => `비밀값 ${name} 복호화 실패(저장된 행이 변경되었거나 손상됨). 대시보드에서 다시 입력하세요`,
  serviceKeyDecryptFailed: ({ service }: { service: string }) => `${service} 키 복호화 실패(비밀 키가 변경되었거나 저장된 값이 손상됨). 운영자 패널의 API 키 탭에서 다시 입력하세요`,
  serviceKeyFieldsInvalid: ({ service }: { service: string }) => `${service} 키의 필드가 맞지 않음`,
  settingsDocParseFailed: ({ name, error }: { name: string; error: string }) => `설정 문서 ${name}의 JSON 파싱 실패(없는 것으로 처리): ${error}`,
  settingsDocConflict: ({ name, readRevision, currentRevision }: { name: string; readRevision: number; currentRevision: number }) => `${name} 문서가 그사이 바뀜(읽은 번호 ${readRevision}, 지금 ${currentRevision})`,
  settingsDbReadFailed: ({ file, doc, error }: { file: string; doc: string; error: number | string }) => `설정 DB 읽기 실패: ${file}, 문서=${doc} | ${error}`,
  settingsDbQueryFailed: ({ file, doc, error }: { file: string; doc: string; error: number | string }) => `설정 DB 읽기 전용 조회 실패(기본값 사용): ${file}, 문서=${doc} | ${error}`,
  toolCardKeysUnknown: ({ names }: { names: string }) => `도구 카드의 값이 아님: ${names}`,
  toolCardConflict: ({ names }: { names: string }) => `그사이 바뀐 값: ${names}`,
  modelsDownloading: ({ force }: { force: boolean }) => `다운로드 중${force ? " (강제)" : ""}`,
  modelsRefreshed: ({ count }: { count: number }) => `모델 정보를 갱신했습니다. 모델 ${count}개`,
  modelsUnchanged: ({ count, fetchedAt }: { count: number; fetchedAt: string | null }) => `바뀐 것이 없습니다. 모델 ${count}개 (${fetchedAt ?? "없음"})`,
  modelsRefreshFailed: () => `실패:`,
  /** 저장을 거절한 문제들. lines: 문제마다 로그 언어로 변환한 줄을 줄바꿈으로 이은 것 */
  problemLines: ({ lines }: { lines: string }) => `${lines}`,
};

export { config };
