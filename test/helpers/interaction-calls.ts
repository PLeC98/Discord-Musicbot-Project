// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 응답 상태(replied, deferred)와 호출한 순서를 흉내 내는 가짜 상호작용. reply, deferReply, deferUpdate가 그 값을 바꿔야 src/ui/delivery의 분기 테스트가 헛되이 통과하지 않는다.
// 보낸 것은 flags로 본인(self), 모두(all)를 구분해 calls에 적는다

import { MessageFlags, type RepliableInteraction } from "discord.js";
import { fake } from "./fake.ts";

// 상호작용마다 다른 id. 첫 응답의 삭제 예약이 이 id로 걸린다
let seq = 0;

type Over = { replied?: boolean; deferred?: boolean; command?: boolean; component?: boolean; channel?: boolean; denied?: boolean };

function asked({ replied = false, deferred = false, command = true, component = false, channel = true, denied = false }: Over = {}) {
  const calls: string[] = [];
  // 보낸 첨부 이름(응답, 후속, 채널)
  const files: string[][] = [];
  const visible = (p: { flags?: unknown; files?: Array<{ name: string }> } = {}) => {
    if (p.files) files.push(p.files.map((file) => file.name));
    return [p.flags].flat().includes(MessageFlags.Ephemeral) ? "self" : "all";
  };
  const it = {
    id: `i${++seq}`,
    replied,
    deferred,
    isChatInputCommand: () => command,
    isMessageComponent: () => component,
    reply: async (p: { flags?: unknown }) => {
      calls.push(`reply:${visible(p)}`);
      it.replied = true;
      return { resource: { message: { id: "R" } } };
    },
    deferReply: async (p?: { flags?: unknown }) => {
      calls.push(`deferReply:${visible(p)}`);
      it.deferred = true;
    },
    followUp: async (p: { flags?: unknown }) => (calls.push(`followUp:${visible(p)}`), { id: "F" }),
    editReply: async () => calls.push("editReply"),
    deferUpdate: async () => ((it.deferred = true), calls.push("deferUpdate")),
    deleteReply: async (id?: string) => calls.push(id ? `delete:${id}` : "delete"),
    channel: channel
      ? {
          send: async (p: { files?: Array<{ name: string }> }) => {
            calls.push(`send:${visible(p)}`.replace(":all", ""));
            if (denied) throw new Error("Missing Permissions");
            return { id: "C", delete: async () => calls.push("delete:C") };
          },
        }
      : null,
  };
  return { it, calls, files, real: fake<RepliableInteraction>(it) };
}

export { asked };
