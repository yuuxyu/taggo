/**
 * 「キー操作の一覧」（Ctrl + ?）に出す表。
 *
 * キーの割り当てそのものは、それぞれの画面が持つ（editor/emacsKeys.ts や App.tsx など）。
 * キーを足したり変えたりしたら、ここも直す。
 */

export interface Shortcut {
  /** 押すキー。同じ行で対になる操作や、同じ働きのキーは並べて書く。「 + 」で区切ったものを 1 つずつ枠で囲んで出す。 */
  keys: string[];
  /** 何が起きるか。 */
  label: string;
}

export interface ShortcutGroup {
  title: string;
  items: Shortcut[];
}

export const SHORTCUT_GROUPS: ShortcutGroup[] = [
  {
    title: "どこでも",
    items: [
      { keys: ["Ctrl + /"], label: "ノートの中を探す。一覧では検索バーへ移る" },
      { keys: ["Ctrl + L"], label: "一覧の検索バーへ移る" },
      { keys: ["Ctrl + J", "Ctrl + K"], label: "下・上へスクロールする" },
      { keys: ["Ctrl + [", "Ctrl + ]"], label: "前の画面へ戻る・次の画面へ進む" },
      { keys: ["Alt + ←", "Alt + →"], label: "同じく、戻る・進む" },
      { keys: ["Ctrl + ?"], label: "この一覧を開く・閉じる" },
    ],
  },
  {
    title: "一覧",
    items: [
      { keys: ["Ctrl + N", "Ctrl + P"], label: "次・前のカードへ移る" },
      { keys: ["Enter"], label: "選んでいるカードを開く" },
      { keys: ["Esc"], label: "検索バーの検索語を消す" },
    ],
  },
  {
    title: "本文",
    items: [
      { keys: ["Enter"], label: "本文にカーソルが無いとき、先頭から書き始める" },
      { keys: ["Ctrl + A", "Ctrl + E"], label: "行頭・行末へ移る" },
      { keys: ["Ctrl + P", "Ctrl + N"], label: "上・下の行へ移る" },
      { keys: ["Ctrl + B", "Ctrl + F"], label: "左・右へ 1 文字移る" },
      { keys: ["Ctrl + H"], label: "前の 1 文字を消す" },
      { keys: ["Ctrl + M"], label: "改行する" },
      { keys: ["Ctrl + Z", "Ctrl + Y"], label: "元に戻す・やり直す" },
      { keys: ["Alt + ↑", "Alt + ↓"], label: "カーソルのある行を上・下へ動かす" },
      { keys: ["Ctrl + I"], label: "選んだ文字を斜体にする" },
      { keys: ["Ctrl + O"], label: "カーソルのあるタグやリンクの行き先を開く" },
      { keys: ["Enter", "Shift + Enter"], label: "探しているとき、次・前の一致へ移る" },
      { keys: ["Esc"], label: "一覧へ戻る。探しているときは、探す欄を閉じる" },
    ],
  },
  {
    title: "関連ノート",
    items: [
      { keys: ["Ctrl + N"], label: "本文の末尾で押すと、関連ノートへ移る" },
      { keys: ["Ctrl + N", "Ctrl + P"], label: "次・前のカードへ移る（先頭の前は本文の末尾）" },
      { keys: ["Enter"], label: "選んでいるカードを開く" },
    ],
  },
];
