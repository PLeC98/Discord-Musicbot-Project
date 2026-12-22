// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 저장소 안의 경로. 실행 중에 쓰는 경로는 모두 여기서 나온다(파일마다 ".."를 세지 않아 파일을 옮겨도 깨지지 않는다).
// 이 파일이 src/infra에 있다는 것만 기댄다. 저장소 루트를 맞게 가리키는지는 구조 테스트가 본다

import path from "path";

const ROOT = path.join(import.meta.dirname, "..", "..");
/** 봇이 실행 중에 쓰는 파일과 사람이 넣는 파일을 모두 두는 폴더. 봇 코드와 섞지 않는다(이 폴더만 복사하면 봇을 옮길 수 있다). git은 추적하지 않는다 */
const USER_DATA = path.join(ROOT, "userdata");
/** 설치 스크립트가 다운로드해 두는 외부 도구 */
const VENDOR = path.join(USER_DATA, "vendor");

const PROJECT = {
  root: ROOT,
  userData: USER_DATA,
  /** 운영자 설정(.env) */
  env: path.join(USER_DATA, ".env"),
  /** 비밀 키(infra/secret-key). SECRETS_KEY를 환경 변수나 .env에 지정했으면 사용하지 않는다 */
  secretKey: path.join(USER_DATA, "secret.key"),
  /** 첫 설정에서 넣은 토큰, 시크릿, 대시보드 주소(infra/connection-file). 비밀 키로 잠겨 있다 */
  connection: path.join(USER_DATA, "connection.dat"),
  /** 옛 설정 파일(YAML, 쿠키)이 남아 있는지만 본다. 지금은 읽지 않는다 */
  config: path.join(ROOT, "config"),
  /** 저장소에 함께 담는 데이터, 고지 */
  data: path.join(ROOT, "data"),
  /** DB, 실행 기록 */
  database: path.join(USER_DATA, "database"),
  /** 대시보드가 쓰는 실행 상태(운영자 패널에서 올린 이미지 등). 사람이 건드리지 않는다 */
  dashboardData: path.join(USER_DATA, "database", "dashboard"),
  /** 대시보드를 직접 HTTPS로 열 인증서 파일(cert.pem, key.pem) */
  certs: path.join(USER_DATA, "certs"),
  /** 로그 파일과 운영자 감사 기록(audit/) */
  logs: path.join(USER_DATA, "logs"),
  /** 캐시 파일 */
  audioCache: path.join(USER_DATA, "audio_cache"),
  /** 받아 두는 외부 프로그램 전체 */
  vendor: VENDOR,
  /** yt-dlp 버전 폴더와 기록(sources/ytdlp-binary) */
  ytdlp: path.join(VENDOR, "yt-dlp"),
  /** ffmpeg 빌드 폴더와 기록(media/ffmpeg/state) */
  ffmpeg: path.join(VENDOR, "ffmpeg"),
  /** 예전 설치 위치(옛 ffmpeg 실행 파일, yt-dlp 폴더). 쓰지 않고, 초기화 카드의 외부 프로그램 이전 버전 삭제가 삭제한다(dashboard/old-tools) */
  legacyBin: path.join(VENDOR, "bin"),
  /** POToken 공급자 체크아웃 */
  bgutil: path.join(VENDOR, "bgutil"),
  /** 예전 POToken 공급자 체크아웃 자리. 쓰지 않는다(옮기지 않고 vendor/bgutil에 다시 받는다) */
  legacyBgutil: path.join(VENDOR, "bgutil-ytdlp-pot-provider"),
  /** 대시보드 화면 빌드 결과 */
  dashboardDist: path.join(ROOT, "dashboard", "dist"),
} as const;

export { PROJECT };
