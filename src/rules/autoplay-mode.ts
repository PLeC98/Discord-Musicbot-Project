// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 자동재생 상태. 플레이어, 디스코드 패널, 대시보드가 같이 쓴다

/** 자동재생. 켜 둔 장르의 식별자, 끄면 AUTOPLAY_OFF. 장르 식별자에는 AUTOPLAY_OFF 를 쓸 수 없다(장르 설정 검사가 막는다) */
type Autoplay = string;

const AUTOPLAY_OFF = "off";

/**
 * 켜 둔 장르. 꺼져 있으면 null.
 * 켜짐 여부는 이 함수로만 판단한다(AUTOPLAY_OFF 도 빈 문자열이 아니어서 참거짓으로 판별하면 켜진 것으로 처리된다)
 */
function autoplayGenre(autoplay: Autoplay | null | undefined): string | null {
  return autoplay && autoplay !== AUTOPLAY_OFF ? autoplay : null;
}

export { AUTOPLAY_OFF, autoplayGenre };
export type { Autoplay };
