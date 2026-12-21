// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 누른 버튼, 카드(origin)가 창으로 커지고 닫으면 그 자리로 줄어드는 움직임(container transform).
// 판(ghost)이 origin 자리, 크기, 모서리, 바탕색에서 창의 것으로 옮겨 가고, 창의 내용은 처음부터 제 크기, 제자리에 두고 판 모양으로 잘라 보여 준다.
// 창이 열린 동안 origin 은 비워 둔다(origin 이 창이 된 것으로 보이게)

/**
 * 판의 자리, 크기, 모양은 공간 스프링(spring, 화면 일부를 덮는 창의 기본값), 색과 투명도는 효과 스프링(effects), 단위 ms.
 * 닫을 때는 튀지 않는 효과 곡선으로 더 짧게 줄인다(M3 컴포넌트도 숨길 때 빠른 효과 곡선을 쓴다)
 */
export const MORPH_MS = 460;
export const MORPH_BACK_MS = 350;
const COLOR_MS = 350;
const FADE_MS = 160;

/**
 * clip: clip-path 로 잘라 보여 줄 요소(창이거나 창을 담은 층), surface: 창의 바탕과 그림자를 그리는 요소(움직이는 동안 판이 대신 그린다),
 * panel: 창(다 열린 자리), content: 판이 커지기 시작할 때 나타나고 줄어들기 전에 빠지는 내용, radius: 창의 모서리(CSS 길이).
 * 판은 clip 바로 앞에 끼우므로 clip 은 판보다 위에 쌓이도록 position 이 지정된 요소여야 한다
 */
export type MorphParts = { clip: HTMLElement; surface: HTMLElement; panel: HTMLElement; content: Iterable<HTMLElement>; radius: string };

// 곡선은 style.css 의 것을 읽는다
const curve = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || "ease";
const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

// origin 마다 연 횟수. 닫는 움직임이 끝나기 전에 다시 열면 앞 닫기가 끝나도 origin 을 다시 보이게 하지 않는다
const opened = new WeakMap<HTMLElement, number>();

/** origin 을 보이거나 비운다. 비운 동안에도 포커스는 받는다(닫을 때 origin 으로 포커스를 돌려주는 쪽이 있다) */
export function showOrigin(o: HTMLElement, shown: boolean) {
  o.style.transition = "none";
  o.style.opacity = shown ? "" : "0";
  if (!shown) return;
  // 바뀐 투명도를 전환 없이 먼저 반영한 뒤 origin 의 전환을 되돌린다(origin 에 투명도 전환이 있으면 판이 사라진 뒤 한 번 더 흐려졌다 나타난다)
  void getComputedStyle(o).opacity;
  o.style.transition = "";
}

/** origin 의 자리, 바탕색, 모서리. 모서리는 높이의 절반을 넘지 않게 자른다(알약의 9999px 을 그대로 옮기면 거의 끝까지 알약으로 남는다) */
function poseOf(o: HTMLElement | null, fallback: DOMRect) {
  const live = o?.isConnected ? o : null;
  const r = live?.getBoundingClientRect() ?? fallback;
  const css = live ? getComputedStyle(live) : null;
  const radius = css ? Math.min(parseFloat(css.borderTopLeftRadius) || 0, r.height / 2) : 0;
  return { o: live, r, color: css?.backgroundColor ?? "transparent", radius: `${radius}px` };
}
type Pose = ReturnType<typeof poseOf>;

const boxOf = (r: DOMRect, radius: string) => ({ left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`, borderRadius: radius });
/** frame(clip 요소의 자리)에서 r 자리만 남기는 모양. r 이 frame 밖으로 나가면 값이 음수가 되어 그쪽은 자르지 않는다 */
const insetOf = (r: DOMRect, radius: string, frame: DOMRect) => ({ clipPath: `inset(${r.top - frame.top}px ${frame.right - r.right}px ${frame.bottom - r.bottom}px ${r.left - frame.left}px round ${radius})` });

/** 판을 만들어 clip 앞에 끼운다. origin 의 모습을 그 크기 그대로 가운데에 담는다(판이 커지는 동안 흐려지고, 줄어드는 동안 다시 나타난다) */
function ghostOf(parts: MorphParts, from: Pose, shadow: string) {
  const ghost = document.createElement("div");
  ghost.setAttribute("aria-hidden", "true");
  Object.assign(ghost.style, { position: "fixed", left: "0", top: "0", pointerEvents: "none", overflow: "hidden", display: "grid", placeItems: "center", boxShadow: shadow });
  if (from.o) {
    const face = from.o.cloneNode(true) as HTMLElement;
    face.removeAttribute("id");
    // origin 이 absolute, translate 로 놓인 버튼이어도 판 가운데에 제 크기로 놓인다
    Object.assign(face.style, { position: "static", inset: "auto", margin: "0", translate: "none", transform: "none", scale: "none", opacity: "", transition: "none", width: `${from.r.width}px`, height: `${from.r.height}px`, flex: "none" });
    ghost.append(face);
  }
  parts.clip.before(ghost);
  return ghost;
}

/** 움직이는 동안 창의 바탕과 그림자를 끈다(판이 대신 그린다). 원래대로 되돌리는 함수를 반환한다 */
function hideSurface(surface: HTMLElement) {
  const css = getComputedStyle(surface);
  const look = { color: css.backgroundColor, shadow: css.boxShadow === "none" ? "" : css.boxShadow };
  surface.style.backgroundColor = "transparent";
  surface.style.boxShadow = "none";
  return {
    look,
    restore: () => {
      surface.style.backgroundColor = "";
      surface.style.boxShadow = "";
    },
  };
}

/**
 * 열기: origin 이 그 자리에서 창으로 커지며 창 바탕색이 되고, 다 커지면 창이 판을 이어받는다. origin 의 모습은 커지기 시작하며 흐려진다.
 * origin 이 없거나 움직임 줄이기면 창이 제자리에서 나타난다. done 은 끝난 뒤 한 번 부른다
 */
export function morphIn(parts: MorphParts, origin: HTMLElement | null, done: () => void) {
  const { clip, surface, panel } = parts;
  const to = panel.getBoundingClientRect();
  const from = poseOf(origin, to);
  if (reduced() || !from.o) {
    panel.animate([{ opacity: 0 }, { opacity: 1 }], { duration: FADE_MS }).finished.then(done, done);
    return;
  }
  const effects = curve("--ease-effects");
  const spatial = { duration: MORPH_MS, easing: curve("--ease-spring") };
  const frame = clip.getBoundingClientRect();
  const { look, restore } = hideSurface(surface);
  const ghost = ghostOf(parts, from, look.shadow);
  showOrigin(from.o, false);
  opened.set(from.o, (opened.get(from.o) ?? 0) + 1);
  ghost.animate([boxOf(from.r, from.radius), boxOf(to, parts.radius)], spatial);
  ghost.animate([{ backgroundColor: from.color }, { backgroundColor: look.color }], { duration: COLOR_MS, easing: effects, fill: "forwards" });
  for (const c of ghost.children) c.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 90, easing: effects, fill: "forwards" });
  clip.animate([insetOf(from.r, from.radius, frame), insetOf(to, parts.radius, frame)], spatial);
  for (const c of parts.content) c.animate([{ opacity: 0 }, { opacity: 1 }], { delay: 50, duration: FADE_MS, easing: effects, fill: "backwards" });
  setTimeout(() => {
    restore();
    ghost.remove();
    done();
  }, MORPH_MS);
}

/**
 * 닫기: 창 안의 내용이 먼저 짧게 흐려지고, 창이 판이 되어 origin 자리로 줄어들며 origin 의 색과 모습으로 돌아간다. 다 줄면 origin 을 다시 보이게 한다.
 * origin 이 없어졌거나 움직임 줄이기면 창이 제자리에서 사라진다
 */
export function morphOut(parts: MorphParts, origin: HTMLElement | null, done: () => void) {
  const { clip, surface, panel } = parts;
  const from = panel.getBoundingClientRect();
  const to = poseOf(origin, from);
  const turn = origin ? opened.get(origin) : undefined;
  const end = () => {
    if (origin && opened.get(origin) === turn) showOrigin(origin, true);
    done();
  };
  if (reduced() || !to.o) {
    panel.animate([{ opacity: 1 }, { opacity: 0 }], { duration: FADE_MS, fill: "forwards" }).finished.then(end, end);
    return;
  }
  const effects = curve("--ease-effects");
  const shrink = { duration: MORPH_BACK_MS, easing: effects, fill: "forwards" as const };
  const frame = clip.getBoundingClientRect();
  for (const c of parts.content) c.animate([{ opacity: 1 }, { opacity: 0 }], { duration: FADE_MS / 2, easing: effects, fill: "forwards" });
  const { look } = hideSurface(surface);
  const ghost = ghostOf(parts, to, look.shadow);
  for (const c of ghost.children) c.animate([{ opacity: 0 }, { opacity: 1 }], { duration: FADE_MS, delay: MORPH_BACK_MS - FADE_MS, easing: effects, fill: "both" });
  ghost.animate([{ backgroundColor: look.color }, { backgroundColor: to.color }], { duration: COLOR_MS, easing: effects, fill: "forwards" });
  clip.animate([insetOf(from, parts.radius, frame), insetOf(to.r, to.radius, frame)], shrink);
  ghost.animate([boxOf(from, parts.radius), boxOf(to.r, to.radius)], shrink).finished.then(() => {
    ghost.remove();
    end();
  }, end);
}
