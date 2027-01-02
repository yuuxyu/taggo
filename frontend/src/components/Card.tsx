/**
 * ノートのカード 1 枚。一覧と、ノートの画面の関連ノートで、同じ見た目のカードを使う。
 *
 * 上に本文の抜粋（かサムネイル）、下にタイトルを出す。抜粋の欄の高さは決めておき、
 * どのカードでも区切りの線をそろえる。タイトルは省略せずに全部出し、収まらない分は
 * カードを下へ伸ばす。同じ行のカードは、置く側のグリッドがいちばん高いものに合わせる。
 */

import { memo } from "react";
import { MapPinIcon } from "@heroicons/react/16/solid";
import { FOCUS_RING } from "../keyFocus";
import { NotePreview, type PreviewSource } from "./NotePreview";

/** カード 1 枚の幅の下限。実際の幅は、この値を下回らない範囲で列数から決まる。 */
export const CARD_MIN_WIDTH = 160;
/** カード同士の間隔。 */
export const CARD_GAP = 12;
/** タイトルが 2 行までに収まるカードの高さ。抜粋の欄とタイトルの欄の高さに合わせてある。 */
export const CARD_HEIGHT = 155;

/** カード（ボタン）に付ける印。Ctrl + N / Ctrl + P で移る先を探すのに使う。 */
export const CARD_SELECTOR = "[data-card]";

interface Props<T> {
  /** 開くときに onOpen へそのまま渡すもの。 */
  item: T;
  title: string;
  /** 抜粋かサムネイルを出すノート。まだ無いノートでは null。 */
  note: PreviewSource | null;
  /** 読み取れなかったノートの、その理由。抜粋の代わりに出す。 */
  err?: string;
  /** 枠をアクセントの色にする。タグを表すノートやピン留めなど、先頭に置くカードに使う。 */
  accent?: boolean;
  tooltip?: string;
  onOpen: (item: T) => void;
  pinned?: boolean;
  /** 渡すと、右上にピン留めのボタンを出す。 */
  onTogglePin?: (item: T, pinned: boolean) => void;
}

function CardView<T>({ item, title, note, err, accent, tooltip, onOpen, pinned = false, onTogglePin }: Props<T>) {
  const border = err
    ? "border-danger"
    : !note
      ? "border-dashed border-line hover:border-line-strong"
      : accent
        ? "border-accent"
        : "border-line hover:border-line-strong";
  const pinLabel = pinned ? "ピン留めを外す" : "一覧の先頭にピン留め";

  return (
    <div className="group relative h-full min-w-0">
      <button
        type="button"
        data-card=""
        className={`flex size-full flex-col overflow-hidden rounded-lg border bg-surface text-left transition ${FOCUS_RING} ${border} ${
          note ? "hover:shadow-card" : ""
        }`}
        title={tooltip}
        aria-label={note ? `${title} を開く` : `まだ無いノート ${title} を開く`}
        onClick={() => onOpen(item)}
      >
        <span className="relative block h-26 w-full shrink-0 overflow-hidden border-b border-line bg-sunken">
          {err ? (
            <span className="line-clamp-4 m-2.5 text-xs leading-relaxed text-danger">{err}</span>
          ) : note ? (
            <NotePreview note={note} />
          ) : (
            <span className="grid h-full place-items-center text-xs text-ink-faint">まだ無いノート</span>
          )}
        </span>
        <span
          className={`block min-h-12.25 w-full px-2.5 py-2 text-xs leading-snug font-semibold wrap-anywhere ${
            note ? "text-ink" : "text-ink-faint"
          }`}
        >
          {title}
        </span>
      </button>

      {/* ピン留めしているカードでは常に出し、それ以外はカードに乗ったときだけ出す。
          抜粋の文字を隠さないよう、カードの角に掛けて置く。 */}
      {onTogglePin && (
        <button
          type="button"
          aria-pressed={pinned}
          aria-label={pinLabel}
          title={pinLabel}
          className={`absolute -top-1.5 -right-1.5 grid size-5.5 place-items-center rounded-full text-white transition group-hover:opacity-100 focus-visible:opacity-100 ${
            pinned ? "bg-accent opacity-100" : "bg-black/45 opacity-0"
          }`}
          onClick={() => onTogglePin(item, !pinned)}
        >
          <MapPinIcon className="size-3" />
        </button>
      )}
    </div>
  );
}

export const Card = memo(CardView) as typeof CardView;
