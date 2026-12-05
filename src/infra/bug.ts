// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 일어날 수 없는 일(코드의 버그)의 예외. 개발자에게 알리는 글이라 번역하지 않고 기준 언어 그대로 둔다.
// 번역을 피하는 길이 되지 않게 이 예외의 글은 테스트가 따로 센다. 아무 모듈도 import하지 않는다(화면 번들에 닿는 모듈도 이 파일을 쓴다)

/** 일어날 수 없는 일의 예외 */
const bug = (text: string): Error => new Error(text);

export { bug };
