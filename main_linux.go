package main

import (
	"context"
	_ "embed"

	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/options/linux"
	"github.com/yuuxyu/taggo/internal/settings"
)

// appIcon はウィンドウのアイコン。Windows では exe に埋め込んだものが使われるが、
// Linux の実行ファイルはアイコンを持てないので、起動時に渡す。
//
//go:embed build/appicon.png
var appIcon []byte

// setPlatformOptions は、Linux だけの起動オプションを足す。
//
// タイトルバーの配色はデスクトップ環境が決めるので、設定のテーマは使わない。
func setPlatformOptions(opts *options.App, _ settings.Theme) {
	opts.Linux = &linux.Options{
		Icon: appIcon,
		// デスクトップ環境が、ウィンドウを build/linux/taggo.desktop と結び付けるための名前。
		ProgramName: "taggo",
		// Linux のオプションを渡さないときの Wails の既定に合わせる。GPU での描画は、
		// ドライバーとの組み合わせによって画面が真っ白になることがあるため。
		WebviewGpuPolicy: linux.WebviewGpuPolicyNever,
	}
	startup := opts.OnStartup
	opts.OnStartup = func(ctx context.Context) {
		startup(ctx)
		forwardMouseButtons(ctx)
	}
}
