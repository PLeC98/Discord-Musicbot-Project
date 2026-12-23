# 봇 설치 및 업데이트

## 목차

- [설치](#설치)
  - [1. 필수 요구 사항 준비](#1-필수-요구-사항-준비)
    - [[macOS 한정] ffmpeg](#macos-한정-ffmpeg)
  - [2. 설치](#2-설치)
  - [3. 실행과 첫 설정](#3-실행과-첫-설정)
  - [4. 웹 대시보드 접속](#4-웹-대시보드-접속)
- [업데이트](#업데이트)

## 설치

### 1. 필수 요구 사항 준비

리드미의 [요구 사항](/README.md#요구-사항)에서 언급한 대로 [Node.js](https://nodejs.org/ko/download) (24, 26 최신 버전), [git](https://git-scm.com/), [pnpm](https://pnpm.io/)을 설치합니다.

#### [macOS 한정] ffmpeg

봇이 macOS에서는 ffmpeg를 자동으로 설치하지 못하므로, Homebrew를 통해 설치가 필요합니다.

```bash
brew install ffmpeg
```

> [!IMPORTANT]
> Homebrew의 기본 ffmpeg에는 HDR 영상을 일반 영상(SDR)으로 바꾸는 필터(zscale)가 없어, HDR 영상(아이폰으로 찍은 영상 대부분)은 로그인 배경으로 쓸 수 없습니다.<br>
> HDR 영상을 사용하려면 기본 ffmpeg 대신 zimg를 넣어 설치하세요(소스에서 빌드하므로 시간이 걸립니다).

```bash
brew uninstall ffmpeg   # 기본 ffmpeg를 이미 설치했다면
brew tap homebrew-ffmpeg/ffmpeg
brew install homebrew-ffmpeg/ffmpeg/ffmpeg --with-zimg
```

### 2. 설치

```bash
git clone https://github.com/PLeC98/Discord-Musicbot-Project.git
cd Discord-Musicbot-Project
pnpm install
```

### 3. 실행과 첫 설정

```bash
pnpm start
```

봇을 처음으로 켜면 설정 과정이 시작됩니다. 안내를 따라 설정을 진행해 주세요.

1. 설정을 진행할 기기
   - **이 기기의 브라우저에서**: 브라우저가 열립니다.
   - **휴대폰이나 다른 기기의 브라우저에서**: 터미널에 나온 QR 코드/주소를 통해 외부 기기에서 설정할 수 있습니다. 화면(GUI)이나 브라우저가 없는 기기에서 사용하면 좋습니다.<br>
     - [Cloudflare Quick Tunnel](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/)로 임시 주소를 만들며, 이 주소는 설정이 끝나면 사라집니다.
   - **이 터미널에서**: 터미널에 값을 입력합니다.
2. **봇 토큰**: [디스코드 개발자 포털](https://discord.com/developers/home)에서 애플리케이션을 만들고, 발급받은 토큰을 봇에 설정합니다. (봇 → 토큰)
3. **권한 설정**: 인텐트 두 개를 켜고 (Server Members Intent[^1], Message Content Intent[^2]), 설치 환경 하나를 끕니다 (사용자 설치[^3])
4. **대시보드 주소**: 다른 기기에서 봇을 관리하거나, 다른 사용자들이 대시보드를 사용할 수 있게 하려는 경우에만 "다른 기기에서도"를 선택하여 주소를 설정하면 됩니다. 외부 접속에 대한 자세한 설정은 [별도 설명서](dashboard-network.md)를 참고하세요.
5. **클라이언트 시크릿 및 리디렉션**: [디스코드 개발자 포털](https://discord.com/developers/home)에서 발급받은 클라이언트 시크릿을 봇에 설정하고 (OAuth2 → 클라이언트 정보), 로그인 콜백 주소를 [디스코드 개발자 포털](https://discord.com/developers/home)에 설정해 줍니다 (OAuth2 → 리디렉션).
6. **기능 설정**: 사용할 기능을 취향껏 선택하면 됩니다. 더 많은 설정은 대시보드에 로그인한 후, 운영자 패널에서 찾을 수 있습니다.

[^1]: 웹 대시보드에서 사용자가 참가한 서버를 조회하고 표시하기 위해 필요합니다. 봇 설정을 위한 운영자 패널 접근은 영향받지 않습니다.

[^2]: 전용 채널에서 슬래시 명령어 없이 재생을 하려면 필요합니다. 전용 채널의 공지 전송과 현재 재생 중 패널, 슬래시 명령어 사용은 영향받지 않습니다.

[^3]: 켜 두면 봇을 서버가 아니라 개인 계정에도 추가할 수 있습니다. 이 봇의 명령어는 서버에 초대했을 때만 나오므로, 개인 계정에 추가해도 쓸 수 있는 기능이 없습니다.

입력한 값은 암호화하여 `userdata/connection.dat`에 저장합니다.<br>
나중에 운영자 패널 일반 탭의 접속 정보나 `pnpm run setup:bot`으로 바꿀 수 있습니다.

> [!IMPORTANT]
> pm2나 systemd로 봇을 켜려면, 먼저 터미널에서 `pnpm start`로 첫 설정을 마치세요. 설정이 끝나면 Ctrl+C로 봇을 끄고 pm2나 systemd로 켜면 됩니다. 봇을 켜지 않고 설정만 하려면 `pnpm run setup:bot`을 사용하세요.<br>
> 두 명령 모두 pm2나 systemd가 봇을 실행할 계정으로 실행해야 합니다.<br>
> Docker처럼 터미널을 쓰기 어려운 환경에서는 값을 [`.env` 파일](env.md)에 미리 넣으세요.

<details>
  <summary>디스코드 개발자 포털에서 선택적으로 설정할 요소</summary>

- 일반 정보
  - 이용 약관 URL, 개인정보 보호 정책 URL
- 봇
  - 아이콘 (봇의 프로필 사진), 배너 (봇의 프로필 상단 배너), 사용자명 (디스코드에서 실제로 표시되는 봇의 닉네임이자 사용자명)

</details>

### 4. 웹 대시보드 접속

1. 브라우저를 열고 웹 대시보드에 접속한 뒤, 디스코드 계정으로 로그인합니다.
2. 좌측 하단의 본인 프로필 이미지 (PC/태블릿) 혹은 좌측 상단의 ≡ 아이콘을 눌러 사이드바를 열고 하단의 본인 프로필 이미지를 눌러 (모바일) 운영자 패널을 엽니다.
3. 원하는 대로 봇을 설정합니다.
   - 자세한 설명들은 각 설정에 적힌 설명이나 개별 문서들을 참고하시기 바랍니다.
4. 봇을 서버에 초대합니다.
   - 대시보드의 ⊕를 누르면 초대 가능한 서버들이 표시됩니다.
   - [디스코드 개발자 포털](https://discord.com/developers/home)에서도 초대 링크를 찾을 수 있습니다. (개요 → 설치 → 설치 링크)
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

- [`.env` 파일 설명](env.md)
- [대시보드를 외부에서 접속할 수 있게 설정하기](dashboard-network.md)
