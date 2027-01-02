/**
 * Ctrl + J / Ctrl + K で、画面を下 / 上へスクロールする。一覧（CardGrid）とノートの画面（DetailPanel）で使う。
 *
 * 動かすのは見えている範囲だけで、本文のカーソルと、カードや入力欄のフォーカスは動かさない。
 * 入力欄や編集画面の中でも効かせる。ダイアログや履歴の一覧が重なっている間は何もしない。
 */

import { useEffect } from "react";

/** 1 回押すと動く量。見えている高さに対する割合。 */
const STEP = 1 / 4;
/** 動きの速さ。残りの距離が約 1/3 に減るまでの時間。押し続けると、この時間に 1 回分ほど進む。 */
const EASE_MS = 90;

const MODAL = '[role="dialog"][aria-modal="true"]';

/** scroller の返す要素を、Ctrl + J / Ctrl + K でスクロールする。scroller は作り直さないこと。 */
export function useScrollKeys(scroller: () => HTMLElement | null | undefined) {
  useEffect(() => {
    // これから動かす残りの距離（px。下向きが正）。行き先の位置ではなく残りで持つと、動かしている間に
    // 上の画像やカードの高さが決まって中身がずれても、読んでいたところから続けて動く。
    let rest = 0;
    let last = 0;
    let frame = 0;

    const step = (now: number) => {
      frame = 0;
      const el = scroller();
      if (!el || rest === 0) return;
      // 位置を整数に丸める WebView でも止まらないよう、1 フレームに 1px 以上動かす。
      const size = Math.abs(rest);
      const move = Math.sign(rest) * Math.min(size, Math.max(1, Math.round(size * (1 - Math.exp((last - now) / EASE_MS)))));
      last = now;
      const before = el.scrollTop;
      el.scrollTop += move;
      // 端まで来たら、そこでやめる。
      rest = el.scrollTop === before ? 0 : rest - move;
      if (rest !== 0) frame = requestAnimationFrame(step);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const ctrl = e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey;
      const key = e.key.toLowerCase();
      if (!ctrl || (key !== "j" && key !== "k") || e.isComposing) {
        // カードを移る・文字を打つなど、ほかの操作が合わせた位置を、残りの動きでずらさない。
        if (e.key !== "Control") rest = 0;
        return;
      }
      e.preventDefault();
      const el = scroller();
      if (!el || document.querySelector('[role="menu"]')) return;
      // いちばん手前の画面の中だけを動かす（ノートの画面自身も aria-modal の画面）。
      if (el.closest(MODAL) !== ([...document.querySelectorAll(MODAL)].pop() ?? null)) return;

      const by = (key === "j" ? 1 : -1) * Math.round(el.clientHeight * STEP);
      // 続けて押したら、押した回数だけ進める。押し続けている間は残りを 1 回分に保ち、離したらすぐ止める。
      rest = !e.repeat && rest * by > 0 ? rest + by : by;
      if (frame) return;
      last = performance.now();
      frame = requestAnimationFrame(step);
    };

    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      cancelAnimationFrame(frame);
    };
  }, [scroller]);
}
