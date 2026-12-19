<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<!-- 리캡 이야기의 테두리 면과 판. 목표 모양이 바뀌면 값마다 스프링으로 따라가 판이 테두리에서 자라 나오고 살짝 출렁인다.
     처음에는 빈 테두리(rest)에서 시작해 판이 자라 나온다. 판 수와 차례는 장면 안에서 그대로 둔다(없앨 판은 depth 0으로).
     live는 움직이는 동안 판마다의 지금 상자(막대 머리의 글이 막대를 따라가게). loose면 판을 테두리 경로에 넣지 않고 따로 그려 옆으로 자리를 바꿀 수 있다 -->
<template>
  <!-- data-bone="cover": 공유 메뉴의 스켈레톤이 이 면 모양으로 아래층의 뼈대를 가린다 -->
  <svg data-bone="cover" class="absolute inset-0 size-full pointer-events-none" :viewBox="`0 0 ${frame.w} ${frame.h}`" preserveAspectRatio="none" aria-hidden="true">
    <path :d="d" fill-rule="evenodd" class="surface" />
    <path v-for="(p, i) in loosePaths" :key="i" :d="p" class="surface" />
  </svg>
</template>

<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from "vue";
import { stageNow } from "./stage-time.ts";
import { bumpBox, loosePath, springStep, surfacePath, type Bump, type Frame } from "./surface.ts";

/** rest: 판이 없는 빈 테두리(처음 모양), hold: 처음 모양에 멈춰 둔다 */
const props = defineProps<{ frame: Frame; bumps: Bump[]; rest?: Frame; still?: boolean; hold?: boolean; loose?: boolean }>();
const emit = defineEmits<{ settled: []; live: [boxes: Array<{ x: number; y: number; w: number; h: number }>]; band: [band: Frame["band"]] }>();

// 판(막대, 탭)의 출렁임: 감쇠비 0.62, 강성 210(질량 1). 판이 2 ~ 5% 넘쳤다 돌아온다
const RATIO = 0.62;
const STIFF = 210;
// 테두리 띠와 반지름: 넘치지 않고 약 0.7초에 자리 잡는다. 예고에서 결과로 갈 때 띠가 수백 px 옮겨 가므로 판처럼 튀면 영역이 확 바뀌어 보인다
const FRAME_RATIO = 1;
const FRAME_STIFF = 70;

const flat = (f: Frame, bs: Bump[]) => [f.band.top, f.band.right, f.band.bottom, f.band.left, f.radius, ...bs.flatMap((b) => [b.from, b.to, b.depth])];
let x = flat(
  { ...(props.still ? props.frame : (props.rest ?? props.frame)) },
  props.bumps.map((b) => ({ ...b, depth: props.still ? b.depth : 0 })),
);
let v = x.map(() => 0);
const loosePaths = ref<string[]>([]);
const d = ref(draw(x));

function draw(xs: number[]): string {
  const [top = 0, right = 0, bottom = 0, left = 0, radius = 0] = xs;
  const f: Frame = { ...props.frame, band: { top, right, bottom, left }, radius: Math.max(0, radius) };
  const bs = props.bumps.map((b, i) => ({ edge: b.edge, from: xs[5 + i * 3] ?? 0, to: xs[6 + i * 3] ?? 0, depth: Math.max(0, xs[7 + i * 3] ?? 0) }));
  emit(
    "live",
    bs.map((b) => bumpBox(f, b)),
  );
  emit("band", f.band);
  if (!props.loose) {
    // 따로 그리던 판(경쟁 막대)을 테두리 경로로 돌리면 따로 그린 것을 지운다(남기면 다음 박자 위에 옛 막대가 그대로 선다)
    if (loosePaths.value.length) loosePaths.value = [];
    return surfacePath(f, bs);
  }
  loosePaths.value = bs.map((b) => loosePath(f, b));
  return surfacePath(f, []);
}

let raf = 0;
let last = 0;
function tick() {
  const now = stageNow();
  const dt = Math.min(0.032, (now - last) / 1000);
  last = now;
  const target = flat(props.frame, props.bumps);
  let moving = false;
  for (let i = 0; i < target.length; i++) {
    const t = target[i] as number;
    // 자리(0 ~ 1)는 픽셀로 키워 같은 스프링에 태운다
    const scale = i >= 5 && (i - 5) % 3 !== 2 ? 400 : 1;
    const frame = i < 5;
    const [nx, nv] = springStep((x[i] ?? t) * scale, (v[i] ?? 0) * scale, t * scale, dt, frame ? { ratio: FRAME_RATIO, stiffness: FRAME_STIFF } : { ratio: RATIO, stiffness: STIFF });
    x[i] = nx / scale;
    v[i] = nv / scale;
    if (Math.abs(nx - t * scale) > 0.3 || Math.abs(nv) > 0.3) moving = true;
  }
  d.value = draw(x);
  if (moving) raf = requestAnimationFrame(tick);
  else {
    raf = 0;
    x = target;
    d.value = draw(x);
    emit("settled");
  }
}
function kick() {
  if (props.hold) return;
  if (props.still) {
    x = flat(props.frame, props.bumps);
    v = x.map(() => 0);
    d.value = draw(x);
    return;
  }
  if (x.length !== flat(props.frame, props.bumps).length) {
    // 판 수가 바뀌면 판만 제자리 깊이 0에서 새로 자라게 하고, 테두리 띠와 반지름은 지금 값에서 이어 간다(한 번에 옮기면 영역이 툭 바뀐다)
    const fresh = flat(
      props.frame,
      props.bumps.map((b) => ({ ...b, depth: 0 })),
    );
    x = [...x.slice(0, 5), ...fresh.slice(5)];
    v = [...v.slice(0, 5), ...fresh.slice(5).map(() => 0)];
  }
  if (!raf) {
    last = stageNow();
    raf = requestAnimationFrame(tick);
  }
}
watch(() => [props.frame, props.bumps, props.still], kick, { deep: true, immediate: true });
onBeforeUnmount(() => cancelAnimationFrame(raf));
</script>

<style scoped>
.surface {
  fill: var(--surface);
  transition: fill 300ms;
}
</style>
