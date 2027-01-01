/**
 * 開いているノートの本文の中を探す（Ctrl + /）。
 *
 * 探す語・一致した場所・今いる場所は、エディタの状態（findField）に 1 つにまとめて持つ。
 * 入力欄（components/FindBar.tsx）は、ここの関数を呼んで動かし、件数を受け取って見せるだけにする。
 *
 * 一致した場所には印を付ける。今いる場所は、カーソルがそこにあるときと同じ見せ方にする
 * （livePreview.ts が foundAt を見る）。表や図の中の語も、元の記述に開いて示せる。
 */

import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import { SearchCursor } from "@codemirror/search";
import { EditorSelection, StateEffect, StateField, type EditorState } from "@codemirror/state";
import { Decoration, EditorView, type DecorationSet } from "@codemirror/view";
import type { SyntaxNode } from "@lezer/common";

interface Match {
  from: number;
  to: number;
}

interface Find {
  query: string;
  /** 探し始める位置。語を打ち足しても、ここから先で最初に一致した場所を選び直す。 */
  anchor: number;
  /** 一致した場所。本文の上から順に並ぶ。 */
  matches: readonly Match[];
  /** 今いる場所の番号。一致が無ければ -1。 */
  current: number;
  marks: DecorationSet;
}

/** 件数の表示に使う、探した結果。 */
export interface FindStatus {
  /** 今いる場所が上から何番目か。一致が無ければ 0。 */
  current: number;
  total: number;
}

/** 構文木を末尾まで作るのに使う時間の上限（ミリ秒）。 */
const PARSE_MS = 100;
/** 見つけた場所へ移るとき、画面の端との間に空ける高さ（px）。 */
const SCROLL_MARGIN = 160;

const MATCH = Decoration.mark({ class: "rounded-xs bg-[#fbe7a1] dark:bg-[#54481f]" });
const CURRENT = Decoration.mark({ class: "rounded-xs bg-[#f7b955] dark:bg-[#8a5a12]" });

/** 探す語を変える。anchor を渡すと、探し始める位置も変える。null なら探すのをやめる。 */
const setFind = StateEffect.define<{ query: string; anchor?: number } | null>();
/** 一致した場所のうち、何番目へ移るか。 */
const setCurrent = StateEffect.define<number>();

/**
 * to で終わる一致が、リンクや画像の行き先（`](…)` の中）にかかっているか。行き先は本文では隠れていて、
 * ファイル名などに一致しても何が見つかったのか分からないので、探す対象から外す。
 */
function inLinkTarget(state: EditorState, to: number): boolean {
  for (let node: SyntaxNode | null = syntaxTree(state).resolveInner(to, -1); node; node = node.parent) {
    if (node.name !== "Link" && node.name !== "Image") continue;
    const close = node.getChildren("LinkMark")[1];
    if (close && node.getChild("URL") && to > close.from) return true;
  }
  return false;
}

/** 大文字と小文字、全角と半角を区別せずに query を探す。 */
function collect(state: EditorState, query: string): Match[] {
  const out: Match[] = [];
  if (query === "") return out;
  const cursor = new SearchCursor(state.doc, query, 0, state.doc.length, (s) => s.toLowerCase());
  while (!cursor.next().done) {
    const { from, to, precise } = cursor.value;
    // 「か」で「が」の一部に当たるような、文字の途中での一致は数えない。
    if (precise && !inLinkTarget(state, to)) out.push({ from, to });
  }
  return out;
}

function marksOf(matches: readonly Match[], current: number): DecorationSet {
  return Decoration.set(matches.map((m, i) => (i === current ? CURRENT : MATCH).range(m.from, m.to)));
}

/** 探している間の状態。探していなければ null。 */
export const findField = StateField.define<Find | null>({
  create: () => null,
  update(value, tr) {
    let next = value;
    if (next && tr.docChanged) next = { ...next, anchor: tr.changes.mapPos(next.anchor, 1) };
    let step: number | null = null;
    for (const e of tr.effects) {
      if (e.is(setFind)) {
        next = e.value && {
          query: e.value.query,
          anchor: e.value.anchor ?? next?.anchor ?? 0,
          matches: [],
          current: -1,
          marks: Decoration.none,
        };
      } else if (e.is(setCurrent)) {
        step = e.value;
      }
    }
    if (!next) return null;

    if (next !== value || syntaxTree(tr.startState) !== syntaxTree(tr.state)) {
      const { query, anchor } = next;
      const matches = collect(tr.state, query);
      const ahead = matches.findIndex((m) => m.from >= anchor);
      const current = ahead >= 0 ? ahead : matches.length > 0 ? 0 : -1;
      next = { query, anchor, matches, current, marks: marksOf(matches, current) };
    }
    if (step !== null && next.matches[step]) {
      const { matches } = next;
      next = { ...next, anchor: matches[step].from, current: step, marks: marksOf(matches, step) };
    }
    return next;
  },
  provide: (f) => EditorView.decorations.from(f, (v) => v?.marks ?? Decoration.none),
});

/** 今いる、一致した場所。無ければ null。 */
export function foundAt(state: EditorState): Match | null {
  const find = state.field(findField);
  return find?.matches[find.current] ?? null;
}

export function findStatus(state: EditorState): FindStatus {
  const find = state.field(findField);
  return { current: (find?.current ?? -1) + 1, total: find?.matches.length ?? 0 };
}

/** 今いる場所が見えるところまでスクロールする。 */
function showFound(view: EditorView) {
  const found = foundAt(view.state);
  if (!found) return;
  view.dispatch({
    effects: EditorView.scrollIntoView(EditorSelection.range(found.from, found.to), { yMargin: SCROLL_MARGIN }),
  });
}

/** 本文の中で query を探し、見つけた場所へ移る。anchor を渡すと、そこから先を探す。 */
export function findText(view: EditorView, query: string, anchor?: number) {
  // リンクの行き先を見分けるのと、表を見つけるのに、構文木が要る。
  ensureSyntaxTree(view.state, view.state.doc.length, PARSE_MS);
  view.dispatch({ effects: setFind.of({ query, anchor }) });
  showFound(view);
}

/** 次（delta が 1）か前（-1）の、一致した場所へ移る。端まで来たら反対の端へ回る。 */
export function findStep(view: EditorView, delta: 1 | -1) {
  const find = view.state.field(findField);
  if (!find || find.matches.length === 0) return;
  const { length } = find.matches;
  view.dispatch({ effects: setCurrent.of((find.current + delta + length) % length) });
  showFound(view);
}

/**
 * 探すのをやめて印を消す。見つけた場所があれば、そのすぐ後ろにカーソルを置いて true を返す。
 * 本文を書いている途中なら、カーソルは動かさない。
 */
export function endFind(view: EditorView): boolean {
  const found = view.hasFocus ? null : foundAt(view.state);
  view.dispatch({ effects: setFind.of(null), selection: found ? { anchor: found.to } : undefined });
  return found !== null;
}
