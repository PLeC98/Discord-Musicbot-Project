// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 로그 문구: pnpm install의 첫 단계(install 분류). node_modules 없이 돈다

const install = {
  /** holder: 실행 잠금을 쥔 쪽(core.lockHolder), bot: 쥔 쪽이 봇이다(모르면 null) */
  lockHeld: ({ holder, bot }: { holder: string; bot: boolean | null }) => `${holder} 실행 중이라 설치 안 함. ${bot === null ? "봇을 끄거나 스크립트가 끝난 뒤" : bot ? "봇을 끄고" : "끝난 뒤"} 다시 실행하세요`,
};

export { install };
