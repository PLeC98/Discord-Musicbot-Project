// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/dashboard/view-as.ts: 권한 수준 오버라이드.
//
// 판정 로직(src/usecases/permissions.ts)은 그대로 두고 입력(권한, 역할)만 교체하므로 UI와 서버 강제가 함께 따라온다. 진짜 운영자의 세션에서, 그 서버의 실제 계층보다 낮을 때만 바꾼다.
// 낮춰도 운영자가 잠기지 않는다. requireOwner는 실 운영자 기준(isRealOwner)이라 해제 경로가 남는다.

// 봇 운영자 판정은 요청마다 config.dashboard.ownerId와 대조한다.
// dotenv는 이미 설정된 process.env를 덮지 않으므로 .env가 있어도 이 값이 이긴다.
process.env.OWNER_ID = "owner";

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { PermissionFlagsBits, type GuildMember } from "discord.js";
import type { Request } from "express";
import { fake } from "../helpers/fake.ts";

const { openTempStore, setGuild } = await import("../helpers/temp-store.ts");
const store = openTempStore("perm-");
after(() => store.close());

const { getViewAs, isOwner, shadowMember } = await import("../../src/dashboard/view-as.ts");
const { TIERS } = await import("../../src/dashboard/contract/identity.ts");
const { isRealOwner } = await import("../../src/dashboard/owner.ts");
const { default: config } = await import("../../src/config/index.ts");
const { isServerManager, isDj, checkVoice, checkControl, checkAdd } = await import("../../src/usecases/permissions.ts");

// 세션의 오버라이드 필드에는 무엇이든 들어올 수 있다고 본다(모르는 값, 글자가 아닌 값)
const req = (tier: unknown, userId = "owner") => fake<Request>({ session: { user: { id: userId }, ...(tier === undefined ? {} : { viewAs: tier }) } });

// 실 GuildMember를 흉내내되 permissions/roles를 프로토타입 쪽 getter가 아닌 own 프로퍼티로 둔다.
// shadowMember는 Object.create로 이걸 프로토타입에 놓으므로 어느 쪽이든 가려진다.
function member({ perms = [] as bigint[], roles = [] as string[], voice = null as string | null, botVoice = null as string | null } = {}) {
  return fake<GuildMember>({
    id: "u1",
    permissions: { has: (p: bigint) => perms.includes(p) },
    roles: { cache: { has: (id: string) => roles.includes(id) } },
    guild: { id: "g", roles: { cache: { has: () => true, get: (id: string) => ({ id }) } }, members: { me: { voice: { channel: botVoice ? { id: botVoice } : null } } } },
    voice: { channel: voice ? { id: voice } : null },
  });
}

// ── 대역 멤버 ────────────────────────────────────────────────────────────────

test("오버라이드가 없으면 원본을 그대로 돌려준다", async () => {
  const m = member({ perms: [PermissionFlagsBits.ManageGuild] });
  assert.equal(await shadowMember(req(undefined), m), m);
  assert.equal(await shadowMember(req(null), m), m);
  assert.equal(await shadowMember(req("nonsense"), m), m, "모르는 값은 오버라이드 없음으로 취급");
  assert.equal(await shadowMember(req("owner"), m), m, "운영자는 계층이 아니다(오버라이드 없음)");
});

// 그 서버에서의 실제 계층
const REAL = {
  "server-manager": () => member({ perms: [PermissionFlagsBits.ManageGuild], voice: "vc-A", botVoice: "vc-A" }),
  dj: () => member({ roles: ["dj-role"], voice: "vc-A", botVoice: "vc-A" }),
  user: () => member({ voice: "vc-A", botVoice: "vc-A" }),
} as const;
const RANK = { "server-manager": 2, dj: 1, user: 0 } as const;
type Real = keyof typeof REAL;
async function tierOfMember(m: GuildMember): Promise<Real> {
  if (isServerManager(m)) return "server-manager";
  return (await isDj(m)) ? "dj" : "user";
}

test("낮추기만: DJ 역할을 지정한 서버에서 실제 계층 셋 × 선택한 값 넷의 결과는 둘 중 낮은 쪽이다", async () => {
  setGuild("g", { djRoles: ["dj-role"] });
  for (const real of Object.keys(REAL) as Real[]) {
    for (const picked of [undefined, ...TIERS]) {
      const got = await tierOfMember(await shadowMember(req(picked), REAL[real]()));
      const want = picked === undefined || RANK[picked] >= RANK[real] ? real : picked;
      assert.equal(got, want, `실제 ${real}, 선택한 값 ${picked ?? "없음"}`);
    }
  }
});

test("낮추기만: DJ 역할을 지정하지 않은(또는 모두 삭제한) 서버는 모두 DJ라, 일반으로 낮춰도 DJ로 동작한다(그 서버의 진짜 동작)", async () => {
  for (const djRoles of [[], ["deleted-role"]]) {
    setGuild("g", { djRoles });
    const guildWithout = (m: GuildMember) => Object.assign(m, { guild: { ...m.guild, roles: { cache: { has: () => false, get: () => undefined } } } });
    for (const picked of [undefined, ...TIERS]) {
      const real = guildWithout(member({ voice: "vc-A", botVoice: "vc-A" }));
      const m = await shadowMember(req(picked), real);
      assert.equal(isServerManager(m), false, `선택한 값 ${picked ?? "없음"}: 서버 관리자로 오르지 않는다`);
      assert.equal(await isDj(m), true);
      assert.equal(await checkControl(m), null);
    }
  }
});

test("서버 관리자로 보기는 평범한 멤버를 서버 관리자로 올리지 않는다(동일 음성 채널 규칙 면제도 없다)", async () => {
  setGuild("g", { djRoles: ["dj-role"] });
  const m = await shadowMember(req("server-manager"), member({ voice: null, botVoice: "vc-A" }));
  assert.equal(isServerManager(m), false);
  assert.equal(checkVoice(m), "must-be-in-same-voice");
  assert.equal(await checkControl(m), "must-be-in-same-voice");
});

test("dj: 실제 서버 관리자를 낮추면 서버 관리자 면제가 사라지고 동일 음성 채널 규칙을 받는다", async () => {
  setGuild("g", { djRoles: ["dj-role"] });
  const same = await shadowMember(req("dj"), member({ perms: [PermissionFlagsBits.ManageGuild], voice: "vc-A", botVoice: "vc-A" }));
  assert.equal(isServerManager(same), false, "원본이 서버 관리자여도 계층이 내려간다");
  assert.equal(await isDj(same), true);
  assert.equal(await checkControl(same), null);

  const other = await shadowMember(req("dj"), member({ perms: [PermissionFlagsBits.ManageGuild], voice: "vc-B", botVoice: "vc-A" }));
  assert.equal(await checkControl(other), "must-be-in-same-voice");
  const nowhere = await shadowMember(req("dj"), member({ perms: [PermissionFlagsBits.ManageGuild], voice: null, botVoice: "vc-A" }));
  assert.equal(checkAdd(nowhere), "must-be-in-same-voice");
});

test("user: DJ 역할이 설정된 서버에서 실제 DJ를 낮추면 조작이 막히고 곡 추가는 된다", async () => {
  setGuild("g", { djRoles: ["dj-role"] });
  const m = await shadowMember(req("user"), member({ perms: [PermissionFlagsBits.ManageGuild], roles: ["dj-role"], voice: "vc-A", botVoice: "vc-A" }));
  assert.equal(isServerManager(m), false);
  assert.equal(await isDj(m), false, "원본이 DJ 역할을 갖고 있어도 계층이 내려간다");
  assert.equal(await checkControl(m), "must-dj");
  assert.equal(checkAdd(m), null, "곡 추가는 계층 무관, 동일 음성 채널만 맞으면 통과");
});

test("운영자가 아닌 세션(OWNER_ID가 바뀐 옛 운영자 포함)에 남은 오버라이드는 쓰지 않는다", async () => {
  setGuild("g", { djRoles: ["dj-role"] });
  for (const tier of TIERS) {
    const r = req(tier, "former-owner");
    assert.equal(getViewAs(r), null);
    const real = member({ perms: [PermissionFlagsBits.ManageGuild], voice: "vc-A", botVoice: "vc-A" });
    assert.equal(await shadowMember(r, real), real, "낮추지도 않는다");
  }
  // 운영자가 바뀌면 그 순간부터 적용된다
  const r = req("user");
  assert.equal(getViewAs(r), "user");
  config.dashboard.ownerId = "new-owner";
  try {
    assert.equal(getViewAs(r), null);
  } finally {
    config.dashboard.ownerId = "owner";
  }
});

test("대역 멤버도 id, guild, voice는 원본 그대로다 (음성 채널 접속은 권한이 아니라 사실)", async () => {
  setGuild("g", { djRoles: ["dj-role"] });
  const orig = member({ roles: ["dj-role"], voice: "vc-A", botVoice: "vc-A" });
  const m = await shadowMember(req("user"), orig);

  assert.notEqual(m, orig, "실제 DJ를 일반으로 낮췄다");
  assert.equal(m.id, "u1");
  assert.equal(m.guild.id, "g");
  assert.equal(m.voice.channel?.id, "vc-A");
  assert.equal(checkVoice(m), null, "같은 채널이면 계층과 무관하게 통과");
  assert.equal(orig.roles.cache.has("dj-role"), true, "원본은 변형되지 않는다");
});

// ── 운영자 판정 ──────────────────────────────────────────────────────────────

test("isOwner는 오버라이드를 따르고, isRealOwner는 따르지 않는다", () => {
  for (const tier of ["server-manager", "dj", "user"]) {
    assert.equal(isOwner(req(tier)), false, `${tier}로 낮추면 운영자 권한이 빠진다`);
    assert.equal(isRealOwner(req(tier)), true, `${tier}로 낮춰도 해제 경로(requireOwner)는 남는다`);
  }

  assert.equal(isOwner(req(undefined)), true);
  assert.equal(isOwner(req("owner")), true, "모르는 값은 오버라이드 없음");
});

test("운영자가 아니면 오버라이드로 권한을 얻을 수 없다", () => {
  for (const tier of [undefined, "owner", "server-manager"]) {
    assert.equal(isOwner(req(tier, "someone-else")), false);
    assert.equal(isRealOwner(req(tier, "someone-else")), false);
  }
});

test("getViewAs는 알려진 계층만 통과시킨다", () => {
  for (const tier of TIERS) assert.equal(getViewAs(req(tier)), tier);
  for (const bad of [undefined, null, "", "admin", "owner", "OWNER", 1, {}]) assert.equal(getViewAs(req(bad)), null, "운영자는 계층이 아니다");
  assert.equal(getViewAs(fake<Request>({})), null, "세션이 없어도 예외를 던지지 않는다");
});
