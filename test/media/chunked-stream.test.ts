// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// src/media/chunked-stream.ts: Range 청크 수신(완전성, 수신과 공급의 분리, 이어받기, 중단, 이상 응답)
//
// 네트워크는 fetch를 주입해 흉내낸다. 실 소켓 없이 전부 검증한다.

import { test } from "node:test";
import assert from "node:assert/strict";
import { Readable as NodeReadable, Writable } from "stream";
import { createChunkedStream, openChunkedStream, contentLengthFromUrl, describeStreamError, isSeekMismatch, type RangeFetch } from "../../src/media/chunked-stream.ts";
import type { Readable } from "stream";

const URL_ = "https://x/y";
const FAST = { retryDelaysMs: [0, 0, 0] };

// 결정적인 본문. 위치마다 다른 값이라 어긋나면 바로 드러난다
function makeBody(size: number) {
  const b = Buffer.alloc(size);
  for (let i = 0; i < size; i++) b[i] = (i * 7 + (i >> 8)) & 0xff;
  return b;
}

// Range를 이해하는 가짜 서버.
//  sliceBytes   응답을 몇 바이트씩 나눠 줄지
//  readDelayMs  청크 사이 지연(요청이 오래 진행 중이게 할 때)
//  plan(n, start) 요청마다 행동: { status, throws, dieAfter: 이 응답에서 몇 바이트 뒤 끊김, hangAfter: 몇 바이트 뒤 멈춤 }
type Act = { status?: number; throws?: unknown; dieAfter?: number; hangAfter?: number };
type FakeOptions = {
  sliceBytes?: number;
  status?: number;
  onRequest?: (req: { start: number; end: number; signal: AbortSignal }) => void;
  readDelayMs?: number;
  plan?: (n: number, start: number) => Act | null | undefined;
};

function fakeFetch(body: Buffer, { sliceBytes = 4096, status = 206, onRequest, readDelayMs = 0, plan }: FakeOptions = {}): RangeFetch {
  let n = 0;
  return async (_url, opts) => {
    const range = /bytes=(\d+)-(\d+)/.exec(opts?.headers?.Range || "");
    const start = range ? Number(range[1]) : 0;
    const end = range ? Number(range[2]) : body.length - 1;
    const signal = opts?.signal;
    onRequest?.({ start, end, signal });

    const act: Act = plan?.(n++, start) || {};
    if (act.throws) throw act.throws;
    const st = act.status ?? status;
    const payload = st === 200 ? body : body.subarray(start, end + 1);
    const stopAt = act.dieAfter ?? act.hangAfter;
    const aborted = () => signal?.reason ?? Object.assign(new Error("aborted"), { name: "AbortError" });
    let off = 0;
    return {
      status: st,
      headers: { get: (k: string) => (k.toLowerCase() === "content-range" && st === 206 ? `bytes ${start}-${end}/${body.length}` : null) },
      body:
        st >= 400
          ? null
          : {
              getReader: () => ({
                read: async () => {
                  if (readDelayMs) await new Promise((r) => setTimeout(r, readDelayMs));
                  if (signal?.aborted) throw aborted();
                  if (stopAt != null && off >= stopAt) {
                    if (act.hangAfter != null) await new Promise((_, rej) => signal.addEventListener("abort", () => rej(aborted()), { once: true }));
                    throw Object.assign(new TypeError("terminated"), { cause: Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" }) });
                  }
                  if (off >= payload.length) return { done: true, value: undefined };
                  const v = payload.subarray(off, off + Math.min(sliceBytes, stopAt != null ? stopAt - off : sliceBytes));
                  off += v.length;
                  return { done: false, value: new Uint8Array(v) };
                },
              }),
            },
    };
  };
}

const collect = (stream: Readable) =>
  new Promise<Buffer>((resolve, reject) => {
    const cs: Buffer[] = [];
    stream.on("data", (c: Buffer) => cs.push(c));
    stream.on("end", () => resolve(Buffer.concat(cs)));
    stream.on("error", reject);
  });

// ── 완전성 ───────────────────────────────────────────────────

test("여러 청크로 나눠 받아도 원본과 바이트 단위로 같다", async () => {
  const body = makeBody(50_000);
  const s = createChunkedStream({ url: URL_, totalBytes: body.length, chunkSize: 8192, fetchImpl: fakeFetch(body) });
  assert.deepEqual(await collect(s), body);
  assert.equal(s.stats().requests, Math.ceil(50_000 / 8192));
});

test("청크 경계: 전체 길이가 청크 크기의 배수여도 정확히 끝난다", async () => {
  const body = makeBody(32_768); // 8192 × 4
  const s = createChunkedStream({ url: URL_, totalBytes: body.length, chunkSize: 8192, fetchImpl: fakeFetch(body) });
  assert.deepEqual(await collect(s), body);
  assert.equal(s.stats().requests, 4, "마지막에 빈 요청을 더 보내지 않는다");
});

test("청크가 전체보다 크면 요청 한 번으로 끝난다", async () => {
  const body = makeBody(5_000);
  const s = createChunkedStream({ url: URL_, totalBytes: body.length, chunkSize: 1 << 20, fetchImpl: fakeFetch(body) });
  assert.deepEqual(await collect(s), body);
  assert.equal(s.stats().requests, 1);
});

test("요청 구간이 이어진다. 겹치거나 빠지는 바이트가 없다", async () => {
  const body = makeBody(30_000);
  const seen: Array<{ start: number; end: number }> = [];
  const s = createChunkedStream({ url: URL_, totalBytes: body.length, chunkSize: 10_000, fetchImpl: fakeFetch(body, { onRequest: (r) => seen.push(r) }) });
  await collect(s);
  assert.deepEqual(
    seen.map((r) => [r.start, r.end]),
    [
      [0, 9999],
      [10000, 19999],
      [20000, 29999],
    ],
  );
});

// ── 수신과 공급 분리 ─────────────────────────────────────────
// 백프레셔 속도로 본문을 읽으면 서버가 느린 수신자로 보고 연결을 끊는다. 받는 건 최대 속도로.

test("소비자가 멈춰 있어도 현재 청크는 끝까지 받아 둔다", async () => {
  const body = makeBody(100_000);
  const s = await openChunkedStream({ url: URL_, totalBytes: body.length, chunkSize: 32_000, fetchImpl: fakeFetch(body, { sliceBytes: 1024 }) });
  for (let turn = 0; turn < 1000 && s.stats().received < 32_000; turn++) await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  const st = s.stats();
  assert.equal(st.received, 32_000, "첫 청크 전부");
  assert.equal(st.requests, 1, "아무도 안 읽으니 다음 청크는 받지 않는다");
  s.destroy();
});

test("받아 두는 양은 청크 하나와 여유분을 넘지 않는다", async () => {
  const body = makeBody(200_000);
  const s = createChunkedStream({ url: URL_, totalBytes: body.length, chunkSize: 16_000, fetchImpl: fakeFetch(body, { sliceBytes: 1000 }) });
  let max = 0;
  const slow = new Writable({
    highWaterMark: 1024,
    write(c, _e, cb) {
      max = Math.max(max, s.stats().queued);
      setTimeout(cb, 1);
    },
  });
  await new Promise((res, rej) => {
    s.pipe(slow).on("finish", res).on("error", rej);
    s.on("error", rej);
  });
  assert.ok(max <= 16_000 + 4_000, `최대 ${max}B`);
});

test("느린 소비자에게도 한 바이트도 빠뜨리지 않는다 (중단→재개)", async () => {
  // 이 경로가 깨지면 곡 중간에 영구 정지한다. 소비자가 충분히 느리지 않으면 이 경로를 밟지 못한다.
  const body = makeBody(120_000);
  const s = createChunkedStream({ url: URL_, totalBytes: body.length, chunkSize: 16_384, fetchImpl: fakeFetch(body, { sliceBytes: 2048 }) });

  const got: Buffer[] = [];
  const slow = new Writable({
    highWaterMark: 4096,
    write(c: Buffer, _e, cb) {
      got.push(c);
      setTimeout(cb, 2);
    },
  });

  await new Promise((res, rej) => {
    s.pipe(slow).on("finish", res).on("error", rej);
    s.on("error", rej);
  });

  const received = Buffer.concat(got);
  assert.equal(received.length, body.length, "바이트 수");
  assert.deepEqual(received, body, "내용");
});

// ── 이어받기 ─────────────────────────────────────────────────

test("중간에 끊기면 받은 위치부터 이어받는다. 결과는 원본과 같다", async () => {
  const body = makeBody(50_000);
  const seen: number[] = [];
  const resumed: Array<{ attempts: number; downtimeMs: number; starvedMs: number }> = [];
  const s = createChunkedStream({
    url: URL_,
    totalBytes: body.length,
    chunkSize: 20_000,
    ...FAST,
    fetchImpl: fakeFetch(body, { sliceBytes: 1000, onRequest: (r) => seen.push(r.start), plan: (n) => (n === 1 ? { dieAfter: 7_000 } : null) }),
    onResumed: (info) => resumed.push(info),
  });
  assert.deepEqual(await collect(s), body);
  assert.deepEqual(seen, [0, 20_000, 27_000, 40_000], "끊긴 27000부터 다시 요청");
  assert.equal(resumed.length, 1);
  assert.equal(resumed[0].attempts, 1);
});

test("끊긴 뒤 이어받는 동안은 이어받는 중으로 보인다. 이어받으면 풀린다", async () => {
  const body = makeBody(50_000);
  const during: boolean[] = [];
  const s = createChunkedStream({
    url: URL_,
    totalBytes: body.length,
    chunkSize: 20_000,
    ...FAST,
    fetchImpl: fakeFetch(body, { sliceBytes: 1000, plan: (n) => (n === 1 ? { dieAfter: 7_000 } : null) }),
    onInterrupt: () => {
      during.push(s.stats().resuming);
      return false;
    },
  });
  assert.equal(s.stats().resuming, false);
  assert.deepEqual(await collect(s), body);
  assert.deepEqual(during, [true]);
  assert.equal(s.stats().resuming, false);
});

test("넘겨받았다고 하면 이어받지 않고 받아 둔 데까지 내보낸 뒤 정상 종료한다", async () => {
  const body = makeBody(50_000);
  const seen: number[] = [];
  const errors: unknown[] = [];
  const s = createChunkedStream({
    url: URL_,
    totalBytes: body.length,
    chunkSize: 20_000,
    ...FAST,
    fetchImpl: fakeFetch(body, { sliceBytes: 1000, onRequest: (r) => seen.push(r.start), plan: (n) => (n === 1 ? { dieAfter: 7_000 } : null) }),
    onInterrupt: (err) => {
      errors.push(err);
      return true;
    },
  });
  assert.deepEqual(await collect(s), body.subarray(0, 27_000));
  assert.deepEqual(seen, [0, 20_000], "다시 요청하지 않는다");
  assert.match(describeStreamError(errors[0]), /ECONNRESET/);
});

test("아무것도 못 받고 연속으로 실패하면 정해진 횟수 뒤 오류", async () => {
  const body = makeBody(50_000);
  let requests = 0;
  const s = createChunkedStream({
    url: URL_,
    totalBytes: body.length,
    chunkSize: 20_000,
    ...FAST,
    fetchImpl: fakeFetch(body, { onRequest: () => requests++, plan: (n) => (n >= 1 ? { dieAfter: 0 } : null) }),
  });
  await assert.rejects(collect(s), /terminated/);
  assert.equal(requests, 1 + 1 + 3, "첫 청크 + 끊긴 요청 + 재시도 3회");
});

test("조금씩이라도 받으면 실패 횟수가 초기화된다. 여러 번 끊겨도 끝까지 받는다", async () => {
  const body = makeBody(30_000);
  const s = createChunkedStream({
    url: URL_,
    totalBytes: body.length,
    chunkSize: 30_000,
    ...FAST,
    fetchImpl: fakeFetch(body, { sliceBytes: 1000, plan: (n) => (n < 6 ? { dieAfter: 2_000 } : null) }),
  });
  assert.deepEqual(await collect(s), body);
});

test("4xx는 다시 요청하지 않는다 (만료, 차단은 몇 번을 해도 같다)", async () => {
  const body = makeBody(50_000);
  let requests = 0;
  const s = createChunkedStream({
    url: URL_,
    totalBytes: body.length,
    chunkSize: 20_000,
    ...FAST,
    fetchImpl: fakeFetch(body, { onRequest: () => requests++, plan: (n) => (n === 1 ? { status: 403 } : null) }),
  });
  await assert.rejects(collect(s), /HTTP 403/);
  assert.equal(requests, 2);
});

test("받는 중에 데이터가 멈추면 정체로 보고 다시 요청한다", async () => {
  const body = makeBody(30_000);
  const s = createChunkedStream({
    url: URL_,
    totalBytes: body.length,
    chunkSize: 30_000,
    ...FAST,
    stallMs: 30,
    fetchImpl: fakeFetch(body, { sliceBytes: 1000, plan: (n) => (n === 0 ? { hangAfter: 5_000 } : null) }),
  });
  assert.deepEqual(await collect(s), body);
});

test("계속 멈춰 재시도를 다 쓰면 시간 초과(TimeoutError, STREAM_STALL)로 끝난다", async () => {
  const body = makeBody(30_000);
  const s = createChunkedStream({
    url: URL_,
    totalBytes: body.length,
    chunkSize: 30_000,
    ...FAST,
    stallMs: 30,
    // 바이트를 받으면 재시도 횟수가 초기화되므로, 한 바이트도 안 오게 멈춘다
    fetchImpl: fakeFetch(body, { sliceBytes: 1000, plan: () => ({ hangAfter: 0 }) }),
  });
  const error = await collect(s).then(
    () => null,
    (e: unknown) => e as { name?: string; code?: string },
  );
  assert.deepEqual([error?.name, error?.code], ["TimeoutError", "STREAM_STALL"]);
});

test("첫 요청이 네트워크 오류로 실패해도 다시 시도해 연다. 재생 전이라 넘겨받기는 묻지 않는다", async () => {
  const body = makeBody(20_000);
  let asked = 0;
  const s = await openChunkedStream({
    url: URL_,
    totalBytes: body.length,
    chunkSize: 8192,
    ...FAST,
    fetchImpl: fakeFetch(body, { plan: (n) => (n === 0 ? { throws: new TypeError("fetch failed") } : null) }),
    onInterrupt: () => {
      asked++;
      return true;
    },
  });
  assert.deepEqual(await collect(s), body);
  assert.equal(asked, 0);
});

// ── 중단 ─────────────────────────────────────────────────────

test("destroy()는 진행 중인 요청을 abort하고 더 밀어내지 않는다", async () => {
  const body = makeBody(200_000);
  const req: { signal?: AbortSignal } = {};
  const s = createChunkedStream({ url: URL_, totalBytes: body.length, chunkSize: 16_384, fetchImpl: fakeFetch(body, { sliceBytes: 512, readDelayMs: 2, onRequest: (r) => (req.signal = r.signal) }) });

  let pushed = 0;
  s.on("data", (c) => (pushed += c.length));
  await new Promise((r) => s.once("data", r));

  s.destroy();
  assert.equal(req.signal?.aborted, true, "진행 중이던 요청이 abort됐다");

  const atDestroy = pushed;
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(pushed, atDestroy, "destroy 이후로는 밀어내지 않는다");
});

test("중단은 오류가 아니다. AbortError를 스트림 오류로 올리지 않는다", async () => {
  const body = makeBody(100_000);
  const s = createChunkedStream({ url: URL_, totalBytes: body.length, chunkSize: 8192, fetchImpl: fakeFetch(body, { sliceBytes: 512 }) });
  let errored = null;
  s.on("error", (e) => (errored = e));
  s.on("data", () => {});
  await new Promise((r) => s.once("data", r));
  s.destroy();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(errored, null);
});

// ── 이상 응답 ────────────────────────────────────────────────

test("Range를 무시한 200 응답도 첫 요청이면 전체 본문으로 받아낸다", async () => {
  const body = makeBody(40_000);
  const s = createChunkedStream({ url: URL_, totalBytes: body.length, chunkSize: 8192, fetchImpl: fakeFetch(body, { status: 200 }) });
  assert.deepEqual(await collect(s), body, "페이싱 우회는 못 해도 재생은 정상이어야 한다");
  assert.equal(s.stats().requests, 1);
});

test("첫 요청이 아닌데 200이면 구간이 어긋나므로 오류", async () => {
  const body = makeBody(40_000);
  const s = createChunkedStream({
    url: URL_,
    totalBytes: body.length,
    chunkSize: 8192,
    ...FAST,
    fetchImpl: fakeFetch(body, { plan: (n) => (n >= 1 ? { status: 200 } : null) }),
  });
  await assert.rejects(collect(s), /HTTP 200/);
});

test("Content-Range의 시작 위치가 어긋나면 오류 (프록시가 엉뚱한 구간을 줄 때)", async () => {
  const body = makeBody(40_000);
  const s = createChunkedStream({
    url: URL_,
    totalBytes: body.length,
    chunkSize: 8192,
    fetchImpl: async () => ({
      status: 206,
      headers: { get: () => "bytes 999-2000/40000" },
      body: { getReader: () => ({ read: async () => ({ done: true }) }) },
    }),
  });
  await assert.rejects(collect(s), /어긋남/);
});

test("실패 상태 코드는 스트림 오류로 올라간다 (기존 캐시 폴백이 받도록)", async () => {
  const s = createChunkedStream({
    url: URL_,
    totalBytes: 1000,
    chunkSize: 500,
    fetchImpl: async () => ({ status: 403, headers: { get: () => null }, body: null }),
  });
  await assert.rejects(collect(s), /HTTP 403/);
});

// ── 첫 요청 선행(openChunkedStream) ──────────────────────────
// 만료된 URL 같은 실패가 호출부의 캐시 폴백을 지나쳐 재생 시작 뒤에야 드러나면 안 된다.

test("openChunkedStream은 첫 요청이 실패하면 그 자리에서 예외를 던진다", async () => {
  await assert.rejects(
    openChunkedStream({
      url: URL_,
      totalBytes: 1000,
      chunkSize: 500,
      fetchImpl: async () => ({ status: 403, headers: { get: () => null }, body: null }),
    }),
    /HTTP 403/,
  );
});

test("openChunkedStream은 성공하면 내용이 온전한 스트림을 돌려준다", async () => {
  const body = makeBody(20_000);
  const s = await openChunkedStream({ url: URL_, totalBytes: body.length, chunkSize: 8192, fetchImpl: fakeFetch(body) });
  assert.deepEqual(await collect(s), body);
});

test("선행 요청 실패는 스트림을 정리한다 (죽은 요청을 남기지 않음)", async () => {
  const req: { signal?: AbortSignal } = {};
  await assert.rejects(
    openChunkedStream({
      url: URL_,
      totalBytes: 1000,
      chunkSize: 500,
      ...FAST,
      fetchImpl: async (_u, o) => {
        req.signal = o.signal;
        throw new Error("network down");
      },
    }),
    /network down/,
  );
  assert.equal(req.signal?.aborted, true);
});

// ── 이미 열린 첫 응답(직접 링크) ─────────────────────────────

/** 이미 열린 첫 응답. dieAt이 있으면 그만큼 보낸 뒤 연결이 끊긴다 */
function firstBody(body: Buffer, dieAt?: number) {
  let sent = false;
  return new NodeReadable({
    read() {
      if (sent) return void this.destroy(Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" }));
      sent = true;
      this.push(dieAt === undefined ? body : body.subarray(0, dieAt));
      if (dieAt === undefined) this.push(null);
    },
  });
}

test("첫 응답을 받으면 그 본문을 끝까지 내보내고 Range 요청은 하지 않는다", async () => {
  const body = makeBody(50_000);
  const seen: unknown[] = [];
  const first = firstBody(body);
  const s = await openChunkedStream({ url: URL_, totalBytes: body.length, chunkSize: 8192, first, fetchImpl: fakeFetch(body, { onRequest: (r) => seen.push(r) }) });
  assert.deepEqual(await collect(s), body);
  assert.deepEqual([seen.length, first.destroyed], [0, true]);
});

test("첫 응답의 본문이 알린 크기보다 길게 남아 있으면 크기까지 받고 연결을 닫는다", async () => {
  const body = makeBody(20_000);
  let sent = false;
  // 알린 크기를 다 보낸 뒤에도 끝내지 않는 서버
  const first = new NodeReadable({
    read() {
      if (!sent) this.push(body);
      sent = true;
    },
  });
  const s = createChunkedStream({ url: URL_, totalBytes: body.length, chunkSize: 8192, first, fetchImpl: fakeFetch(body) });
  assert.deepEqual(await collect(s), body);
  assert.equal(first.destroyed, true);
});

test("첫 응답이 끊기면 받은 자리부터 끝까지 If-Range를 달아 Range로 잇는다", async () => {
  const body = makeBody(50_000);
  const asked: Array<Record<string, string>> = [];
  const real = fakeFetch(body);
  const resumed: unknown[] = [];
  const s = createChunkedStream({
    url: URL_,
    totalBytes: body.length,
    chunkSize: 16_384,
    first: firstBody(body, 20_000),
    ifRange: '"e1"',
    onResumed: (info) => resumed.push(info),
    fetchImpl: (url, opts) => {
      asked.push(opts.headers);
      return real(url, opts);
    },
    ...FAST,
  });
  assert.deepEqual(await collect(s), body);
  assert.deepEqual(asked[0], { Range: "bytes=20000-49999", "If-Range": '"e1"' }, "첫 응답이 받던 나머지(끝까지)");
  assert.equal(resumed.length, 1);
});

test("이을 때 200(파일이 바뀜, Range 무시), 416, 전체 크기가 다르면 그만둔다(다시 요청하지 않는다)", async () => {
  const body = makeBody(40_000);
  const otherTotal: RangeFetch = async (url, opts) => {
    const res = await fakeFetch(body)(url, opts);
    return { ...res, headers: { get: (k: string) => (k.toLowerCase() === "content-range" ? `bytes 10000-19999/99999` : null) } };
  };
  for (const [what, fetchImpl] of [
    ["200", fakeFetch(body, { status: 200 })],
    ["416", fakeFetch(body, { status: 416 })],
    ["전체 크기", otherTotal],
  ] as const) {
    let requests = 0;
    const s = createChunkedStream({
      url: URL_,
      totalBytes: body.length,
      chunkSize: 10_000,
      first: firstBody(body, 10_000),
      fetchImpl: (url, opts) => {
        requests++;
        return fetchImpl(url, opts);
      },
      ...FAST,
    });
    await assert.rejects(collect(s), Error, what);
    assert.equal(requests, 1, what);
  }
});

test("첫 Range 요청(유튜브)의 전체 크기는 어림값이라 보지 않는다", async () => {
  const body = makeBody(20_000);
  const rough: RangeFetch = async (url, opts) => {
    const res = await fakeFetch(body)(url, opts);
    return { ...res, headers: { get: (k: string) => (k.toLowerCase() === "content-range" ? `bytes 0-19999/20001` : null) } };
  };
  const s = createChunkedStream({ url: URL_, totalBytes: body.length, chunkSize: 1 << 20, fetchImpl: rough });
  assert.deepEqual(await collect(s), body);
});

// ── 위치를 옮긴 첫 요청(키프레임 바이트부터) ─────────────

/** 키프레임 자리의 앞 4바이트를 확인한다 */
const expectAt = (body: Buffer, at: number) => ({ bytes: 4, check: (head: Buffer) => Buffer.compare(head.subarray(0, 4), body.subarray(at, at + 4)) === 0 });

test("startByte: 그 바이트부터 받는다. 받은 양은 절대 위치라 끝까지 받으면 전체 크기와 같다", async () => {
  const body = makeBody(50_000);
  const seen: Array<{ start: number }> = [];
  const s = await openChunkedStream({ url: URL_, totalBytes: body.length, chunkSize: 8192, startByte: 30_000, fetchImpl: fakeFetch(body, { onRequest: (r) => seen.push(r) }) });
  assert.deepEqual(await collect(s), body.subarray(30_000));
  assert.equal(seen[0].start, 30_000);
  assert.deepEqual([s.stats().received, s.stats().totalBytes, s.stats().startByte, s.stats().endByte], [body.length, body.length, 30_000, body.length]);
});

test("endByte: 그 위치에서 받기를 멈춘다(마지막 요청도 그 앞까지). 응답 확인의 전체 크기는 파일 크기 그대로다", async () => {
  const body = makeBody(50_000);
  const seen: Array<{ start: number; end: number }> = [];
  const s = await openChunkedStream({ url: URL_, totalBytes: body.length, chunkSize: 8192, startByte: 30_000, endByte: 41_000, fetchImpl: fakeFetch(body, { onRequest: (r) => seen.push(r) }) });
  assert.deepEqual(await collect(s), body.subarray(30_000, 41_000));
  assert.equal(seen.at(-1)!.end, 40_999);
  assert.deepEqual([s.stats().received, s.stats().endByte], [41_000, 41_000]);
  assert.throws(() => createChunkedStream({ url: URL_, totalBytes: body.length, chunkSize: 8192, endByte: body.length + 1 }), TypeError);
  assert.throws(() => createChunkedStream({ url: URL_, totalBytes: body.length, chunkSize: 8192, startByte: 41_000, endByte: 41_000 }), TypeError);
});

test("expectStart: 받은 첫 바이트를 확인한 뒤에 열린다(청크가 잘게 나뉘어 와도 모아서). 맞으면 그 바이트도 그대로 내보낸다", async () => {
  const body = makeBody(40_000);
  const s = await openChunkedStream({ url: URL_, totalBytes: body.length, chunkSize: 8192, startByte: 20_000, expectStart: expectAt(body, 20_000), fetchImpl: fakeFetch(body, { sliceBytes: 3 }) });
  assert.deepEqual(await collect(s), body.subarray(20_000));
});

test("expectStart: 응답이 확인할 양보다 짧게 끝나도 받은 만큼으로 확인한다(파일 끝 바로 앞의 자리)", async () => {
  const body = makeBody(40_000);
  const s = await openChunkedStream({ url: URL_, totalBytes: body.length, chunkSize: 8192, startByte: body.length - 2, expectStart: expectAt(body, body.length - 2), fetchImpl: fakeFetch(body), ...FAST });
  assert.deepEqual(await collect(s), body.subarray(body.length - 2));
});

test("expectStart: 첫 바이트가 어긋나면 스트림 오류가 아니라 prime이 거부된다(인덱스 문제, 재시도하지 않는다)", async () => {
  const body = makeBody(40_000);
  let requests = 0;
  const fetchImpl: RangeFetch = (url, opts) => {
    requests++;
    return fakeFetch(body)(url, opts);
  };
  const stream = createChunkedStream({ url: URL_, totalBytes: body.length, chunkSize: 8192, startByte: 20_000, expectStart: expectAt(body, 19_000), fetchImpl, ...FAST });
  const errors: unknown[] = [];
  stream.on("error", (e) => errors.push(e));
  await assert.rejects(stream.prime(), (e: unknown) => isSeekMismatch(e));
  assert.equal(requests, 1);
});

test("위치를 옮긴 첫 요청의 Range 무시(200), 416, 전체 크기가 다름은 인덱스 문제, 403, 네트워크는 아니다(네트워크는 지금처럼 다시 받는다)", async () => {
  const body = makeBody(40_000);
  const open = (fetchImpl: RangeFetch, totalBytes = body.length) => openChunkedStream({ url: URL_, totalBytes, chunkSize: 8192, startByte: 20_000, fetchImpl, ...FAST });
  for (const status of [200, 416]) await assert.rejects(open(fakeFetch(body, { status })), (e: unknown) => isSeekMismatch(e), `HTTP ${status}`);
  await assert.rejects(open(fakeFetch(body), body.length + 5), (e: unknown) => isSeekMismatch(e), "전체 크기가 다름");
  await assert.rejects(open(fakeFetch(body, { status: 403 })), (e: unknown) => !isSeekMismatch(e) && (e as { status?: number }).status === 403);
  const interrupts: unknown[] = [];
  const flaky = fakeFetch(body, { plan: (n) => (n < 2 ? { throws: Object.assign(new Error("ECONNRESET"), { code: "ECONNRESET" }) } : null) });
  const s = await openChunkedStream({ url: URL_, totalBytes: body.length, chunkSize: 8192, startByte: 20_000, expectStart: expectAt(body, 20_000), onInterrupt: (e) => (interrupts.push(e), false), fetchImpl: flaky, ...FAST });
  assert.deepEqual(await collect(s), body.subarray(20_000));
  assert.equal(interrupts.length, 0, "열리기 전의 실패는 캐시 전환을 묻지 않는다");
});

test("열린 뒤 끊기면 그 절대 위치부터 잇는다. 0바이트에서 시작한 스트림은 지금 그대로(인덱스 문제 표시가 없다)", async () => {
  const body = makeBody(40_000);
  const seen: number[] = [];
  const s = await openChunkedStream({ url: URL_, totalBytes: body.length, chunkSize: 16_384, startByte: 10_000, fetchImpl: fakeFetch(body, { onRequest: (r) => seen.push(r.start), plan: (n) => (n === 0 ? { dieAfter: 5000 } : null) }), ...FAST });
  assert.deepEqual(await collect(s), body.subarray(10_000));
  assert.deepEqual(seen.slice(0, 2), [10_000, 15_000]);
  await assert.rejects(openChunkedStream({ url: URL_, totalBytes: body.length, chunkSize: 8192, fetchImpl: fakeFetch(body, { status: 416 }), ...FAST }), (e: unknown) => !isSeekMismatch(e));
});

test("startByte는 파일 안이어야 하고, 이미 열린 첫 응답(first)과 함께 줄 수 없다", () => {
  assert.throws(() => createChunkedStream({ url: URL_, totalBytes: 100, chunkSize: 10, startByte: 100 }), /startByte/);
  assert.throws(() => createChunkedStream({ url: URL_, totalBytes: 100, chunkSize: 10, startByte: 10, first: NodeReadable.from([Buffer.alloc(1)]) }), /함께 줄 수 없음/);
});

test("오류 설명은 cause 사슬을 따라가 진짜 사유를 드러낸다", () => {
  const closed = Object.assign(new TypeError("terminated"), { cause: Object.assign(new Error("other side closed"), { code: "UND_ERR_SOCKET" }) });
  assert.equal(describeStreamError(closed), "terminated ← UND_ERR_SOCKET other side closed");

  const reset = Object.assign(new TypeError("terminated"), { cause: Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" }) });
  assert.equal(describeStreamError(reset), "terminated ← read ECONNRESET", "메시지에 이미 든 코드는 반복하지 않는다");

  assert.equal(describeStreamError(new Error("Range 요청 실패: HTTP 403")), "Range 요청 실패: HTTP 403");
  assert.equal(describeStreamError(Object.assign(new Error("x"), { cause: "문자열 사유" })), "x ← 문자열 사유");
});

test("stats: idleMs는 마지막 수신부터, sinceOpenMs는 요청을 연 때부터 잰다", async () => {
  const body = makeBody(20_000);
  let t = 1000;
  const base = fakeFetch(body, { sliceBytes: 512 });
  const fetchImpl: RangeFetch = async (url, init) => {
    const res = await base(url, init);
    t += 30; // 응답이 오기까지 30ms
    return res;
  };
  const s = createChunkedStream({ url: URL_, totalBytes: body.length, chunkSize: 1 << 20, fetchImpl, now: () => t });
  assert.equal(s.stats().idleMs, null, "요청을 열기 전");
  await collect(s);
  t += 80;
  assert.deepEqual([s.stats().idleMs, s.stats().sinceOpenMs], [80, 110]);
});

test("stats: 현재 청크의 시작 위치와 받은 양", async () => {
  const body = makeBody(30_000);
  const s = createChunkedStream({ url: URL_, totalBytes: body.length, chunkSize: 10_000, fetchImpl: fakeFetch(body) });
  await collect(s);
  const st = s.stats();
  assert.equal(st.chunkStart, 20_000);
  assert.equal(st.chunkReceived, 10_000);
});

test("stats: URL의 expire로 만료까지 남은 초를 낸다", () => {
  const expire = Math.floor(Date.now() / 1000) + 100;
  const s = createChunkedStream({ url: `${URL_}?expire=${expire}`, totalBytes: 10, chunkSize: 10, fetchImpl: fakeFetch(makeBody(10)) });
  const left = s.stats().expiresInS;
  assert.ok(left !== null && left > 90 && left <= 100, `expiresInS=${left}`);
  const bare = createChunkedStream({ url: URL_, totalBytes: 10, chunkSize: 10, fetchImpl: fakeFetch(makeBody(10)) });
  assert.equal(bare.stats().expiresInS, null);
});

// ── 인자 검증 ────────────────────────────────────────────────

test("totalBytes, chunkSize가 올바르지 않으면 만들 때 거부한다", () => {
  const base = {
    url: URL_,
    fetchImpl: async () => {
      throw new Error("부르지 않는다");
    },
  };
  // 타입 밖 값(null, undefined)도 막는다
  for (const bad of [0, -1, NaN, null, undefined] as unknown as number[]) {
    assert.throws(() => createChunkedStream({ ...base, totalBytes: bad, chunkSize: 1024 }), /totalBytes/);
    assert.throws(() => createChunkedStream({ ...base, totalBytes: 1024, chunkSize: bad }), /chunkSize/);
  }
});

// ── 응답의 길이와 구간 ───────────────────────────────────────
// 206에는 Content-Range가 있어야 한다(RFC 9110). 없이 0부터 주면 같은 바이트가 두 번 들어간다. 더 보내는 서버의 남은 본문은 연결을 붙잡는다

// 요청마다 신호가 끊겼는지 기록하는 가짜. reply(start, end)가 응답 모양을 정한다
function scriptedFetch(reply: (start: number, end: number) => { status: number; range: string | null; payload: Buffer; endless?: boolean }) {
  const signals: AbortSignal[] = [];
  const fetchImpl: RangeFetch = async (_url, opts) => {
    const [, from, to] = /bytes=(\d+)-(\d+)/.exec(opts.headers.Range ?? "") ?? [];
    const { status, range, payload, endless } = reply(Number(from), Number(to));
    const signal = opts.signal;
    signals.push(signal);
    let off = 0;
    return {
      status,
      headers: { get: (k: string) => (k.toLowerCase() === "content-range" ? range : null) },
      body: {
        getReader: () => ({
          read: async () => {
            if (signal.aborted) throw signal.reason;
            if (off < payload.length) {
              const v = payload.subarray(off, off + 4096);
              off += v.length;
              return { done: false as const, value: new Uint8Array(v) };
            }
            // 끝없이 더 보내는 서버: 끊기 전까지 같은 청크를 보낸다
            if (endless) return { done: false as const, value: new Uint8Array(4096) };
            return { done: true as const, value: undefined };
          },
        }),
      },
    };
  };
  return { fetchImpl, signals };
}

test("이어받는 206에 Content-Range가 없으면 재시도하지 않는 실패로 끝난다(같은 바이트를 두 번 넣지 않는다)", async () => {
  const body = makeBody(20_000);
  const { fetchImpl } = scriptedFetch((start, end) => (start === 0 ? { status: 206, range: `bytes 0-9999/${body.length}`, payload: body.subarray(0, 10_000) } : { status: 206, range: null, payload: body.subarray(0, end - start + 1) }));
  const s = createChunkedStream({ url: URL_, totalBytes: body.length, chunkSize: 10_000, fetchImpl, ...FAST });
  await assert.rejects(collect(s), (e: Error & { permanent?: boolean }) => e.permanent === true && /Content-Range/.test(e.message));
});

test("구간보다 더 보내는 응답은 구간 끝까지만 쓰고 그 응답을 닫는다", async () => {
  const body = makeBody(20_000);
  const { fetchImpl, signals } = scriptedFetch((start, end) => ({ status: 206, range: `bytes ${start}-${end}/${body.length}`, payload: body.subarray(start, end + 1), endless: true }));
  const s = createChunkedStream({ url: URL_, totalBytes: body.length, chunkSize: 10_000, fetchImpl, ...FAST });
  assert.deepEqual(await collect(s), body);
  assert.equal(signals.length, 2);
  assert.ok(
    signals.every((signal) => signal.aborted),
    "끝없이 보내던 응답을 닫았다",
  );
});

test("구간을 다 읽은 응답도 닫는다. 닫아도 늦은 오류가 나지 않는다", async () => {
  const body = makeBody(20_000);
  const { fetchImpl, signals } = scriptedFetch((start, end) => ({ status: 206, range: `bytes ${start}-${end}/${body.length}`, payload: body.subarray(start, end + 1) }));
  const s = createChunkedStream({ url: URL_, totalBytes: body.length, chunkSize: 10_000, fetchImpl, ...FAST });
  const errors: unknown[] = [];
  s.on("error", (e) => errors.push(e));
  assert.deepEqual(await collect(s), body);
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(signals.every((signal) => signal.aborted));
  assert.deepEqual(errors, []);
});

// ── clen 추출 ────────────────────────────────────────────────

test("clen: URL에서 전체 길이를 읽는다 (HEAD 요청 불필요)", () => {
  assert.equal(contentLengthFromUrl("https://r1.googlevideo.com/videoplayback?clen=3626380&itag=251"), 3626380);
});

test("clen: 없거나 쓸 수 없으면 null. 호출부가 단일 GET으로 돌아간다", () => {
  assert.equal(contentLengthFromUrl("https://r1.googlevideo.com/videoplayback?itag=251"), null, "라이브 스트림에는 clen이 없다");
  assert.equal(contentLengthFromUrl("https://x/y?clen=0"), null);
  assert.equal(contentLengthFromUrl("https://x/y?clen=abc"), null);
  assert.equal(contentLengthFromUrl("주소가 아님"), null);
  assert.equal(contentLengthFromUrl(""), null);
});
