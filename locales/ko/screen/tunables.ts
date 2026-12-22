// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 운영자 패널: 일반, 재생, 연령 제한, 디스플레이 탭(과 AI 보조 탭의 리퀘스트 로그)의 운영 설정값(필드 목록은 src/rules/tunables.ts)

/** 그룹마다 제목, 아이콘, 설명 */
const groups = {
  operators: { title: "봇 운영자", icon: "admin_panel_settings", desc: "" },
  language: { title: "언어", icon: "translate", desc: "" },
  links: { title: "링크 및 초대", icon: "link", desc: "" },
  logs: { title: "로그 설정", icon: "article", desc: "" },
  queue: { title: "대기열 및 나가기", icon: "queue_music", desc: "" },
  look: { title: "디스코드", icon: "forum", desc: "" },
  ytdlp: { title: "yt-dlp", icon: "download", desc: "" },
  bgutil: { title: "bgutil", icon: "key", desc: "" },
  youtube: { title: "유튜브", icon: "smart_display", desc: "" },
  ageyoutube: { title: "유튜브", icon: "smart_display", desc: "" },
  sponsorblock: { title: "SponsorBlock", icon: "sponsorblock", desc: "비음악 구간을 건너뛰어요. 구간 데이터: sponsor.ajay.app (CC BY-NC-SA 4.0)" },
  cache: { title: "오디오 캐시", icon: "hard_drive", desc: "" },
  stream: { title: "재생 스트림", icon: "graphic_eq", desc: "" },
  geoip: { title: "로그인 기기 접속 지역", icon: "public", desc: "" },
  dashboard: { title: "대시보드 요청 제한 및 실시간 연결", icon: "dashboard", desc: "" },
  ailog: { title: "기록 설정", icon: "settings", desc: "" },
} as const;

/**
 * 필드마다 라벨, 설명(툴팁).
 * label: 항목 이름(알림, 안내에도 쓴다), short: 박스 안에서 보일 짧은 이름(박스 제목이 나머지를 말한다)
 */
const fields: Record<string, { label: string; help: string; short?: string }> = {
  QUEUE_MAX_TRACKS: { label: "대기열 곡 수 상한", help: "재생 중인 곡은 빼고 세요. 0이면 끔, 켜면 25 이상.\n곡이 수천 개면 셔플처럼 대기열 전체를 다시 쓰는 조작 동안 봇 전체가 잠깐 멈출 수 있어요. 1,000곡 안쪽을 권해요." },
  LEAVE_DELAY_QUEUE_EMPTY_SECONDS: { label: "대기열이 비면 나가기까지(초)", help: "대기열을 모두 재생한 뒤 음성 채널을 나가기까지 기다리는 시간. 0이면 바로 나가요. 상주 모드가 켜져 있으면 이 설정은 적용되지 않아요." },
  LEAVE_DELAY_ALONE_SECONDS: { label: "혼자 남으면 나가기까지(초)", help: "음성 채널에 봇만 남았을 때 나가기까지 기다리는 시간. 상주 모드가 켜져 있으면 이 설정은 적용되지 않아요." },
  EMBED_COLOR: { label: "임베드 색", help: "왼쪽 동그라미를 눌러 선택하거나 #RRGGBB 형식으로 입력해요. 대시보드의 기본 색으로도 써요." },
  WEBSITE: { label: "봇 웹사이트 주소", help: "/invite에 버튼으로 보여요. 비우면 버튼이 표시되지 않아요. http나 https 주소를 넣어 주세요." },
  SOURCE_REPO_URL: { label: "소스 코드 저장소 주소", help: "코드를 고쳐서 운영한다면 고친 코드를 공개한 저장소 주소를 넣어 주세요(AGPL v3). /license, 새 서버 안내 메시지, 로그인 화면에 보여요.\n대시보드의 설명서 버튼은 GitHub나 GitLab 주소일 때만 보여요." },
  INVITE_COMMAND_ENABLED: { label: "/invite 명령어 사용", help: "봇 초대 링크와 웹사이트를 보여 주는 명령어예요. 끄면 디스코드 명령어 목록에서 빠져요." },
  WELCOME_MESSAGE_ENABLED: { label: "새 서버 안내 메시지", help: "봇이 서버에 처음 들어가면 기본 사용법을 채널에 한 번 올려요." },
  VOICE_PLAYING_PREFIX: { label: "음성 상태: 재생 중 접두어", help: "음성 채널 상태에 곡 이름 앞에 붙여요. 띄어 쓰려면 끝에 공백까지 입력해요. 예: 📻 " },
  VOICE_PAUSED_PREFIX: { label: "음성 상태: 일시정지 접두어", help: "일시정지 중일 때 곡 이름 앞에 붙여요. 띄어 쓰려면 끝에 공백까지 입력해요. 예: ⏸ " },
  VOICE_IDLE_STATUS: { label: "음성 상태: 대기 중 문구", help: "재생할 곡이 없을 때 음성 채널 상태에 표시해요." },
  YTDLP_CHANNEL: { label: "yt-dlp 채널", help: "" },
  YTDLP_UPDATE: { label: "yt-dlp 자동 업데이트", help: "" },
  OPERATOR_SCOPE: { label: "봇 운영자 범위", help: "" },
  YTDLP_VERSION: { label: "yt-dlp 버전 고정", help: "" },
  BGUTIL_VERSION: { label: "bgutil 버전 고정", help: "" },
  BGUTIL_COMMIT: { label: "bgutil 고정 커밋", help: "" },
  YTDLP_PLAYER_CLIENTS: { label: "유튜브 클라이언트 순서", help: "쉼표로 구분해 입력해요. 앞에서부터 시도하고 실패하면 뒤로 넘어가요. 비우면 yt-dlp 기본값.\n예: visionos,tv_samsung" },
  YTDLP_CLIENT_WINDOW: { label: "최근 몇 번을 보고 판단할지", help: "클라이언트가 막혔는지 볼 때 최근 몇 번의 결과를 볼지." },
  YTDLP_CLIENT_FAILS: { label: "그중 몇 번 실패하면 건너뛸지", help: "위 횟수 가운데 이만큼 실패하면 그 클라이언트를 한동안 건너뛰어요." },
  YTDLP_CLIENT_RETRY_MINUTES: { label: "건너뛴 클라이언트를 다시 테스트하기까지(분)", help: "0이면 봇을 다시 시작하거나 클라이언트 설정을 저장할 때까지 건너뛰어요." },
  YTDLP_LOOKUP_SLOTS: { label: "동시에 곡을 찾는 yt-dlp 수", help: "곡 찾기, 검색, 재생 주소처럼 사용자가 기다리는 작업. 하나가 메모리를 수백 MB 써요(리눅스 노트북에서 약 400MB).\n0이면 메모리 2GB마다 하나(2~8)." },
  YTDLP_BACKGROUND_SLOTS: { label: "동시에 다운로드하거나 미리 받는 yt-dlp 수", help: "캐시 다운로드와 다음 곡 미리 받기. 0이면 메모리 4GB마다 하나(2~4)." },
  COOKIES_SOURCE: { label: "쿠키 출처", help: "쿠키 직접 입력이면 아래 유튜브 쿠키에 입력한 쿠키를, 브라우저면 그 브라우저에서 가져와요.\n브라우저 프로필 등을 지정하려면 기타를 선택하고 yt-dlp 형식으로 입력해요(chrome:Profile 1, firefox::컨테이너)." },
  BGUTIL_ENABLED: { label: "POToken 서버 사용", help: "설치돼 있을 때 켜면 봇과 함께 POToken 서버를 실행해요. tv_simply 클라이언트에 필요해요." },
  SPONSORBLOCK_ENABLED: { label: "SponsorBlock 사용", help: "끄면 조회와 캐시를 아예 하지 않아요. 상업적으로 쓰면 꺼 두길 권해요(데이터 라이선스가 비상업)." },
  SPONSORBLOCK_CATEGORIES: { label: "기본으로 건너뛸 구간(서버 설정이 없을 때)", help: "" },
  SPONSORBLOCK_API_BASE: { label: "API 주소", help: "미러나 직접 실행한 서버를 쓸 때만 바꿔요." },
  SPONSORBLOCK_HASH_PREFIX: { label: "해시 접두어 길이", help: "4~32. 짧을수록 어떤 영상을 조회하는지 덜 드러나고 응답은 커져요. 6 이상은 서버가 캐시하지 않아 서버에 부담이 커요." },
  SPONSORBLOCK_TIMEOUT_MS: { label: "조회 제한 시간(ms)", help: "넘으면 저장해 둔 구간을 쓰거나 건너뛰기 없이 재생해요." },
  SPONSORBLOCK_RECHECK_EMPTY_HOURS: { label: "구간 없는 영상 다시 확인(시간)", help: "지나면 저장한 결과로 재생하고 뒤에서 다시 받아요. 새 영상은 나중에 구간이 생기곤 해요." },
  SPONSORBLOCK_RECHECK_DAYS: { label: "구간 있는 영상 다시 확인(일)", help: "지나면 저장한 구간으로 재생하고 뒤에서 다시 받아요." },
  CACHE_MAX_SIZE_MB: { label: "최대 용량(MB)", help: "넘으면 오래됐거나 덜 들은 곡부터 지워요." },
  CACHE_MAX_FILES: { label: "최대 파일 수", help: "" },
  CACHE_MIN_FREE_DISK_MB: { label: "디스크 최소 여유(MB)", help: "드라이브 여유가 이보다 적으면 상한과 상관없이 지워요." },
  CACHE_EVICT_TARGET_PERCENT: { label: "정리 후 목표 비율(%)", help: "상한을 넘으면 상한의 이 비율까지 지워요(50~99). 여유를 두어 곧바로 다시 넘지 않게 해요." },
  CACHE_EVICT_INTERVAL_HOURS: { label: "정기 정리 간격(시간)", help: "" },
  CACHE_MAX_TRACK_MINUTES: { label: "캐시하지 않을 긴 곡(분)", help: "이보다 긴 곡은 다운로드하지 않고 스트리밍으로만 재생해요. 0이면 상한 없음. 6시간짜리 곡은 다운로드하는 동안 800MB 가까이 써요." },
  CACHE_RECHECK_YOUTUBE_DAYS: { label: "유튜브 원본 다시 확인(일)", short: "유튜브", help: "바뀌어도 캐시는 그대로 두고 캐시 DB에 알리기만 해요." },
  CACHE_RECHECK_SOUNDCLOUD_DAYS: { label: "사운드클라우드 원본 다시 확인(일)", short: "사운드클라우드", help: "음원 파일이 바뀌었으면 캐시를 지워 다음 재생 때 새로 받아요. 미리듣기만 남았으면 캐시를 그대로 둬요." },
  CACHE_RECHECK_DIRECT_DAYS: { label: "직접 링크 원본 다시 확인(일)", short: "직접 링크", help: "파일이 바뀌었으면 캐시를 지워 다음 재생 때 새로 받아요." },
  GEOIP_ENABLED: { label: "로그인한 기기에 접속 지역 표시", help: "설정의 로그인한 기기 목록에 IP로 찾은 대략적인 접속 지역을 보여 줘요. DB-IP City Lite를 받아 둬요(받을 때 약 60MB, 풀면 약 130MB). 끄면 받은 파일은 지우지 않고 쓰지 않아요." },
  GEOIP_AUTO_UPDATE: { label: "매달 자동 업데이트", help: "새 버전(매달 나와요)이 올라오면 받아요. 끄면 아래 업데이트 버튼으로만 받아요." },
  STREAM_CHUNK_KB: { label: "청크 크기(KB)", help: "유튜브 스트림을 나눠 받는 크기. 1024KB면 약 1분 분량. 권장 256~4096." },
  RATE_LIMIT_WINDOW_SEC: { label: "요청을 세는 구간(초)", help: "아래 값들을 세는 구간. 로그인 시도는 따로 세요." },
  RATE_LIMIT_API_MAX: { label: "구간당 일반 요청 수", help: "실시간 갱신 연결은 세지 않아요. 정상 사용에서 걸리면 늘리세요." },
  RATE_LIMIT_QUEUE_MAX: { label: "구간당 곡 추가 및 재생 테스트 요청 수", help: "둘 다 yt-dlp를 실행하므로 따로 제한해요." },
  RATE_LIMIT_PUBLIC_MAX: { label: "구간당 로그인 없이 받는 요청 수(IP마다)", help: "첫 화면, 파비콘, 로그인 배경 영상. 스크립트, 글꼴, 이모지 이미지 같은 화면 파일은 세지 않아요. 한 공유기 뒤의 여러 사람은 한 IP로 세요." },
  RATE_LIMIT_AUTH_WINDOW_SEC: { label: "로그인 시도를 세는 구간(초)", help: "" },
  RATE_LIMIT_AUTH_MAX: { label: "그 구간당 로그인 요청 수", help: "" },
  SSE_HEARTBEAT_SEC: { label: "실시간 연결 신호 간격(초)", help: "연결이 끊기지 않게 보내는 신호 간격(5~300)." },
  SSE_MAX_CONNECTIONS: { label: "사용자당 실시간 연결 수", help: "탭이나 창마다 하나. 플레이어 화면과 로그를 따로 세요." },
  SSE_COALESCE_MS: { label: "알림 합치기 간격(ms)", help: "같은 서버의 변경 알림을 이 시간 안에서 하나로 합쳐요." },
  AI_LOG_ENABLED: { label: "리퀘스트 로그 기록", help: "끄면 새 요청을 기록하지 않아요. 사용량 통계도 함께 멈춰요." },
  AI_LOG_MAX_MB: { label: "로그 저장 용량(MB)", help: "넘으면 오래된 로그부터 지워요. 사용량 통계는 지우지 않아요." },
  LOG_LEVEL: { label: "로그 레벨", help: "로그 파일과 대시보드에 남길 가장 낮은 레벨이에요." },
  LOG_CONSOLE_LEVEL: { label: "터미널 표시 로그 레벨", help: "봇을 띄운 터미널에 출력할 가장 낮은 레벨이에요. 로그 레벨보다 낮게 골라도 로그 레벨까지만 보여요." },
  LOG_FILE_ENABLED: { label: "로그를 파일로 저장", help: "꺼도 이미 저장된 파일은 보관 기간 동안 남고, 봇이 켜질 때의 처음 몇 줄은 저장돼요." },
  LOG_FILE_MAX_MB: { label: "파일을 나누는 크기(MB)", help: "날짜가 바뀔 때도 나눠요. 0이면 날짜로만 나눠요." },
  LOG_FILE_DAYS: { label: "로그 파일 보관 기간(일)", help: "0이면 기간으로는 지우지 않아요." },
  LOG_FILE_TOTAL_MB: { label: "로그 파일 용량 상한(MB)", help: "넘으면 오래된 파일부터 지워요. 0이면 제한 없음." },
  AUDIT_LOG_DAYS: { label: "감사 기록 보관 기간(일)", help: "운영자의 접속 및 조작 기록이에요. 최소 365일." },
  BOT_LANGUAGE: { label: "봇 기본 언어", help: "서버 언어를 정하지 않은 서버와, 디스코드 앱 언어가 지원 언어에 없는 사용자에게 보이는 언어예요." },
};

const title = "운영 설정값";
const defaultWith = (value: string) => (value ? `기본값 ${value}` : "기본값: 비움");
const restartTip = "시작할 때 한 번 정하는 값이라 봇을 다시 시작해야 적용돼요.";
const pending = "저장됨(다시 시작하면 적용)";
const restartBadge = "다시 시작해야 적용";
const pickColor = "색 선택";
/** 유튜브 카드 헤더의 설명서 버튼 */
const youtubeDoc = "상세 설명";
/** 쿠키 출처 선택 */
const cookies = { none: "사용 안 함", file: "쿠키 직접 입력", browsers: "브라우저", otherGroup: "기타 형식", other: "기타(직접 입력)", otherPlaceholder: "예: chrome:Profile 1" };
/** 터미널 표시 로그 레벨의 빈 값 */
const sameAsLogLevel = "로그 레벨과 같음";
/** 카드 안의 박스(rules/tunables의 box) */
const boxes = {
  recheck: { title: "원본 다시 확인(일)", help: "캐시로 튼 곡의 원본이 바뀌거나 사라졌는지 출처마다 이 간격으로 다시 확인해요. 0이면 확인하지 않아요." },
};

/** 일반 탭: 설정을 어디까지 보일지 */
const visibility = {
  title: "설정 표시",
  advanced: "고급 설정 보기",
  advancedDesc: "어떤 설정인지 모르면 만지지 않는 게 좋은, 좀 더 복잡한 설정들을 표시해요.",
  /** 꺼 두었을 때 기본값과 다르게 저장된 고급 항목 수 */
  changed: (n: number) => `기본값과 다른 고급 설정 ${n}개`,
  saveFailed: "고급 설정 보기를 바꾸지 못했어요.",
  loadFailed: "고급 설정 보기를 불러오지 못했어요.",
};
const on = "켬";
const off = "끔";
const savedDone = "운영 설정값을 저장했어요";
/** names: 다시 시작해야 적용되는 필드의 이름(쉼표로 이음) */
const savedRestart = (names: string) => `봇을 다시 시작해야 적용돼요: ${names}`;
const saveFailed = "운영 설정값을 저장하지 못했어요.";
/** 저장 거절의 아래 줄 하나. reason은 서버의 문장 그대로 */
const problemLine = (label: string, value: string, reason: string) => `${label} [${value}]: ${reason}`;
const loadFailed = "운영 설정값을 불러오지 못했어요.";

/** 봇 운영자 카드(설정 탭). 운영자는 디스코드 앱 소유자로 정한다 */
const operators = {
  desc: "운영자 패널과 /system을 쓸 수 있는 사람이에요. 디스코드 개발자 포털의 앱 소유자로 정해요.",
  /** 팀 앱일 때 카드 오른쪽 위, 개발자 포털의 팀 페이지로 가는 링크 */
  teamInfo: "팀 정보",
  current: "현재 운영자",
  fromOverride: ".env에서 OWNER_ID로 지정됨",
  scopeLabel: "팀 내 운영자 범위",
  scopes: { owner: "팀 소유자", admin: "팀 소유자, Admin", developer: "팀 소유자, Admin, Developer" },
  /** 고른 범위에 Admin이 포함될 때의 안내 */
  widenNote: "Admin은 팀원 초대가 가능하기에 운영자가 늘어날 수 있어요.",
  locks: {
    "not-app-owner": "디스코드 팀 소유자만 바꿀 수 있어요.",
    override: "OWNER_ID가 설정되어 있어 범위 설정은 무시돼요.",
    unknown: "디스코드 앱 정보를 아직 받지 못했어요.",
    personal: "",
  },
  stale: "디스코드 앱 정보를 오랫동안 받지 못해 팀 소유자만 운영자로 보고 있어요.",
  saved: "봇 운영자 범위를 바꿨어요",
  saveFailed: "봇 운영자 범위를 바꾸지 못했어요.",
  loadFailed: "봇 운영자를 불러오지 못했어요.",
};

export { operators, groups, fields, boxes, title, visibility, defaultWith, restartTip, pending, restartBadge, pickColor, youtubeDoc, cookies, sameAsLogLevel, on, off, savedDone, savedRestart, saveFailed, problemLine, loadFailed };
