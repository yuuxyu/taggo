package app

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"

	"github.com/yuuxyu/taggo/internal/meta"
	"github.com/yuuxyu/taggo/internal/model"
	"github.com/yuuxyu/taggo/internal/notefile"
)

// LinkedNote は、fromPath のノートに書かれた Markdown のリンク link の行き先のノートを返す。
// link は本文に書かれたパスを、フラグメントを除いてデコードしたもの。
//
// 行き先を読み込んでいればそのエントリを、まだ無ければファイルを作らずに
// 「まだ無いノート」（Missing）を返す。行き先は開いているフォルダの直下の
// .md / .markdown に限る。
func (a *App) LinkedNote(fromPath, link string) (*model.Entry, error) {
	from, ok := a.store.Get(fromPath)
	if !ok {
		return nil, fmt.Errorf("リンク元のノートが見つかりません: %s", fromPath)
	}
	path := a.store.LinkPath(link, from.Path)
	if err := a.checkNotePath(path); err != nil {
		return nil, fmt.Errorf("%w: %s", err, link)
	}
	return a.noteAt(path), nil
}

// TagNote は、タグ tag を表すノート（ファイル名がそのタグのノート）を返す。
// 読み込んでいればそのエントリを、まだ無ければファイルを作らずに
// 「まだ無いノート」（Missing）を返す。ファイル名にできないタグはノートにできない。
func (a *App) TagNote(tag string) (*model.Entry, error) {
	root := a.store.Root()
	if root == "" {
		return nil, errors.New("フォルダが開かれていません")
	}
	if path := a.store.TagNotePath(tag); path != "" {
		if e, ok := a.store.Get(path); ok {
			return e, nil
		}
	}
	name, ok := model.TagFileName(tag)
	if !ok {
		return nil, fmt.Errorf("「%s」はファイル名に使えない文字を含むため、ノートにできません", tag)
	}
	return a.noteAt(filepath.Join(root, name)), nil
}

// noteAt は path のノートを返す。読み込んでいればそのエントリを、無ければ「まだ無いノート」を返す。
// パスの大文字小文字と、.md と .markdown の違いは区別しない。
func (a *App) noteAt(path string) *model.Entry {
	if found := a.store.FindNote(path); found != "" {
		if e, ok := a.store.Get(found); ok {
			return e
		}
	}
	return model.NewMissing(path)
}

// checkNotePath は、path を開いているフォルダのノートのパスとして扱ってよいかを確かめる。
// フロントエンドから任意の場所のファイルを作らせないよう、フォルダの直下の .md / .markdown に
// 限る（notefile.CheckNotePath）。
func (a *App) checkNotePath(path string) error {
	return notefile.CheckNotePath(a.store.Root(), path)
}

// CreatedNote は CreateNote の結果。
type CreatedNote struct {
	// Entry は作ったノート（既にあったなら、そのノート）のエントリ。
	Entry *model.Entry `json:"entry"`
	// Created は新しく作ったかどうか。既にあったファイルなら false。
	Created bool `json:"created"`
}

// CreateNote は、まだ無いノート path の Markdown ファイルを、ファイル名を見出しにして作る。
// path は LinkedNote や TagNote が返した「まだ無いノート」のパス。
//
// 作ったノートは、画面がすぐに編集画面で開けるよう、ウォッチャーを待たずに一覧へ載せる。
// 同じ名前のファイルが既にあれば上書きせず、そのファイルを返す（読み込みの上限で
// 一覧に載っていなかったファイルなら、ここで一覧に載せる）。
func (a *App) CreateNote(path string) (*CreatedNote, error) {
	path, created, err := a.prepareNote(path)
	if err != nil {
		return nil, err
	}
	if e, ok := a.store.Get(path); ok {
		return &CreatedNote{Entry: e, Created: created}, nil
	}
	info, err := os.Stat(path)
	if err != nil {
		return nil, fmt.Errorf("作ったノートを読めませんでした: %w", err)
	}
	entry, err := meta.Read(path, info)
	if err != nil {
		return nil, err
	}
	entry.RelPath = filepath.Base(path)
	if err := a.store.Put(entry); err != nil {
		return nil, err
	}
	a.emit(EventEntryChanged, map[string]any{"path": path, "entry": entry})
	return &CreatedNote{Entry: entry, Created: created}, nil
}

// prepareNote は、まだ無いノート path の Markdown ファイルを、編集できる状態にする。
// 無ければ見出しだけのファイルとして作り、created を true にする。
//
// 既にあるファイルは上書きせず、そのまま返す。
func (a *App) prepareNote(path string) (string, bool, error) {
	if err := a.checkNotePath(path); err != nil {
		return "", false, err
	}
	// 読み込みの上限で一覧に載っていないだけで、ファイル自体はあることもある。
	info, err := os.Stat(path)
	switch {
	case err == nil && info.IsDir():
		return "", false, fmt.Errorf("同じ名前のフォルダがあるため作れません: %s", filepath.Base(path))
	case err == nil:
		return path, false, nil
	case !errors.Is(err, fs.ErrNotExist):
		return "", false, err
	}
	// 大文字小文字か拡張子だけが違うファイルがあれば、それが同じノートなので新しく作らない。
	title := strings.TrimSuffix(filepath.Base(path), filepath.Ext(path))
	same, err := notefile.SameNoteFiles(filepath.Dir(path), title)
	if err != nil {
		return "", false, err
	}
	for _, d := range same {
		if !d.IsDir() {
			return filepath.Join(filepath.Dir(path), d.Name()), false, nil
		}
	}

	// O_EXCL で、確かめてから作るまでの間に現れたファイルを上書きしない。
	f, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o644)
	if errors.Is(err, fs.ErrExist) {
		return path, false, nil
	}
	if err != nil {
		return "", false, fmt.Errorf("ノートを作れませんでした: %w", err)
	}
	// 一覧でリンクと同じ名前に見えるよう、ファイル名を見出しにしておく。
	// 見出しの後ろに空行を入れておき、編集画面ではその下から本文を書き始められるようにする。
	if _, err := fmt.Fprintf(f, "# %s\n\n", title); err != nil {
		f.Close()
		return "", false, fmt.Errorf("ノートを書き込めませんでした: %w", err)
	}
	if err := f.Close(); err != nil {
		return "", false, fmt.Errorf("ノートを書き込めませんでした: %w", err)
	}
	return path, true, nil
}
