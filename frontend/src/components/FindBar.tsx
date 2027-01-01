/**
 * ノートの本文の中を探す入力欄（Ctrl + /）。本文の欄の上端に置き、本文には重ねない。
 *
 * 打つたびに、見ていた所から先で最初に一致した場所へ移る。Enter で次、Shift + Enter で前へ移り、
 * 端まで来たら反対の端へ回る。Esc は、ノートの画面（DetailPanel）が受けてこの欄だけを閉じる。
 * 探すこと自体はエディタ（editor/find.ts）が受け持ち、ここは語を渡して件数を見せるだけにする。
 */

import { useEffect, useRef, type RefObject } from "react";
import { ChevronDownIcon, ChevronUpIcon, MagnifyingGlassIcon, XMarkIcon } from "@heroicons/react/20/solid";
import type { FindStatus } from "../editor/find";
import { Button, ICON_BUTTON } from "./Button";

interface Props {
  /** 増えるたびに、入力欄へフォーカスを移して語をすべて選ぶ。本文で文字を選んでいれば、それを探す。 */
  signal: number;
  status: FindStatus;
  /** 本文の中を探し始める。本文で選んでいた文字を返す。 */
  onStart: () => string;
  onFind: (query: string) => void;
  onStep: (delta: 1 | -1) => void;
  onClose: () => void;
}

export function FindBar({ signal, status, onStart, onFind, onStep, onClose }: Props) {
  // 変換中の文字で探さないよう、React の状態には持たずに、確定したところで渡す。
  const inputRef = useRef<HTMLInputElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const callbacks = useRef({ onStart, onFind });
  callbacks.current = { onStart, onFind };

  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    // この欄の中で押し直したときは、見つけた場所から動かさない。
    if (!barRef.current?.contains(document.activeElement)) {
      const picked = callbacks.current.onStart();
      if (picked !== "") input.value = picked;
      callbacks.current.onFind(input.value);
      input.focus();
    }
    input.select();
  }, [signal]);

  const hasQuery = (inputRef.current?.value ?? "") !== "";

  return (
    <div
      ref={barRef}
      className="shrink-0 border-b border-line bg-surface px-5"
      role="search"
      aria-label="このノートの中を探す"
    >
      <div className="mx-auto flex h-10 max-w-171 items-center gap-2">
        <MagnifyingGlassIcon className="size-4 shrink-0 text-ink-faint" aria-hidden="true" />
        <input
          ref={inputRef}
          type="text"
          className="min-w-0 flex-1 bg-transparent text-sm outline-hidden placeholder:text-ink-faint"
          placeholder="このノートの中を探す"
          aria-label="このノートの中を探す"
          spellCheck={false}
          autoComplete="off"
          onInput={(e) => {
            if (!(e.nativeEvent as InputEvent).isComposing) onFind(e.currentTarget.value);
          }}
          onCompositionEnd={(e) => onFind(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.ctrlKey || e.altKey || e.metaKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            onStep(e.shiftKey ? -1 : 1);
          }}
        />
        {hasQuery && (
          <span
            className={`shrink-0 text-xs tabular-nums ${status.total === 0 ? "text-danger" : "text-ink-muted"}`}
            role="status"
          >
            {status.total === 0
              ? "見つかりません"
              : `${status.current.toLocaleString()} / ${status.total.toLocaleString()} 件`}
          </span>
        )}
        <div
          className="-mr-1.5 flex shrink-0 items-center text-ink-muted"
          // ボタンを押しても、続けて語を打ち直せるよう、フォーカスは入力欄に残す。
          onMouseDown={(e) => e.preventDefault()}
        >
          <Button
            variant="ghost"
            className={`${ICON_BUTTON} hover:enabled:text-ink`}
            title="前へ（Shift + Enter）"
            aria-label="前の一致へ"
            disabled={status.total === 0}
            onClick={() => onStep(-1)}
          >
            <ChevronUpIcon className="size-4" aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            className={`${ICON_BUTTON} hover:enabled:text-ink`}
            title="次へ（Enter）"
            aria-label="次の一致へ"
            disabled={status.total === 0}
            onClick={() => onStep(1)}
          >
            <ChevronDownIcon className="size-4" aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            className={`${ICON_BUTTON} hover:text-ink`}
            title="閉じる（Esc）"
            aria-label="本文の検索を閉じる"
            onClick={onClose}
          >
            <XMarkIcon className="size-4" aria-hidden="true" />
          </Button>
        </div>
      </div>
    </div>
  );
}
