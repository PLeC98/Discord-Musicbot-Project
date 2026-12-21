// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 열린 레이어(드롭다운, 팝업, 대화상자, 바텀 시트, 서랍)을 Esc와 기기의 뒤로 가기(안드로이드)로 맨 위 것부터 하나씩 닫는다.
// 브라우저의 뒤로 가기는 레이어와 상관없이 이전 화면으로 간다. 둘을 구분하는 것은 CloseWatcher이고, 없는 브라우저(사파리)는 여기서 레이어를 쌓아 Esc만 받는다.
// 레이어 안에서 Esc를 먼저 쓸 곳은 그 keydown의 preventDefault를 호출한다. close가 닫지 않으면 그 레이어가 맨 위에 남는다.
// CloseWatcher는 사용자 입력 없이 만든 것을 아래 레이어와 한 그룹으로 둘 수 있어, 그때는 한 번에 함께 닫힌다

import { nextTick, onScopeDispose, watch, type Ref } from "vue";

interface Watcher {
  onclose: (() => void) | null;
  destroy(): void;
}
const Native = (window as unknown as { CloseWatcher?: new () => Watcher }).CloseWatcher;

/** CloseWatcher가 없을 때 열린 레이어의 닫기(나중에 연 것이 뒤) */
const stack: Array<() => void> = [];
if (!Native) {
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || !stack.length) return;
    event.preventDefault();
    stack[stack.length - 1]();
  });
}

/** open: 레이어가 열려 있는가(보일 때만 참이어야 한다), close: 레이어를 닫는다(Esc, 기기의 뒤로 가기로 호출한다) */
export function useCloseLayer(open: Readonly<Ref<boolean>>, close: () => void) {
  let stop: (() => void) | null = null;

  function start() {
    if (Native) {
      const watcher = new Native();
      watcher.onclose = () => {
        stop = null;
        close();
        // 닫지 않았다면 CloseWatcher는 이미 쓰였으니 새로 건다. v-model로 받은 open은 다시 그린 뒤에 내려가므로 그때 본다
        void nextTick(() => open.value && !stop && start());
      };
      stop = () => watcher.destroy();
      return;
    }
    // 닫으면 open이 내려가 아래 watch가 쌓은 것에서 뺀다. 닫지 않으면 그대로 맨 위에 남는다
    const entry = () => close();
    stack.push(entry);
    stop = () => {
      stop = null;
      const at = stack.indexOf(entry);
      if (at >= 0) stack.splice(at, 1);
    };
  }

  watch(
    open,
    (now) => {
      if (now && !stop) start();
      else if (!now && stop) {
        stop();
        stop = null;
      }
    },
    { immediate: true },
  );
  // 열린 채 사라지면(화면을 옮기면) 같이 정리한다
  onScopeDispose(() => {
    stop?.();
    stop = null;
  });
}
