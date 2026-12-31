/**
 * Linux で、マウスの戻る・進むのボタンを使えるようにする。
 *
 * WebKitGTK はこの 2 つのボタンを左ボタンとして渡してくるので、Go 側（mouse_linux.go）が
 * WebView に届く前に受け取り、イベントで知らせる。それを Windows の WebView と同じ
 * mousedown / mouseup に直すので、受ける側は OS の違いを気にしなくてよい。
 */

import { Events, on } from "./api/taggo";

/** Go 側からの知らせを、マウスのイベントとして流し始める。 */
export function forwardMouseButtons() {
  on<number>(Events.mouseButton, (button) => {
    for (const type of ["mousedown", "mouseup"]) {
      document.body.dispatchEvent(new MouseEvent(type, { button, bubbles: true, cancelable: true }));
    }
  });
}
