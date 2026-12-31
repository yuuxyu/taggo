//go:build !dev && !production

package main

import "context"

// forwardMouseButtons は、画面を出さないビルド（go vet・go test・バインディングの生成）では何もしない。
// GTK の開発用ファイルが無くても、画面以外のコードを確かめられるようにする。
func forwardMouseButtons(context.Context) {}
