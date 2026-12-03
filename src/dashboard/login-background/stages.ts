// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 로그인 배경의 단계 실행기를 runner에 단다(봇이 켜질 때 한 번).
import { useExecutors, useRecounter } from "./runner.ts";
import { receive } from "./source.ts";
import { preview, recount } from "./preview.ts";
import { strip } from "./strip.ts";
import { highRes, receiveYoutube } from "./youtube.ts";
import { stills, thumb } from "./stills.ts";
import { tones } from "./tones.ts";
import { drop, encode, h264 } from "./encode.ts";

function registerStages() {
  useExecutors({ receive: (job) => (job.item.from === "youtube" ? receiveYoutube(job) : receive(job)), preview, strip, highRes, thumb, stills, tones, h264, encode, drop });
  useRecounter(recount);
}

export { registerStages };
