/**
 * ノートの画面の本文の下に並べる関連ノート。
 *
 * タグごとに「そのタグを表すノートと、そのタグを持つノート」を 1 つのグループにして、
 * カードのグリッドで並べる。タグは本文の [[タグ]] で付けたもの。
 * グループの先頭のカードがタグを表すノートで、その後ろに、開いているノートと同じタグを
 * 多く持つノートほど先に並ぶ。前のグループに出したノートは後のグループには出さない。
 *
 * 一番上のグループは、開いているノートを指しているノート（リンク元）で、開いているノートが
 * 表すタグを持つノートと、Markdown のリンクでリンクしているノートの両方が入る。
 * 最後に、開いているノートが Markdown のリンクでリンクしているノート（リンク先）のグループを置く。
 *
 * 行き先がまだ存在しないもの（表すノートの無いタグや、行き先の無いリンク）も、
 * 書きかけのメモでは珍しくないため、「まだ無いノート」として控えめに出す。
 * クリックすると、ファイルは作らずに、まだ無いノートとして開く。
 *
 * 件数に上限は無く、つながるノートはすべて並べる。
 *
 * Ctrl + N / Ctrl + P で、フォーカスするカードを並び順の次 / 前へ移す。先頭のカードでの
 * Ctrl + P は本文の末尾へ戻る（本文の末尾での Ctrl + N で先頭のカードへ来る。emacsKeys.ts）。
 */

import { memo, useEffect, useState, type CSSProperties, type KeyboardEvent } from "react";
import { LinkIcon } from "@heroicons/react/16/solid";
import {
  Events,
  getRelatedNotes,
  on,
  type Entry,
  type EntryChanged,
  type Related,
  type RelatedGroup,
  type RelatedNote,
} from "../api/taggo";
import { normalizeTag } from "../bracketTags";
import { focusByKey } from "../keyFocus";
import { Card, CARD_GAP, CARD_HEIGHT, CARD_MIN_WIDTH, CARD_SELECTOR } from "./Card";

interface GroupProps {
  /** 開いているノートの名前（拡張子を除いたファイル名）。 */
  noteName: string;
  /** カードを開く。行き先がまだ無いものでは path が空になる。 */
  onOpen: (note: RelatedNote) => void;
  /** タグを表すノートを開く。グループの見出しから使う。 */
  onFollowTag: (tag: string) => void;
}

interface Props extends GroupProps {
  related: Related;
  /** 先頭のカードで Ctrl + P を押したとき、本文の末尾へ戻る。 */
  onExitTop?: () => void;
}

/**
 * カードの合計がこの件数を超えたら、画面の外のカードの中身を描かずに、高さの見積もりで済ませる。
 * 1,000 件を超えるあたりから、開くときと本文を打つときに重くなるため。
 */
const LAZY_CARDS = 500;

/** カードへフォーカスを移し、見える位置まで動かす。上下の端との間隔は、スクロールする側が持つ。 */
function focusCard(card: HTMLElement) {
  focusByKey(card, { preventScroll: true });
  card.scrollIntoView({ block: "nearest" });
}

/** container の中の先頭の関連ノートのカードへフォーカスを移す。カードが無ければ false を返す。 */
export function focusFirstRelatedCard(container: HTMLElement | null): boolean {
  const card = container?.querySelector<HTMLElement>(CARD_SELECTOR);
  if (!card) return false;
  focusCard(card);
  return true;
}

/** index 番目のグループの上端の、ウィンドウの中での位置。無ければ null。 */
export function relatedGroupTop(container: HTMLElement | null, index: number): number | null {
  return container?.querySelectorAll("[data-related-group]")[index]?.getBoundingClientRect().top ?? null;
}

const relatedItems = (container: HTMLElement | null) => [
  ...(container?.querySelectorAll<HTMLElement>("[data-related-key]") ?? []),
];

/** ウィンドウの中の高さ y にあるカードと、その上端から y までのずれ。y より下にカードが無ければ null。 */
export function relatedCardAt(container: HTMLElement | null, y: number): { key: string; offset: number } | null {
  const item = relatedItems(container).find((el) => el.getBoundingClientRect().bottom > y);
  return item ? { key: item.dataset.relatedKey ?? "", offset: y - item.getBoundingClientRect().top } : null;
}

/** relatedCardAt で覚えたカードの上端の、ウィンドウの中での位置。もう無ければ null。 */
export function relatedCardTop(container: HTMLElement | null, key: string): number | null {
  return relatedItems(container).find((el) => el.dataset.relatedKey === key)?.getBoundingClientRect().top ?? null;
}

/** どのノートの関連ノートかを一緒に持つ。別のノートへ移った直後に、前のノートのものを出さないため。 */
interface Loaded {
  path: string;
  related: Related;
}

/** 読み直した結果が今と同じなら今のものを返し、変わらないカードを描き直さずに済ませる。 */
function keepIfSame(prev: Loaded | null, next: Loaded): Loaded {
  return prev && JSON.stringify(prev) === JSON.stringify(next) ? prev : next;
}

/**
 * 関連ノートを読み込む。読み込むまでは null を返す。
 * 一覧が入れ替わってもリンク関係は変わらないので、開いているノートだけを見る。
 */
export function useRelatedNotes(entry: Entry): Related | null {
  const [loaded, setLoaded] = useState<Loaded | null>(null);

  // 同じノートを保存して読み直す間は、今の並びを出しておく。空にすると関連ノートのカードが
  // 描き直しで消え、Ctrl + N でフォーカスを当てたカード（本文から移るときに、本文の書きかけを
  // 保存する）からフォーカスが外れてしまう。
  const { path } = entry;
  const related = loaded?.path === path ? loaded.related : null;
  useEffect(() => {
    let cancelled = false;
    void getRelatedNotes(path).then((got) => {
      if (!cancelled) setLoaded((prev) => keepIfSame(prev, { path, related: got }));
    });
    return () => {
      cancelled = true;
    };
    // タグを書き換えるとリンクの索引も張り直されるため、更新日時も見る。
  }, [path, entry.modTime]);

  // まだ無いノートへのリンクやタグがあるうちは、ほかのファイルが増えるたびに読み直す。
  // リンクから作ったノートを、開き直さなくても「ある」側へ移すため。
  const hasMissing = (related?.missingLinks?.length ?? 0) + (related?.missingTags?.length ?? 0) > 0;
  useEffect(() => {
    if (!hasMissing) return;
    let cancelled = false;
    const off = on<EntryChanged>(Events.entryChanged, (change) => {
      if (change.removed || change.path === path) return;
      void getRelatedNotes(path).then((got) => {
        if (!cancelled) setLoaded((prev) => keepIfSame(prev, { path, related: got }));
      });
    });
    return () => {
      cancelled = true;
      off();
    };
  }, [hasMissing, path]);

  return related;
}

/**
 * 行き先がまだ無いリンクを、本文のリンクと突き合わせられる形で集める。
 * 大文字小文字は、タグと同じく区別しない。
 */
export function missingLinksOf(related: Related | null): ReadonlySet<string> {
  return new Set((related?.missingLinks ?? []).map((link) => link.toLowerCase()));
}

/** 表すノートがまだ無いタグを、本文の [[タグ]] と突き合わせられる形（小文字）で集める。 */
export function missingTagsOf(related: Related | null): ReadonlySet<string> {
  return new Set((related?.missingTags ?? []).map((tag) => tag.toLowerCase()));
}

/** グリッドのカード 1 枚。head はグループの先頭に置く、タグを表すノート。 */
function RelatedCard({
  note,
  head,
  onOpen,
}: { note: RelatedNote; head?: boolean } & Pick<GroupProps, "onOpen">) {
  // 行き先がまだ無いものは、Go 側で path を省いて返す。
  const { path, relPath = "" } = note;
  const name = note.target || note.tag || note.title;
  return (
    <li className="min-w-0" data-related-key={path ?? name}>
      <Card
        item={note}
        title={note.title}
        note={path ? { ...note, path, relPath } : null}
        accent={head}
        tooltip={path ? relPath : `「${name}」はまだありません。クリックで開くと、md ファイルを作成できます`}
        onOpen={onOpen}
      />
    </li>
  );
}

/** グループに並べるカードの枚数。 */
export const cardCount = (group: RelatedGroup) => (group.note ? 1 : 0) + group.notes.length;

function Group({
  group,
  lazy,
  noteName,
  onOpen,
  onFollowTag,
}: { group: RelatedGroup; lazy: boolean } & GroupProps) {
  const tag = group.tag;
  // 開いているノート自身のタグの見出しは、押しても移る先が無いのでリンクにしない。
  const own = tag !== undefined && tag.toLowerCase() === normalizeTag(noteName).toLowerCase();

  return (
    <section
      data-related-group
      aria-label={tag ? `#${tag} のノート` : "このノートからのリンク先"}
    >
      <h3 className="m-0 mb-2.5 flex items-center gap-1.5 text-sm font-semibold text-ink-muted">
        {!tag ? (
          <>
            <LinkIcon className="size-3.5" aria-hidden="true" />
            <span>リンク先</span>
          </>
        ) : own ? (
          <span className="wrap-anywhere text-accent-ink">#{tag}</span>
        ) : (
          <button
            type="button"
            className="text-left wrap-anywhere text-accent-ink hover:underline"
            title={`「${tag}」のノートを開く`}
            onClick={() => onFollowTag(tag)}
          >
            #{tag}
          </button>
        )}
        <span className="text-xs font-normal tabular-nums text-ink-faint">{cardCount(group).toLocaleString()}</span>
      </h3>
      {/* 列の幅と間隔は一覧（CardGrid）と同じ。 */}
      <ul
        className={`m-0 grid list-none p-0 ${
          // 画面の外を描かない要素は、はみ出した分を切り取る。フォーカスの印が切れないよう、
          // カードの位置を変えずに要素だけを広げる。
          lazy ? "*:-m-1.5 *:p-1.5 *:[contain-intrinsic-height:auto_var(--card-height)] *:[content-visibility:auto]" : ""
        }`}
        style={
          {
            gridTemplateColumns: `repeat(auto-fill, minmax(${CARD_MIN_WIDTH}px, 1fr))`,
            gap: CARD_GAP,
            "--card-height": `${CARD_HEIGHT}px`,
          } as CSSProperties
        }
      >
        {group.note && <RelatedCard note={group.note} head onOpen={onOpen} />}
        {group.notes.map((note) => (
          <RelatedCard key={`${note.path}\u0000${note.target}`} note={note} onOpen={onOpen} />
        ))}
      </ul>
    </section>
  );
}

/** 件数が多いと描き直しが重いので、本文を打つたびに描き直さないよう memo にしてある。 */
export const RelatedNotes = memo(function RelatedNotes({ related, onExitTop, ...groupProps }: Props) {
  // Ctrl + N / Ctrl + P で、フォーカスするカードを並び順の次 / 前へ移す。
  // グループの見出しなど、カードの外にフォーカスがあるときは、その前後のカードへ移す。
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const ctrl = e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey;
    const key = e.key.toLowerCase();
    if (!ctrl || (key !== "n" && key !== "p") || e.nativeEvent.isComposing) return;
    // WebView の既定の働き（Ctrl + N の新しいウィンドウ、Ctrl + P の印刷）も止める。
    e.preventDefault();
    const cards = [...e.currentTarget.querySelectorAll<HTMLElement>(CARD_SELECTOR)];
    const active = e.target as Node;
    // active より後ろ（Ctrl + N）・前（Ctrl + P）にあるカードのうち、いちばん近いもの。
    const next =
      key === "n"
        ? cards.find((card) => active.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING)
        : cards.findLast((card) => active.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_PRECEDING);
    if (next) {
      focusCard(next);
    } else if (key === "p") {
      onExitTop?.();
    }
  };

  // 古いバックエンドの応答でも落ちないよう、欠けていれば空として扱う。
  const groups = related.groups ?? [];
  if (groups.length === 0) {
    return <p className="m-0 text-xs text-ink-faint">タグやリンクでつながるノートはまだありません</p>;
  }
  const lazy = groups.reduce((sum, group) => sum + cardCount(group), 0) > LAZY_CARDS;
  return (
    <div className="flex flex-col gap-8" onKeyDown={onKeyDown}>
      {groups.map((group) => (
        <Group key={group.tag ?? ""} group={group} lazy={lazy} {...groupProps} />
      ))}
    </div>
  );
});
