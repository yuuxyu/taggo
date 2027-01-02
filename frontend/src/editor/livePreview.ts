/**
 * 編集画面のライブプレビュー。テキストエディタと見た目を分けず、書いたその場で整えて見せる。
 *
 * ファイルの中身は書いたままの Markdown で、見た目だけを変える。見出しは大きく、太字は太く、
 * `[[タグ]]` やリンクはリンクの色にして、`##` や `**` のような記号は隠す。カーソルがある
 * 行（リンクや強調ならその要素）だけは記号を見せるので、そのまま書き直せる。
 * エディタからフォーカスが外れている間は、すべての記号を隠す。
 * 本文の中を探している間（find.ts）は、今いる場所も、カーソルがあるときと同じに見せる。
 *
 * 行の中で完結する見た目は、画面に見えている範囲だけを ViewPlugin で作る。表・mermaid・
 * リンクカード・タグのチップ・画像の並びのように行ごと置き換えるものは、CodeMirror の決まりで
 * StateField から渡す。
 */

import { syntaxTree } from "@codemirror/language";
import { Prec, StateField, type EditorState, type Line, type Range, type Text } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  keymap,
  ViewPlugin,
  type Command,
  type DecorationSet,
  type ViewUpdate,
  type WidgetType,
} from "@codemirror/view";
import type { SyntaxNode, SyntaxNodeRef } from "@lezer/common";
import { normalizeTag } from "../bracketTags";
import { EXTERNAL_LINK, EXTERNAL_LINK_RE, INTERNAL_LINK, MISSING_LINK, noteLink, resolveNotePath } from "../links";
import { resolveLocalPath } from "../notePath";
import { findField, foundAt } from "./find";
import {
  focusedField,
  followHref,
  frontMatterField,
  hostOf,
  refreshDecorations,
  setFocused,
  type EditorHost,
} from "./host";
import { BARE_URL_RE, isRuleBelowUrl } from "./syntax";
import {
  BulletWidget,
  CheckboxWidget,
  CodeLabelWidget,
  ExternalMarkWidget,
  ImageRowWidget,
  ImageWidget,
  LinkCardsWidget,
  MermaidWidget,
  TableWidget,
  TagChipsWidget,
  tagLook,
} from "./widgets";

/** 見出しの行。prose（以前のプレビュー）に近い大きさにする。行の間隔は余白（padding）で取る。
 * 行の余白はエディタの土台（theme.ts）が 0 にしているので、! を付けて優先させる。 */
const HEADING_LINE: Record<number, string> = {
  1: "text-[2em] leading-tight font-semibold pt-[0.6em]! pb-[0.3em]!",
  2: "text-[1.6em] leading-tight font-semibold pt-[0.8em]! pb-[0.3em]! border-b border-line",
  3: "text-[1.3em] leading-snug font-semibold pt-[0.7em]! pb-[0.2em]!",
  4: "text-[1.1em] font-semibold pt-[0.6em]!",
  5: "font-semibold pt-[0.5em]!",
  6: "font-semibold text-ink-muted pt-[0.5em]!",
};
const FRONT_MATTER_LINE = "font-mono text-[0.8em] text-ink-faint";
const QUOTE_LINE = "border-l-4 border-line-strong pl-4! text-ink-muted";
const CODE_LINE = "bg-sunken px-4! font-mono text-[0.85em] leading-relaxed";
const CODE_FIRST_LINE = "rounded-t-lg pt-2!";
const CODE_LAST_LINE = "rounded-b-lg pb-2!";
const TABLE_LINE = "font-mono text-[0.85em]";
const HR_LINE =
  "bg-[linear-gradient(var(--color-line),var(--color-line))] bg-[length:100%_1px] bg-center bg-no-repeat";
const FAINT = Decoration.mark({ class: "text-ink-faint" });
const INLINE_CODE = Decoration.mark({ class: "rounded bg-sunken px-1 py-0.5 font-mono text-[0.85em]" });
const HIDDEN = Decoration.replace({});
const BULLET = Decoration.replace({ widget: new BulletWidget() });
const EXTERNAL_MARK = Decoration.widget({ widget: new ExternalMarkWidget(), side: 1 });

/**
 * `<…>` で囲まずに書いた URL（GFM の自動リンク）の終わりの位置を返す。
 *
 * GFM の決まりでは、URL の末尾の `_` と `~` は URL に含めない。ところが X のユーザー名
 * （https://x.com/name_）のように、末尾が `_` の URL はよくあり、落とすと別のページになる。
 * そこで URL のすぐ後ろに続く `_` と `~` は、強調や取り消し線の記号でなく、その後ろが
 * 空白か行末なら、URL に含める。
 */
function bareUrlEnd(state: EditorState, to: number): number {
  const doc = state.doc;
  const line = doc.lineAt(to);
  let end = to;
  while (end < line.to && /[_~]/.test(doc.sliceString(end, end + 1))) end++;
  if (end === to) return to;
  if (end < line.to && !/\s/.test(doc.sliceString(end, end + 1))) return to;
  const tree = syntaxTree(state);
  for (let pos = to; pos < end; pos++) {
    const name = tree.resolveInner(pos, 1).name;
    if (name === "EmphasisMark" || name === "StrikethroughMark") return to;
  }
  return end;
}

/**
 * 表の最後の行を返す。
 *
 * Markdown では、表のすぐ下に書いた行は、次の空行まで表の行として読まれる。表の終わりに縦棒の無い行が
 * 続いていて、その中に URL だけの行があれば、そこから下は表に含めない。
 */
function tableEnd(doc: Text, table: SyntaxNode): Line {
  let last = doc.lineAt(table.to);
  const head = doc.lineAt(table.from).number + 1;
  for (let n = last.number; n > head; n--) {
    const { text } = doc.line(n);
    if (BARE_URL_RE.test(text.trim())) last = doc.line(n - 1);
    else if (text.includes("|")) break;
  }
  return last;
}

/** 記号を見せるか（カーソルか、本文の中を探して見つけた場所がかかっているか）を調べる。 */
function revealer(state: EditorState) {
  const ranges: { from: number; to: number }[] = state.field(focusedField) ? [...state.selection.ranges] : [];
  const found = foundAt(state);
  if (found) ranges.push(found);
  return {
    /** from〜to にカーソル（選択範囲）がかかっているか。 */
    range: (from: number, to: number) => ranges.some((r) => r.from <= to && r.to >= from),
    /** pos の行にカーソルがあるか。 */
    line: (pos: number) => {
      const line = state.doc.lineAt(pos);
      return ranges.some((r) => r.from <= line.to && r.to >= line.from);
    },
  };
}

function childrenOf(node: SyntaxNode): SyntaxNode[] {
  const out: SyntaxNode[] = [];
  for (let c = node.firstChild; c; c = c.nextSibling) out.push(c);
  return out;
}

/** リンクの行き先の前後に付いた `<` `>` を外す。 */
function cleanHref(raw: string): string {
  return raw.trim().replace(/^<(.*)>$/, "$1");
}

/**
 * リンクの文字に付ける見た目。hidden（記号を隠している）ならクリックで行き先を開けるよう印を付ける。
 * 記号を見せているときは、カーソルを置けるよう Ctrl を押しながらのクリックだけで開く。
 */
function linkMark(host: EditorHost, href: string, hidden: boolean) {
  const notePath = resolveNotePath(href, host.entry);
  let cls = "";
  let title = href;
  if (notePath !== null) {
    const missing = host.missingLinks.has(noteLink(href).toLowerCase());
    cls = missing ? MISSING_LINK : INTERNAL_LINK;
    title = missing ? `${notePath}（まだありません。クリックで開くと作成できます）` : notePath;
  } else if (EXTERNAL_LINK_RE.test(href)) {
    cls = EXTERNAL_LINK;
  } else {
    cls = "text-accent-ink";
  }
  if (!hidden) title += "（Ctrl + クリックで開く）";
  return Decoration.mark({
    class: `${cls} cursor-pointer`,
    attributes: { "data-href": href, title, ...(hidden ? { "data-follow": "1" } : {}) },
  });
}

/** BracketTag の中に書かれたタグを、正規化して返す。 */
function tagOf(doc: Text, node: SyntaxNode): string {
  const [open, close] = node.getChildren("BracketTagMark");
  return normalizeTag(doc.sliceString(open.to, close.from));
}

/** 本文に書かれた画像。 */
interface ImageRef {
  src: string;
  alt: string;
}

/** 画像の記述を読む。参照形式（![文字][名前]）は行き先が別の場所にあるので null を返す。 */
function imageOf(doc: Text, node: SyntaxNode): ImageRef | null {
  const marks = node.getChildren("LinkMark");
  const url = node.getChild("URL");
  if (!url || marks.length < 2) return null;
  return {
    src: cleanHref(doc.sliceString(url.from, url.to)),
    alt: doc.sliceString(marks[0].to, marks[1].from),
  };
}

function imageWidget(host: EditorHost, { src, alt }: ImageRef): ImageWidget {
  return new ImageWidget(src, alt, resolveLocalPath(src, host.entry));
}

/** `[[タグ]]` の文字に付ける見た目。 */
function tagMark(host: EditorHost, tag: string, hidden: boolean) {
  const look = tagLook(host, tag);
  return Decoration.mark({
    class: `${look.className} cursor-pointer`,
    attributes: {
      "data-tag": tag,
      title: hidden ? look.title : `${look.title}（Ctrl + クリック）`,
      ...(hidden ? { "data-follow": "1" } : {}),
    },
  });
}

/** 画面に見えている範囲の、行の中で完結する見た目を作る。 */
function buildInline(view: EditorView): DecorationSet {
  const { state } = view;
  const host = hostOf(state);
  if (!host) return Decoration.none;
  const doc = state.doc;
  const reveal = revealer(state);
  const fmEnd = state.field(frontMatterField);
  const imageRows = state.field(blockField).candidates.filter((c) => c.kind === "images");
  const out: Range<Decoration>[] = [];
  const lineClasses = new Map<number, Set<string>>();
  const seen = new Map<string, false | void>();

  const addLine = (pos: number, cls: string) => {
    const from = doc.lineAt(pos).from;
    let set = lineClasses.get(from);
    if (!set) lineClasses.set(from, (set = new Set()));
    set.add(cls);
  };
  // 改行をまたいで隠す（置き換える）ことは CodeMirror の決まりでできないので、行の中に限る。
  const sameLine = (from: number, to: number) => doc.lineAt(from).number === doc.lineAt(to).number;
  const hide = (from: number, to: number) => {
    if (to > from && sameLine(from, to)) out.push(HIDDEN.range(from, to));
  };
  /** 記号の後ろの空白も一緒に隠す範囲の終わり。 */
  const afterSpaces = (pos: number, limit: number) => {
    while (pos < limit && /[ \t]/.test(doc.sliceString(pos, pos + 1))) pos++;
    return pos;
  };

  /** 構文木の要素 1 つに飾りを付ける。from〜to は見えている範囲。中の要素を見ないなら false を返す。 */
  const decorate = (ref: SyntaxNodeRef, from: number, to: number): false | void => {
    const node = ref.node;
    switch (ref.name) {
      case "ATXHeading1":
      case "ATXHeading2":
      case "ATXHeading3":
      case "ATXHeading4":
      case "ATXHeading5":
      case "ATXHeading6": {
        const line = doc.lineAt(ref.from);
        addLine(ref.from, HEADING_LINE[Number(ref.name.slice(-1))]);
        if (reveal.line(ref.from)) return;
        node.getChildren("HeaderMark").forEach((mark, i) => {
          if (i === 0) {
            hide(mark.from, afterSpaces(mark.to, line.to));
          } else {
            // 末尾の閉じの # は、前の空白ごと隠す。
            let start = mark.from;
            while (start > line.from && /[ \t]/.test(doc.sliceString(start - 1, start))) start--;
            hide(start, mark.to);
          }
        });
        return;
      }

      case "SetextHeading1":
      case "SetextHeading2": {
        const level = ref.name === "SetextHeading1" ? 1 : 2;
        const underline = node.getChild("HeaderMark");
        if (!underline) return;
        if (isRuleBelowUrl(doc, node)) {
          if (reveal.line(underline.from)) return;
          addLine(underline.from, HR_LINE);
          hide(underline.from, underline.to);
          return;
        }
        // 下線の記号（=== か ---）の行は見出しの大きさにせず、その上の行だけを見出しにする。
        const last = doc.lineAt(underline.from).number - 1;
        for (let n = doc.lineAt(ref.from).number; n <= last; n++) {
          const line = doc.line(n);
          addLine(line.from, HEADING_LINE[level]);
          // 2 行以上の見出しでも、下の線は最後の行にだけ引く。
          if (n < last) addLine(line.from, "border-b-0!");
        }
        addLine(underline.from, "text-ink-faint");
        // 引用の中では、下線の行の > が構文木に載らないので、行の頭から隠す。
        if (!reveal.range(ref.from, ref.to)) hide(doc.lineAt(underline.from).from, underline.to);
        return;
      }

      case "Emphasis":
      case "StrongEmphasis":
      case "Strikethrough": {
        if (reveal.range(ref.from, ref.to)) return;
        for (const c of childrenOf(node)) {
          if (c.name === "EmphasisMark" || c.name === "StrikethroughMark") hide(c.from, c.to);
        }
        return;
      }

      case "InlineCode": {
        out.push(INLINE_CODE.range(ref.from, ref.to));
        if (!reveal.range(ref.from, ref.to)) {
          for (const c of node.getChildren("CodeMark")) hide(c.from, c.to);
        }
        return false;
      }

      case "BracketTag": {
        const [open, close] = node.getChildren("BracketTagMark");
        if (!open || !close) return false;
        const hidden = !reveal.range(ref.from, ref.to);
        out.push(tagMark(host, tagOf(doc, node), hidden).range(open.to, close.from));
        if (hidden) {
          hide(open.from, open.to);
          hide(close.from, close.to);
        }
        return false;
      }

      case "Link": {
        const marks = node.getChildren("LinkMark");
        const url = node.getChild("URL");
        // 参照形式のリンク（[文字][名前]）は行き先が別の場所にあるので、そのまま見せる。
        if (!url || marks.length < 2) return;
        const textFrom = marks[0].to;
        const textTo = marks[1].from;
        if (textTo <= textFrom) return;
        const href = cleanHref(doc.sliceString(url.from, url.to));
        const hidden = !reveal.range(ref.from, ref.to);
        out.push(linkMark(host, href, hidden).range(textFrom, textTo));
        if (hidden) {
          hide(ref.from, textFrom);
          hide(textTo, ref.to);
          if (EXTERNAL_LINK_RE.test(href)) out.push(EXTERNAL_MARK.range(textTo));
        } else {
          out.push(FAINT.range(url.from, url.to));
        }
        return;
      }

      case "Image": {
        const image = imageOf(doc, node);
        // 続けて書いた画像は、書き直している間も、並べたものを記述の下に見せている（buildBlocks）。
        if (!image || imageRows.some((row) => row.from <= ref.from && ref.to <= row.to)) return;
        const widget = imageWidget(host, image);
        if (reveal.range(ref.from, ref.to) || !sameLine(ref.from, ref.to)) {
          // 書き直している間も、画像はすぐ後ろに見せておく。
          out.push(Decoration.widget({ widget, side: 1 }).range(ref.to));
          return;
        }
        out.push(Decoration.replace({ widget }).range(ref.from, ref.to));
        return false;
      }

      case "Autolink":
      case "URL": {
        // リンクや画像の行き先の URL は、それぞれの側で扱う。
        const parent = node.parent?.name;
        if (ref.name === "URL" && (parent === "Link" || parent === "Image" || parent === "Autolink" || parent === "LinkReference")) {
          return false;
        }
        const url = ref.name === "Autolink" ? node.getChild("URL") : node;
        if (!url) return false;
        const urlTo = ref.name === "URL" ? bareUrlEnd(state, url.to) : url.to;
        const href = doc.sliceString(url.from, urlTo);
        const hidden = !reveal.range(ref.from, urlTo);
        out.push(linkMark(host, href, hidden).range(url.from, urlTo));
        if (hidden && ref.name === "Autolink") {
          for (const c of node.getChildren("LinkMark")) hide(c.from, c.to);
        }
        return false;
      }

      case "Blockquote": {
        for (let pos = ref.from; pos <= ref.to; ) {
          const line = doc.lineAt(pos);
          addLine(line.from, QUOTE_LINE);
          pos = line.to + 1;
        }
        return;
      }

      case "QuoteMark": {
        if (!reveal.line(ref.from)) hide(ref.from, afterSpaces(ref.to, doc.lineAt(ref.from).to));
        return;
      }

      case "ListMark": {
        if (reveal.line(ref.from)) return;
        const item = node.parent;
        if (item?.getChild("Task")) {
          // タスクはチェックボックスだけを見せる。
          hide(ref.from, afterSpaces(ref.to, doc.lineAt(ref.from).to));
        } else if (item?.parent?.name === "BulletList") {
          out.push(BULLET.range(ref.from, ref.to));
        }
        return;
      }

      case "TaskMarker": {
        if (reveal.line(ref.from)) return;
        const checked = /x/i.test(doc.sliceString(ref.from, ref.to));
        out.push(Decoration.replace({ widget: new CheckboxWidget(checked) }).range(ref.from, ref.to));
        return;
      }

      case "HorizontalRule": {
        if (reveal.line(ref.from)) return;
        addLine(ref.from, HR_LINE);
        hide(ref.from, ref.to);
        return;
      }

      case "FencedCode":
      case "CodeBlock": {
        const first = doc.lineAt(ref.from);
        const last = doc.lineAt(ref.to);
        // 長いコードブロックでも、見えている範囲の行だけに付ける。
        const start = Math.max(first.number, doc.lineAt(from).number);
        const end = Math.min(last.number, doc.lineAt(to).number);
        for (let n = start; n <= end; n++) {
          const line = doc.line(n);
          addLine(line.from, CODE_LINE);
          if (n === first.number) addLine(line.from, CODE_FIRST_LINE);
          if (n === last.number) addLine(line.from, CODE_LAST_LINE);
        }
        if (ref.name === "FencedCode" && !reveal.range(ref.from, ref.to)) {
          // フェンスの行は空けて余白にし、言語名だけを右端に小さく出す。
          const marks = node.getChildren("CodeMark");
          const info = node.getChild("CodeInfo");
          const lang = info ? doc.sliceString(info.from, info.to) : "";
          if (first.to > first.from) {
            out.push(Decoration.replace({ widget: new CodeLabelWidget(lang) }).range(first.from, first.to));
          }
          if (marks.length > 1) {
            const closing = doc.lineAt(marks[marks.length - 1].from);
            if (closing.number !== first.number) hide(closing.from, closing.to);
          }
        }
        return false;
      }

      case "Table": {
        // 描いた表に置き換えないとき（カーソルが中にある・引用や箇条書きの中）は、等幅で見せる。
        const end = tableEnd(doc, node).to;
        for (let pos = ref.from; pos <= end; ) {
          const line = doc.lineAt(pos);
          addLine(line.from, TABLE_LINE);
          pos = line.to + 1;
        }
        return;
      }
    }
  };

  for (const { from, to } of view.visibleRanges) {
    // Front Matter は中身を読まないので、薄く小さく見せるだけにする。
    for (let pos = from; pos < Math.min(to, fmEnd); ) {
      const line = doc.lineAt(pos);
      addLine(line.from, FRONT_MATTER_LINE);
      pos = line.to + 1;
    }

    syntaxTree(state).iterate({
      from,
      to,
      enter: (ref) => {
        if (ref.name === "Document") return;
        if (ref.from < fmEnd) return false;
        // 見えている範囲は、カードや表に置き換えた行で切れる。箇条書きや段落がそこをまたぐと 2 度現れるので、
        // 飾りは 1 度だけ付け、中の要素は範囲ごとに見る。
        const key = `${ref.name}:${ref.from}`;
        if (!seen.has(key)) seen.set(key, decorate(ref, from, to));
        return seen.get(key);
      },
    });
  }

  for (const [from, classes] of lineClasses) {
    out.push(Decoration.line({ class: [...classes].join(" ") }).range(from));
  }
  return Decoration.set(out, true);
}

const inlinePlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;

    constructor(view: EditorView) {
      this.decorations = buildInline(view);
    }

    update(u: ViewUpdate) {
      if (
        u.docChanged ||
        u.viewportChanged ||
        u.selectionSet ||
        foundAt(u.startState) !== foundAt(u.state) ||
        syntaxTree(u.startState) !== syntaxTree(u.state) ||
        u.transactions.some((tr) => tr.effects.some((e) => e.is(refreshDecorations) || e.is(setFocused)))
      ) {
        this.decorations = buildInline(u.view);
      }
    }
  },
  { decorations: (v) => v.decorations },
);

/** 行ごと描いた結果に置き換える候補。種類と、置き換える行の範囲と、描くのに要るもの。 */
type BlockCandidate =
  | { kind: "table"; from: number; to: number; source: string }
  | { kind: "mermaid"; from: number; to: number; source: string }
  /** 続けて書いた URL の行。1 つなら大きいカードに、2 つ以上なら小さいカードにして横に並べる。 */
  | { kind: "linkCards"; from: number; to: number; urls: string[] }
  /** `[[タグ]]` だけの行の並び。tags は正規化したタグで、書いた順。 */
  | { kind: "tags"; from: number; to: number; tags: string[] }
  /** 画像だけの行の並び。横に並べる。 */
  | { kind: "images"; from: number; to: number; images: ImageRef[] };

/** 中の URL を本文に書いた URL として扱わないもの（コード・リンクの行き先など）。 */
const NO_CARDS = new Set(["CodeBlock", "HTMLBlock", "CommentBlock", "LinkReference", "Link", "Image"]);

/**
 * 段落の中で name の要素だけを書いた行（空白で区切って複数書いてもよい）を、行の番号と、要素を read で
 * 読んだものの組で返す。read が null を返す要素や、行をまたぐ要素のある行は含めない。
 */
function linesOf<T>(
  doc: Text,
  paragraph: SyntaxNode,
  name: string,
  read: (node: SyntaxNode) => T | null,
): Map<number, T[]> {
  const out = new Map<number, T[]>();
  const nodes = paragraph.getChildren(name);
  for (let i = 0; i < nodes.length; ) {
    const line = doc.lineAt(nodes[i].from);
    const items: T[] = [];
    let only = true;
    let pos = Math.max(line.from, paragraph.from);
    for (; i < nodes.length && nodes[i].from <= line.to; i++) {
      const item = read(nodes[i]);
      if (item === null || nodes[i].to > line.to || doc.sliceString(pos, nodes[i].from).trim() !== "") only = false;
      else items.push(item);
      pos = nodes[i].to;
    }
    if (only && doc.sliceString(pos, line.to).trim() === "") out.set(line.number, items);
  }
  return out;
}

/** linesOf で集めた行のうち、2 行以上続くところをまとめる。 */
function runsOf<T>(doc: Text, lines: Map<number, T[]>): { from: number; to: number; items: T[] }[] {
  const runs: { first: number; last: number; items: T[] }[] = [];
  for (const [n, items] of lines) {
    const run = runs[runs.length - 1];
    if (run?.last === n - 1) {
      run.last = n;
      run.items.push(...items);
    } else {
      runs.push({ first: n, last: n, items: [...items] });
    }
  }
  return runs
    .filter((run) => run.last > run.first)
    .map(({ first, last, items }) => ({ from: doc.line(first).from, to: doc.line(last).to, items }));
}

/**
 * 段落の中で `[[タグ]]` だけを書いた行を、行の番号とタグの組で返す。
 * コードやリンクの中の `[[タグ]]` は段落の直下の BracketTag にならないので、ここには入らない。
 */
function tagLines(doc: Text, paragraph: SyntaxNode): Map<number, string[]> {
  return linesOf(doc, paragraph, "BracketTag", (node) => tagOf(doc, node));
}

/** 段落の中で、`[[タグ]]` だけの行が 2 行以上続くところを集める。 */
function tagRuns(doc: Text, paragraph: SyntaxNode): BlockCandidate[] {
  return runsOf(doc, tagLines(doc, paragraph)).map(({ from, to, items }) => ({ kind: "tags", from, to, tags: items }));
}

/**
 * 段落の中で、画像だけの行が 2 行以上続くところを集める。
 *
 * 箇条書きや引用のすぐ下に書いた行は、構文木ではその続きの段落になるが、行の頭から画像を書いていれば
 * 含める。`- ` や `> ` の付いた行と、字下げした行は含めない。
 */
function imageRuns(doc: Text, paragraph: SyntaxNode): BlockCandidate[] {
  const lines = linesOf(doc, paragraph, "Image", (node) => imageOf(doc, node));
  for (const n of [...lines.keys()]) {
    if (!doc.line(n).text.startsWith("![")) lines.delete(n);
  }
  return runsOf(doc, lines).map(({ from, to, items }) => ({ kind: "images", from, to, images: items }));
}

/**
 * 一覧の項目がすべて `- [[タグ]]` だけで、2 つ以上あれば、一覧全体の候補を返す。
 *
 * 一覧のすぐ下に空行をはさまずに書いた URL だけの行は、構文木では最後の項目の続きになる。
 * リンクカードにする行なので、一覧には含めない。
 */
function tagList(doc: Text, list: SyntaxNode): BlockCandidate | null {
  const first = doc.lineAt(list.from);
  let last = doc.lineAt(list.to);
  while (last.text.trim() === "" || BARE_URL_RE.test(last.text.trim())) last = doc.line(last.number - 1);

  const lines = new Map<number, string[]>();
  for (const item of list.getChildren("ListItem")) {
    for (const paragraph of item.getChildren("Paragraph")) {
      for (const [n, tags] of tagLines(doc, paragraph)) lines.set(n, tags);
    }
  }
  for (let n = first.number; n <= last.number; n++) {
    const { text } = doc.line(n);
    if (text.trim() !== "" && !(lines.has(n) && /^[-*+]\s/.test(text))) return null;
  }
  return lines.size < 2 ? null : { kind: "tags", from: first.from, to: last.to, tags: [...lines.values()].flat() };
}

/** 文書の順に並べ、行が隣り合うリンクカードを 1 つにまとめる。空行をはさんだものはまとめない。 */
function joinLinkCards(blocks: BlockCandidate[]): BlockCandidate[] {
  const out: BlockCandidate[] = [];
  for (const block of blocks.sort((a, b) => a.from - b.from)) {
    const prev = out[out.length - 1];
    if (prev?.kind === "linkCards" && block.kind === "linkCards" && prev.to + 1 === block.from) {
      prev.to = block.to;
      prev.urls.push(...block.urls);
    } else {
      out.push(block);
    }
  }
  return out;
}

/**
 * 行ごと置き換える候補（表・mermaid のコードブロック・URL だけの行・タグだけの行の並び・画像だけの行の
 * 並び）を集める。
 *
 * 表・図・タグの並びは、文書の直下にあるものだけを置き換える（引用や箇条書きの中では行の頭に記号が付く）。
 * URL だけの行は、どこにあってもリンクカードにする。Markdown では、箇条書き・引用・表のすぐ下の行は
 * その続き、`---` のすぐ上の行は見出しとして読まれるが、空行をはさまずに書いても同じに見せる。
 * `- URL` や `> URL` のように記号の付いた行は、URL だけの行とはみなさない。画像だけの行も同じに扱う。
 *
 * 本文が変わったときだけ集め直し、カーソルが動いたときは集めた候補から作り直す。
 */
function collectBlocks(state: EditorState): BlockCandidate[] {
  const doc = state.doc;
  const fmEnd = state.field(frontMatterField);
  const out: BlockCandidate[] = [];
  const top = (node: SyntaxNode) => node.parent?.name === "Document" && doc.lineAt(node.from).from === node.from;

  syntaxTree(state).iterate({
    enter: (ref) => {
      if (ref.name === "Document") return;
      if (ref.from < fmEnd || NO_CARDS.has(ref.name)) return false;

      switch (ref.name) {
        case "Table": {
          const last = tableEnd(doc, ref.node);
          for (let n = last.number + 1; n <= doc.lineAt(ref.to).number; n++) {
            const line = doc.line(n);
            const m = BARE_URL_RE.exec(line.text.trim());
            if (m) out.push({ kind: "linkCards", from: line.from, to: line.to, urls: [m[1]] });
          }
          if (!top(ref.node)) return false;
          out.push({ kind: "table", from: ref.from, to: last.to, source: doc.sliceString(ref.from, last.to) });
          return false;
        }

        case "FencedCode": {
          // mermaid のコードブロックは、閉じているものだけを図にする。
          const { node } = ref;
          const info = node.getChild("CodeInfo");
          if (!top(node) || !info || doc.sliceString(info.from, info.to).toLowerCase() !== "mermaid") return false;
          if (node.getChildren("CodeMark").length < 2) return false;
          const code = node.getChild("CodeText");
          const source = code ? doc.sliceString(code.from, code.to).trimEnd() : "";
          out.push({ kind: "mermaid", from: ref.from, to: doc.lineAt(ref.to).to, source });
          return false;
        }

        // 一覧や段落の中にも URL だけの行があるので、続けて中を見る。
        case "BulletList": {
          const list = ref.node.parent?.name === "Document" ? tagList(doc, ref.node) : null;
          if (list) out.push(list);
          return;
        }

        case "Paragraph": {
          if (ref.node.parent?.name === "Document") out.push(...tagRuns(doc, ref.node));
          out.push(...imageRuns(doc, ref.node));
          return;
        }

        case "URL":
        case "Autolink": {
          const line = doc.lineAt(ref.from);
          const text = line.text.trim();
          const m = BARE_URL_RE.exec(text);
          const to = ref.name === "URL" ? bareUrlEnd(state, ref.to) : ref.to;
          if (m && doc.sliceString(ref.from, to) === text) {
            out.push({ kind: "linkCards", from: line.from, to: line.to, urls: [m[1]] });
          }
          return false;
        }
      }
    },
  });
  return joinLinkCards(out);
}

/** 候補の代わりに見せる、描いた結果。 */
function blockWidget(c: BlockCandidate, host: EditorHost): WidgetType {
  switch (c.kind) {
    case "table":
      return new TableWidget(c.source, host.stamp);
    case "mermaid":
      return new MermaidWidget(c.source);
    case "linkCards":
      return new LinkCardsWidget(c.urls);
    case "tags":
      return new TagChipsWidget(c.tags, host.stamp);
    case "images":
      return new ImageRowWidget(c.images.map((image) => imageWidget(host, image)));
  }
}

/**
 * 集めた候補のうち、カーソルが外れているものを描いた結果に置き換える。
 * 画像の並びだけは、カーソルが入って記述に戻っている間も、その下に見せておく。書き直している画像を
 * 確かめられ、並べた画像が 1 枚ずつの大きさに広がって本文が大きく動くこともない。
 */
function buildBlocks(state: EditorState, candidates: readonly BlockCandidate[]): DecorationSet {
  const host = hostOf(state);
  if (!host) return Decoration.none;
  const reveal = revealer(state);
  const out: Range<Decoration>[] = [];
  for (const c of candidates) {
    const revealed = reveal.range(c.from, c.to);
    if (revealed && c.kind !== "images") continue;
    const widget = blockWidget(c, host);
    if (revealed) {
      out.push(Decoration.widget({ widget, block: true, side: 1 }).range(c.to));
      continue;
    }
    // 行ごとのブロックとして置き換える。行の中に置くと、カーソル用の要素がカードの下に
    // 空の行を作ってしまう。
    out.push(Decoration.replace({ widget, block: true }).range(c.from, c.to));
  }
  return Decoration.set(out, true);
}

interface Blocks {
  candidates: BlockCandidate[];
  decorations: DecorationSet;
}

const blockField = StateField.define<Blocks>({
  create(state) {
    const candidates = collectBlocks(state);
    return { candidates, decorations: buildBlocks(state, candidates) };
  },
  update(value, tr) {
    let { candidates } = value;
    const treeChanged = syntaxTree(tr.startState) !== syntaxTree(tr.state);
    if (tr.docChanged || treeChanged) candidates = collectBlocks(tr.state);
    if (
      candidates !== value.candidates ||
      tr.selection ||
      foundAt(tr.startState) !== foundAt(tr.state) ||
      tr.effects.some((e) => e.is(refreshDecorations) || e.is(setFocused))
    ) {
      return { candidates, decorations: buildBlocks(tr.state, candidates) };
    }
    return value;
  },
  provide: (f) => EditorView.decorations.from(f, (v) => v.decorations),
});

/**
 * 上下キー（Ctrl + N / Ctrl + P も）で、描いた結果に置き換えている行（表・図・リンクカード・
 * タグのチップ・画像の並び）へ入れるようにする。
 * CodeMirror は行ごとのブロックを上下の移動で飛ばすので、隣がそうした行なら、その行の端へ
 * カーソルを置く。カーソルが入ると元の記述に戻るので、そのまま書き直せる。
 */
function enterBlock(forward: boolean): Command {
  return (view) => {
    const { state } = view;
    const sel = state.selection;
    if (sel.ranges.length !== 1 || !sel.main.empty) return false;
    const line = state.doc.lineAt(sel.main.head);
    if (forward ? line.number >= state.doc.lines : line.number <= 1) return false;
    const next = state.doc.line(line.number + (forward ? 1 : -1));
    const block = state
      .field(blockField)
      .candidates.find((c) => (forward ? c.from === next.from : c.to === next.to));
    if (!block) return false;
    view.dispatch({ selection: { anchor: forward ? block.from : next.from }, scrollIntoView: true, userEvent: "select" });
    return true;
  };
}

const blockKeys = Prec.high(
  keymap.of([
    { key: "ArrowDown", run: enterBlock(true) },
    { key: "ArrowUp", run: enterBlock(false) },
    // Emacs 風の上下移動（emacsKeys.ts）でも同じように入れるようにする。
    { key: "Ctrl-n", run: enterBlock(true) },
    { key: "Ctrl-p", run: enterBlock(false) },
  ]),
);

/**
 * リンク・タグ・チェックボックスのクリック。記号を隠しているリンクとタグはクリックで、
 * 記号を見せているものは Ctrl を押しながらのクリックで行き先を開く。
 * カーソルを動かす前に受けたいので、click ではなく mousedown で受ける。
 */
const clickHandler = EditorView.domEventHandlers({
  // チェックの印は、本文を書き換えたときに作り直して切り替える。ブラウザには切り替えさせない
  // （読むだけのノートで、押した印だけが付いて見えてしまう）。
  click: (e) => e.target instanceof HTMLInputElement && e.target.dataset.task !== undefined,
  mousedown(e, view) {
    if (e.button !== 0 || e.shiftKey || e.altKey) return false;
    const target = e.target as HTMLElement;

    if (target instanceof HTMLInputElement && target.dataset.task) {
      e.preventDefault();
      const pos = view.posAtDOM(target);
      const marker = view.state.sliceDoc(pos, pos + 3);
      if (/^\[[ xX]\]$/.test(marker)) {
        view.dispatch({
          changes: { from: pos + 1, to: pos + 2, insert: marker[1] === " " ? "x" : " " },
          userEvent: "input",
        });
      }
      return true;
    }

    const el = target.closest<HTMLElement>("[data-href], [data-tag]");
    if (!el || !view.contentDOM.contains(el)) return false;
    if (el.dataset.follow !== "1" && !(e.ctrlKey || e.metaKey)) return false;
    const host = hostOf(view.state);
    if (!host) return false;
    e.preventDefault();
    if (el.dataset.tag !== undefined) {
      host.onFollowTag(el.dataset.tag);
    } else if (el.dataset.href !== undefined) {
      followHref(host, el.dataset.href);
    }
    return true;
  },
});

/**
 * カーソルのある `[[タグ]]`・リンク・URL の行き先を開く（Ctrl + O）。
 * `[[タグ]]` はそのタグを表すノートを、ノートへのリンクはそのノートを、外部リンクは既定のブラウザで開く。
 * カーソルの左右どちらに接していてもよい。何も無ければ何もしない。
 */
export const followAtCursor: Command = (view) => {
  const { state } = view;
  const host = hostOf(state);
  if (!host || state.selection.ranges.length !== 1) return false;
  const doc = state.doc;
  const pos = state.selection.main.head;
  const tree = syntaxTree(state);

  for (const side of [-1, 1] as const) {
    for (let n: SyntaxNode | null = tree.resolveInner(pos, side); n; n = n.parent) {
      switch (n.name) {
        case "BracketTag":
          host.onFollowTag(tagOf(doc, n));
          return true;
        case "Link":
        case "Autolink": {
          const url = n.getChild("URL");
          if (!url) break;
          followHref(host, cleanHref(doc.sliceString(url.from, url.to)));
          return true;
        }
        case "URL": {
          // リンクの中の URL は、外側のリンクとして扱う。
          const parent = n.parent?.name;
          if (parent === "Link" || parent === "Autolink" || parent === "Image" || parent === "LinkReference") break;
          followHref(host, doc.sliceString(n.from, bareUrlEnd(state, n.to)));
          return true;
        }
      }
    }
  }

  // URL の末尾の `_` の上にカーソルがあるときは、構文木では URL の外になるので、行の中から探す。
  const line = doc.lineAt(pos);
  let found: string | null = null;
  tree.iterate({
    from: line.from,
    to: line.to,
    enter: (n) => {
      if (found !== null || n.name !== "URL" || n.node.parent?.name !== "Paragraph") return;
      const end = bareUrlEnd(state, n.to);
      if (n.from <= pos && pos <= end) found = doc.sliceString(n.from, end);
    },
  });
  if (found === null) return false;
  followHref(host, found);
  return true;
};

/** ライブプレビュー一式。 */
export function livePreview() {
  return [findField, inlinePlugin, blockField, blockKeys, clickHandler];
}
