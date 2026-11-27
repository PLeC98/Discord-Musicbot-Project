// 곡 정보(listening.db의 track_info)의 읽기와 쓰기. 판정은 rules/track-info가 하고, 언제 판정할지는 usecases/track-info가 정한다.
// 재생 항목이 지워지면 곡 정보도 함께 지운다(store/listening-guilds의 정리)

import { listeningDb } from "./listening-db.ts";
import { RULE_VERSION, type TrackInfo, type TrackInput } from "../rules/track-info.ts";
import type { PlayKind, RequestMeta } from "../rules/listening.ts";
import type { NameLink } from "../rules/name-groups.ts";
import { AUTO_LINKS_RANGE_SQL, EFFECTIVE_LINKS_SQL, MANUAL_LINKS_SQL } from "./name-links-sql.ts";
import { editsFor } from "./track-edits.ts";

/** 요청 메타데이터를 모을 때 항목마다 읽는 재생 수(최근 것부터). 같은 곡을 수없이 틀어도 판정 한 번이 짧게 끝나게 한다 */
const REQUESTS_PER_ITEM = 50;

const conn = () => listeningDb.get();

const parse = (text: unknown): Record<string, unknown> | null => {
  if (typeof text !== "string") return null;
  try {
    const value: unknown = JSON.parse(text);
    return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};

/** 판정의 재료(사람의 수정 포함). 없는 항목은 빠진다 */
function inputsOf(keys: string[]): TrackInput[] {
  const db = conn();
  const item = db.prepare("SELECT key, kind, raw, raw_source, length_ms, title, uploader FROM items WHERE key = ?");
  const requests = db.prepare(
    `SELECT extra FROM (
       SELECT extra, started_at FROM plays WHERE item_key = @key AND extra LIKE '%"request"%'
       UNION ALL SELECT extra, started_at FROM personal_plays WHERE item_key = @key AND extra LIKE '%"request"%'
     ) ORDER BY started_at DESC LIMIT @limit`,
  );
  const edits = editsFor(keys);
  return keys.flatMap((key) => {
    const row = item.get(key) as { key: string; kind: string; raw: string | null; raw_source: string | null; length_ms: number | null; title: string | null; uploader: string | null } | undefined;
    if (!row) return [];
    const metas = (requests.all({ key, limit: REQUESTS_PER_ITEM }) as Array<{ extra: string }>).flatMap((r) => {
      const request = parse(r.extra)?.request;
      return request && typeof request === "object" ? [request as RequestMeta] : [];
    });
    return [{ key: row.key, kind: row.kind as PlayKind, raw: parse(row.raw), rawSource: row.raw_source, requests: metas, lengthMs: row.length_ms, title: row.title, uploader: row.uploader, edit: edits.get(key) ?? null }];
  });
}

const UPSERT = `INSERT INTO track_info (target, kind, artists, featured, title, version, work, original, evidence, evidence_source, album, genres, release_year, song_key, work_key, rule_version, judged_at)
  VALUES (@target, @kind, @artists, @featured, @title, @version, @work, @original, @evidence, @evidence_source, @album, @genres, @release_year, @song_key, @work_key, @rule_version, @judged_at)
  ON CONFLICT(target) DO UPDATE SET kind = excluded.kind, artists = excluded.artists, featured = excluded.featured, title = excluded.title,
    version = excluded.version, work = excluded.work, original = excluded.original, evidence = excluded.evidence, evidence_source = excluded.evidence_source, album = excluded.album,
    genres = excluded.genres, release_year = excluded.release_year, song_key = excluded.song_key, work_key = excluded.work_key, rule_version = excluded.rule_version, judged_at = excluded.judged_at`;

const list = (values: string[]) => (values.length ? JSON.stringify(values) : null);

/**
 * 판정한 곡 정보와 그 항목의 이름 짝, 쓰는 외부 조회(lookups: 조회 키)를 한 트랜잭션으로 쓴다(이름 짝과 조회는 덮어쓴다). at: 판정한 때
 */
function putTrackInfo(rows: Array<TrackInfo & { lookups?: readonly string[] }>, at: number) {
  const db = conn();
  const put = db.prepare(UPSERT);
  const dropLinks = db.prepare("DELETE FROM name_links WHERE target = ?");
  const putLink = db.prepare("INSERT OR IGNORE INTO name_links (target, kind, a_key, b_key, a_name, b_name, source) VALUES (@target, @kind, @a, @b, @aName, @bName, @source)");
  const dropLookups = db.prepare("DELETE FROM track_lookups WHERE target = ?");
  const putLookup = db.prepare("INSERT OR IGNORE INTO track_lookups (target, key) VALUES (?, ?)");
  db.transaction(() => {
    for (const r of rows) {
      dropLinks.run(r.target);
      for (const link of r.links) putLink.run(link);
      dropLookups.run(r.target);
      for (const key of r.lookups ?? []) putLookup.run(r.target, key);
      put.run({
        target: r.target,
        kind: r.kind,
        artists: list(r.artists),
        featured: list(r.featured),
        title: r.title,
        version: r.version,
        work: r.work,
        original: r.original,
        evidence: r.evidence,
        evidence_source: r.evidenceSource,
        album: r.album,
        genres: r.genres.length ? JSON.stringify(r.genres) : null,
        release_year: r.releaseYear,
        song_key: r.songKey,
        work_key: r.workKey,
        rule_version: RULE_VERSION,
        judged_at: at,
      });
    }
  })();
}

/** 색인에 쓰는 곡 정보 한 줄: 대상, 종류, 저장된 합치는 키, 확인 여부와 근거, 재생 항목의 길이(ms) */
type KnownRow = { target: string; kind: string; songKey: string | null; evidence: string; source: string | null; lengthMs: number | null };

/** 곡 정보를 대상 순서로 after 다음부터 limit개(이미 확인된 곡의 색인을 나눠 읽는다). 봇 스레드에서 읽으므로 파싱해야 하는 JSON 칸은 읽지 않는다 */
function knownRows(after: string, limit: number): KnownRow[] {
  return conn()
    .prepare(
      `SELECT t.target, t.kind, t.song_key AS songKey, t.evidence, t.evidence_source AS source, i.length_ms AS lengthMs
       FROM (SELECT * FROM track_info WHERE target > ? ORDER BY target LIMIT ?) t LEFT JOIN items i ON i.key = t.target`,
    )
    .all(after, limit) as KnownRow[];
}

/** 실제로 쓰는 이름 짝 전부(자동 짝에서 끊은 것을 빼고 사람이 이은 것을 더한다. 이름 묶음을 만든다) */
function allLinks(): NameLink[] {
  return conn().prepare(EFFECTIVE_LINKS_SQL).all() as NameLink[];
}

/**
 * 실제로 쓰는 이름 짝을 나눠 읽는다: 자동 짝을 rowid 순으로 after 다음 limit개 범위에서 읽고(끊은 것은 뺀다), 다 읽으면(next가 null) 사람이 이은 짝을 더한다.
 * 모든 쪽을 합치면 allLinks와 같다(봇 스레드를 오래 막지 않게 색인을 다시 만들 때 쓴다)
 */
function linksPage(after: number, limit: number): { links: NameLink[]; next: number | null } {
  const db = conn();
  const ids = db.prepare("SELECT rowid FROM name_links WHERE rowid > ? ORDER BY rowid LIMIT ?").pluck().all(after, limit) as number[];
  const until = ids.at(-1);
  const links = until === undefined ? [] : (db.prepare(AUTO_LINKS_RANGE_SQL).all({ after, until }) as NameLink[]);
  if (until !== undefined && ids.length === limit) return { links, next: until };
  return { links: [...links, ...(db.prepare(MANUAL_LINKS_SQL).all() as NameLink[])], next: null };
}

/**
 * 판정이 필요한 재생 항목(곡 정보가 없거나, 규칙 버전이 낮거나, 판정한 뒤에 다시 재생된 것). 키 순서로 after 다음부터 limit개만 본다.
 * next: 다음에 볼 위치(다 봤으면 null)
 */
function staleKeys(after: string, limit: number): { keys: string[]; next: string | null } {
  const rows = conn()
    .prepare(
      `SELECT i.key AS key, (t.target IS NULL OR t.rule_version < @version OR t.judged_at < i.last_seen) AS stale
       FROM (SELECT key, last_seen FROM items WHERE key > @after ORDER BY key LIMIT @limit) i LEFT JOIN track_info t ON t.target = i.key`,
    )
    .all({ after, limit, version: RULE_VERSION }) as Array<{ key: string; stale: number }>;
  return { keys: rows.filter((r) => r.stale).map((r) => r.key), next: rows.length < limit ? null : (rows.at(-1)?.key ?? null) };
}

/** 대상 하나의 곡 정보. 없으면 null */
function trackInfoOf(target: string): (TrackInfo & { ruleVersion: number }) | null {
  const r = conn().prepare("SELECT * FROM track_info WHERE target = ?").get(target) as Record<string, unknown> | undefined;
  if (!r) return null;
  const arr = (v: unknown) => (typeof v === "string" ? (JSON.parse(v) as string[]) : []);
  return {
    target: String(r.target),
    kind: r.kind as TrackInfo["kind"],
    artists: arr(r.artists),
    featured: arr(r.featured),
    title: (r.title as string | null) ?? null,
    album: (r.album as string | null) ?? null,
    releaseYear: (r.release_year as number | null) ?? null,
    genres: typeof r.genres === "string" ? (JSON.parse(r.genres) as TrackInfo["genres"]) : [],
    evidence: r.evidence as TrackInfo["evidence"],
    evidenceSource: (r.evidence_source as TrackInfo["evidenceSource"]) ?? null,
    songKey: (r.song_key as string | null) ?? null,
    version: (r.version as string | null) ?? null,
    work: (r.work as string | null) ?? null,
    original: (r.original as string | null) ?? null,
    workKey: (r.work_key as string | null) ?? null,
    links: conn().prepare("SELECT target, kind, a_key AS a, b_key AS b, a_name AS aName, b_name AS bName, source FROM name_links WHERE target = ?").all(target) as NameLink[],
    ruleVersion: Number(r.rule_version),
  };
}

export { inputsOf, putTrackInfo, staleKeys, trackInfoOf, allLinks, linksPage, knownRows };
export type { KnownRow };
