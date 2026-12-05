// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 대기열에 더 넣을 수 있는 곡 수

/** 상한 max까지 대기열에 더 넣을 수 있는 곡 수. 지금 곡은 세지 않고, max가 0이면 상한이 없다 */
const roomAfter = (queued: number, max: number) => (max > 0 ? Math.max(0, max - queued) : Infinity);

/** 여러 곡을 넣을 여유. 지금 곡이 없으면 첫 곡은 대기열을 거치지 않고 바로 튼다 */
const roomWith = (queued: number, playing: boolean, max: number) => roomAfter(queued, max) + (playing ? 0 : 1);

/** 상한까지 대기열에 더 넣을 수 있는 곡 수 */
const roomLeft = (player: { queue: readonly unknown[] }, max: number) => roomAfter(player.queue.length, max);

/** 여러 곡을 넣을 여유 */
const roomFor = (player: { queue: readonly unknown[]; currentTrack: unknown }, max: number) => roomWith(player.queue.length, Boolean(player.currentTrack), max);

export { roomAfter, roomWith, roomLeft, roomFor };
