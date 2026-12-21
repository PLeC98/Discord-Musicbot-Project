// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/discord/events/interaction-create.ts: 봇이 만드는 모든 custom_id, 모달, 선택 메뉴가 정해진 핸들러 하나로 가고,
// 정확히 한 번 응답하는지 본다. 두 번 응답하면 늦은 쪽이 40060으로 터지고, 아무도 응답하지 않으면 사용자는 "상호작용 실패"를 본다.

import fs from "node:fs";
import path from "node:path";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { Collection, type Interaction } from "discord.js";
import { fake, fakeBot } from "../helpers/fake.ts";
import { openTempStore } from "../helpers/temp-store.ts";
import { useDefaultDocuments } from "../helpers/config-docs.ts";
import { buildGenreMenu, buildAutoplayOffMenu } from "../../src/ui/genre-menu.ts";
import { NowPlayingPanel } from "../../src/ui/now-playing-panel.ts";
import * as tracks from "../helpers/tracks.ts";
import interactionCreate from "../../src/discord/events/interaction-create.ts";
import { ROUTES } from "../../src/discord/interactions/index.ts";
import { route, routeOf, type Kind as RouteKind } from "../../src/discord/interactions/route.ts";
import { routes as buttonHandler, volumeModal } from "../../src/discord/interactions/button-handler.ts";
import { routes as autoplay } from "../../src/discord/interactions/autoplay.ts";
import { routes as panelInputs } from "../../src/discord/interactions/panel-inputs.ts";
import { routes as playlistMoreHandler } from "../../src/discord/interactions/playlist-more-handler.ts";
import { routes as settingsPanelHandler } from "../../src/discord/interactions/settings-panel-handler.ts";
import { routes as searchPick } from "../../src/discord/interactions/search-pick.ts";
import { routes as help } from "../../src/discord/interactions/help.ts";
import { routes as queueHandler } from "../../src/discord/interactions/queue-handler.ts";
import { routes as languageHandler } from "../../src/discord/interactions/language-handler.ts";
import { routes as privacyHandler } from "../../src/discord/interactions/privacy-handler.ts";
import { routes as recapHandler } from "../../src/discord/interactions/recap-handler.ts";
import { pageModal } from "../../src/ui/queue-view.ts";
import { homeView } from "../../src/discord/commands/help.ts";
import { COMMANDS } from "../../src/discord/commands/index.ts";
import { searchResultsView } from "../../src/ui/search-results.ts";
import { selectOf } from "../helpers/cv2.ts";
import { textFor } from "../../src/ui/text/index.ts";
const KO = textFor("ko");

useDefaultDocuments();
const store = openTempStore("listeners-");
after(() => store.close());

const ROOT = path.join(import.meta.dirname, "..", "..");
// 봇은 쉬고 있다(플레이어 없음). 명령은 테스트용 하나
const BOT = fakeBot({ commands: new Map([["probe", { data: { name: "probe" }, execute: (i: { reply(p: object): unknown }) => i.reply({ content: "ok" }) }]]) });
const OWNERS = { autoplay, buttonHandler, panelInputs, playlistMoreHandler, settingsPanelHandler, searchPick, help, queueHandler, languageHandler, privacyHandler, recapHandler };

// dmSelect, dmButton: DM의 문자열 메뉴, 버튼(서버 밖)
type Kind = "button" | "select" | "roleSelect" | "modal" | "command" | "dmSelect" | "dmButton";
const inDm = (kind: Kind) => kind === "dmSelect" || kind === "dmButton";
const RESPONSES = ["reply", "deferReply", "deferUpdate", "update", "showModal", "followUp", "editReply"] as const;

// 상호작용 하나. 응답한 방법을 적는다. 권한이 없는 평범한 사용자이고, 봇은 쉬고 있다(플레이어 없음)
function interaction(kind: Kind, customId: string, answered: string[]) {
  const guild = { id: "g1", name: "서버", memberCount: 1, members: { me: { id: "bot", voice: { channel: null } }, cache: new Map() }, channels: { cache: new Map() }, roles: { cache: new Map() } };
  const it: Record<string, unknown> = {
    type: kind,
    customId,
    commandName: customId,
    guildId: inDm(kind) ? null : "g1",
    guild,
    user: { id: "u1", username: "u1", bot: false },
    member: { id: "u1", guild, user: { id: "u1" }, voice: { channel: null }, roles: { cache: new Map() }, permissions: { has: () => false } },
    memberPermissions: { has: () => false },
    channel: { id: "c1", send: async () => ({ id: "sent" }) },
    channelId: "c1",
    message: { id: "m1", components: [], embeds: [], createdTimestamp: Date.now() },
    values: [],
    fields: { getTextInputValue: () => "50" },
    replied: false,
    deferred: false,
    client: { user: { id: "bot", tag: "bot#0", username: "bot", displayAvatarURL: () => "https://example.invalid/a.png" }, guilds: { cache: new Collection([["g1", guild]]) } },
    isButton: () => kind === "button" || kind === "dmButton",
    isStringSelectMenu: () => kind === "select" || kind === "dmSelect",
    isRoleSelectMenu: () => kind === "roleSelect",
    isModalSubmit: () => kind === "modal",
    isChatInputCommand: () => kind === "command",
    isAutocomplete: () => false,
    isRepliable: () => true,
    isFromMessage: () => true,
    inGuild: () => !inDm(kind),
    inCachedGuild: () => !inDm(kind),
  };
  for (const name of RESPONSES) {
    it[name] = async () => {
      answered.push(name);
      if (name === "deferReply" || name === "deferUpdate") it.deferred = true;
      else it.replied = true;
      return { id: "reply", createdTimestamp: Date.now(), delete: async () => {}, edit: async () => {} };
    };
  }
  return fake<Interaction>(it);
}

// 이 custom_id를 받는 핸들러 모듈의 이름
function ownerOf(kind: Kind, customId: string) {
  if (kind === "command") return "commands";
  const route = routeOf(ROUTES, kind as RouteKind, customId);
  return Object.entries(OWNERS).find(([, routes]) => route && routes.includes(route))?.[0] ?? null;
}

// 진입점에 태워 처음 응답한 방법들을 모은다. 미룬 뒤 고치기, 이어 보내기는 한 응답의 뒷부분이라 세지 않는다
const FIRST = new Set(["reply", "deferReply", "deferUpdate", "update", "showModal"]);
async function answers(kind: Kind, customId: string) {
  const answered: string[] = [];
  await interactionCreate.execute(BOT, interaction(kind, customId, answered));
  return answered.filter((a) => FIRST.has(a));
}

const PANEL = ["pause", "skip", "previous", "stop", "shuffle", "queue", "loop", "highlight", "volume"].map((n) => `panel:${n}:s1`);
const CASES: [Kind, string, string][] = [
  ...PANEL.map((id): [Kind, string, string] => ["button", id, "buttonHandler"]),
  ["button", "panel:autoplay:s1", "autoplay"],
  ["button", "queue:page:2", "queueHandler"],
  ["button", "queue:edit:1", "queueHandler"],
  ["select", "queue:pick:1:s1", "queueHandler"],
  ["button", "queue:do:remove:5:1:s1", "queueHandler"],
  ["button", "queue:goto:browse:1", "queueHandler"],
  ["modal", "queue:goto:edit:2", "queueHandler"],
  ["button", "system:refresh", "buttonHandler"],
  ["button", "ping:again", "buttonHandler"],
  ["button", "setting:sb-toggle", "settingsPanelHandler"],
  ["button", "setting:age-all", "settingsPanelHandler"],
  ["button", "setting:close", "settingsPanelHandler"],
  ["button", "setting:listen-toggle", "settingsPanelHandler"],
  ["button", "setting:listen-off", "settingsPanelHandler"],
  ["button", "setting:listen-cancel", "settingsPanelHandler"],
  ["button", "setting:listen-retention-ok:13", "settingsPanelHandler"],
  ["select", "autoplay:genre", "autoplay"],
  ["select", "panel:jump:s1", "panelInputs"],
  ["select", "setting:sb-cats", "settingsPanelHandler"],
  ["select", "setting:listen-retention", "settingsPanelHandler"],
  ["select", "setting:recap-announce", "settingsPanelHandler"],
  ["select", "plm:ytp:PL1:10:a1:b:u1", "playlistMoreHandler"],
  ["select", "search:pick:u1", "searchPick"],
  ["select", "help:section", "help"],
  ["select", "language:me", "languageHandler"],
  ["select", "language:guild", "languageHandler"],
  ["dmSelect", "language:me", "languageHandler"],
  ["button", "privacy:on", "privacyHandler"],
  ["button", "privacy:delete", "privacyHandler"],
  ["dmButton", "privacy:pause", "privacyHandler"],
  ["select", "privacy:retention", "privacyHandler"],
  ["dmSelect", "privacy:retention", "privacyHandler"],
  ["select", "privacy:action", "privacyHandler"],
  ["dmSelect", "privacy:action", "privacyHandler"],
  ["dmButton", "privacy:delete-ok", "privacyHandler"],
  ["dmButton", "privacy:cancel", "privacyHandler"],
  ["dmButton", "privacy:retention-ok:13", "privacyHandler"],
  ["select", "recap:period:guild:image", "recapHandler"],
  ["dmSelect", "recap:period:me:detail", "recapHandler"],
  ["select", "recap:chapter:guild:month:2026-10", "recapHandler"],
  ["button", "recap:share:guild:month:2026-10", "recapHandler"],
  ["button", "recap:open:guild:year:2026", "recapHandler"],
  ["button", "recap:kind:guild:image:year:month:2026-10", "recapHandler"],
  ["button", "recap:next:guild:artists:month:2026-10", "recapHandler"],
  ["dmButton", "recap:mode:me:detail:year:2026", "recapHandler"],
  ["dmButton", "recap:scope:guild:image:year:2026", "recapHandler"],
  ["button", "help:home", "help"],
  ["roleSelect", "setting:dj", "settingsPanelHandler"],
  ["modal", "panel:volume", "panelInputs"],
  ["modal", "plmm:ytp:PL1:10:a1:b:u1", "playlistMoreHandler"],
  ["command", "probe", "commands"],
];

for (const [kind, customId, owner] of CASES) {
  test(`${kind} ${customId}: ${owner}에서 받아 한 번 응답한다`, async () => {
    assert.equal(ownerOf(kind, customId), owner);
    const answered = await answers(kind, customId);
    assert.equal(answered.length, 1, answered.join(", "));
  });
}

// 위 목록은 글자를 적어 둔 것이라, 만드는 쪽의 custom_id가 바뀌면 모른다. 만든 것을 받는 경로가 목록의 것과 같은지 본다
test("봇이 만드는 모달, 메뉴의 custom_id는 목록의 그 경로로 간다", async () => {
  const sameRoute = (kind: RouteKind, built: string, listed: string) => assert.equal(routeOf(ROUTES, kind, built), routeOf(ROUTES, kind, listed), built);
  sameRoute("modal", volumeModal(KO, 80).toJSON().custom_id, "panel:volume");
  sameRoute("modal", pageModal(KO, "edit", 2, 3).toJSON().custom_id, "queue:goto:edit:2");
  for (const menu of [buildGenreMenu(KO), buildAutoplayOffMenu(KO)]) sameRoute("select", selectOf(menu)?.custom_id ?? "", "autoplay:genre");
  const jump = await new NowPlayingPanel(fake({}), new Map()).createJumpToRow(KO, { sessionId: "s1", queue: [Object.defineProperty(tracks.youtube("aaaaaaaaaaa"), "entry", { value: 1, enumerable: false })] });
  sameRoute("select", jump?.toJSON().components[0].custom_id ?? "", "panel:jump:s1");
  const results = searchResultsView(KO, { query: "q", rows: [{ platform: "youtube", id: "aaaaaaaaaaa", title: "곡", duration: 60, pageUrl: "https://www.youtube.com/watch?v=aaaaaaaaaaa" }], gated: false, userId: "u1" });
  sameRoute("select", selectOf(results)?.custom_id ?? "", "search:pick:u1");
  sameRoute("select", selectOf({ components: [homeView(KO, new Map(COMMANDS.map((command) => [command.name, command])))] })?.custom_id ?? "", "help:section");
});

test("볼륨 모달의 자리표시는 지금 볼륨", () => {
  const input = (volumeModal(KO, 80).toJSON().components[0] as { components: Array<{ placeholder?: string }> }).components[0];
  assert.equal(input.placeholder, "현재 80");
});

test("핸들러가 없는 custom_id는 모른다고 한 번 응답한다", async () => {
  assert.deepEqual(await answers("button", "nobody_knows"), ["reply"]);
  assert.deepEqual(await answers("modal", "nobody_knows"), ["reply"]);
});

test("실행 목록에 없는 명령(꺼진 기능이 디스코드에 남은 것)은 모른다고 한 번 응답한다", async () => {
  assert.deepEqual(await answers("command", "nobody_knows"), ["reply"]);
});

test("꺼진 핸들러는 없는 것과 같고, 더 넓은 핸들러로 넘기지 않는다", () => {
  const wide = route("button", "a:", () => {});
  const narrow = route("button", "a:b:", () => {}, { enabled: () => false });
  assert.equal(routeOf([wide, narrow], "button", "a:b:1"), null);
  assert.equal(routeOf([wide, narrow], "button", "a:c:1"), wide);
  assert.equal(routeOf([wide, route("button", "a:b:", () => {}, { enabled: () => true })], "button", "a:b:1")?.prefix, "a:b:");
});

test("접두사가 여럿 맞으면 더 좁은 핸들러가 받는다(자동재생 버튼은 재생 패널 버튼보다 좁다)", () => {
  const panel = routeOf(ROUTES, "button", "panel:skip:s1");
  const autoplay = routeOf(ROUTES, "button", "panel:autoplay:s1");
  assert.ok(panel && autoplay && panel !== autoplay);
  assert.equal(autoplay.prefix, "panel:autoplay:");
});

// 새 핸들러를 만들고 위 목록에 안 넣으면 여기서 걸린다. 경로표의 핸들러마다 그것을 선택하는 custom_id가 목록에 있어야 한다
test("경로표의 핸들러는 모두 위 목록에서 호출된다", () => {
  const unused = ROUTES.filter((r) => !CASES.some(([kind, id]) => kind === r.kind && routeOf(ROUTES, r.kind, id) === r));
  assert.deepEqual(
    unused.map((r) => `${r.kind} ${r.prefix}`),
    [],
  );
});

// custom_id를 글자 그대로 적은 곳(ui/custom-ids를 거치지 않은 것)도 목록이 덮는다. 모달 안의 입력란은 상호작용이 아니다
const INPUTS = new Set(["level", "count"]);
test("글자 그대로 적은 custom_id도 모두 위 목록에 있다", () => {
  const heads = new Set<string>();
  for (const dir of ["src"]) {
    for (const file of fs.readdirSync(path.join(ROOT, dir), { recursive: true, encoding: "utf8" })) {
      if (!file.endsWith(".ts")) continue;
      for (const m of fs.readFileSync(path.join(ROOT, dir, file), "utf8").matchAll(/setCustomId\(\s*[`"]([^`"$]*)/g)) if (m[1] && !INPUTS.has(m[1])) heads.add(m[1]);
    }
  }
  assert.ok(heads.size >= 5, `읽은 custom_id가 너무 적다(${heads.size})`);
  const missing = [...heads].filter((head) => !CASES.some(([, id]) => id.startsWith(head)));
  assert.deepEqual(missing, []);
});

test("종류가 다르면 접두사가 맞아도 받지 않는다(버튼 접두사의 메뉴, 모달)", () => {
  assert.equal(routeOf(ROUTES, "select", "panel:skip:s1"), null);
  assert.equal(routeOf(ROUTES, "modal", "setting:sb-toggle"), null);
  assert.ok(routeOf(ROUTES, "button", "setting:sb-toggle"));
});
