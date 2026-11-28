// 리캡 카드의 값: 리캡에서 요약 값을 고르고 많이 들은 곡의 앨범아트를 받아 그리기 워커에 맡긴다. 디스코드 /recap(채널에 올리기 포함)과 대시보드 공유가 같이 쓴다.
// 같은 값의 카드는 한 번만 그리고(동시에 부르면 하나로 묶는다) 잠시 기억한다. 잇달아 열거나 눌러도 워커가 같은 그림을 다시 그리지 않는다

import { cardOf, type Recap, type RecapEntry } from "../../rules/listening-recap.ts";
import type { RecapPeriod } from "../../rules/local-clock.ts";
import type { Language } from "../../rules/languages.ts";
import { sharedTextFor } from "../text/shared.ts";
import { squareImagesOf } from "../queue-mosaic/thumbnails.ts";
import { renderRecapCard } from "../card-render/render.ts";
import type { RecapCardData } from "./draw.ts";

/** 카드의 앨범아트 판에 넣는 그림 수 */
const ARTS = 6;
/** 그린 카드를 기억하는 수(한 장 100 ~ 200KB)와 시간(ms) */
const KEEP = 30;
const KEEP_MS = 10 * 60_000;

/** 리캡 카드에 들어갈 것. name은 서버 이름, owner는 채널에 올린 개인 리캡의 주인 이름 */
type RecapCardInput = { recap: Recap; scope: "guild" | "me"; name: string | null; owner: string | null; period: RecapPeriod; ongoing: boolean; language: Language };

const made = new Map<string, { image: Buffer; at: number }>();
const making = new Map<string, Promise<Buffer>>();

// 판에 넣을 그림의 줄: 1위 곡이 먼저(카드 색을 뽑는다), 이어 많이 들은 곡, 가수, 새로 만난 곡 차례로 그림이 다른 것만
function artEntriesOf(recap: Recap): RecapEntry[] {
  const top = cardOf(recap, "topSong");
  const lists = [top ? [top.entry] : [], cardOf(recap, "songs")?.entries ?? [], cardOf(recap, "artists")?.entries ?? [], cardOf(recap, "newSongs")?.entries ?? []];
  const seen = new Set<string>();
  const out: RecapEntry[] = [];
  for (const entry of lists.flat()) {
    if (!entry.thumbnail || seen.has(entry.thumbnail)) continue;
    seen.add(entry.thumbnail);
    out.push(entry);
    if (out.length >= ARTS) break;
  }
  return out;
}

function remember(key: string, image: Buffer) {
  made.delete(key);
  made.set(key, { image, at: Date.now() });
  if (made.size > KEEP) made.delete(made.keys().next().value as string);
}

/** 리캡 카드(JPEG). 열리지 않은 리캡이면 null. 그리지 못하면 예외 */
async function recapCardImage(input: RecapCardInput): Promise<Buffer | null> {
  const summary = cardOf(input.recap, "summary");
  if (!input.recap.opened || !summary) return null;
  const labels = sharedTextFor(input.language).labels;
  const values: Omit<RecapCardData, "arts"> = {
    language: input.language,
    scope: input.scope,
    name: input.name,
    owner: input.owner,
    period: input.period,
    ongoing: input.ongoing,
    heardMs: summary.heardMs,
    topSong: summary.topSong ? labels.songTitle(summary.topSong.title) : null,
    topArtist: summary.topArtist?.title ?? null,
    personality: summary.personality,
    topBroadcast: summary.topBroadcast ? labels.songTitle(summary.topBroadcast.title) : null,
  };
  const entries = artEntriesOf(input.recap);
  const key = JSON.stringify([values, entries.map((e) => e.thumbnail)]);
  const kept = made.get(key);
  if (kept && Date.now() - kept.at < KEEP_MS) return kept.image;
  let job = making.get(key);
  if (!job) {
    job = squareImagesOf(entries.map((e) => ({ thumbnail: e.thumbnail })))
      .then((arts) => renderRecapCard({ ...values, arts }))
      .finally(() => making.delete(key));
    making.set(key, job);
  }
  const image = await job;
  remember(key, image);
  return image;
}

export { recapCardImage };
export type { RecapCardInput };
