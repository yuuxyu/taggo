/**
 * 目次や「戻る」で移った位置を、ずれないように保つ。
 *
 * 画面の外にあった本文・画像・カードは、移った先で描かれて初めて高さが決まる。画像は読み込みを
 * 待つので、移ったあとで上の画像が広がり、見せたいところが下へ押し出されることもある。
 * そこで少しの間、画面を描くたびに合わせ直す。利用者が操作したら、そこでやめる。
 */

/** 合わせ直す時間の上限。 */
const HOLD_MS = 2000;

/** align で位置を合わせ、少しの間合わせ直す。align は、合っていれば何もしないこと。 */
export function keepAligned(align: () => void) {
  const stop = new AbortController();
  for (const type of ["wheel", "pointerdown", "keydown"]) {
    window.addEventListener(type, () => stop.abort(), { capture: true, passive: true, signal: stop.signal });
  }
  const until = performance.now() + HOLD_MS;
  const step = () => {
    if (stop.signal.aborted) return;
    align();
    if (performance.now() < until) requestAnimationFrame(step);
    else stop.abort();
  };
  step();
}
