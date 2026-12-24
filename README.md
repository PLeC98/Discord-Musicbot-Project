<a id="top"></a>
<div align="center">

# Discord Musicbot Project

<!--
<strong>한국어</strong> | <a href="docs/i18n/README/README_en.md">English</a> | <a href="docs/i18n/README/README_ja.md">日本語</a> | <a href="docs/i18n/README/README_zh.md">简体中文</a> | <a href="docs/i18n/README/README_zh-hant.md">繁體中文</a>-->

yt-dlp 기반 재생, 장르가 뭔지 아는 자동재생, 전용 채널과 웹 대시보드<br>
<b>음악을 위한 셀프호스트 디스코드 음악 봇</b>
</div><br>

> [!WARNING]
> 아직 정식으로 릴리즈되지 않았습니다.<br>
> 현 버전도 사용에는 지장이 없으며, 개발이 거의 마무리되어 안정화되어 있습니다.<br>
> 다만, 버전 간 DB 호환은 정식 릴리즈 이후에 추가될 예정이며, 그 전까지는 업데이트 간 DB 호환을 지원하지 않을 예정입니다.<br>
> 다국어 지원 또한 번역된 스트링이 없어, 기반만 마련된 상태입니다.<br>
> 이 점 참고하여 이용 바랍니다.

<!-- [움짤 혹은 영상 들어올 자리]
<br> -->

> 자네들은 왜 음악봇에 백화점을 차리려고 하나?

기능은 아쉽고, 디자인은 투박한 오픈소스 음악봇들.<br>
날씨 확인, 사용자 관리, 미니게임... 음악과는 관계없는 기능으로 가득한 음악봇들.<br>
기본적인 기능을 막아놓고 돈과 추천을 구걸하는 상용 봇들.<br>
심지어는 상용 봇의 구버전에서 기능만 깎아낸 오픈소스 봇들까지.

그 모든 게 마음에 안 들어서 직접 만들었습니다.<br>
**음악봇을 음악봇답게**.

<br>
<div align="center">

[![CI](https://img.shields.io/github/actions/workflow/status/PLeC98/Discord-Musicbot-Project/ci.yml?label=CI&logo=github)](https://github.com/PLeC98/Discord-Musicbot-Project/actions/workflows/ci.yml)
[![커버리지](https://img.shields.io/codecov/c/github/PLeC98/Discord-Musicbot-Project?logo=codecov)](https://codecov.io/gh/PLeC98/Discord-Musicbot-Project)
[![Node.js](https://img.shields.io/badge/Node.js-24%20%7C%2026-339933?logo=nodedotjs)](https://nodejs.org/)
[![라이선스](https://img.shields.io/github/license/PLeC98/Discord-Musicbot-Project)](LICENSE)

[특징](#특징) · [요구 사항](#요구-사항) · [빠른 시작](#빠른-시작) · [문서](#문서) · [라이선스](#라이선스) · [기타 고지 및 안내](#기타-고지-및-안내)
</div>

## 특징

### 음악 재생

- 유튜브, 스포티파이[^sp], 사운드클라우드, 직접 링크 지원
- 슬래시 커맨드 없이 채팅과 버튼 클릭만으로 음악 제어가 가능한 전용 채널
- 장르를 보는 **진짜** 자동재생
  - [Last.fm](https://last.fm/), [ListenBrainz](https://listenbrainz.org/), [AnisongDB](https://anisongdb.com/), [VocaDB](https://vocadb.net/) 등의 외부 DB에서 장르에 맞는 곡 수집
  - **(선택)** 키워드 사용 시 AI를 활용해 장르에 맞지 않는 곡 필터링
- [EBU R128 (BS.1770)](https://en.wikipedia.org/wiki/EBU_R_128) 기반의 **진짜** 볼륨 정규화
- [SponsorBlock](https://sponsor.ajay.app/) 데이터로 불필요한 구간을 스킵하거나 하이라이트 지점으로 이동
- SQLite DB로 관리되는 오디오 캐시

[^sp]: 스포티파이는 음원을 제공하지 않기에, 다른 봇들과 동일하게 곡 메타데이터를 기반으로 적절한 음원을 찾아 재생합니다.

### 웹 대시보드

- 다재다능한 대시보드
  - 재생 제어, 대기열 관리, 서버 설정, 봇 설정, 로그 확인, 시스템 상태 모니터링, 공지 전송...
  - 설치부터 설정까지, 거의 모든 과정을 텍스트 편집기와 `true` 대신 웹 브라우저와 클릭으로.
- [Caelestia 셀](https://github.com/caelestia-dots/shell), [Material 3 Expressive](https://m3.material.io/), [Spotify UI](https://open.spotify.com/)에서 영감을 받은 인터페이스
- 로그인 화면과 파비콘 사용자 지정
- [DB-IP](https://db-ip.com/)를 이용한 로그인 기기의 접속 지역 표시 및 다른 기기 원격 로그아웃

### 편의성

<!--
- 다국어 지원: 모두가 보는 메시지는 서버별 설정, 내게만 보이는 메시지는 내 디스코드/브라우저 언어를 사용
  - 슬래시 명령어 설명은 디스코드 구조 한계상 일부 언어를 지원하지 않습니다.
  - 메모) 디스코드 지원언어: 인도네시아어, 덴마크어, 독일어, 영어(영국), 영어(미국), 스페인어, 스페인어(라틴아메리카), 프랑스어, 크로아티아어, 이탈리아어, 리투아니아어, 헝가리어, 네덜란드어, 노르웨이어, 폴란드어, 포르투갈어, 루마니아어, 핀란드어, 스웨덴어, 베트남어, 터키어, 체코어, 그리스어, 불가리아어, 러시아어, 우크라이나어, 힌디어, 태국어, 중국어, 일본어, 번체중국어, 한국어
    - 추가로 고려할 만한 언어: 아랍어, 페르시아어, 히브리어, 슬로바키아어, 에스토니아어, 라트비아어,
  -->

- 매달, 매 분기, 매년 서버와 자신이 뭘 들었는지 알 수 있는 **리캡**과 통계
- 음성 채널 상태에 현재 재생 중인 곡 표시
- 날짜 (음력 지원)와 시간대에 따라 자동으로 바뀌는 봇 상태 메시지
- [pino](https://github.com/pinojs/pino)에서 영감을 얻은 구조화된 로그 출력

#### 너무 당연해서 안 적으려던 특징

DJ 역할, 버튼으로 조작할 수 있는 Components V2 재생 UI, 슬래시 커맨드, 재생목록 및 라이브 스트림 재생.

> 단, 비공개 재생목록은 불가능합니다! 저는 해커가 아니거든요 (・ω<)☆

### 없는 기능

- 서버 사용자 및 채널 관리 기능, 날씨 조회, TTS, 랜덤 밈 보여주기, 미니게임
  - 음악봇은 음악을 잘 틀면 충분합니다.
- 샤딩 (약 1,000개~2,500개 이상의 서버에 봇을 호스팅하기 위해 필요합니다)
  - 개발자가 이걸 테스트할 정도로 인싸가 아니라서 그렇습니다.
- 오디오 필터, 가사 출력
  - 이 기능들이 필요하다면 [이슈](https://github.com/PLeC98/Discord-Musicbot-Project/issues)를 남겨주세요.

<!--
### 스크린샷

[한 4장 정도. 전용 채널 재생 패널, 대시보드 재생 화면, 대시보드 서버 설정 화면, 운영자 패널?]

### 타 음악봇과의 비교
-->

## 요구 사항

### 필수 사항

- [Node.js](https://nodejs.org/ko/download) 24, 26의 **최신 버전**[^node]
- [git](https://git-scm.com/)
- [pnpm](https://pnpm.io/)
  - npm, yarn 등은 테스트되지 않았으며, 정상 동작을 보증하지 않습니다.[^pm]
  - Bun은 지원하지 않습니다.[^bun]
- [디스코드 개발자 포털](https://discord.com/developers/applications)에서 생성된 디스코드 애플리케이션 및 디스코드 봇

[^node]: 이론상 22.12.0 이상에서 작동할 것으로 추정되나, **보안**상의 문제로 Node.js 24, 26의 일부 구버전과 다른 메이저 버전은 공식 지원하지 않습니다. 지원 범위는 보안 업데이트에 따라 변경될 수 있습니다.

[^pm]: pnpm 이외의 패키지 매니저 사용도 문제는 없을 것으로 추정되지만, 개발 및 테스트는 pnpm을 기준으로 진행합니다.

[^bun]: 봇의 코드 내부에서는 yt-dlp를 Node.js로 호출하기에 사용은 가능할 것으로 보이나, yt-dlp가 Bun의 [지원 버전을 제한](https://github.com/yt-dlp/yt-dlp/issues/16766)합니다.

<details>
  <summary>선택 사항</summary>
<br>

| ℹ️ TIP                                                          |
| :-------------------------------------------------------------- |
| 이 서비스들은 웹 대시보드의 운영자 패널에서 설정할 수 있습니다. |

- 안정적인 스포티파이 재생을 위한 [스포티파이 개발자](https://developer.spotify.com/) 클라이언트 ID/시크릿
- 자동 재생에서 [Last.fm](https://www.last.fm/)을 출처로 사용하기 위한 Last.fm API 키
- 자동 재생에서 [ListenBrainz](https://listenbrainz.org/)를 출처로 사용하기 위한 ListenBrainz 사용자 토큰
- 청취 통계에서 곡을 소리로 찾기 위한 [AcoustID](https://acoustid.org/) 계정
- 자동 재생에서 키워드를 출처로 쓸 때에 장르와 맞지 않는 것을 걸러내기 위한 LLM (로컬, 클라우드 무관. Gemma 4 e2b 이상 체급 권장)

</details>

<details>
  <summary><strong>리눅스 및 macOS 추가 의존성</strong></summary>
<br>

- **Linux**:
  - **[필수]** ffmpeg 자동 설치 과정에 `xz-utils`가 필요합니다 (대부분의 배포판에 내장).
  - **[선택]** [BgUtils POT 프로바이더](https://github.com/Brainicism/bgutil-ytdlp-pot-provider)의 사용을 위해서는 npm이 필요합니다.
    - **일부 리눅스 배포판** 패키지에서는 Node.js에 **npm**이 포함되어 있지 않을 수 있습니다.
- **macOS**:
  - **[필수]** ffmpeg 자동 설치 대상이 아닙니다 (BtbN의 macOS 빌드 미제공).
    - `brew install ffmpeg` 등으로 직접 설치하세요. 봇이 찾을 수 없는 곳(PATH 밖)에 설치했다면 [`FFMPEG_PATH`](docs/env.md#ffmpeg)에 경로를 지정하세요.<br>
      HDR 영상을 로그인 배경으로 쓰려면 [설치 설명서](docs/install.md#macos-한정-ffmpeg)를 참고하세요.

</details>

## 빠른 시작

1. ```bash
   git clone https://github.com/PLeC98/Discord-Musicbot-Project.git
   cd Discord-Musicbot-Project
   pnpm install
   pnpm start # 처음 켜면 첫 설정을 시작합니다.
   ```
2. 첫 설정의 안내를 따라 봇 토큰과 클라이언트 시크릿 입력
   - 이 기기나 휴대폰의 브라우저, 터미널 중에서 고를 수 있습니다.
3. 봇이 켜지면 대시보드에 로그인한 뒤 ⊕를 눌러 봇 초대

> 상세한 안내는 [설치 가이드](docs/install.md)와 [대시보드 공개 설정 가이드](docs/dashboard-network.md)를 참고해 주세요.

> [!WARNING]
> 정식 출시 이전과 이후 버전은 DB가 호환되지 않으며, 설정들의 위치가 다수 변경되었습니다.<br>
> 버전 형태가 `년.월.일`이 아닌 버전을 사용했던 이용자분들은 봇을 새로 내려받아 세팅하는 것을 권장합니다.

## 문서

- [슬래시 커맨드 목록](docs/commands.md)
- [봇 설치 가이드](docs/install.md)
- [`.env` 파일 설명](docs/env.md)
- [대시보드를 외부에서 접속할 수 있게 설정하기](docs/dashboard-network.md)
- [상세 유튜브 설정](docs/youtube.md)
- [파비콘 설정](docs/favicon.md)
- [실행 명령어 종류](docs/run-script.md)

<!--
## 기여

모든 종류의 기여를 환영합니다!<br>
자세한 내용은 [CONTRIBUTING.md](CONTRIBUTING.md)를 참고해 주세요.

## 보안

보안 취약점은 공개 이슈로 올리지 마세요.
보고 방법은 [SECURITY.md](SECURITY.md)를 참고 바랍니다.
-->

## 라이선스

Copyright (C) 2026 PLeC - [GNU AGPL-3.0-or-later](LICENSE)

> [!IMPORTANT]
> 이 봇의 운영자는 사용자에게 소스 코드를 제공해야 합니다.<br>
> (`/license` 명령어, 대시보드의 로그인 화면과 라이선스 메뉴에 표시됩니다.)
>
> 수정 사항이 없을 경우, 이 저장소가 소스 코드이므로 신경 쓰지 않아도 됩니다.<br>
> **수정 사항이 있을 경우**, 아래의 [포크](#포크) 안내를 참고하십시오.

### 서드파티 라이선스

이 봇은 서드파티 데이터를 번들로 포함하고 있습니다.<br>

> 각각에 대한 라이선스 고지는 [개별 문서](data/THIRD_PARTY_NOTICES.md)를 참고하시기 바랍니다.

## 기타 고지 및 안내

<a id="상업적-이용"></a>
<details>
  <summary>상업적으로 이용하려는 경우</summary>
<br>

| **⚠️ WARNING**                                                                                                                                                                                 |
| :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 이 봇의 동작에 사용되는 일부 서비스는 상업적 이용을 **허용하지 않습니다**.<br> 상업적 목적으로 사용하려는 경우, 프로젝트를 [포크](#포크)하여 아래 서비스들을 이용하는 코드를 **제거**하십시오. |

- SponsorBlock 데이터: [CC BY-**NC**-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/)
- MusicBrainz의 부가 데이터: [CC BY-**NC**-SA 3.0](https://creativecommons.org/licenses/by-nc-sa/3.0/)
- [AcoustID](https://acoustid.org/): [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/) / 상업적 이용에는 [**유료 요금제**](https://acoustid.biz/)가 필요.

</details>

<a id="포크"></a>
<details>
  <summary>봇을 수정하거나 포크하는 경우</summary>
<br>

| **⚠️ WARNING**                                                                                                                                                                                                                |
| :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 이 저장소와 봇에는 카피레프트 라이선스인 **AGPL-3.0**이 적용됩니다.<br> 디스코드 봇이라는 특성상 네트워크 서비스가 **항상 수반되므로**, 수정 후 봇을 사용하지 않는 등 극소수의 경우를 제외하고 코드의 공개 의무가 발생합니다. |

봇을 수정하여 사용하는 경우, 다음을 **반드시** 준수해 주십시오.

1. **이 저장소의 저작권 및 라이선스 고지**를 유지하십시오.
2. 추가/수정한 부분에 AGPL-3.0을 적용하고, 수정 사항에 대한 고지를 포함하십시오.<br>
   (예: 수정일 및 수정 내용을 주석 형태로 포함, 오픈소스 고지문에 수정일 및 수정 내용을 포함)
3. **전체 소스코드를 제공**해야 하며, 모든 사용자가 수정된 소스 코드에 접근할 수 있어야 합니다.
   - 운영자 패널 일반 탭의 "소스 코드 저장소 주소"를 설정하여, 사용자들이 원본 (이 저장소)이 아니라 실제로 운영되는 수정된 소스 코드 (당신의 저장소)에 접근할 수 있도록 하십시오.
   - 주소는 어느 저장소든 넣을 수 있지만, 대시보드의 "설명서" 버튼은 GitHub과 GitLab 주소일 때만 표시됩니다.
4. 서드파티 패키지 및 서비스의 라이선스를 준수하십시오.
   - [상업적 이용](#상업적-이용)이 금지되어 있는 서비스를 일부 사용 중입니다.
5. AcoustID 앱 키 (`src/sources/track-info/acoustid.ts`의 `APP_KEY`)를 발급받아 변경하여 주십시오.

</details>

## AI 활용

본 프로젝트는 AI의 도움을 받아 개발되었습니다.<br>
코드의 품질과 보안, 유지보수에 대한 책임은 프로젝트 관리자에게 있습니다.

<p align="right">
  <a href="#top">[맨 위로 돌아가기]</a>
</p>
