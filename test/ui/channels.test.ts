// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/ui/channels.ts: 글을 보낼 수 있는 채널, 봇이 메시지를 보낼 수 있는 채널, 재생 패널을 올릴 수 있는 채널

import { test } from "node:test";
import assert from "node:assert/strict";
import { PermissionFlagsBits, type GuildTextBasedChannel } from "discord.js";
import { canPostPanel, canWrite } from "../../src/ui/channels.ts";
import { fake } from "../helpers/fake.ts";

// 채널 가짜. perms는 봇에게 있는 권한
function channel({ thread = false, viewable = true, sendable = true, timedOut = false, perms = [PermissionFlagsBits.SendMessages, PermissionFlagsBits.AttachFiles] } = {}) {
  return fake<GuildTextBasedChannel>({
    send: async () => ({}),
    isTextBased: () => true,
    isThread: () => thread,
    viewable,
    sendable,
    guild: { members: { me: { isCommunicationDisabled: () => timedOut } } },
    permissionsFor: () => ({ has: (bit: bigint) => perms.includes(bit) }),
  });
}

test("canPostPanel: 보기(viewable), 보내기, 첨부 권한이 있고 타임아웃이 아니어야 한다. 스레드는 sendable과 첨부", () => {
  assert.equal(canPostPanel(channel()), true);
  assert.equal(canPostPanel(channel({ viewable: false })), false, "보기 권한이 없으면 보내기 권한이 있어도 403");
  assert.equal(canPostPanel(channel({ perms: [PermissionFlagsBits.AttachFiles] })), false, "보내기");
  assert.equal(canPostPanel(channel({ perms: [PermissionFlagsBits.SendMessages] })), false, "패널은 첨부가 붙는다");
  assert.equal(canPostPanel(channel({ timedOut: true })), false, "타임아웃");
  assert.equal(canPostPanel(channel({ thread: true, viewable: false })), true, "스레드는 sendable로 본다");
  assert.equal(canPostPanel(channel({ thread: true, sendable: false })), false);
  assert.equal(canPostPanel(channel({ thread: true, perms: [PermissionFlagsBits.SendMessagesInThreads] })), false, "스레드도 첨부");
});

test("canWrite: 보기, 보내기 권한이 있고 타임아웃이 아니어야 한다(첨부 권한은 보지 않는다). 스레드는 sendable로 보고, 메시지를 보낼 수 없는 채널 종류와 없는 채널은 false", () => {
  assert.equal(canWrite(channel({ perms: [PermissionFlagsBits.SendMessages] })), true);
  assert.equal(canWrite(channel({ viewable: false })), false);
  assert.equal(canWrite(channel({ perms: [] })), false);
  assert.equal(canWrite(channel({ timedOut: true })), false);
  assert.equal(canWrite(channel({ thread: true, viewable: false, perms: [] })), true);
  assert.equal(canWrite(channel({ thread: true, sendable: false })), false);
  assert.equal(canWrite(fake<GuildTextBasedChannel>({ isTextBased: () => false })), false, "분류 같은 채널");
  assert.equal(canWrite(null), false);
});
