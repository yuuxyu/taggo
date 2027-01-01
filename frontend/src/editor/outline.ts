/**
 * 本文の見出しを、目次に出すために集める。
 *
 * 編集画面と同じ構文木から取るので、本文で見出しに見えるものと目次の見出しがいつもそろう。
 * コードブロックの中の「#」や Front Matter は、見出しにしない。
 */

import { ensureSyntaxTree } from "@codemirror/language";
import type { EditorState } from "@codemirror/state";
import type { SyntaxNodeRef, Tree } from "@lezer/common";
import { frontMatterField } from "./host";
import { isRuleBelowUrl } from "./syntax";

export interface Heading {
  /** 見出しの深さ。1〜6。 */
  level: number;
  /** 記号を除いた見出しの文字。 */
  text: string;
  /** 本文の中の位置。 */
  pos: number;
}

/** 構文木を末尾まで作るのに、1 回で使う時間の上限（ミリ秒）。 */
const PARSE_MS = 100;

/** 中に見出しを持てるもの。ほかは中を見ない。 */
const CONTAINERS = new Set(["Document", "Blockquote", "BulletList", "OrderedList", "ListItem"]);

const HEADING_RE = /^(?:ATX|Setext)Heading([1-6])$/;

/** 見出しの文字に含めない記号。 */
const MARKS = new Set([
  "HeaderMark",
  "QuoteMark",
  "EmphasisMark",
  "StrikethroughMark",
  "CodeMark",
  "LinkMark",
  "LinkTitle",
  "LinkLabel",
  "BracketTagMark",
  "HTMLTag",
]);

/** リンクや画像の行き先か。文中にそのまま書いた URL は、見出しの文字として残す。 */
function isLinkTarget(ref: SyntaxNodeRef): boolean {
  const parent = ref.node.parent?.name;
  return ref.name === "URL" && (parent === "Link" || parent === "Image");
}

/** from〜to の文字から、Markdown の記号を除いたもの。 */
function plainText(state: EditorState, tree: Tree, from: number, to: number): string {
  let out = "";
  let pos = from;
  tree.iterate({
    from,
    to,
    enter: (ref) => {
      const escape = ref.name === "Escape";
      if (!escape && !MARKS.has(ref.name) && !isLinkTarget(ref)) return;
      out += state.doc.sliceString(pos, ref.from);
      // `\#` のような書き方は、先頭の \ だけを除く。
      pos = escape ? ref.from + 1 : ref.to;
      return false;
    },
  });
  out += state.doc.sliceString(pos, to);
  return out.replace(/\s+/g, " ").trim();
}

/**
 * 本文の見出しを上から順に返す。文字の無い見出しは含めない。
 * 長いノートで構文木がまだ末尾まで届いていなければ null を返す。間を置いて呼び直すと続きから進む。
 */
export function outlineOf(state: EditorState): Heading[] | null {
  const tree = ensureSyntaxTree(state, state.doc.length, PARSE_MS);
  if (!tree) return null;
  const bodyFrom = state.field(frontMatterField);
  const out: Heading[] = [];
  tree.iterate({
    enter: (ref) => {
      if (CONTAINERS.has(ref.name)) return;
      const level = HEADING_RE.exec(ref.name)?.[1];
      if (level && ref.from >= bodyFrom && !isRuleBelowUrl(state.doc, ref.node)) {
        // 下線（=== か ---）で書いた見出しは、下線の行を除いた文字を出す。
        const underline = ref.name.startsWith("Setext") ? ref.node.getChild("HeaderMark") : null;
        const to = underline ? state.doc.lineAt(underline.from).from - 1 : ref.to;
        const text = plainText(state, tree, ref.from, to);
        if (text !== "") out.push({ level: Number(level), text, pos: ref.from });
      }
      return false;
    },
  });
  return out;
}
