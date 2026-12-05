// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/sources/stream-url.ts: 재생용 스트림을 어디서 가져올지 선택하는 곳. 곡이 어디서 왔는지(platform)가 아니라 음원 주소가 정한다.
//
// platform은 youtube/spotify/soundcloud/direct 말고도 자동재생 소스 이름(vocadb, lastfm, lbradio, touhoudb 등)이 온다.
// 모르는 platform일 때 예외를 던지면 캐시에 없는 곡만 실패해 "두 곡은 되다가 갑자기 안 되는" 모양으로 나타난다.

import { test } from "node:test";
import assert from "node:assert/strict";
import { md5 } from "../../src/rules/audio-key-of.ts";

// 실제로 유튜브에 붙지 않는다. 어느 주소로 가는지만 본다
const asks: Array<{ url: string; seek?: number }> = [];
const youtube = {
  getStream: async (url: string) => {
    asks.push({ url });
    return { url: "fake" };
  },
  isVideoUnavailableError: () => false,
};

const streamUrl = await import("../../src/sources/stream-url.ts");

test("출처가 따로 있는 곡은 찾아 둔 영상에서 소리를 가져온다", async () => {
  for (const platform of ["vocadb", "touhoudb", "utaitedb", "lastfm", "lbradio", "animethemes"]) {
    asks.length = 0;
    const track = { platform, pageUrl: `https://${platform}.example/song/1`, audioUrl: "https://www.youtube.com/watch?v=abc", title: "곡" };

    await streamUrl.getStream(track, { youtube });

    assert.equal(asks.at(-1)?.url, "https://www.youtube.com/watch?v=abc", `${platform}: 출처 주소가 아니라 영상에서 가져와야 한다`);
  }
});

test("유튜브 곡은 그대로 자기 주소를 쓴다", async () => {
  asks.length = 0;
  await streamUrl.getStream({ platform: "youtube", audioUrl: "https://www.youtube.com/watch?v=zzz" }, { youtube });
  assert.equal(asks.at(-1)?.url, "https://www.youtube.com/watch?v=zzz");
});

test("음원을 직접 트는 곡은 주소 서술자만 돌려준다. 여기서 열면 프리로드에서 연결 누수가 생긴다", async () => {
  const got = await streamUrl.getStream({ platform: "animethemes", audioUrl: "https://a.animethemes.moe/X.ogg" }, { youtube });
  assert.deepEqual(got, { url: "https://a.animethemes.moe/X.ogg", platform: "direct", httpHeaders: {}, liveStatus: null, audioKey: `dl:${md5("https://a.animethemes.moe/X.ogg")}` });
});

test("담을 때 라이브로 적은 직접 링크(인터넷 라디오)는 라이브 서술자로 연다", async () => {
  const got = await streamUrl.getStream({ platform: "direct", audioUrl: "https://radio.test/stream.mp3", isLive: true }, { youtube });
  assert.equal(got.liveStatus, "is_live");
});

test("서술자에는 받은 음원 주소의 키가 담긴다. 링크 데이터의 영상이 내려가 다시 찾았으면 새 영상의 키다", async () => {
  const got = await streamUrl.getStream({ platform: "youtube", audioUrl: "https://www.youtube.com/watch?v=keykeykey01" }, { youtube });
  assert.equal(got.audioKey, "yt:keykeykey01", "CDN 주소(fake)가 아니라 음원 주소로 센다");

  const track = { platform: "youtube", title: "곡", audioUrl: "https://www.youtube.com/watch?v=gonegonego1", audioFoundBy: "ledger" as const };
  const dead = {
    getStream: async (url: string) => {
      if (url.includes("gonegonego1")) throw new Error("ERROR: Video unavailable");
      return { url: "fresh" };
    },
    isVideoUnavailableError: () => true,
  };
  const equivalent = {
    findYouTubeEquivalent: async () => null,
    reresolveYouTube: async (t: { audioUrl?: string | null }) => (t.audioUrl = "https://www.youtube.com/watch?v=newnewnew01"),
  };
  const again = await streamUrl.getStream(track, { youtube: dead, equivalent });
  assert.equal(again.audioKey, "yt:newnewnew01");
});

test("음원 주소가 알려진 사이트의 다른 주소면 거절한다", async () => {
  await assert.rejects(() => streamUrl.getStream({ platform: "없는것", audioUrl: "https://www.youtube.com/@channel" }, { youtube }), /지원되지 않는 음원 주소/);
});
