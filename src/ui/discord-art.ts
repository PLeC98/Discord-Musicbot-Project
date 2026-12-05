// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 디스코드에 붙이는 곡 썸네일. 디스코드는 눌러서 크게 보여 주므로 큰 이미지를 붙인다.
// 유튜브 maxresdefault는 옛 영상에 없어(404) 영상마다 한 번 HEAD로 확인한다. 없거나 확인하지 못하면 늘 있는 hqdefault(480×360).
// 확인은 prepare가 하고(재생 패널을 그리기 전), 그리는 쪽은 urlOf로 아는 답만 쓴다(모르면 hqdefault).
// 썸네일 주소가 없는 직접 링크 곡은 찾아 둔 파일 태그 이미지(sources/embedded-art)를 첨부한다(artFor). 디스코드에는 봇의 공개 주소가 없다

import { artOf, youtubeArt, youtubeIdOf } from "../rules/track-art.ts";
import * as embeddedArt from "../sources/embedded-art.ts";
import logger from "../infra/log/logger.ts";
import { L } from "../infra/log/text.ts";
const log = logger.child({ category: "player" });

const TIMEOUT_MS = 3000;
/** 기억할 영상 수. 넘으면 오래된 것부터 잊는다 */
const KEEP = 1000;

type Head = (url: string) => Promise<{ ok: boolean; status: number }>;
let head: Head = (url) => globalThis.fetch(url, { method: "HEAD", signal: AbortSignal.timeout(TIMEOUT_MS) });

/** 영상 ID → 큰 썸네일이 있나 */
const known = new Map<string, boolean>();
const asking = new Map<string, Promise<void>>();

/** 이 썸네일의 큰 것이 있는지 확인해 둔다. 유튜브가 아니거나 이미 알면 바로 끝난다 */
function prepare(url: string | null | undefined): Promise<void> {
  const videoId = youtubeIdOf(url);
  if (!videoId || known.has(videoId)) return Promise.resolve();
  let pending = asking.get(videoId);
  if (!pending) {
    pending = head(youtubeArt(videoId, "large"))
      .then((res) => remember(videoId, res.ok))
      .catch((error: unknown) => {
        log.warn(L.player.hqThumbnailCheckFailed({ videoId }), error);
        remember(videoId, false);
      })
      .finally(() => asking.delete(videoId));
    asking.set(videoId, pending);
  }
  return pending;
}

function remember(videoId: string, large: boolean) {
  known.set(videoId, large);
  if (known.size > KEEP) known.delete(known.keys().next().value as string);
}

/** 디스코드에 붙일 썸네일 주소(없으면 null) */
function urlOf(url: string | null | undefined): string | null {
  const videoId = youtubeIdOf(url);
  if (!videoId) return artOf(url, "large");
  return youtubeArt(videoId, known.get(videoId) ? "large" : "standard");
}

/** 첨부하는 파일 태그 이미지의 파일 이름 */
const ART_NAME = "art.jpg";

/** 디스코드에 붙일 썸네일: 주소, 첨부라면 그 파일과 fingerprint(패널이 무엇을 붙였는지 기억한다) */
type DiscordArt = { url: string; file?: { attachment: Buffer; name: string }; fingerprint?: string };

/**
 * 이 곡에 붙일 썸네일. 곡의 썸네일 주소가 있으면 그 큰 것(유튜브는 큰 썸네일이 있는지 확인해 둔다), 직접 링크 곡이면 찾아 둔 파일 태그 이미지의 첨부.
 * 파일 태그 이미지는 메모리, 캐시 파일에서만 읽는다(통신을 기다리지 않는다. 모르면 null이고, 찾으면 플레이어가 새로 그린다)
 * wait: false면 유튜브 큰 썸네일 확인을 기다리지 않고 아는 답(모르면 hqdefault)을 쓴다. 확인은 뒤에서 해 둔다(상호작용의 3초 응답처럼 기다릴 수 없는 곳)
 */
async function artFor(track: { thumbnail?: string | null; audioUrl?: string } | null | undefined, { wait = true }: { wait?: boolean } = {}): Promise<DiscordArt | null> {
  if (!track) return null;
  if (artOf(track.thumbnail)) {
    if (wait) await prepare(track.thumbnail);
    else void prepare(track.thumbnail);
    const url = urlOf(track.thumbnail);
    return url ? { url } : null;
  }
  const art = embeddedArt.artFor(track);
  const jpeg = art ? await embeddedArt.imageOf(art.fingerprint) : null;
  return art && jpeg ? { url: `attachment://${ART_NAME}`, file: { attachment: jpeg, name: ART_NAME }, fingerprint: art.fingerprint } : null;
}

export { prepare, urlOf, artFor };
export type { DiscordArt };
export const _internals = {
  useHead(fake: Head) {
    head = fake;
    known.clear();
  },
};
