/**
 * ノートの画面の左に、いつも出しておく目次。
 *
 * 上に本文の見出しを、下に関連ノートのグループ（タグごと）を並べる。クリックすると、
 * その位置までスクロールする。タグを表すノートを開くのは、本文の [[タグ]] と関連ノートの見出しの役目。
 *
 * 項目が無いときも幅は残す。ノートを移るたびに、本文が左右に動かないようにするため。
 */

import type { ReactNode } from "react";
import type { RelatedGroup } from "../api/taggo";
import type { Heading } from "../editor/outline";
import { cardCount } from "./RelatedNotes";

interface Props {
  /** 本文の見出し。本文を読み込むまでと、本文の無いノートでは null。 */
  headings: Heading[] | null;
  /** 関連ノートのグループ。 */
  groups: RelatedGroup[];
  onHeading: (heading: Heading) => void;
  /** 何番目のグループが押されたかを渡す。 */
  onGroup: (index: number) => void;
}

/** 見出しが 1 段深くなるごとの字下げ（px）。 */
const INDENT = 12;

function Item({ depth = 0, onClick, children }: { depth?: number; onClick: () => void; children: ReactNode }) {
  return (
    <li>
      <button
        type="button"
        className="flex w-full items-baseline gap-1.5 rounded-md py-1 pr-2 text-left text-[13px] leading-snug text-ink-muted hover:bg-sunken hover:text-ink"
        style={{ paddingLeft: 8 + depth * INDENT }}
        // 押してもフォーカスは動かさない。本文のカーソルも、Enter などで書き始める操作も、そのまま使える。
        onMouseDown={(e) => e.preventDefault()}
        onClick={onClick}
      >
        {children}
      </button>
    </li>
  );
}

export function TableOfContents({ headings, groups, onHeading, onGroup }: Props) {
  // いちばん浅い見出しを左端にそろえる。
  const top = Math.min(...(headings ?? []).map((h) => h.level));
  const hasHeadings = headings !== null && headings.length > 0;
  return (
    <nav
      aria-label="目次"
      className="w-[clamp(8.5rem,18vw,14rem)] shrink-0 overflow-y-auto border-r border-line px-2.5 py-4"
    >
      {hasHeadings && (
        <ul className="m-0 list-none p-0">
          {headings.map((heading) => (
            <Item key={heading.pos} depth={heading.level - top} onClick={() => onHeading(heading)}>
              <span className="min-w-0 wrap-anywhere">{heading.text}</span>
            </Item>
          ))}
        </ul>
      )}
      {groups.length > 0 && (
        <ul className={`m-0 list-none p-0 ${hasHeadings ? "mt-3 border-t border-line pt-3" : ""}`}>
          {groups.map((group, i) => (
            <Item key={group.tag ?? ""} onClick={() => onGroup(i)}>
              <span className={`min-w-0 wrap-anywhere ${group.tag ? "text-accent-ink" : ""}`}>
                {group.tag ? `#${group.tag}` : "リンク先"}
              </span>
              <span className="text-xs tabular-nums text-ink-faint">{cardCount(group).toLocaleString()}</span>
            </Item>
          ))}
        </ul>
      )}
      {headings !== null && !hasHeadings && groups.length === 0 && (
        <p className="m-0 px-2 py-1 text-xs text-ink-faint">見出しはまだありません</p>
      )}
    </nav>
  );
}
