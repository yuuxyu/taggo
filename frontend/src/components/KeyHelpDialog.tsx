/**
 * キー操作の一覧（Ctrl + ?）。載せる中身は shortcuts.ts に書く。
 *
 * Esc か、もう一度 Ctrl + ? で閉じ、開く前にフォーカスのあったところ（本文のカーソルなど）へ戻す。
 * 下のノートの画面も Esc で動くので、キャプチャで先に受けて届かないようにする。
 */

import { useEffect, useRef, useState } from "react";
import { XMarkIcon } from "@heroicons/react/20/solid";
import { SHORTCUT_GROUPS } from "../shortcuts";
import { Button, ICON_BUTTON } from "./Button";

export function KeyHelpDialog({ onClose }: { onClose: () => void }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [opener] = useState(() => document.activeElement);

  // 上下キーで一覧をスクロールできるよう、枠そのものにフォーカスを置く。
  useEffect(() => {
    boxRef.current?.focus();
    return () => {
      if (opener instanceof HTMLElement) opener.focus({ preventScroll: true });
    };
  }, [opener]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" && !(e.key === "?" && e.ctrlKey)) return;
      e.stopPropagation();
      e.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", onKeyDown, { capture: true });
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-[120] grid place-items-center p-8"
      role="dialog"
      aria-modal="true"
      aria-label="キー操作の一覧"
    >
      <div className="absolute inset-0 bg-black/40 backdrop-blur-[2px]" onClick={onClose} />

      <div
        ref={boxRef}
        tabIndex={-1}
        className="relative max-h-[88vh] w-260 max-w-full overflow-y-auto rounded-xl border border-line bg-surface p-5.5 shadow-pop outline-hidden"
      >
        <header className="mb-4 flex items-center justify-between">
          <h2 className="m-0 text-base font-semibold">キー操作の一覧</h2>
          <Button
            variant="ghost"
            className={`${ICON_BUTTON} text-ink-muted hover:text-ink`}
            title="閉じる（Esc）"
            aria-label="閉じる"
            onClick={onClose}
          >
            <XMarkIcon className="size-4" aria-hidden="true" />
          </Button>
        </header>

        <div className="gap-x-10 md:columns-2">
          {SHORTCUT_GROUPS.map((group) => (
            <section key={group.title} className="mb-5 break-inside-avoid">
              <h3 className="m-0 mb-1.5 text-xs font-semibold tracking-wide text-ink-muted">{group.title}</h3>
              <dl className="m-0 grid grid-cols-[8rem_1fr] items-baseline gap-x-4 gap-y-2 text-sm">
                {group.items.map((item) => (
                  <div key={item.label} className="col-span-2 grid grid-cols-subgrid items-baseline">
                    <dt className="flex items-baseline gap-2 whitespace-nowrap">
                      {item.keys.map((combo) => (
                        <Combo key={combo} combo={combo} />
                      ))}
                    </dt>
                    <dd className="m-0">{item.label}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}

/** 「Ctrl + N」のような 1 組のキーを、キーごとに枠で囲んで出す。 */
function Combo({ combo }: { combo: string }) {
  return (
    <span className="inline-flex gap-0.5">
      {combo.split(" + ").map((key) => (
        <kbd
          key={key}
          className="min-w-5 rounded-sm border border-line bg-sunken px-1 text-center font-sans text-xs leading-5"
        >
          {key}
        </kbd>
      ))}
    </span>
  );
}
