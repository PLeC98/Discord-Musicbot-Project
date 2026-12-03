// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/ui/help-lines.ts: /help의 명령 줄을 명령 정의와 명령 모듈의 help(섹션, 권한)에서 만든다.
// 실제 명령 목록으로 만든 줄을 적어 둔다(명령, 설명, 옵션 이름, 권한을 바꾸면 여기도 바뀐다)

import { test } from "node:test";
import assert from "node:assert/strict";
import { helpSections, SECTIONS } from "../../src/ui/help-lines.ts";
import { COMMANDS } from "../../src/discord/commands/index.ts";
import { enabledCommands } from "../../src/app/command-loader.ts";
import { withConfig } from "../helpers/config.ts";
import { iconEntries, useUploaded } from "../../src/ui/icons.ts";
import { textFor } from "../../src/ui/text/index.ts";
const KO = textFor("ko");

// 실행 목록(켜진 명령)으로 만든다. /help가 client.commands로 하는 것과 같다
const sectionsNow = () =>
  helpSections(
    KO,
    enabledCommands().map((command) => ({ defined: { name: command.name, description: (KO.commands as Record<string, { description: string }>)[command.name].description }, help: command.help })),
  );

const EXPECTED = [
  {
    key: "play",
    lines: ["`/play`: 곡을 재생해요", "`/playfirst`: 대기열 맨 앞에 곡을 넣어요 💿", "`/pause`: 일시정지 상태를 전환해요 💿", "`/stop`: 재생을 멈추고 음성 채널에서 나가요 💿", "`/skip`: 현재 재생 중인 곡을 건너뛰어요 💿 (자기가 추가한 곡은 누구나)", "`/previous`: 이전 곡으로 되돌아가요 💿", "`/replay`: 현재 곡을 처음부터 재생해요 💿", "`/seek`: 현재 곡의 특정 시간으로 이동해요 💿", "`/highlight`: 현재 곡의 하이라이트로 이동해요 💿"],
  },
  {
    key: "queue",
    lines: ["`/queue`: 대기열을 보여줘요", "`/clear`: 대기열을 비워요 💿", "`/remove`: 대기열에서 곡이나 구간을 빼요 💿 (자기가 추가한 곡은 누구나)", "`/move`: 대기열에서 곡의 순번을 옮겨요 💿", "`/shuffle`: 대기열을 무작위로 섞어요 💿"],
  },
  {
    key: "mode",
    lines: ["`/loop`: 반복 모드를 설정해요 💿", "`/autoplay`: 자동재생을 켜거나 꺼요 💿", "`/volume`: 볼륨을 설정해요 💿", "`/normalize`: 볼륨 정규화를 켜거나 꺼요 💿"],
  },
  {
    key: "explore",
    lines: ["`/search`: 곡을 검색해요", "`/nowplaying`: 재생 중인 곡의 정보를 보여줘요", "`/recap`: 서버 리캡이나 내 리캡을 이미지나 자세한 글로 보여줘요"],
  },
  {
    key: "channel",
    lines: [
      "`/join`: 봇을 음성 채널에 참가시켜요",
      "`/leave`: 대기열을 저장하고 음성 채널에서 나가요 💿",
      "`/247`: 상주 모드를 켜거나 꺼요. 켜면 음성 채널에서 나가지 않고 계속 머물러요 💿",
      "`/privacy`: 내 청취 기록을 켜거나 끄고, 지금까지의 기록을 삭제해요",
      "`/incognito`: 지정한 시간 동안 내 청취 기록을 남기지 않아요 (비공개 세션)",
      "`/setchannel`: 제 전용 채널을 설정해요 (곡 요청 및 공지에 사용돼요) 🛡️",
      "`/setting`: 서버 설정을 열어요 🛡️",
      "`/setplaylistlimit`: 재생목록을 넣을 때 한 번에 넣을 곡 수를 정해요 🛡️",
      "`/dashboard`: 재생 패널을 이 채널의 맨 아래에 다시 표시해요 (봇 전용 채널에서는 누구나, 그 외에는 💿)",
    ],
  },
  {
    key: "info",
    lines: ["`/ping`: 봇의 응답 시간을 측정해요", "`/system`: 봇의 시스템 정보를 보여줘요 🔑", "`/license`: 라이선스와 소스 코드 저장소를 표시해요", "`/invite`: 봇 초대 링크를 보여줘요"],
  },
];

test("명령 정의에서 만든 /help의 줄(섹션, 순서, 권한 표시)", () => {
  const sections = withConfig({ sponsorblock: { enabled: true } }, sectionsNow);
  assert.deepEqual(
    sections.map(({ key, lines }) => ({ key, lines })),
    EXPECTED,
  );
  assert.deepEqual(sections.find((one) => one.key === "channel")?.tiers, ["everyone", "dj", "server-manager", "dj-outside-bot-channel"], "섹션에 나온 권한 등급을 나온 순서로 한 번씩");
});

test("꺼진 명령은 도움말에도 없다", () => {
  const lines = withConfig({ sponsorblock: { enabled: false } }, sectionsNow).flatMap((section) => section.lines);
  assert.equal(
    lines.some((line) => line.startsWith("`/highlight")),
    false,
  );
  assert.ok(lines.some((line) => line.startsWith("`/play`")));
});

test("help를 적은 켜진 명령은 도움말에 한 번씩, /help 자신은 담지 않는다", () => {
  const lines = withConfig({ sponsorblock: { enabled: true } }, sectionsNow).flatMap((section) => section.lines);
  for (const command of withConfig({ sponsorblock: { enabled: true } }, enabledCommands)) {
    const count = lines.filter((line) => line.startsWith(`\`/${command.name}\``)).length;
    assert.equal(count, command.help ? 1 : 0, command.name);
  }
  assert.equal(COMMANDS.find((command) => command.name === "help")?.help, null);
});

test('"서버 관리 권한" 표시는 디스코드가 그 권한으로 막는 명령(default_member_permissions)과 같다', () => {
  for (const command of COMMANDS) {
    const gated = Boolean(command.data(KO.commands).toJSON().default_member_permissions);
    assert.equal(command.help?.tier === "server-manager", gated, command.name);
  }
});

test("줄에는 옵션을 적지 않는다(입력할 때 디스코드 자동완성이 보인다). 권한 표시를 끝에 붙인다", () => {
  const [section] = helpSections(KO, [
    { defined: { name: "x", description: "설명" }, help: { section: "play", tier: "dj" } },
    { defined: { name: "y", description: "설명" }, help: { section: "play", tier: "server-manager" } },
    { defined: { name: "z", description: "설명" }, help: { section: "play", tier: "everyone" } },
  ]);
  assert.deepEqual(section.lines, ["`/x`: 설명 💿", "`/y`: 설명 🛡️", "`/z`: 설명"]);
});

test("보는 사람이 못 쓰는 등급의 줄에는 자물쇠, 섹션에 자물쇠가 붙었는지도 준다", () => {
  const commands = [
    { defined: { name: "x", description: "설명" }, help: { section: "play", tier: "dj" } },
    { defined: { name: "z", description: "설명" }, help: { section: "play", tier: "everyone" } },
  ] as const;
  const [locked] = helpSections(KO, [...commands], null, (tier) => tier !== "dj");
  assert.deepEqual(locked.lines, ["`/x`: 설명 💿 🔒", "`/z`: 설명"]);
  assert.equal(locked.locked, true);
  assert.equal(helpSections(KO, [...commands])[0].locked, false, "판정을 주지 않으면 모두 열림");
});

test("앱 이모지와 19자리 명령 id를 담아도(줄마다 45자 안팎 길어진다) 화면마다 글자 합이 Components V2 상한(4000자) 안, 여유 500자", async () => {
  const { homeView, sectionView } = await import("../../src/discord/commands/help.ts");
  const { rememberCommandIds } = await import("../../src/ui/command-mentions.ts");
  useUploaded(new Map(iconEntries().map((entry, i) => [entry.name, { id: String(1514244801397260398n + BigInt(i)), animated: entry.spec.shape === "spin" }])));
  const commands = withConfig({ sponsorblock: { enabled: true } }, enabledCommands);
  rememberCommandIds(commands.map((command, i) => ({ name: command.name, id: String(1514244801397260398n + BigInt(i)) })));
  try {
    const running = new Map(commands.map((command) => [command.name, command]));
    const textsOf = (view: { toJSON(): unknown }) => {
      const texts: string[] = [];
      const walk = (node: unknown) => {
        if (Array.isArray(node)) node.forEach(walk);
        else if (node && typeof node === "object") {
          const { content } = node as { content?: unknown };
          if (typeof content === "string") texts.push(content);
          Object.values(node).forEach(walk);
        }
      };
      walk(view.toJSON());
      return texts;
    };
    const pages = { home: textsOf(homeView(KO, running)), ...Object.fromEntries(SECTIONS.map((key) => [key, textsOf(sectionView(KO, running, key))])) };
    const all = Object.values(pages).flat().join("\n");
    assert.match(all, /<\/play:\d{19}>/, "명령 멘션이 실렸다");
    assert.match(all, /<:music:\d{19}>/, "앱 이모지가 실렸다");
    for (const [page, texts] of Object.entries(pages)) {
      const total = texts.reduce((sum, text) => sum + text.length, 0);
      assert.ok(total <= 3500, `${page}: 글자 합 ${total}자`);
    }
  } finally {
    useUploaded(new Map());
    rememberCommandIds([]);
  }
});
