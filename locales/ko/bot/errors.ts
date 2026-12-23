// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 오류, 거절 안내. 코드(rules/problems)마다 문장 하나. 호출부는 코드와 값만 넘긴다.
// 안내는 무엇에 관한 것인지(topic), 심각한 정도(severity), 헤더 줄, 본문이다. 헤더 줄의 이모지와 색은 넣지 않는다(ui/frame)

import { formatBytes, formatMs } from "../../../src/ui/format.ts";
import { noticeOf, type ErrorTable, type LinkLook, type Topic } from "../../../src/ui/text/notice.ts";
import { josa } from "../../../src/infra/josa.ts";
import { VOLUME_MAX } from "../../../src/rules/limits.ts";
import { sources } from "../rules/sources.ts";

// 소스 종류 id(", "로 이음)를 이름으로 바꾼다(genre-unusable의 keys)
const sourceNames = (keys: string) =>
  keys
    .split(", ")
    .map((type) => (sources as Record<string, { label: string } | undefined>)[type]?.label ?? type)
    .join(", ");

// 봇 쪽 문제, 외부 실패로 못 했다
const error = (topic: Topic, title: string, body?: string) => noticeOf("error", topic, title, body);
// 사용자가 고칠 수 있거나 지금 상태라 못 했다
const warning = (topic: Topic, title: string, body?: string) => noticeOf("warning", topic, title, body);

/** 꾸밈 없는 형식(대시보드) */
const PLAIN: LinkLook = { channel: (id) => `#${id}`, developer: () => "봇 개발자", command: (name) => `\`/${name}\`` };

// 대시보드 화면은 보낼 수 없는 값(화면이 선택할 수 있는 것만 보낸다). 옛 화면이 바뀐 봇에 보냈을 수도 있다
const stalePage = (look: LinkLook) => `페이지를 새로고침한 뒤 다시 시도해 보고, 계속되면 ${look.developer()}에게 보고해 주세요.`;
// 화면도 봇도 보낼 일이 없는 값
const cannotHappen = (look: LinkLook) => `일반적으로는 발생할 수 없는 오류이니, ${look.developer()}에게 보고해 주세요.`;

const TEXT: ErrorTable = {
  // 요청한 사람이 갖추지 못함
  // 봇을 부를 때 부른 사람이 음성 채널에 없다
  "must-be-in-voice": () => warning("voice", "먼저 음성 채널에 접속해 주세요!", "그래야 제가 어느 채널에서 곡을 틀지 알 수 있어요."),
  // 봇이 음성 채널에 있는데 그 채널 밖에서 조작했다
  "must-be-in-same-voice": () => warning("voice", "봇과 같은 음성 채널에 있어야 해요!", "곡을 듣고 있는 사람들만 재생을 제어할 수 있어요."),
  // 봇을 부를 때 봇이 다른 음성 채널에 있다(디스코드 /join, 대시보드 부르기)
  "bot-in-other-voice": () => warning("voice", "음성 채널에 들어갈 수 없어요!", "이미 다른 채널에 접속해 있어요. 먼저 그 채널에서 내보내거나, 더 이상 그 채널에서 사용하지 않을 때까지 기다려 주세요."),
  "must-dj": () => warning("permission", "이 조작을 할 권한이 없어요.", "이 조작을 하려면 DJ 역할을 갖고 있어야 해요."),
  // 설정 화면은 서버 관리 권한이 있어야 만진다
  "must-server-manager": () => warning("permission", "이 조작을 할 권한이 없어요.", "이 조작에는 서버 관리 권한이 필요해요!"),
  "stay-stage": () => warning("voice", "스테이지 채널에는 자리를 잡을 수 없어요.", "상주 모드는 일반 음성 채널에서만 쓸 수 있어요."),
  // 봇 운영자만 쓰는 화면을 다른 사람이 열었다
  "must-owner": () => warning("permission", "이 조작을 할 권한이 없어요.", "이 조작은 봇 운영자 전용이에요."),
  // 검색 결과 버튼은 검색한 사람만 누른다
  "search-owner-only": () => warning("permission", "다른 사람의 패널이에요!", "검색한 사람만 선택할 수 있어요."),
  // 전용 채널이 있으면 /dashboard는 그 채널에서만 쓴다. channelId는 전용 채널
  "only-in-bot-channel": ({ channelId = "" }, look) => warning("permission", "전용 채널이 아니에요!", `이 명령어는 ${look.channel(channelId)} 채널에서만 사용할 수 있어요.`),
  // DM이나 그룹 DM에서 서버 명령을 실행했다
  "guild-only": () => warning("permission", "마음만 받을게요.", "아쉽게도 서버에서만 사용할 수 있는 명령어예요. 서버에서 사용해 주세요!"),
  // 봇이 들어가 있지 않은 서버에서 서버 명령을 실행했다(사용자 설치로 썼거나, 봇 없이 명령만 추가한 서버)
  "bot-not-in-server": () => warning("permission", "이 서버에는 봇이 없어요!", "이 명령어를 사용하려면 봇이 서버에 들어와 있어야 해요. 서버 관리자에게 봇을 초대해 달라고 해 주세요."),
  // 봇에게 디스코드 권한이 없음
  // 봇이 그 음성 채널에 들어가거나 말할 권한이 없다. 디스코드가 음성 채널 상태를 권한 없음으로 거절해도 permission-voice다
  "permission-voice": () => error("permission", "제게 권한이 없어요.", "봇이 그 음성 채널에 접속하거나 말할 권한이 없어요."),
  // 봇이 서버에서 타임아웃돼 음성 채널에 들어갈 수 없다
  "bot-timed-out": () => warning("permission", "제가 타임아웃 상태예요.", "타임아웃이 풀릴 때까지 음성 채널에 들어갈 수 없어요."),
  // 디스코드가 권한 없음으로 거절했다. 글(메시지, 고정, 웹훅)인지 그 밖인지는 거절된 요청의 주소로 나눈다(rules/error-kind)
  "permission-text": () => error("permission", "제게 권한이 없어요.", "봇이 그 텍스트 채널에 메시지를 올릴 권한이 없어요. 서버 관리자에게 봇의 권한을 확인해 달라고 해 주세요."),
  "permission-other": () => error("permission", "제게 권한이 없어요.", "봇이 그 행동을 하는 데에 필요한 권한이 없어요. 서버 관리자에게 봇의 권한 설정을 확인해 달라고 해 주세요."),
  // 지금 상태로는 못 함
  // 전용 채널에 채팅으로 곡을 넣었는데 봇이 메시지 내용을 읽지 못한다(개발자 포털의 Message Content Intent 꺼짐)
  "text-entry-off": (_, look) => warning("input", "채팅으로는 곡을 넣을 수 없어요!", `이 봇은 채팅 내용을 읽을 수 없게 설정돼 있어요. ${look.command("play")}로 곡을 넣어 주세요.`),
  // 봇을 부른 음성 채널의 제한 인원이 다 찼고 봇에게 멤버 이동 권한이 없다
  "voice-full": () => warning("voice", "음성 채널이 꽉 찼어요!", "인원 제한 때문에 들어갈 수 없어요. 제게 멤버 이동 권한이 있으면 인원 제한과 상관없이 들어갈 수 있어요."),
  // 지금 곡이 없다(플레이어가 없거나 곡이 비었다)
  "no-song": () => warning("state", "재생 중인 곡이 없어요!", "이 조작을 하려면 재생 중인 곡이 있어야 해요."),
  "queue-empty": () => warning("state", "대기열에 곡이 없어요!", "이 조작을 하려면 대기열에 곡이 있어야 해요."),
  "queue-full": ({ max }) => warning("state", "곡을 추가하지 못했어요!", `대기열이 가득 찼어요... (최대 ${max}곡)`),
  "no-previous": () => warning("state", "이전 곡이 없어요!", "이 곡이 처음으로 튼 곡이거나, 기록이 초기화되어 이전 곡을 재생할 수 없어요."),
  "no-highlight": () => warning("state", "하이라이트가 없어요!", "이 곡에는 SponsorBlock 하이라이트 지점이 없어요."),
  "too-few-to-shuffle": () => warning("state", "섞을 곡이 없어요!", "셔플하려면 대기열에 곡이 2곡 이상 있어야 해요."),
  "too-few-to-move": () => warning("state", "순서를 바꿀 곡이 없어요!", "순서를 바꾸려면 대기열에 곡이 2곡 이상 있어야 해요."),
  // 건너뛰기, 이전 곡, 곡으로 건너뛰기가 곡을 바꾸지 못했다(지금 곡이 없을 때 난다)
  "switch-failed": () => warning("state", "작업에 실패했어요!", "곡을 전환하지 못했어요. 잠시 후 재시도해 보고, 계속되면 봇 운영자에게 알려주세요."),
  // 곡을 추가하는 사이에 플레이어가 사라졌다(더 넣기 포함)
  "ended-while-adding": () => warning("state", "그 사이에 재생이 끝나버렸어요!", "플레이어가 만료됐어요. 링크를 다시 넣어서 재생해주세요."),
  "live-no-seek": () => warning("live", "라이브 방송은 이동을 할 수 없어요!", "라이브 방송은 실시간으로만 재생이 가능해요."),
  "live-no-loop": () => warning("live", "라이브 방송은 반복 모드를 지원하지 않아요!", "라이브 방송이 재생중이거나 대기열에 있을 때는 반복 모드를 설정할 수 없어요. 해당 곡을 빼고 시도해 주세요."),
  "pinned-live": () => warning("live", "지정된 음원이 라이브 방송이에요!", "라이브는 곡으로 지정할 수 없어요. 운영자에게 캐시 DB에서 바꿔 달라고 해 주세요."),
  "live-upcoming": () => warning("live", "아직 시작되지 않은 라이브예요!", "예정된 라이브는 아직 재생할 수 없어요. 라이브가 시작된 뒤에 다시 넣어 주세요."),
  "live-ended": () => warning("live", "이미 끝난 라이브 방송이에요!", "방송이 끝나서 라이브로는 틀 수 없어요. 다시보기로 들으려면 링크를 다시 넣어 주세요."),
  // 그 사이 사라짐
  // 지난 재생의 패널 버튼, 메뉴(정지 뒤 다시 틀었거나 봇이 다시 시작됐다)
  "stale-session": () => warning("stale", "만료된 버튼이에요!", '새 패널의 버튼을 눌러 주세요.\n새 패널이 없다면, "현재 재생 중" 패널을 새로 불러와서 사용해 주세요!'),
  // 곡으로 건너뛰기 메뉴에서 선택한 곡이 대기열에 없다(메뉴를 연 뒤 대기열이 바뀌었다)
  "jump-target-gone": () => warning("stale", "선택한 곡이 대기열에 없어요!", "메뉴를 연 뒤에 대기열이 바뀌었어요. 다시 선택해 주세요."),
  // 대시보드: 선택한 곡(대기열 ID)이 그 사이 대기열에서 빠졌다
  "entry-gone": () => warning("stale", "그 곡이 대기열에 없어요!", "그 사이 대기열이 바뀌었어요. 목록을 확인하고 다시 시도해 주세요."),
  // 대시보드: 조작한 사이 지금 곡이 바뀌었다(넘기기, 이동이 다음 곡에 가지 않게 거절한다)
  "track-changed": () => warning("stale", "곡이 바뀌었어요!", "그 사이 지금 곡이 바뀌었어요. 화면을 확인하고 다시 시도해 주세요."),
  "more-expired": () => warning("stale", "시간이 지나 닫힌 메뉴예요. 링크를 다시 넣어 주세요."),
  // 입력이 틀림
  // 시간 입력(/seek)을 읽지 못했다
  "bad-time": () => warning("input", "알 수 없는 시간 형식이에요!", "제가 읽을 수 없는 형식이에요. `1:30`, `3m20s`, `90`처럼 적어 주세요!"),
  "bad-volume": () => warning("input", "정해진 범위의 숫자로 입력해 주세요!", `볼륨은 0에서 ${VOLUME_MAX}까지의 숫자로 적어야 해요.`),
  "bad-position": ({ size }) => warning("input", "그 번호의 곡은 존재하지 않아요!", `대기열에는 ${size}곡만 있어요. 1~${size} 사이로 적어 주세요.`),
  "same-position": () => warning("input", "제자리로 옮길 수는 없어요!", "옮길 곡의 번호와 옮겨질 위치가 같아요. 번호를 다시 확인해주세요."),
  "beyond-end": ({ durationMs }) => warning("input", "곡이 그만큼 길지 않아요!", `곡 길이(${formatMs(durationMs, "--:--")})보다 뒤로 이동할 수는 없어요.`),
  "autoplay-unavailable": () => warning("state", "지금은 자동재생을 쓸 수 없어요!", "봇 운영자가 자동재생을 껐거나 틀 수 있는 장르가 없어요."),
  "genre-unusable": ({ genre = "", keys = "" }) => warning("state", "지금은 쓸 수 없는 장르예요!", `\`${genre}\` 장르가 쓰는 소스(${sourceNames(keys)})의 키가 아직 없어요. 봇 운영자에게 알려 주세요.`),
  "unknown-genre": ({ genre = "" }) => warning("stale", "알 수 없는 장르예요!", `그 사이 장르 목록이 변경되어 \`${genre}\`${josa(genre, "은")} 없어졌어요. 장르를 다시 선택해 주세요.`),
  // 재생목록 한 번에 넣는 곡 수가 범위 밖이다. queueCap은 범위의 끝이 대기열 상한이라 그렇다면 그 상한
  "playlist-limit-out-of-range": ({ min, max, queueCap }) => warning("input", "범위를 벗어난 수치예요!", `한 번에 넣을 곡 수는 ${queueCap ? `대기열 상한치인 ${queueCap}곡을 넘을 수 없고, ` : ""}${min}에서 ${max}곡 사이여야 해요.`),
  "more-bad-count": () => warning("input", "넣을 곡 수를 1 이상의 숫자로 적어 주세요."),
  "more-not-requester": () => warning("permission", "목록을 넣은 사람만 더 넣을 수 있어요."),
  "more-not-requester-close": () => warning("permission", "목록을 넣은 사람만 닫을 수 있어요."),
  // 대상이나 핸들러가 없음
  // 실행 목록에 없는 명령(꺼진 기능이 디스코드에 아직 남아 있다)
  "unknown-command": () => warning("stale", "사용할 수 없는 명령어예요!", "비활성화되었거나 변경된 명령어예요. 디스코드를 다시 시작해도 보이면 봇 운영자에게 알려 주세요."),
  // 버튼, 메뉴를 받을 핸들러가 없다. 봇을 업데이트하기 전에 올린 메시지의 것이 대개 이렇다(custom_id 형식이 바뀌었다). 꺼진 기능의 버튼, 메뉴도 이렇다
  "unknown-interaction": () => warning("stale", "만료되었거나 알 수 없는 버튼이에요.", "새 패널의 버튼을 눌러 주세요.\n새 패널이 없다면, 명령을 다시 실행하거나 패널을 새로 불러와서 사용해 주세요!"),
  "more-unknown-menu": () => warning("stale", "알 수 없는 메뉴예요."),
  // 곡 찾기가 찾은 것이 없다
  "no-song-result": () => warning("notFound", "곡을 찾지 못했어요.", "다른 검색어나 링크로 시도해 주세요."),
  "no-search-results": () => warning("notFound", "검색 결과가 없어요.", "다른 검색어로 시도해 주세요."),
  "search-age-gated": () => warning("blocked", "유튜브가 연령 인증을 요구하는 검색어예요.", "링크로 직접 넣어 주세요."),
  "sp-no-youtube-match": () => warning("notFound", "일치하는 음원을 찾지 못했어요!", "재생하려는 스포티파이 곡과 일치하는 곡을 유튜브에서 찾지 못했어요. 곡 이름으로 검색하거나 유튜브 링크를 넣어 보세요."),
  "more-nothing-found": () => warning("notFound", "더 넣을 곡을 찾지 못했어요!", "재생목록이 변경되었을 수 있어요. 해당 플랫폼에 접속하여 재생목록을 확인해주세요."),
  // 받을 수 없는 내용
  "unsupported-link": () => warning("link", "알 수 없는 링크예요!", "재생을 지원하지 않는 플랫폼이에요."),
  "shoutcast-v1": () => warning("link", "열 수 없는 인터넷 라디오예요!", "옛 방식(SHOUTcast v1)으로 보내는 방송이라 틀 수 없어요. 방송사가 주는 다른 스트림 주소로 넣어 주세요."),
  "yt-unplayable": () => warning("link", "지원하지 않는 유튜브 링크예요!", "영상이나 재생목록의 주소를 넣어주세요."),
  "sc-unsupported": () => warning("link", "지원하지 않는 사운드클라우드 링크예요!", "곡이나 플레이리스트의 링크를 넣어 주세요."),
  // 막힌 주소 같은 세부 내용은 운영자 로그에만 남긴다(내부망 탐지 도구가 되지 않게)
  "direct-unavailable": () => warning("link", "재생할 수 없는 링크예요!", "해당 링크가 오디오나 영상이 맞는지, 용량이 너무 크지는 않은지, 접속이 정상적으로 가능한지 확인해주세요."),
  "unavailable-contents": () => warning("blocked", "접근할 수 없거나 존재하지 않는 영상이에요!", "비공개이거나 삭제된 콘텐츠는 틀 수 없어요."),
  "unavailable-playlist": () => warning("blocked", "접근할 수 없거나 존재하지 않는 재생 목록이에요!", "비공개이거나 삭제된 재생 목록은 재생할 수 없어요."),
  // 운영자가 쿠키를 일부러 설정하지 않은 것일 수 있다. 사용자에게 설정 방법을 늘어놓지 않는다
  "yt-age-no-cookies": () => warning("blocked", "연령 제한 영상은 틀 수 없어요!", "제한되지 않은 곡을 틀어주세요."),
  "age-content-off": () => warning("blocked", "연령 제한 영상은 틀 수 없어요!", "제한되지 않은 곡을 틀어주세요."),
  "age-channel-only": () => warning("blocked", "연령 제한 채널에서만 틀 수 있어요!", "이 서버는 연령 제한 영상을 연령 제한이 걸린 음성 채널에서만 틀어요. 그런 채널은 디스코드에서 성인 인증을 마친 사람만 들어갈 수 있어요."),
  // 사운드클라우드 Go+, 음반사 곡은 30초 조각만 열린다. 조각을 곡처럼 틀지 않는다
  "sc-preview-only": () => warning("blocked", "미리듣기만 가능한 곡이라 틀 수 없어요.", "다른 곡을 재생하거나, 다른 플랫폼으로 시도해 주세요."),
  "geo-blocked": () => warning("blocked", "지역 제한 콘텐츠예요!", "이 링크의 콘텐츠는 제가 있는 곳에서 접근할 수 없어요. 다른 링크로 시도해 보세요."),
  // skipped는 받을 수 없어 뺀 곡 수
  "nothing-playable": ({ skipped }) => warning("blocked", `앞의 ${skipped}곡이 전부 재생할 수 없는 곡이에요.`, "삭제되거나 비공개인 영상, 미리듣기만 가능하거나 지역 제한이 걸린 곡들이에요."),
  "more-nothing-playable": ({ skipped }) => warning("blocked", "해당 구간에는 재생할 수 없는 곡뿐이에요.", `삭제되거나 비공개인 영상, 미리듣기만 가능하거나 지역 제한이 걸린 곡들이라 넣지 못했어요. (${skipped}곡)`),
  // 바깥 실패
  // 고치는 법(bgutil, 쿠키)은 운영자 로그에 남긴다(rules/operator-hints). 사용자는 설정을 만질 수 없다
  "yt-bot-check": () => error("failed", "유튜브가 요청을 차단했어요!", "잠시 후에 재시도해 보고, 계속 동일한 문제가 발생하면 봇 운영자에게 알려주세요."),
  "network-error": () => error("failed", "연결 오류가 발생했어요!", "해당 플랫폼에 연결하지 못했어요. 보통은 일시적인 오류이니 잠시 뒤에 다시 시도해 보세요. 오류가 계속되면 봇 운영자에게 알려주세요."),
  "stream-failed": () => error("failed", "오디오를 받아오지 못했어요!", "링크에 성공적으로 접속했지만 정상적으로 재생 가능한 음원을 가져오지 못했어요. 다시 시도하거나 다른 버전을 넣어 주세요."),
  "voice-failed": () => error("voice", "음성 채널에 들어가지 못했어요!", "채널 인원 제한이나 네트워크 문제일 수 있어요. 잠시 후 다시 시도해 보고, 계속되면 서버 관리자에게 알려 주세요."),
  // 플레이어 없이 음성 채널에만 남은 봇을 게이트웨이로도, REST로도 빼지 못했다(멤버 옮기기 권한이 없는 등)
  "leave-failed": () => error("voice", "음성 채널에서 나가지 못했어요!", "잠시 후 다시 시도해 보고, 계속되면 서버 관리자에게 봇을 음성 채널에서 내보내 달라고 해 주세요."),
  // 나가기를 기다리는 사이 누가 봇을 다시 불렀다. 새로 붙은 연결은 쫓아내지 않는다
  "leave-superseded": () => warning("stale", "그사이 누가 봇을 다시 불렀어요!", "그래서 나가지 않았어요. 나가게 하려면 다시 실행해 주세요."),
  // 운영자 설정, 잠시 못 함
  "rate-limited": () => error("failed", "요청이 너무 많아요...!", "해당 플랫폼이 제 요청을 차단했어요. 몇 분 뒤에 재시도하고, 계속되거나 자주 발생하면 봇 운영자에게 알려주세요."),
  // 운영자가 쿠키를 다시 넣으면 풀린다
  "yt-age-cookies-invalid": () => error("blocked", "일시적으로 연령 제한 영상을 틀 수 없어요!", "오류가 계속되면 봇 운영자에게 알려주세요."),
  // 설치된 ffmpeg가 라이브를 열 수 없다. 고치는 법은 운영자 로그에 남긴다
  "live-no-ffmpeg": () => error("live", "라이브 방송을 틀 수 없어요!", "의도된 동작이 아니니 봇 운영자에게 알려 주세요."),
  "still-starting": () => warning("waiting", "잠시만 기다려 주세요...!", "아직 재생을 준비하는 중이에요. 잠시 뒤에 다시 시도해 주세요."),
  // 재생 인코딩 워커가 잇달아 죽어 잠시 새 워커를 띄우지 않는다. 경위는 운영자 로그에 남긴다
  "encoder-unavailable": () => error("failed", "지금은 재생할 수 없어요!", "봇에서 오디오를 처리하는 부분에 문제가 생겼어요. 몇 분 뒤에 다시 시도해 보고, 계속되면 봇 운영자에게 알려 주세요."),
  // 봇 안쪽 실패
  "unknown-error": () => error("failed", "예상치 못한 오류예요!", "잠시 후 재시도해 보세요. 오류가 계속되면 봇 운영자에게 알려 주세요."),
  // 명령 핸들러가 예외를 던졌는데 종류를 구분할 수 없다
  "command-failed": () => error("failed", "예상치 못한 오류예요!", "명령어 처리 중 오류가 발생했어요. 오류가 반복되면 봇 운영자에게 알려주세요."),
  // 버튼, 메뉴의 처리가 예외를 던졌다(전용 채널 입력 포함)
  "processing-failed": () => error("failed", "예상치 못한 오류예요!", "처리 중에 오류가 발생했어요. 오류가 반복되면 봇 운영자에게 알려주세요."),
  "control-failed": () => error("failed", "작업이 실패했어요!", "잠시 뒤 재시도해 보고, 계속되면 봇 운영자에게 알려주세요."),
  "add-failed": () => error("failed", "오류가 발생했어요!", "곡을 넣는 중에 오류가 발생했어요."),
  // 원인을 모르고 곡을 못 틀었다
  "cannot-start": () => error("failed", "예상치 못한 오류예요!", "곡을 재생하지 못했어요. 오류가 반복되면 봇 운영자에게 알려주세요."),
  // 새로고침 버튼이 화면(/help, /system)을 다시 그리다 실패했다
  "refresh-failed": () => error("failed", "정보를 새로고침하지 못했어요.", "명령어를 다시 입력하여 새 패널로 조회해 주세요."),
  "channel-set-failed": () => error("failed", "채널 지정에 실패했어요.", "채널을 조회하지 못했거나 저장에 실패했어요. 권한 설정을 확인해보고, 잠시 후 시도해도 오류가 발생한다면 봇 운영자에게 알려주세요."),
  "age-confirm-required": () => warning("state", "먼저 나이를 확인해 주세요!", "청취 기록 기능은 만 14세 이상만 켤 수 있어요."),
  "account-erase-failed": () => error("failed", "계정을 삭제하지 못했어요.", "아무것도 삭제하지 않았어요. 잠시 뒤에 다시 시도해 주세요."),
  "user-id-invalid": () => warning("input", "디스코드 사용자 ID 형식이 아니에요!", "17~20자리 숫자로 된 사용자 ID를 입력해 주세요."),
  "user-erase-self": () => warning("state", "본인 계정은 여기서 삭제할 수 없어요.", "설정의 개인정보보호에서 계정을 삭제해 주세요."),
  "export-too-soon": ({ minutes }) => warning("waiting", "조금 뒤에 다시 받을 수 있어요!", `개인 데이터는 10분에 한 번만 받을 수 있어요. ${minutes}분 뒤에 다시 시도해 주세요.`),
  "settings-save-failed": () => error("failed", "설정을 저장하지 못했어요.", "데이터베이스나 저장소에 문제가 있어요. 봇 운영자에게 알려주세요."),
  "stats-busy": () => warning("state", "통계를 계산 중인 요청이 많아요!", "잠시 뒤에 다시 시도해 주세요."),
  "recap-audience-failed": () => error("failed", "리캡을 올리지 못했어요!", "이 채널을 볼 수 있는 멤버를 확인하지 못했어요. 잠시 뒤에 다시 시도해 보고, 계속되면 봇 운영자에게 알려 주세요."),
  "stats-failed": () => error("failed", "통계를 불러오지 못했어요!", "잠시 뒤에 다시 시도해 보고, 계속되면 봇 운영자에게 알려 주세요."),
  "personal-listening-off": () => warning("state", "내 청취 기록이 켜져 있지 않아요.", "비공개 세션은 기록이 켜져 있을 때 쓸 수 있어요."),
  "guild-listening-off": () => warning("state", "서버 청취 기록이 꺼져 있어요.", "청취 기록을 켠 뒤에 바꿀 수 있어요."),
  "incognito-time-invalid": () => warning("input", "시간을 읽지 못했어요.", "1분부터 24시간까지, 90분이나 1시간 30분처럼 적어 주세요."),
  "history-delete-failed": () => error("failed", "청취 기록을 삭제하지 못했어요!", "잠시 뒤에 다시 시도해 보고, 계속되면 봇 운영자에게 알려 주세요."),
  "dj-role-save-failed": () => error("failed", "저장하지 못했어요", "DJ 역할 저장 중에 오류가 발생했어요. 잠시 후 다시 시도해 주세요."),
  // /join이 저장한 세션을 복원하지 못했다. 다시 틀다 실패하고 남은 곡이 없다, 연달아 실패해 멈췄다, 복원하다가 오류
  "restore-nothing-left": (_, look) => error("failed", "이어 들을 곡을 틀지 못했어요", `저장된 곡을 다시 틀다 실패했고 남은 곡이 없어요. ${look.command("play")}로 곡을 넣어 주세요.`),
  "restore-parked": () => error("failed", "대기열을 불러왔지만 곡이 재생되지 않아 일시정지했어요", "재생 버튼을 누르면 다시 시도해요."),
  // 디스코드 /join과 대시보드 참가 버튼이 같이 쓴다
  "restore-failed": () => error("failed", "오류가 발생했어요!", "이전에 듣던 곡을 복구하던 중 오류가 발생했어요. 잠시 후에 다시 시도해 보세요. 여전히 문제가 있다면 봇 운영자에게 알려주세요."),

  // 대시보드: 웹 오류 화면처럼 무엇이 안 됐는지, 왜, 어떻게 하면 되는지(코드는 화면이 끝 줄에 붙인다). 접속, 권한
  "login-required": () => warning("permission", "로그인이 필요해요!", "로그인하지 않았거나 로그인이 만료됐어요. 다시 로그인한 뒤에 시도해 주세요."),
  "account-changed": () => warning("permission", "다른 계정으로 로그인했어요!", "다른 창에서 다른 계정으로 로그인해서, 이 화면으로는 더 조작할 수 없어요. 새로고침하면 지금 계정으로 열려요."),
  // 화면이 새 토큰으로 한 번 다시 보내므로 사람에게는 그 뒤에도 거절됐을 때만 보인다
  "reauth-required": () => warning("permission", "다시 로그인해 주세요!", "보안을 위해 이 조작은 로그인한 지 얼마 안 됐을 때만 할 수 있어요. 새 창에서 다시 로그인한 뒤 다시 시도해 주세요."),
  "bad-csrf-token": (_, look) => warning("stale", "요청을 확인하지 못했어요!", `보안 토큰이 맞지 않아 요청을 받지 않았어요. ${stalePage(look)}`),
  "no-guild-access": () => warning("permission", "이 서버를 볼 수 없어요!", "봇이 있는 서버 중 내가 멤버인 서버만 볼 수 있어요. 그 서버에서 나갔다면 서버 목록에서도 빠져요."),
  "bad-tier": (_, look) => warning("input", "알 수 없는 권한 수준이에요!", stalePage(look)),
  // 대시보드: 상태
  "restart-unavailable": () => warning("state", "대시보드에서 다시 시작할 수 없어요!", "봇을 다시 시작해 줄 실행기 없이 실행했어요. 봇 폴더에서 `pnpm start`로 실행하면 대시보드에서 다시 시작할 수 있어요."),
  "invite-unavailable": () => warning("permission", "대시보드에서 봇을 초대할 수 없어요!", "이 봇은 디스코드 설정상 봇 주인만 초대할 수 있거나, 대시보드의 초대 링크로는 넣을 수 없어요. 봇 운영자에게 알려주세요."),
  "bot-shutting-down": () => error("waiting", "봇이 종료 중이에요!", "봇이 다시 시작되면 그때 시도해 주세요."),
  "tool-check-failed": () => error("failed", "최신 버전을 확인하지 못했어요!", "GitHub에서 릴리스 정보를 가져오지 못했어요. 아래 오류 내용을 확인해 주세요."),
  "tool-check-stale": () => warning("stale", "업데이트를 다시 확인해 주세요!", "확인한 뒤에 채널이 바뀌었거나 새 버전이 나왔어요."),
  "tool-version-pinned": () => warning("state", "버전을 고정한 상태에서는 할 수 없어요!", "버전 고정을 해제한 뒤 다시 시도해 주세요."),
  "bgutil-not-installing": () => warning("state", "bgutil을 설치하고 있지 않아요!", "설치에 실패했거나 설치에 필요한 프로그램이 없어요. 업데이트 탭의 bgutil 카드를 확인해 주세요."),
  "bgutil-installing": () => warning("state", "bgutil을 설치하는 중이에요!", "설치가 끝난 뒤에 다시 시도해 주세요."),
  "bgutil-tag-missing": () => warning("input", "저장소에 없는 태그예요!", "bgutil 저장소의 태그 목록에서 이름을 확인해 주세요."),
  "bgutil-resolve-failed": () => error("failed", "태그의 커밋을 확인하지 못했어요!", "저장소에서 태그 정보를 가져오지 못했어요. 아래 오류 내용을 확인해 주세요."),
  "bgutil-resolve-stale": () => warning("stale", "태그의 커밋을 다시 확인해 주세요!", "확인한 지 오래됐거나 아직 확인하지 않은 태그예요."),
  "tool-cleanup-failed": () => error("failed", "이전 버전을 삭제하지 못했어요!", "아래 오류 내용을 확인해 주세요."),
  "tool-no-previous": () => warning("state", "되돌릴 이전 버전이 없어요!", "이전 버전의 기록이나 파일이 남아 있지 않아요. 되돌릴 버전을 직접 입력해 고정해 주세요."),
  // 운영자 패널의 특권 인텐트 켜기
  "intent-needs-approval": () => warning("permission", "바로 켤 수 없어요.", "서버가 100개 이상이라 디스코드 승인을 받아야 켤 수 있어요. 개발자 포털에서 신청해 주세요."),
  "intent-flags-unknown": () => error("failed", "인텐트 상태를 알 수 없어요.", "디스코드에서 받은 앱 설정에 인텐트 플래그가 없어요. 개발자 포털에서 직접 켜 주세요."),
  "intent-enable-failed": () => error("failed", "인텐트를 켜지 못했어요.", "디스코드가 설정 변경 요청을 거절했어요. 개발자 포털의 Bot → Privileged Gateway Intents에서 직접 켜 주세요."),
  // 대시보드의 서버 화면을 열었는데 봇이 멤버 갱신, 탈퇴를 받지 않는다(개발자 포털의 Server Members Intent 꺼짐)
  "members-intent-off": () => error("permission", "서버 화면을 쓸 수 없어요.", "봇 설정상 서버 화면이 비활성화돼 있어요. 대신 디스코드 명령어를 이용해 주세요."),
  "bot-not-ready": () => error("waiting", "봇이 아직 준비되지 않았어요!", "봇이 막 켜졌거나 디스코드에 다시 연결하는 중이에요. 잠시 뒤에 다시 시도해 주세요."),
  "guild-not-found": () => warning("notFound", "서버를 찾을 수 없어요!", "봇이 그 서버에서 나갔거나 서버가 사라졌어요. 서버 목록에서 다시 선택해 주세요."),
  "bot-not-in-voice": () => warning("state", "봇이 음성 채널에 없어요!", "먼저 참가 버튼으로 봇을 음성 채널에 불러 주세요."),
  "too-many-requests": () => warning("waiting", "요청이 너무 많아요!", "짧은 시간에 요청을 많이 보냈어요. 잠시 뒤에 다시 시도해 주세요."),
  "too-many-streams": () => warning("waiting", "실시간 연결이 너무 많아요!", "이 계정으로 열어 둔 대시보드 탭이 너무 많아요. 쓰지 않는 탭을 닫아 주세요."),
  // 대시보드: 요청 형식
  "bad-request": (_, look) => warning("input", "요청을 읽지 못했어요!", `화면이 보낸 요청의 형식이 맞지 않아요. ${stalePage(look)}`),
  // 명령과 버튼은 선택할 수 있는 모드만 보낸다
  "bad-loop-mode": (_, look) => warning("input", "알 수 없는 반복 모드를 요청했어요!", cannotHappen(look)),
  "payload-too-large": () => warning("input", "보낸 내용이 너무 길어요!", "내용을 줄여서 다시 보내 주세요."),
  "route-not-found": (_, look) => warning("notFound", "없는 주소예요!", `화면이 봇에 없는 주소로 요청했어요. ${stalePage(look)}`),
  "bad-queue-range": (_, look) => warning("input", "대기열을 읽지 못했어요!", `요청한 위치나 개수가 맞지 않아요. ${stalePage(look)}`),
  "bad-query": ({ max }) => warning("input", "검색어가 올바르지 않아요!", `검색어를 1~${max}자로 적어 주세요.`),
  "bad-more-state": () => warning("input", "더 넣을 목록을 읽지 못했어요!", "목록 링크를 다시 넣은 뒤에 시도해 주세요."),
  "bad-settings": (_, look) => warning("input", "서버 설정을 읽지 못했어요!", `보낸 설정의 형식이 맞지 않아요. ${stalePage(look)}`),
  "bad-sponsorblock": (_, look) => warning("input", "SponsorBlock 설정을 읽지 못했어요!", `보낸 설정의 형식이 맞지 않아요. ${stalePage(look)}`),
  "bad-sponsor-categories": (_, look) => warning("input", "SponsorBlock 구간 종류를 읽지 못했어요!", `보낸 구간 종류의 형식이 맞지 않아요. ${stalePage(look)}`),
  "bad-dj-roles": (_, look) => warning("input", "DJ 역할을 읽지 못했어요!", `보낸 역할 목록의 형식이 맞지 않아요. ${stalePage(look)}`),
  "too-many-dj-roles": ({ max }) => warning("input", "DJ 역할이 너무 많아요!", `DJ 역할은 ${max}개까지 지정할 수 있어요.`),
  "bad-bot-channel": () => warning("input", "전용 채널로 쓸 수 없는 채널이에요!", "봇 전용 채널은 일반 텍스트 채널이어야 해요. 다른 채널을 선택해 주세요."),
  // 대시보드: 운영자
  "announce-empty": () => warning("input", "공지 내용이 비어 있어요!", "보낼 내용을 적어 주세요."),
  "announce-too-long": ({ max, length }) => warning("input", "공지가 너무 길어요!", `공지는 ${max}자까지 보낼 수 있어요. (지금 ${length}자)`),
  "bad-announce-type": (_, look) => warning("input", "알 수 없는 공지 종류예요!", stalePage(look)),
  "announce-no-guilds": () => warning("state", "공지를 보낼 서버가 없어요!", "봇이 들어가 있는 서버가 하나도 없어요."),
  "announce-failed": () => error("failed", "어느 서버에도 보내지 못했어요!", "보낼 수 있는 채널이 없거나 봇에게 메시지를 올릴 권한이 없어요. 서버마다 봇의 권한을 확인해 주세요."),
  "leave-guild-failed": () => error("failed", "서버에서 나가지 못했어요!", "디스코드가 요청을 거절했거나 연결에 문제가 있어요. 잠시 뒤에 다시 시도해 주세요."),
  "cannot-kick-bot": () => warning("permission", "봇을 내보낼 권한이 없어요!", "화면을 연 뒤 역할이나 권한이 바뀌었을 수 있어요. 새로고침해 주세요."),
  "deploy-failed": () => error("failed", "명령어를 배포하지 못했어요!", "디스코드가 요청을 거절했거나 연결에 문제가 있어요. 아래 오류 내용을 확인해 주세요."),
  "suggest-failed": () => error("failed", "자동완성 후보를 받지 못했어요!", "그 출처에 연결하지 못했어요. 잠시 뒤에 다시 시도해 주세요."),
  "model-refresh-failed": () => error("failed", "모델 정보를 받지 못했어요!", "모델 정보 저장소에 연결하지 못했어요. 잠시 뒤에 다시 시도해 주세요."),
  "token-count-failed": () => error("failed", "토큰 수를 세지 못했어요!", "AI 서비스에 요청하지 못했거나 글이 너무 길어요. 아래 오류 내용을 확인해 주세요."),
  "bad-suggest-type": (_, look) => warning("input", "자동완성이 없는 출처 종류예요!", stalePage(look)),
  "bad-suggest-field": (_, look) => warning("input", "자동완성이 없는 입력란이에요!", stalePage(look)),
  "bad-suggest-term": ({ max }) => warning("input", "검색어가 올바르지 않아요!", `검색어를 1~${max}자로 적어 주세요.`),
  "too-many-items": ({ max }) => warning("input", "한 번에 보낼 수 있는 개수를 넘었어요!", `한 번에 ${max}개까지 보낼 수 있어요.`),
  "urls-empty": () => warning("input", "유튜브 주소가 없어요!", "판정해 볼 곡의 유튜브 주소를 적어 주세요."),
  "nothing-to-save": (_, look) => warning("input", "저장할 내용이 없어요!", `보낸 내용이 비어 있어요. ${stalePage(look)}`),
  "config-not-found": (_, look) => warning("notFound", "없는 설정이에요!", stalePage(look)),
  "config-invalid": () => warning("input", "설정에 문제가 있어요!", "값을 고친 뒤 다시 시도해 주세요."),
  "config-changed": () => warning("stale", "설정이 그사이 바뀌었어요!", "다른 탭이나 다른 사람이 먼저 저장했어요. 새로 불러온 뒤 다시 고쳐 주세요."),
  "settings-changed": () => warning("stale", "설정이 그사이 바뀌었어요!", "다른 곳에서 먼저 바뀐 설정은 덮어쓰지 않고 현재 값을 불러왔어요. 바뀐 값을 확인하고 그래도 바꾸려면 다시 고쳐 주세요."),
  "guild-layout-conflict": () => warning("stale", "서버 배치가 그사이 바뀌었어요!", "다른 탭이나 기기에서 먼저 바꾼 배치를 불러왔어요. 방금 바꾼 것은 반영되지 않았으니 다시 시도해 주세요."),
  "config-save-failed": () => error("failed", "설정을 저장하지 못했어요!", "설정 DB에 저장하다 실패했어요. 아래 오류 내용을 확인해 주세요."),
  "operator-scope-owner-only": () => warning("permission", "봇 운영자 범위를 바꿀 수 없어요!", "디스코드 팀 소유자만 바꿀 수 있어요."),
  "connection-check-failed": () => warning("input", "입력한 값을 쓸 수 없어요!", "값을 확인한 뒤 다시 입력해 주세요."),
  "connection-locked": () => warning("state", "지금은 접속 정보를 바꿀 수 없어요!", "환경 변수로 정한 값이거나, 새 대시보드 주소를 확인하는 중이에요."),
  "connection-insecure": () => warning("permission", "이 화면에서는 토큰과 시크릿을 바꿀 수 없어요!", "연결이 암호화되지 않았어요. https로 접속하거나 봇을 실행하는 기기에서 열어 주세요."),
  "connection-save-failed": () => error("failed", "접속 정보를 저장하지 못했어요!", "봇의 로그에서 원인을 확인해 주세요."),
  "bad-archive": () => warning("input", "불러올 수 없는 파일이에요!", "이 봇의 설정 내보내기 ZIP이 아니거나 파일이 깨졌어요. 아래 오류 내용을 확인해 주세요."),
  "disk-full": ({ size }) => warning("state", "저장 공간이 모자라요!", `남은 공간이 ${formatBytes(size ?? 0)} 뿐이에요. 디스크를 비운 뒤 다시 시도해 주세요.`),
  "archive-too-many-files": ({ max }) => warning("state", "캐시 파일이 너무 많아요!", `한 번에 ${max ?? 0}개까지 내보낼 수 있어요. 캐시 파일 제외로 내보내 주세요.`),
  "upload-gone": () => warning("stale", "올린 파일이 없어졌어요!", "시간이 지났거나 봇이 다시 시작됐어요. 파일을 다시 올려 주세요."),
  "snapshot-not-found": (_, look) => warning("notFound", "없는 스냅샷이에요!", `오래되어 지워졌을 수 있어요. ${stalePage(look)}`),
  "device-not-found": (_, look) => warning("notFound", "이미 로그아웃된 기기예요!", stalePage(look)),
  "ai-log-not-found": (_, look) => warning("notFound", "없는 기록이에요!", `저장 용량을 넘어 지워졌거나 모두 지운 기록이에요. ${stalePage(look)}`),
  "log-file-not-found": () => warning("notFound", "없는 로그 파일이에요!", "보관 개수를 넘어 삭제됐거나 파일 로그를 껐어요. 페이지를 새로고침해 파일 목록을 다시 받아 주세요."),
  "snapshot-mismatch": () => warning("state", "복원할 수 없는 스냅샷이에요!", "지금 봇과 DB 구조가 다른 버전에서 만든 스냅샷이에요. 그 버전의 봇으로 복원해 주세요."),
  "snapshot-damaged": () => warning("state", "복원할 수 없는 스냅샷이에요!", "스냅샷 파일이 깨졌어요. 다른 시점의 스냅샷으로 복원해 주세요."),
  "snapshot-erasing": () => warning("state", "지금은 복원할 수 없는 스냅샷이에요!", "지운 데이터를 이 스냅샷에서 빼는 중이에요. 잠시 뒤에 다시 하거나 다른 시점을 선택해 주세요."),
  "storage-unavailable": () => error("failed", "저장소를 쓸 수 없어요!", "데이터베이스에 잠시 접근하지 못했어요. 잠시 뒤에 다시 시도해 주세요."),
  "sign-out-unsaved": () => error("failed", "로그인 기록을 삭제하지 못했어요!", "지금 실행 중인 봇에서는 로그아웃됐지만 저장소에서 로그인 기록을 삭제하지 못했어요. 봇이 계속 삭제를 재시도하고 있고, 삭제되기 전에 봇이 다시 시작되면 모든 기기에서 다시 로그인해야 해요. 드물게는 로그아웃한 기기의 로그인이 되살아날 수 있어요. 봇 운영자에게 저장 공간을 확인해 달라고 알려 주세요."),
  // 대시보드: 파비콘(업로드한 이미지, 링크로 다운로드하는 이미지)
  "bad-image": () => warning("input", "쓸 수 없는 이미지예요!", "png, webp, jpg, svg 이미지만 쓸 수 있어요."),
  "image-not-square": () => warning("input", "정사각형 이미지만 쓸 수 있어요!", "가로와 세로가 같은 이미지를 올려 주세요."),
  "image-too-small": ({ min }) => warning("input", "이미지가 너무 작아요!", `한 변이 ${min}px 이상인 이미지를 올려 주세요.`),
  "image-link-failed": ({ max }) => warning("input", "링크에서 이미지를 가져오지 못했어요!", `주소가 이미지 파일을 바로 가리키는지, 그 사이트에 접속이 되는지 확인해 주세요.${max ? ` ${formatBytes(max)}보다 큰 이미지는 가져오지 않아요.` : ""}`),
  "appearance-save-failed": () => error("failed", "이미지를 저장하지 못했어요!", "파일을 저장하다 실패했어요. 아래 오류 내용을 확인해 주세요."),
  // 대시보드: 앱 이모지(운영자 패널)
  "emoji-name-bad": () => warning("input", "쓸 수 없는 이모지 이름이에요!", "영문, 숫자, 밑줄(_)로 2 ~ 32자를 입력해 주세요."),
  "emoji-name-taken": () => warning("input", "이미 사용 중인 이모지 이름이에요!", "이 봇의 다른 앱 이모지가 쓰는 이름이에요. 다른 이름을 입력해 주세요."),
  "emoji-name-reserved": () => warning("input", "봇 내장 아이콘이 쓰는 이름이에요!", "봇 내장 아이콘의 이름, 예전 이름, 아이콘을 다시 올리는 동안 잠깐 쓰는 이름(아이콘 이름_숫자)은 쓸 수 없어요. 다른 이름을 입력해 주세요."),
  "emoji-full": () => warning("state", "앱 이모지를 더 추가할 수 없어요!", "디스코드 앱 하나에 2,000개까지 올릴 수 있고, 운영자 색을 바꿀 때 봇 내장 아이콘을 다시 올릴 슬롯을 남겨 둬요. 쓰지 않는 앱 이모지를 삭제해 주세요."),
  "emoji-image-bad": () => warning("input", "지원하지 않는 파일 형식이에요!", "PNG, JPEG, GIF, WebP, AVIF 이미지만 쓸 수 있어요."),
  "emoji-image-too-big": () => warning("input", "원본 이미지가 너무 커요!", "이미지는 16383×16383 픽셀까지, 움직이는 이미지는 300프레임까지 쓸 수 있어요."),
  "emoji-too-large": () => warning("input", "디스코드 이모지 용량을 넘어요!", "128px로 만든 이모지가 디스코드 한도(256KB)를 넘어요. 움직이는 이미지라면 더 짧거나 단순한 이미지로 바꿔 주세요."),
  "emoji-edit-bad": () => warning("input", "자를 영역이 이미지 밖이에요!", "편집 창에서 영역을 다시 맞춰 주세요."),
  "emoji-not-found": () => warning("notFound", "없는 앱 이모지예요!", "이미 삭제됐어요. 목록을 다시 불러와 주세요."),
  "emoji-is-icon": () => warning("state", "봇 내장 아이콘은 바꿀 수 없어요!", "봇이 직접 관리해서 이름을 바꾸거나 삭제할 수 없어요."),
  // 대시보드: 로그인 배경
  "background-not-editable": () => warning("state", "지금은 편집할 수 없어요!", "편집은 올린 뒤 한 번만 할 수 있어요. 바꾸려면 다시 올려 주세요."),
  "background-not-ready": () => warning("state", "아직 만드는 중인 배경이에요!", "완성된 배경만 기록에서 선택할 수 있어요."),
  "upload-busy": () => warning("state", "다른 파일을 업로드하는 중이에요!", "업로드 중인 파일이 쓸 공간을 미리 잡아 두었어요. 업로드가 끝난 뒤 다시 올려 주세요."),
  "upload-offset": () => warning("stale", "업로드가 어긋났어요!", "파일을 다시 올려 주세요."),
  "background-no-space": ({ size }) => warning("state", "저장 공간이 모자라요!", `남은 공간이 ${formatBytes(size ?? 0)} 뿐이에요. 기록을 지우거나 디스크를 비운 뒤 다시 시도해 주세요.`),
  "background-failed": () => error("failed", "배경을 만들지 못했어요!", "봇 로그에 적힌 원인을 확인하고 다시 올려 주세요."),
  "background-bad-source": () => warning("input", "쓸 수 없는 파일이에요!", "이미지, 영상, 움짤 파일인지, 너무 크거나 깨지지 않았는지 확인해 주세요."),
  "background-link-failed": () => warning("input", "링크에서 가져오지 못했어요!", "주소가 이미지나 영상 파일, 또는 유튜브 영상을 가리키는지, 그 사이트에 접속이 되는지 확인해 주세요."),
  "background-no-video-encoder": () => warning("state", "이 기기에서는 영상 배경을 만들 수 없어요!", "봇의 ffmpeg에 H.264나 VP9 인코더가 있어야 해요. 이미지 배경은 쓸 수 있어요."),
  "background-hdr-unsupported": () => warning("state", "이 기기에서는 HDR 영상을 쓸 수 없어요!", "봇의 ffmpeg에 HDR을 SDR로 바꾸는 zscale 필터가 있어야 해요. SDR 영상이나 이미지 배경은 쓸 수 있어요."),
  // 대시보드: 캐시 DB
  "bad-filter": () => warning("input", "필터 식을 읽을 수 없어요!", "식을 확인해 주세요. 필터 입력란을 오른쪽 클릭하면 쓸 수 있는 식이 나와요."),
  "filter-too-long": ({ max }) => warning("input", "필터 식이 너무 길어요!", `${max}자까지 쓸 수 있어요.`),
  "regex-too-long": ({ max }) => warning("input", "정규식이 너무 길어요!", `${max}자까지 쓸 수 있어요.`),
  "unsafe-regex": () => warning("input", "쓸 수 없는 정규식이에요!", "반복 안에 반복이 겹친 식은 너무 오래 걸릴 수 있어 쓸 수 없어요."),
  "filter-timeout": () => warning("input", "필터가 너무 오래 걸렸어요!", "식을 더 단순하게 바꿔 주세요."),
  "filter-failed": () => error("failed", "필터를 적용하지 못했어요.", "봇 로그를 확인해 주세요."),
  "bad-page-range": (_, look) => warning("input", "불러올 행의 범위가 올바르지 않아요!", stalePage(look)),
  "too-many-file-deletes": ({ max }) => warning("input", "한 번에 삭제할 수 있는 파일 수를 넘었어요!", `한 번에 ${max}개까지 삭제할 수 있어요.`),
  "not-single-track": () => warning("input", "곡 하나의 링크가 아니에요!", "재생목록, 앨범, 짧은 링크가 아닌 곡 하나의 주소를 적어 주세요."),
  "not-audio-source": () => warning("input", "재생할 수 없는 음원이에요!", "유튜브 영상, 사운드클라우드 곡, 오디오 파일 주소를 적어 주세요."),
  "nothing-to-clear": () => warning("state", "지울 자동 검색 결과가 없어요!", "이 요청은 요청 링크를 그대로 재생해요."),
  "track-cache-write-failed": () => error("failed", "변경 사항을 저장하지 못했어요!", "캐시 DB에 저장하다 실패했어요. 운영자 로그를 확인해 주세요."),
  "listening-write-failed": () => error("failed", "변경 사항을 저장하지 못했어요!", "청취 기록에 저장하다 실패했어요. 운영자 로그를 확인해 주세요."),
  // 대시보드: 초기화
  "reset-name-mismatch": () => warning("input", "봇 이름이 맞지 않아요!", "확인 창에 적힌 봇 이름을 그대로 입력해 주세요."),
  "reset-already-staged": () => warning("state", "봇 전체 초기화가 이미 예약돼 있어요!", "봇을 다시 시작하면 삭제돼요. 취소하려면 초기화 카드에서 예약 취소를 눌러 주세요."),
  "reset-not-staged": (_, look) => warning("notFound", "예약된 봇 전체 초기화가 없어요!", stalePage(look)),
  "reset-failed": () => error("failed", "초기화하지 못했어요!", "초기화하다 실패했어요. 운영자 로그를 확인해 주세요."),
};

export { TEXT, PLAIN };
