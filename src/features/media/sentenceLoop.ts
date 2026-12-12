/**
 * 单句循环的截止判定。
 *
 * 浏览器 timeupdate 约每 150–250ms 才触发一次，只靠它判定会在句末多播一小段，把下一句开头带出来。
 * 页面应在播放时用 requestAnimationFrame 逐帧调用本函数，并提前一个很小的保护量结束，
 * 以抵消回跳 seek 生效前仍在输出的音频缓冲。保护量随倍速放大（同样的帧间隔内倍速播得更多）。
 */
export const LOOP_END_GUARD_SEC = 0.04;

export function loopEndThreshold(startSec: number, endSec: number, rate = 1): number {
  const guard = LOOP_END_GUARD_SEC * Math.max(1, Number.isFinite(rate) ? rate : 1);
  // 极短的句子不提前，避免把本句尾音切掉。
  if (endSec - startSec <= guard * 4) return endSec;
  return endSec - guard;
}

export function shouldRestartSentenceLoop(currentSec: number, startSec: number, endSec: number, rate = 1): boolean {
  if (!Number.isFinite(currentSec) || !Number.isFinite(endSec) || endSec <= startSec) return false;
  return currentSec >= loopEndThreshold(startSec, endSec, rate);
}
