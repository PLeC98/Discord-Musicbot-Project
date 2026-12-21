<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<!-- 리캡 이야기의 찾기: 미끼 그림들 사이에서 시상대 곡을 찾아 판(plate) 위치로 꺼낸다. 끝 모습은 찾은 그림 한 장이 판과 같은 위치, 크기, 모서리 반지름으로 놓인 모습이다
     호출하는 쪽은 searchEnd 뒤에 이것을 치우고 진짜 판을 그린다. 박자 시계(t)만 따르므로 끝 모습(t가 무한)에서는 바로 판만 남는다.
     box: 그림을 깔 영역(스테이지 좌표 px, 구멍 전체. 영역을 가득 채우고 가장자리는 위에 덮인 면이 자른다), plate: 판 위치(스테이지 좌표 px), radius: 판 모서리 반지름(px), at: 찾기가 시작하는 때(ms) -->
<template>
  <div class="absolute overflow-hidden pointer-events-none" :style="{ left: `${box.x}px`, top: `${box.y}px`, width: `${box.w}px`, height: `${box.h}px` }" aria-hidden="true">
    <!-- 찾는 동안은 칸 사이로 바탕 무늬가 보이지 않게 바탕색으로 덮고, 멈출 때쯤 걷어 무늬를 드러낸다 -->
    <div class="absolute inset-0" :style="{ background: 'var(--field)', opacity: veil }"></div>
    <div class="absolute inset-0" :style="stage">
      <div v-for="c in tiles" :key="c.key" class="absolute overflow-hidden tile" :style="c.style">
        <img v-if="c.target && pic" :src="pic.src" alt="" class="absolute max-w-none" :style="cropStyle(pic, plate.w / plate.h)" />
        <img v-else :src="c.src" alt="" class="absolute inset-0 size-full object-cover" />
        <div v-if="c.ring > 0" class="absolute inset-0 ring" :style="{ opacity: c.ring, borderRadius: 'inherit' }"></div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { cropStyle, type Art } from "./stage-art.ts";
import type { Box } from "./stage-layout.ts";
import { FLY_MS, GATHER_MS, GROW_MS, HOLD_MS, HOPS, LAY_MS, SPIN_MS, foundAt, seeded, type SearchMode } from "./stage-search.ts";
import { easeOut, span } from "./stage-time.ts";

const props = defineProps<{ arts: string[]; mode: SearchMode; seed: number; target: string; pic: Art | null; box: Box; plate: Box; radius: number; t: number; at: number }>();

/** 찾기 전 미끼의 불투명도 */
const DIM = 0.36;
const GAP = 8;
const inOut = (x: number) => (x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2);
const outQuart = (x: number) => 1 - (1 - x) ** 4;
const local = computed(() => props.t - props.at);
const found = computed(() => foundAt(props.mode));
const grow = computed(() => span(local.value, found.value + HOLD_MS, GROW_MS));
const VEIL_MS = 320;
/** 바탕을 덮는 정도: 칸이 깔리는 동안 덮고, 멈추기 VEIL_MS 전부터 걷는다 */
const veil = computed(() => Math.min(span(local.value, 0, LAY_MS * 0.6), 1 - span(local.value, found.value - VEIL_MS, VEIL_MS)));
// 판의 위치와 중심(px, box 기준 좌표)
const P = computed(() => ({ x: props.plate.x - props.box.x, y: props.plate.y - props.box.y, w: props.plate.w, h: props.plate.h }));
const center = computed(() => ({ x: P.value.x + P.value.w / 2, y: P.value.y + P.value.h / 2 }));
// 찾은 그림이 판이 되는 동안 그림자가 판의 그림자(0 1px 3px)까지 짙어진다. s: 그림의 확대 배율(그림자도 함께 커지므로 s로 나눈다)
const shadow = (k: number, s = 1) => `0 ${1 / s}px ${3 / s}px rgb(0 0 0 / ${0.25 * k})`;
const fadeOthers = (k: number) => 1 - Math.min(1, k * 1.6);

// 미끼 그림 고르기: 왼쪽, 위 칸과 같은 그림이 붙지 않게(미끼 수가 열 수의 배수여도 같은 그림이 세로로 줄지어 서지 않는다)
function pickArts(n: number, cols: number, rnd: () => number): string[] {
  const out: string[] = [];
  const pool = props.arts;
  for (let i = 0; i < n; i++) {
    let src = pool[Math.floor(rnd() * pool.length)]!;
    for (let k = 0; k < 4 && pool.length > 2 && (src === out[i - 1] || src === out[i - cols]); k++) src = pool[Math.floor(rnd() * pool.length)]!;
    out.push(src);
  }
  return out;
}

type Cell = { x: number; y: number; w: number; h: number; r: number; c: number; src: string; target: boolean };
// 모자이크(grid, gather): 판과 같은 비율의 칸을 box보다 조금 넓게 깐다. 찾을 칸은 잘리지 않은 칸 가운데 판에 가까운 것
const mosaic = computed(() => {
  const B = props.box;
  const rnd = seeded(props.seed);
  const cols = (B.w > 520 ? 5 : 3) + (props.seed % 2);
  const cw = (B.w * 1.12 - GAP * (cols - 1)) / cols;
  const ch = cw * (P.value.h / P.value.w);
  const rows = Math.max(3, Math.ceil((B.h * 1.12 + GAP) / (ch + GAP)));
  const x0 = (B.w - (cols * cw + (cols - 1) * GAP)) / 2;
  const y0 = (B.h - (rows * ch + (rows - 1) * GAP)) / 2;
  const srcs = pickArts(rows * cols, cols, rnd);
  const cells: Cell[] = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) cells.push({ x: x0 + c * (cw + GAP), y: y0 + r * (ch + GAP), w: cw, h: ch, r, c, target: false, src: srcs[r * cols + c]! });
  const inside = cells.map((x, i) => i).filter((i) => cells[i]!.x >= 0 && cells[i]!.y >= 0 && cells[i]!.x + cw <= B.w && cells[i]!.y + ch <= B.h);
  const near = (inside.length ? inside : cells.map((x, i) => i)).sort((a, b) => dist(cells[a]!) - dist(cells[b]!));
  const ti = near[Math.floor(rnd() * Math.min(3, near.length))]!;
  cells[ti] = { ...cells[ti]!, target: true, src: props.target };
  // 불은 다 보이는 칸만 거쳐 가고, 같은 칸에 두 번 연달아 서지 않는다
  const seen = inside.filter((i) => i !== ti);
  const pool = seen.length >= 2 ? seen : cells.map((x, i) => i).filter((i) => i !== ti);
  const hops: number[] = [];
  for (const _ of HOPS) {
    let i = pool[Math.floor(rnd() * pool.length)]!;
    if (i === hops.at(-1)) i = pool[(pool.indexOf(i) + 1) % pool.length]!;
    hops.push(i);
  }
  // gather: 날아가는 차례(찾을 칸이 마지막), 더미에서 어긋나는 자리(px)
  const order = cells.map((x, i) => i).filter((i) => i !== ti);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [order[i], order[j]] = [order[j]!, order[i]!];
  }
  order.push(ti);
  const jitter = cells.map(() => ({ x: (rnd() - 0.5) * 18, y: (rnd() - 0.5) * 18 }));
  return { cells, cw, ch, ti, hops, order, jitter };
});
function dist(c: { x: number; y: number; w: number; h: number }): number {
  return Math.hypot(c.x + c.w / 2 - center.value.x, c.y + c.h / 2 - center.value.y);
}

const lay = (c: Cell) => easeOut(span(local.value, Math.min(LAY_MS - 260, (c.r + c.c) * 40), 260));

// grid: 지금 불이 선 칸
const lit = computed(() => {
  const m = mosaic.value;
  let at = 0;
  let on = -1;
  for (let i = 0; i < HOPS.length; i++) {
    if (local.value >= at) on = m.hops[i]!;
    at += HOPS[i]!;
  }
  return local.value >= at ? m.ti : on;
});
// grid: 찾은 칸이 판의 위치, 크기가 되도록 모자이크 전체를 확대하며 옮긴다(바깥 칸은 box 밖으로 밀려난다)
const zoomTo = computed(() => {
  const m = mosaic.value;
  const c = m.cells[m.ti]!;
  const k = inOut(grow.value);
  return { k, s: 1 + (P.value.w / m.cw - 1) * k, cx: c.x + c.w / 2, cy: c.y + c.h / 2 };
});
const stage = computed(() => {
  if (props.mode !== "grid") return {};
  const z = zoomTo.value;
  return { transformOrigin: `${z.cx}px ${z.cy}px`, transform: `translate(${(center.value.x - z.cx) * z.k}px, ${(center.value.y - z.cy) * z.k}px) scale(${z.s})` };
});

// reel: box를 가로 띠 여러 줄로 채우고 이웃한 줄은 반대 방향으로 흐른다. 흐르는 동안의 크기(판의 몇 배), 판이 놓인 줄에서 찾을 칸의 순번
const REEL_Q = 0.72;
const REEL_T = 10;
const reelStep = computed(() => ({ x: P.value.w * REEL_Q + 16, y: P.value.h * REEL_Q + 16 }));
const reelPos = computed(() => REEL_T * reelStep.value.x * outQuart(span(local.value, 0, SPIN_MS)));

const tiles = computed(() => {
  const B = props.box;
  const p = P.value;
  const g = grow.value;
  const base = { left: `${p.x}px`, top: `${p.y}px`, width: `${p.w}px`, height: `${p.h}px`, borderRadius: `${props.radius}px` };
  if (props.mode === "grid") {
    const m = mosaic.value;
    const s = zoomTo.value.s;
    const radius = props.radius / (p.w / m.cw);
    return m.cells.map((c, i) => {
      const on = i === lit.value;
      const o = lay(c) * (on ? 1 : DIM) * (c.target ? 1 : fadeOthers(g));
      const pop = on ? 1.06 - 0.06 * inOut(g) : 1;
      return { key: `g${i}`, src: c.src, target: c.target, ring: on ? 1 - g : 0, style: { left: `${c.x}px`, top: `${c.y}px`, width: `${c.w}px`, height: `${c.h}px`, borderRadius: `${radius}px`, opacity: o, transform: `scale(${pop})`, zIndex: on ? 2 : 1, boxShadow: c.target ? shadow(g, s) : undefined } };
    });
  }
  if (props.mode === "reel") {
    const enter = easeOut(span(local.value, 0, LAY_MS));
    const L = reelStep.value;
    const pos = reelPos.value;
    const dir0 = props.seed % 2 ? -1 : 1;
    const off = Math.floor(seeded(props.seed)() * props.arts.length);
    const n = props.arts.length;
    const out = [];
    const above = Math.ceil(center.value.y / L.y) + 1;
    const below = Math.ceil((B.h - center.value.y) / L.y) + 1;
    for (let lane = -above; lane <= below; lane++) {
      const dir = lane % 2 ? -dir0 : dir0;
      const stagger = lane % 2 ? L.x / 2 : 0;
      const first = Math.floor((pos - B.w) / L.x) - 1;
      const last = Math.ceil((pos + B.w) / L.x) + 1;
      for (let j = first; j <= last; j++) {
        const d = j * L.x - pos;
        const target = lane === 0 && j === REEL_T;
        const near = lane === 0 ? Math.max(0, 1 - Math.abs(d) / L.x) : 0;
        const o = enter * (DIM + (1 - DIM) * near) * (target ? 1 : fadeOthers(g));
        const q = target ? REEL_Q + (1 - REEL_Q) * easeOut(g) : REEL_Q;
        const src = target ? props.target : props.arts[(((j + lane * 3 + off) % n) + n) % n]!;
        out.push({ key: `r${lane}:${j}`, src, target, ring: 0, style: { ...base, opacity: o, transform: `translate(${dir * d + stagger}px, ${lane * L.y}px) scale(${q})`, zIndex: target ? 2 : 1, boxShadow: target ? shadow(g, q) : undefined } });
      }
    }
    return out;
  }
  // gather: 칸마다 판 위치로 날아가 더미로 쌓이고, 마지막 그림이 판 크기로 커진다
  const m = mosaic.value;
  const per = GATHER_MS / Math.max(1, m.order.length - 1);
  return m.order.map((i, j) => {
    const c = m.cells[i]!;
    const f = inOut(span(local.value, j * per, FLY_MS));
    const j0 = m.jitter[i]!;
    const from = { x: c.x + c.w / 2 - center.value.x, y: c.y + c.h / 2 - center.value.y, s: m.cw / p.w };
    const pile = { x: j0.x, y: j0.y, s: 0.5 };
    let x = from.x + (pile.x - from.x) * f;
    let y = from.y + (pile.y - from.y) * f;
    let s = from.s + (pile.s - from.s) * f;
    if (c.target) {
      const k = easeOut(g);
      x *= 1 - k;
      y *= 1 - k;
      s += (1 - s) * k;
    }
    const o = (f > 0 ? DIM + (1 - DIM) * f : lay(c) * DIM) * (c.target ? 1 : fadeOthers(g));
    return { key: `a${i}`, src: c.src, target: c.target, ring: 0, style: { ...base, opacity: o, transform: `translate(${x}px, ${y}px) scale(${s})`, zIndex: f > 0 ? 10 + j : 1, boxShadow: c.target ? shadow(g, s) : undefined } };
  });
});
</script>

<style scoped>
.tile {
  background: var(--tile);
}
.ring {
  border: 3px solid var(--accent);
}
</style>
