// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 디스코드 로그인을 마치고 돌아오는 주소. 개발자 포털의 리디렉션에 등록한 것과 글자까지 같아야 한다(화면과 봇이 같이 쓴다)

/** url: 대시보드 주소 */
const callbackOf = (url: string) => `${url.replace(/\/$/, "")}/auth/callback`;

export { callbackOf };
