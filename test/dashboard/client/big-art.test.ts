// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// dashboard/src/utils/big-art.ts: 크게 그릴 앨범 아트 주소. 출처의 큰 이미지부터 쓰고, 대체 이미지이거나 못 불러온 것은 기억해 다음 크기로 넘어간다. 사라진 영상의 대체 이미지는 이미지 없음

import { test } from "node:test";
import assert from "node:assert/strict";
import { bigArt, liveArt, noteArt, seeArt } from "../../../dashboard/src/utils/big-art.ts";

const SMALL = (id: string) => `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;
const event = (type: "load" | "error", src: string, naturalWidth = 1280) => ({ type, target: { getAttribute: () => src, naturalWidth } }) as unknown as Event;

test("큰 칸은 유튜브 1280×720(large), 480×360(standard) 주소를 쓰고, 그 밖의 출처는 그대로", () => {
  assert.equal(bigArt(SMALL("aaaaaaaaaaa"), "large"), "https://i.ytimg.com/vi/aaaaaaaaaaa/maxresdefault.jpg");
  assert.equal(bigArt(SMALL("aaaaaaaaaaa"), "standard"), "https://i.ytimg.com/vi/aaaaaaaaaaa/hqdefault.jpg");
  assert.equal(bigArt("https://example.com/cover.jpg", "large"), "https://example.com/cover.jpg");
  assert.equal(bigArt(null, "large"), null);
});

test("큰 앨범 아트가 대체 이미지(120×90)이거나 못 불러왔으면 기억해 다음 크기로, 원래 주소를 못 불러온 것만 broken", () => {
  const url = SMALL("bbbbbbbbbbb");
  const large = bigArt(url, "large")!;
  assert.equal(noteArt(event("load", large), url), "ok");
  assert.equal(bigArt(url, "large"), large, "제대로 불러온 것은 그대로");

  assert.equal(noteArt(event("load", large, 120), url), "retry", "유튜브의 대체 이미지");
  const standard = bigArt(url, "large")!;
  assert.match(standard, /hqdefault\.jpg$/);
  assert.equal(noteArt(event("error", standard), url), "retry");
  assert.equal(bigArt(url, "large"), url, "큰 앨범 아트가 다 없으면 원래 주소");
  assert.equal(bigArt(url, "standard"), url, "기억은 크기마다가 아니라 주소마다라 같이 쓴다");

  assert.equal(noteArt(event("error", url), url), "broken");
  assert.equal(noteArt(event("load", url, 320), url), "ok");
});

test("원래 주소까지 대체 이미지(사라진 영상)면 broken이고, 그 뒤로 bigArt와 liveArt가 null을 준다", () => {
  const url = SMALL("ccccccccccc");
  assert.equal(noteArt(event("load", bigArt(url, "large")!, 120), url), "retry");
  assert.equal(noteArt(event("load", bigArt(url, "large")!, 120), url), "retry");
  assert.equal(bigArt(url, "large"), url);
  assert.equal(noteArt(event("load", url, 120), url), "broken");
  assert.equal(bigArt(url, "large"), null);
  assert.equal(liveArt(url, false), null);
});

test("seeArt: 불러온 유튜브 썸네일이 대체 이미지면 liveArt가 null, 원래 120×90 크기이거나 다른 출처인 이미지는 판별하지 않는다", () => {
  const lost = SMALL("ddddddddddd");
  const kept = SMALL("eeeeeeeeeee");
  const tiny = "https://i.ytimg.com/vi/fffffffffff/default.jpg";
  const other = "https://s4.anilist.co/file/cover.jpg";
  assert.equal(liveArt(lost, false), lost, "모르는 동안은 주소 그대로");
  assert.equal(seeArt(event("load", lost, 120)), true);
  assert.equal(seeArt(event("load", kept, 320)), false);
  assert.equal(seeArt(event("load", tiny, 120)), false);
  assert.equal(seeArt(event("load", other, 100)), false);
  assert.equal(liveArt(lost, false), null);
  assert.equal(liveArt(kept, false), kept);
  assert.equal(liveArt(tiny, false), tiny);
  assert.equal(liveArt(other, false), other);
  assert.equal(liveArt(null, false), null);
});
