// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 가짜 상호작용의 종류 메서드. 상호작용 진입점(src/discord/events/interaction-create)이 이것들로 종류를 구분한다.
// 가짜를 만들 때 먼저 펼치고, 테스트가 정할 것은 뒤에서 덮는다

type Kind = "button" | "select" | "roleSelect" | "modal" | "command" | "autocomplete";

const interactionKind = (kind: Kind) => ({
  isChatInputCommand: () => kind === "command",
  isAutocomplete: () => kind === "autocomplete",
  isRepliable: () => kind !== "autocomplete",
  isButton: () => kind === "button",
  isStringSelectMenu: () => kind === "select",
  isRoleSelectMenu: () => kind === "roleSelect",
  isModalSubmit: () => kind === "modal",
  isMessageComponent: () => kind === "button" || kind === "select" || kind === "roleSelect",
  inGuild: () => true,
  inCachedGuild: () => true,
});

export { interactionKind };
export type { Kind as InteractionKind };
