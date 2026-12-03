// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 로그에 적는 걸린 시간, 위치. 밀리초를 소수 한 자리 초로 적고(단위는 호출부 문장에 있다), 모르면 ?를 적는다

const sec = (ms: number | null | undefined) => (ms == null ? "?" : (ms / 1000).toFixed(1));

export { sec };
