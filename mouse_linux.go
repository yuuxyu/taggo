//go:build dev || production

package main

/*
#cgo pkg-config: gtk+-3.0
#include <gtk/gtk.h>

extern void taggoMouseButton(int button);

// 戻る・進むのボタン。X11 でも Wayland でも GDK は 8 と 9 で知らせる。
#define TAGGO_BUTTON_BACK 8
#define TAGGO_BUTTON_FORWARD 9

static void taggo_event(GdkEvent *event, gpointer data) {
	switch (event->type) {
	case GDK_BUTTON_PRESS:
	case GDK_2BUTTON_PRESS:
	case GDK_3BUTTON_PRESS:
	case GDK_BUTTON_RELEASE: {
		guint button = event->button.button;
		// フォルダの選択画面やメニューを開いている間（grab がある間）は、GTK に任せる。
		if ((button == TAGGO_BUTTON_BACK || button == TAGGO_BUTTON_FORWARD) && gtk_grab_get_current() == NULL) {
			if (event->type == GDK_BUTTON_RELEASE) {
				taggoMouseButton((int)button);
			}
			return;
		}
		break;
	}
	default:
		break;
	}
	gtk_main_do_event(event);
}

static gboolean taggo_install_event_handler(gpointer data) {
	gdk_event_handler_set(taggo_event, NULL, NULL);
	return G_SOURCE_REMOVE;
}

// GTK は画面のスレッドからしか触れないので、付け替えはメインループに頼む。
static void taggo_forward_mouse_buttons(void) {
	g_idle_add(taggo_install_event_handler, NULL);
}
*/
import "C"

import (
	"context"

	"github.com/wailsapp/wails/v2/pkg/runtime"
	"github.com/yuuxyu/taggo/internal/app"
)

// mouseContext は、マウスのボタンを画面へ知らせるときに使う Wails のコンテキスト。
// GTK のイベントを受け取り始める前に 1 度だけ入れる。
var mouseContext context.Context

// forwardMouseButtons は、マウスの戻る・進むのボタンを画面へ知らせ始める。
//
// WebKitGTK は、この 2 つのボタンをどちらも左ボタンとしてページへ渡す。そのままでは戻れず、
// リンクの上で押すとリンクをたどってしまう。そこで WebView に届く前に受け取り、
// ブラウザと同じボタンの番号を画面へ送る（画面は frontend/src/mouseButtons.ts で受ける）。
func forwardMouseButtons(ctx context.Context) {
	mouseContext = ctx
	C.taggo_forward_mouse_buttons()
}

//export taggoMouseButton
func taggoMouseButton(button C.int) {
	dom := 3 // 戻る
	if button == C.TAGGO_BUTTON_FORWARD {
		dom = 4 // 進む
	}
	// GTK のイベントの途中なので、画面への送信を待たない。
	go runtime.EventsEmit(mouseContext, app.EventMouseButton, dom)
}
