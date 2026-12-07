# 봇 설치 및 업데이트

## 목차

- [설치](#설치)
  - [1. 필수 요구사항 준비](#1-필수-요구-사항-준비)
    - [macOS의 ffmpeg](#macos의-ffmpeg)
    - [디스코드 개발자 포털 설정](#디스코드-개발자-포털-설정)
  - [2. 설치](#2-설치)
  - [3. 기초 설정](#3-기초-설정)
  - [4. 실행](#4-실행)
  - [5. 웹 대시보드 접속](#5-웹-대시보드-접속)
- [업데이트](#업데이트)

## 설치

### 1. 필수 요구 사항 준비

리드미의 [요구 사항](/README.md#요구-사항)에서 언급한 대로 [Node.js](https://nodejs.org/ko/download) (24, 26 최신 버전), [git](https://git-scm.com/), [pnpm](https://pnpm.io/)을 설치합니다.

#### macOS의 ffmpeg

macOS는 ffmpeg를 자동으로 설치하지 않으니, Homebrew로 설치합니다.

```bash
brew install ffmpeg
```

Homebrew의 기본 ffmpeg에는 HDR 영상을 일반 영상(SDR)으로 바꾸는 필터(zscale)가 없어, HDR 영상(아이폰으로 찍은 영상 대부분)은 로그인 배경으로 쓸 수 없습니다.<br>
쓰려면 기본 ffmpeg 대신 zimg를 넣어 설치하세요(소스에서 빌드하므로 시간이 걸립니다). 필터가 없으면 봇을 켤 때 로그로 알려 줍니다.

```bash
brew uninstall ffmpeg   # 기본 ffmpeg를 이미 설치했다면
brew tap homebrew-ffmpeg/ffmpeg
brew install homebrew-ffmpeg/ffmpeg/ffmpeg --with-zimg
```

#### 디스코드 개발자 포털 설정

1. 신규 애플리케이션을 생성합니다.
2. 아래 내용을 참고하여 설정합니다.
   - 설치
     - 설치 환경 - 사용자 설치: 끄기
   - OAuth2
     - 리디렉션 - Redirect 추가: **대시보드 로그인**에 사용됩니다. 이 봇은 대부분의 **설정을 대시보드에서** 하도록 되어있습니다.
       - 내부망에서 혼자 쓸 경우: `http://localhost:33333/auth/callback`
       - 외부망으로 공개할 경우: `https://www.example.com/auth/callback` (사용할 도메인+`/auth/callback`. 자세한 것은 [별도 설명서](docs/dashboard-network.md) 참고)
     - Server Members Intent: **켜기**[^1]
     - Message Content Intent: **켜기**[^2]

<details>
  <summary>선택적으로 설정할 요소</summary>

- 일반 정보
  - 이용 약관 URL, 개인정보 보호 정책 URL
- 봇
  - 아이콘 (봇의 프로필 사진), 배너 (봇의 프로필 상단 배너), 사용자명 (디스코드에서 실제로 표시되는 봇의 닉네임이자 사용자명)

</details>

[^1]: 웹 대시보드에서 사용자가 참가한 서버를 조회하고 표시하기 위해 필요합니다. 봇 설정을 위한 운영자 패널 접근은 영향받지 않습니다.

[^2]: 전용 채널에서 슬래시 명령어 없이 재생을 하려면 필요합니다. 전용 채널의 공지 전송과 현재 재생 중 패널, 슬래시 명령어 사용은 영향받지 않습니다.

### 2. 설치

```bash
git clone https://github.com/PLeC98/Discord-Musicbot-Project.git
cd Discord-Musicbot-Project
pnpm install
```

install 과정에서 `.env.example`을 복사하여 `.env` 파일을 생성합니다.

### 3. 기초 설정

1. `.env`를 텍스트 에디터로 엽니다.
2. 필요한 값들을 설정합니다.
   - `DISCORD_TOKEN`: 디스코드 개발자 포털에서 발급받은 토큰 (개요-봇-토큰)
   - `CLIENT_SECRET`: 디스코드 개발자 포털에서 발급받은 클라이언트 시크릿 (개요 - OAuth2 - 클라이언트 정보 - 클라이언트 시크릿)
   - `DASHBOARD_URL`: 외부 접속을 허용할 경우 필요합니다. 외부 접속 설정은 [별도 설명서](docs/dashboard-network.md)를 참고하세요.

> 그 외 항목들에 대한 설명이 필요하다면 [`.env` 파일 설명서](docs/env.md)를 참고하세요.

### 4. 실행

```bash
pnpm run start
```

여기까지만 해도 봇을 사용하는데는 지장이 없습니다.

### 5. 웹 대시보드 접속

1. 브라우저를 열고 웹 대시보드에 접속한 뒤, 디스코드 계정으로 로그인합니다.
2. 좌측 하단의 본인 프로필 이미지 (PC/태블릿) 혹은 좌측 상단의 ≡ 아이콘 을 눌러 사이드바를 열고 하단의 본인 프로필 이미지를 눌러 (모바일) 운영자 패널을 엽니다.
3. 원하는대로 봇을 설정합니다.
   - 자세한 설명들은 각 설정에 적힌 설명이나 개별 문서들을 참고하시기 바랍니다.
   - **(선택)** 청취 통계에서 곡을 소리로 찾게 하려면 API 키 탭의 AcoustID 카드에서 "AcoustID로 연결"을 누르고, 표시된 AcoustID 페이지에서 봇을 승인합니다. 승인하면 키가 자동으로 저장됩니다.<br>
     연결하지 않으면 AcoustID로는 요청을 보내지 않으며, 곡 정보는 다른 방법으로 찾습니다.
4. 봇을 서버에 초대합니다.
   - 대시보드의 ⊕를 누르면 초대 가능한 서버들이 표시됩니다.
   - 디스코드 개발자 포털에서도 초대 링크를 찾을 수 있습니다. (개요-설치-설치 링크)
5. 즐기세요.

## 업데이트

봇을 끈 뒤 아래 순서로 실행합니다.

```bash
git pull
pnpm install
```

- 봇이 켜져 있으면 `pnpm install`은 아무것도 바꾸지 않고 멈춥니다.
- 대시보드 화면 빌드와 ffmpeg 버전 맞추기는 봇을 켤 때 합니다. 실패하면 로그로 알려 주고, 쓰던 것으로 켜집니다.
- 봇을 켤 때 "bgutil 설치 버전이 설정값과 다름"이 나오면 운영자 패널 업데이트 탭의 bgutil 카드에서 설치하거나 `pnpm run update:bgutil`을 실행한 뒤 봇을 다시 시작하세요.

## 참고하면 좋은 자료

- [`.env` 파일 설명](docs/env.md)
- [대시보드를 외부에서 접속할 수 있게 설정하기](docs/dashboard-network.md)
