/**
 * カードのグリッド。
 *
 * 大量ファイルを描画しても遅くならないよう、react-window の仮想スクロールで
 * 画面に入っている行だけを描く。列数は幅から計算し、ウィンドウ幅の変化に追従する。
 * カードはタイトルの長さに合わせて伸びるので、行の高さは描いてから測る。
 *
 * 先頭の別枠（ピン留めしたノートや、検索語と同じ名前のタグを表すノート）は、
 * 残りのカードと行を分けて並べる。別枠の最後の行が埋まらなくても、残りは次の行から始める。
 *
 * Ctrl + N / Ctrl + P で、フォーカスするカードを並び順の次 / 前へ移す。
 * カードの外（検索バーなど）にフォーカスがあるときや、フォーカスのあるカードがスクロールして
 * 見えなくなったときの Ctrl + N は、見えている先頭のカードへ移す。
 * 先頭のカードでの Ctrl + P は、カードの外（呼び出し側が決める。検索バー）へ移す。
 * Ctrl + J / Ctrl + K は、フォーカスを動かさずにスクロールする（scrollKeys.ts）。
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { List, useDynamicRowHeight, useListRef, type RowComponentProps } from "react-window";
import type { Entry } from "../api/taggo";
import { focusByKey } from "../keyFocus";
import { useScrollKeys } from "../scrollKeys";
import { Card, CARD_GAP, CARD_HEIGHT, CARD_MIN_WIDTH, CARD_SELECTOR } from "./Card";

/** グリッド外周の余白。検索バーの左右余白と揃える。 */
const PADDING = 18;
/** 行の上下に付ける余白。上下の行と合わせて、カードの間隔になる。 */
const ROW_PADDING = CARD_GAP / 2;

/** スクロールした先のカードが描かれるまで、フォーカスを移すのを試し直す回数（フレーム数）。 */
const FOCUS_RETRY_FRAMES = 10;

/**
 * 縦スクロールバーが占める幅を一度だけ測る。
 *
 * ビューポートには scrollbar-gutter: stable を指定してあり、スクロールバーの
 * 有無にかかわらず常にこの幅が確保される。したがって外側の幅からこれを引いた
 * ものが、カードを置ける幅になる。中身の上に重ねて出すスクロールバー（WebKitGTK）では 0 になる。
 */
let scrollbarWidthCache: number | null = null;
function scrollbarWidth(): number {
  if (scrollbarWidthCache !== null) return scrollbarWidthCache;
  const probe = document.createElement("div");
  probe.style.cssText =
    "position:absolute;top:-9999px;width:100px;height:100px;overflow:scroll;visibility:hidden";
  document.body.appendChild(probe);
  scrollbarWidthCache = probe.offsetWidth - probe.clientWidth;
  probe.remove();
  return scrollbarWidthCache;
}

interface Props {
  entries: Entry[];
  /** entries の先頭のうち、残りと行を分けて並べる件数。 */
  head: number;
  /** ピン留めしているノートのパス。 */
  pins: ReadonlySet<string>;
  onOpen: (entry: Entry) => void;
  onTogglePin: (entry: Entry, pinned: boolean) => void;
  /**
   * Ctrl + N / Ctrl + P でカードを移るか。一覧の上にノートの画面が重なっている間は、
   * そちらのキー操作（Ctrl + N で本文を書き始めるなど）を優先させるため false にする。
   */
  keyboardNav: boolean;
  /** 先頭のカードで Ctrl + P を押したときに呼ぶ。 */
  onExitTop: () => void;
  /** 増えるたびに、一覧の先頭までスクロールする合図。 */
  topSignal: number;
}

/** カードの並べ方。先頭の別枠は headRows 行を占め、残りはその次の行の左端から並ぶ。 */
interface Layout {
  count: number;
  head: number;
  headRows: number;
  columnCount: number;
}

/** 行に渡す追加プロパティ。react-window が変更を検知して再描画する。 */
interface RowProps extends Layout {
  entries: Entry[];
  paddingRight: number;
  pins: ReadonlySet<string>;
  onOpen: (entry: Entry) => void;
  onTogglePin: (entry: Entry, pinned: boolean) => void;
}

/** 行に置くエントリの範囲を求める。end は含まない。 */
function rangeOf(row: number, { count, head, headRows, columnCount }: Layout) {
  const start = row < headRows ? row * columnCount : head + (row - headRows) * columnCount;
  return { start, end: Math.min(start + columnCount, row < headRows ? head : count) };
}

/** rangeOf の逆。エントリの番号から、それを置く行を求める。 */
function rowOf(index: number, { head, headRows, columnCount }: Layout): number {
  if (index < head) return Math.floor(index / columnCount);
  return headRows + Math.floor((index - head) / columnCount);
}

function Row({ index: row, style, ariaAttributes, entries, paddingRight, pins, onOpen, onTogglePin, ...layout }: RowComponentProps<RowProps>) {
  const { start, end } = rangeOf(row, layout);
  return (
    <div
      {...ariaAttributes}
      style={{
        ...style,
        display: "grid",
        gridTemplateColumns: `repeat(${layout.columnCount}, minmax(0, 1fr))`,
        columnGap: CARD_GAP,
        paddingLeft: PADDING,
        paddingRight,
        // 最初の行の上と最後の行の下は、外周の余白にする。
        paddingTop: start === 0 ? PADDING : ROW_PADDING,
        paddingBottom: end === layout.count ? PADDING : ROW_PADDING,
      }}
    >
      {entries.slice(start, end).map((entry, i) => (
        // キー操作でカードを移るとき、フォーカスのあるカードの番号をここから読む。
        <div key={entry.path} className="min-w-0" data-card-index={start + i}>
          <Card
            item={entry}
            title={entry.title}
            note={entry}
            err={entry.err}
            accent={start + i < layout.head}
            tooltip={entry.relPath}
            onOpen={onOpen}
            pinned={pins.has(entry.path)}
            onTogglePin={onTogglePin}
          />
        </div>
      ))}
    </div>
  );
}

export function CardGrid({
  entries,
  head,
  pins,
  onOpen,
  onTogglePin,
  keyboardNav,
  onExitTop,
  topSignal,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const listRef = useListRef(null);
  const [width, setWidth] = useState(0);

  // 列数は実際の表示幅から決めるので、幅の変化を監視する。
  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => {
      setWidth(entry.contentRect.width);
    });
    observer.observe(el);
    setWidth(el.clientWidth);
    return () => observer.disconnect();
  }, []);

  // スクロールバーはウィンドウの右端に置き、カードの右端は検索バーの右端にそろえる。
  // スクロールバーが余白より太いときも、カードとの間は少し空ける。
  const paddingRight = Math.max(PADDING - scrollbarWidth(), ROW_PADDING);
  const usable = width - scrollbarWidth() - PADDING - paddingRight;
  const columnCount = Math.max(1, Math.floor((usable + CARD_GAP) / (CARD_MIN_WIDTH + CARD_GAP)));
  const count = entries.length;
  const headCount = Math.min(head, count);
  const headRows = Math.ceil(headCount / columnCount);
  const rowCount = headRows + Math.ceil((count - headCount) / columnCount);
  // まだ描いていない行は、タイトルが 2 行までに収まる高さとみなしておく。
  const rowHeight = useDynamicRowHeight({ defaultRowHeight: CARD_HEIGHT + CARD_GAP, key: columnCount });

  // キー操作でカードを移るときに使う、今の並べ方。
  const layout = useRef<Layout>({ count: 0, head: 0, headRows: 0, columnCount: 1 });
  useLayoutEffect(() => {
    layout.current = { count, head: headCount, headRows, columnCount };
  });

  useEffect(() => {
    if (topSignal > 0) listRef.current?.element?.scrollTo({ top: 0 });
  }, [topSignal, listRef]);

  useScrollKeys(useCallback(() => listRef.current?.element, [listRef]));

  // スクロールした先のカードが描かれるのを待って、フォーカスを移そうとしているカード。
  // キーを押し続けたときは、まだフォーカスの移っていないこのカードから数える。
  const pending = useRef<{ index: number; frame: number } | null>(null);
  const cancelPending = useCallback(() => {
    if (pending.current) cancelAnimationFrame(pending.current.frame);
    pending.current = null;
  }, []);
  useEffect(() => cancelPending, [cancelPending]);

  // Ctrl + N / Ctrl + P で、フォーカスするカードを並び順の次 / 前へ移す。入力欄の中でも効かせる。
  useEffect(() => {
    if (!keyboardNav) return;

    // 仮想スクロールでは画面の外のカードは描かれていないので、先にその行までスクロールし、
    // 描かれてからフォーカスを移す。
    const focusCard = (index: number) => {
      const container = containerRef.current;
      if (!container) return;
      cancelPending();
      listRef.current?.scrollToRow({ index: rowOf(index, layout.current), align: "smart" });
      let tries = 0;
      const attempt = () => {
        const card = container.querySelector<HTMLElement>(`[data-card-index="${index}"] ${CARD_SELECTOR}`);
        if (card || ++tries > FOCUS_RETRY_FRAMES) {
          pending.current = null;
          if (card) focusByKey(card, { preventScroll: true });
          return;
        }
        pending.current = { index, frame: requestAnimationFrame(attempt) };
      };
      attempt();
    };

    // 上端が見えているカードの番号。仮想スクロールは画面の少し外のカードも描くので、位置で選ぶ。
    const cardsInView = () => {
      const container = containerRef.current;
      if (!container) return [];
      const { top, bottom } = container.getBoundingClientRect();
      return [...container.querySelectorAll<HTMLElement>("[data-card-index]")]
        .filter((cell) => {
          const y = cell.getBoundingClientRect().top;
          return y >= top && y < bottom;
        })
        .map((cell) => Number(cell.dataset.cardIndex));
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const ctrl = e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey;
      const key = e.key.toLowerCase();
      if (!ctrl || (key !== "n" && key !== "p") || e.isComposing) return;
      // ダイアログや履歴の一覧が開いている間は、そちらに任せる。
      if (document.querySelector('[role="dialog"][aria-modal="true"], [role="menu"]')) return;
      // WebView の既定の働き（Ctrl + N の新しいウィンドウ、Ctrl + P の印刷）は止める。
      e.preventDefault();
      const { count } = layout.current;
      if (count === 0) return;
      // フォーカスのあるカード（カードの右上のピンも含む）の番号。カードの外なら -1。
      const active = document.activeElement;
      const cell = active instanceof Element ? active.closest<HTMLElement>("[data-card-index]") : null;
      const focused = cell && containerRef.current?.contains(cell) ? Number(cell.dataset.cardIndex) : -1;
      const current = Math.min(pending.current?.index ?? focused, count);
      if (key === "n") {
        // 見えているカードにフォーカスが無ければ、見えている先頭のカードから始める。
        const seen = pending.current ? [] : cardsInView();
        const next = seen.length === 0 || seen.includes(current) ? current + 1 : seen[0];
        if (next < count) focusCard(next);
        return;
      }
      if (current < 0) return;
      if (current === 0) {
        cancelPending();
        onExitTop();
        return;
      }
      focusCard(current - 1);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [keyboardNav, onExitTop, listRef, cancelPending]);

  return (
    <div className="h-full" ref={containerRef}>
      {width > 0 && (
        <List<RowProps>
          listRef={listRef}
          className="[scrollbar-gutter:stable]"
          rowComponent={Row}
          rowProps={{
            entries,
            count,
            head: headCount,
            headRows,
            columnCount,
            paddingRight,
            pins,
            onOpen,
            onTogglePin,
          }}
          rowCount={rowCount}
          rowHeight={rowHeight}
        />
      )}
    </div>
  );
}
