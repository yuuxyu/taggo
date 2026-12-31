package main

import (
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/options/windows"
	"github.com/yuuxyu/taggo/internal/settings"
)

// setPlatformOptions は、Windows だけの起動オプションを足す。
func setPlatformOptions(opts *options.App, theme settings.Theme) {
	opts.Windows = &windows.Options{Theme: windowTheme(theme)}
}

// windowTheme は、設定のテーマに合わせたタイトルバーの配色を返す。
func windowTheme(theme settings.Theme) windows.Theme {
	switch theme {
	case settings.ThemeLight:
		return windows.Light
	case settings.ThemeDark:
		return windows.Dark
	}
	return windows.SystemDefault
}
