// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// /queue 썸네일 모자이크의 배치와 넘기는 값. 워커(draw)와 메인 스레드(thumbnails)가 같이 써서 캔버스를 import하지 않는다

/** 칸 하나: 대기열 번호, 칸 이미지(thumbnails가 만든 JPEG. 없으면 null) */
type MosaicCell = { number: number; jpeg: Uint8Array | null };
/** 그릴 값. seed는 색 체계의 바탕색(#rrggbb, 임베드 색), null이면 기본색 */
type MosaicData = { seed: string | null; cells: MosaicCell[] };

const WIDTH = 1600;
/** 한 줄의 칸 수, 칸 사이, 칸 모서리 */
const PER_ROW = 5;
const GAP = 16;
const RADIUS = 20;
const CELL_WIDTH = (WIDTH - GAP * (PER_ROW - 1)) / PER_ROW;
const CELL = { width: CELL_WIDTH, height: Math.round((CELL_WIDTH * 9) / 16) } as const;

/** 칸 수에 맞춘 이미지 크기. 한 줄이면 높이도 한 줄 */
function sizeOf(count: number) {
  const rows = Math.max(1, Math.ceil(count / PER_ROW));
  return { width: WIDTH, height: rows * CELL.height + (rows - 1) * GAP };
}

export { WIDTH, PER_ROW, GAP, RADIUS, CELL, sizeOf };
export type { MosaicData, MosaicCell };
