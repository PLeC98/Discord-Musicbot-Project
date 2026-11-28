// 리캡 이야기 모드의 소리: 쪽마다 그 곡의 소리 구간(서버가 캐시에서 자른 30초)을 깔고, 쪽이 바뀌면 엇갈려 바꾼다.
// Web Audio로 튼다: 구간마다 걸러 내기(로우패스) → 페이드 → 음소거 → 스피커. iOS 사파리는 미디어 요소의 음량을 JS로 바꾸지 못해 게인 노드로 한다.
// 브라우저는 사용자 동작 안에서만 소리를 시작하게 하니, 처음 누르거나 미는 모든 길에서 unlock을 부른다. 받지 못하거나 풀지 못한 구간은 조용히 넘어간다

import { ref } from "vue";
import { readStored, writeStored } from "../utils/storage.ts";

/** 나가는 소리가 0이 되기까지(초) */
const FADE_OUT_SEC = 0.7;
/** 들어오는 소리가 늦게 시작하는 만큼과 다 커지기까지(초). 나감과 겹치는 탁함을 줄인다 */
const FADE_IN_DELAY_SEC = 0.33;
const FADE_IN_SEC = 1;
/** 맞히기 동안 먹먹하게 거르는 높이(Hz)와 공개 때 걷어 내는 시간(초) */
const MUFFLED_HZ = 450;
const OPEN_HZ = 20_000;
const UNMUFFLE_SEC = 1.2;
const MUTE_SEC = 0.25;
const SOUND_KEY = "recap:story-sound";

type Voice = { url: string; source: AudioBufferSourceNode; filter: BiquadFilterNode; gain: GainNode };

/** startMuted: 저장된 선택이 없을 때 꺼진 채로 시작한다(봇과 같은 음성 채널에서 곡이 흐르는 중) */
export function useStoryAudio(startMuted: boolean) {
  const stored = readStored(SOUND_KEY);
  const muted = ref(stored ? stored === "off" : startMuted);
  let ctx: AudioContext | null = null;
  let master: GainNode | null = null;
  let now: Voice | null = null;
  let wanted: string | null = null;
  // 이야기가 멈춘 동안에는 눌러도(unlock) 상자를 깨우지 않는다
  let held = false;
  const buffers = new Map<string, Promise<AudioBuffer | null>>();

  /** 사용자 동작 안에서 부른다. 처음이면 만들고, 멈춰 있으면 깨운다 */
  function unlock() {
    if (!ctx) {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      ctx = new Ctor();
      master = ctx.createGain();
      master.gain.value = muted.value ? 0 : 1;
      master.connect(ctx.destination);
    }
    if (ctx.state === "suspended" && !held) void ctx.resume();
  }

  function load(url: string): Promise<AudioBuffer | null> {
    let got = buffers.get(url);
    if (!got) {
      got = fetch(url, { credentials: "same-origin" })
        .then((res) => (res.ok ? res.arrayBuffer() : null))
        .then((bytes) => (bytes && ctx ? ctx.decodeAudioData(bytes) : null))
        .catch(() => null);
      buffers.set(url, got);
    }
    return got;
  }

  /** 다음 쪽의 구간을 미리 받아 둔다(소리 상자를 연 뒤에만, 디코딩에 상자가 든다) */
  function prefetch(url: string | null) {
    if (url && ctx) void load(url);
  }

  function release(voice: Voice) {
    if (!ctx) return;
    const t = ctx.currentTime;
    voice.gain.gain.cancelScheduledValues(t);
    voice.gain.gain.setValueAtTime(voice.gain.gain.value, t);
    voice.gain.gain.linearRampToValueAtTime(0, t + FADE_OUT_SEC);
    voice.source.stop(t + FADE_OUT_SEC + 0.05);
  }

  /** url의 구간으로 바꾼다(null이면 조용히). muffled: 먹먹하게(맞히기). 같은 구간이면 이어서 튼다 */
  async function play(url: string | null, muffled = false) {
    wanted = url;
    if (!ctx || !master) return;
    if (now && now.url === url) {
      if (!muffled) unmuffle();
      return;
    }
    if (now) {
      release(now);
      now = null;
    }
    if (!url) return;
    const buffer = await load(url);
    if (!buffer || wanted !== url || !ctx || !master || now) return;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = muffled ? MUFFLED_HZ : OPEN_HZ;
    const gain = ctx.createGain();
    const t = ctx.currentTime;
    gain.gain.setValueAtTime(0, t);
    gain.gain.setValueAtTime(0, t + FADE_IN_DELAY_SEC);
    gain.gain.linearRampToValueAtTime(1, t + FADE_IN_DELAY_SEC + FADE_IN_SEC);
    source.connect(filter).connect(gain).connect(master);
    source.start(t);
    now = { url, source, filter, gain };
  }

  /** 먹먹하게 거르던 것을 걷어 낸다(1위 곡 공개) */
  function unmuffle() {
    if (!ctx || !now) return;
    const f = now.filter.frequency;
    const t = ctx.currentTime;
    f.cancelScheduledValues(t);
    f.setValueAtTime(Math.max(f.value, 1), t);
    f.exponentialRampToValueAtTime(OPEN_HZ, t + UNMUFFLE_SEC);
  }

  function setMuted(off: boolean) {
    muted.value = off;
    writeStored(SOUND_KEY, off ? "off" : "on");
    if (!ctx || !master) return;
    const t = ctx.currentTime;
    master.gain.cancelScheduledValues(t);
    master.gain.setValueAtTime(master.gain.value, t);
    master.gain.linearRampToValueAtTime(off ? 0 : 1, t + MUTE_SEC);
  }

  /** 이야기가 멈추면 소리도 그 자리에서 멈추고(상자를 재운다), 풀리면 이어서 튼다 */
  function hold(on: boolean) {
    held = on;
    if (!ctx) return;
    if (on && ctx.state === "running") void ctx.suspend();
    else if (!on && ctx.state === "suspended") void ctx.resume();
  }

  /** 닫을 때: 소리를 줄이고 상자를 닫는다 */
  function close() {
    const closing = ctx;
    if (now) release(now);
    now = null;
    wanted = null;
    ctx = null;
    master = null;
    if (closing) setTimeout(() => void closing.close().catch(() => undefined), (FADE_OUT_SEC + 0.1) * 1000);
  }

  return { muted, unlock, play, prefetch, unmuffle, setMuted, hold, close };
}
