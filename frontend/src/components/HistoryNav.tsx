/**
 * 一覧の検索バーの左と、ノートの画面のヘッダー左端に置く「戻る／進む」と履歴の一覧、
 * すべてのノートの一覧へ移るボタン。
 * 履歴にはノートと一覧（検索結果）の両方が並ぶ。
 *
 * ブラウザと同じ並びと操作にそろえ、覚えることを増やさない。
 *  - ← / →            … 1 つ戻る・進む（ホバーで行き先の名前が出る）
 *  - 時計のボタン      … これまでに見た画面の一覧を開き、好きな位置へ飛ぶ
 *  - 家のボタン        … 検索語を空にした、すべてのノートの一覧の先頭へ移る
 *  - Alt + ← / →、Ctrl + [ / ] … キーボードでの戻る・進む（App 側で受ける）
 *  - マウスの戻る／進むボタン … 同上
 *
 * 履歴の一覧は新しいものを上に並べ、いま見ているものに印を付ける。
 * 履歴の一覧から飛んでも履歴は切り詰めないので、「進む」で元の位置へ戻れる。
 */

import { useEffect, useRef, useState } from "react";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CheckIcon,
  ClockIcon,
  DocumentTextIcon,
  HomeIcon,
  MagnifyingGlassIcon,
} from "@heroicons/react/20/solid";
import type { HistoryItem } from "../hooks/useNavHistory";
import { Button, ICON_BUTTON } from "./Button";

interface Props {
  items: HistoryItem[];
  index: number;
  onGo: (index: number) => void;
  /** すべてのノートの一覧へ移る。 */
  onHome: () => void;
}

export function HistoryNav({ items, index, onGo, onHome }: Props) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  const prev = index > 0 ? items[index - 1] : null;
  const next = index >= 0 && index < items.length - 1 ? items[index + 1] : null;

  // 履歴の一覧の外をクリックするか Esc で閉じる。Esc はノートの画面自体を閉じる操作でもあるので、
  // 一覧が開いている間はキャプチャで先に受け、ノートの画面まで届かないようにする。
  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      setMenuOpen(false);
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, { capture: true });
    };
  }, [menuOpen]);

  // 別のノートへ移ったら一覧は閉じる。
  useEffect(() => setMenuOpen(false), [index, items]);

  return (
    <div className="-ml-2 flex shrink-0 items-center" ref={menuRef}>
      <Button
        variant="ghost"
        className={ICON_BUTTON}
        disabled={!prev}
        onClick={() => onGo(index - 1)}
        title={prev ? `戻る: ${prev.title}（Alt+← / Ctrl+[）` : "戻る（Alt+← / Ctrl+[）"}
        aria-label="戻る"
      >
        <ArrowLeftIcon className="size-4" aria-hidden="true" />
      </Button>
      <Button
        variant="ghost"
        className={ICON_BUTTON}
        disabled={!next}
        onClick={() => onGo(index + 1)}
        title={next ? `進む: ${next.title}（Alt+→ / Ctrl+]）` : "進む（Alt+→ / Ctrl+]）"}
        aria-label="進む"
      >
        <ArrowRightIcon className="size-4" aria-hidden="true" />
      </Button>
      <div className="relative">
        <Button
          variant="ghost"
          className={ICON_BUTTON}
          disabled={items.length < 2}
          onClick={() => setMenuOpen((open) => !open)}
          title="これまでに見た画面"
          aria-label="履歴"
          aria-haspopup="menu"
          aria-expanded={menuOpen}
        >
          <ClockIcon className="size-4" aria-hidden="true" />
        </Button>
        {menuOpen && (
          <ul
            role="menu"
            className="absolute top-full left-0 z-20 m-0 mt-1 flex max-h-[60vh] w-80 list-none flex-col overflow-auto rounded-lg border border-line bg-surface p-1 text-ink shadow-card"
          >
            {items
              .map((item, i) => ({ item, i }))
              .reverse()
              .map(({ item, i }) => {
                const current = i === index;
                return (
                  <li key={i} role="none">
                    <button
                      type="button"
                      role="menuitem"
                      aria-current={current ? "page" : undefined}
                      className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-sunken ${
                        current ? "font-semibold" : ""
                      }`}
                      title={item.kind === "note" ? item.path : item.title}
                      onClick={() => {
                        setMenuOpen(false);
                        onGo(i);
                      }}
                    >
                      <span className="flex size-4 shrink-0 items-center justify-center">
                        {current && <CheckIcon className="size-4" aria-hidden="true" />}
                      </span>
                      {item.kind === "note" ? (
                        <DocumentTextIcon className="size-4 shrink-0 text-ink-faint" aria-hidden="true" />
                      ) : (
                        <MagnifyingGlassIcon className="size-4 shrink-0 text-ink-faint" aria-hidden="true" />
                      )}
                      <span className="truncate">{item.title}</span>
                    </button>
                  </li>
                );
              })}
          </ul>
        )}
      </div>
      <Button
        variant="ghost"
        className={ICON_BUTTON}
        onClick={onHome}
        title="すべてのノートの一覧へ"
        aria-label="すべてのノート"
      >
        <HomeIcon className="size-4" aria-hidden="true" />
      </Button>
    </div>
  );
}
