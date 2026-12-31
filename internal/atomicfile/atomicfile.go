// Package atomicfile は、ファイルを書きかけの状態で残さないように置き換える。
//
// 同じフォルダの一時ファイルへ書き切ってから、元のファイルへ名前を変えて重ねる。
// 途中で失敗しても、元のファイルは書き込む前のまま残る。
//
// 名前の変更のしかたは OS で違うので、atomicfile_windows.go と atomicfile_linux.go に分けてある。
//
// Windows の通常の名前の変更（MoveFileEx）は、置き換え先をほかが開いている間は
// 「アクセスが拒否されました」で失敗する。taggo 自身のウォッチャーが保存直後のノートを
// 読み直すのと、次の保存が重なるだけでも起きる。そこで置き換えには、開かれていても重ねられる
// POSIX 方式の名前の変更（Windows 10 以降の NTFS）を使い、置き換えるファイルを読むときは
// このパッケージの Open / ReadFile で「読んでいる間も名前の変更や置き換えを許す」ように開く。
// 同期サービス（Dropbox など）やウイルス対策ソフトが許さずに開いている場合は防げないので、
// そのときは少し待ってやり直す。
//
// Linux の名前の変更（rename）は、置き換え先をほかが開いていても失敗しない。代わりに、
// 新しいファイルに入れ替わることで失われるもの（ファイルの権限とシンボリックリンク）を保つ。
package atomicfile

import (
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"
	"unicode/utf8"
)

// tempMarker は一時ファイルの名前に入れる印。フォルダの監視は、この印の付いた
// ファイルを taggo 自身の書き込みとして無視する（IsTemp）。
const tempMarker = ".taggo-"

// maxTempBase は、一時ファイルの名前に入れる元の名前の長さの上限（バイト）。
// ファイル名の長さには上限がある（Linux では 255 バイトで、日本語なら 85 文字）ので、
// 長い名前のノートでも、印と乱数を足した名前が上限を超えないようにする。
const maxTempBase = 200

// renameRetryFor は、ほかのプロセスが使用中のときに、名前の変更をやり直し続ける時間の上限。
// 同期サービスやウイルス対策ソフトが読むのは一瞬なので、これだけ待てば通る。
const renameRetryFor = 2 * time.Second

// ErrInUse は、ほかのアプリが使用中のため、待っても置き換えられなかったことを表す。
var ErrInUse = errors.New("ほかのアプリ（同期サービスやウイルス対策ソフトなど）が使用中のため置き換えられませんでした")

// Replace は data で path を置き換える。一時ファイルの名前は ".<元の名前>.taggo-XXXX" にする。
func Replace(path string, data []byte) error {
	path = replaceTarget(path)
	return withTemp(path, data, func(tmpName string) error {
		return retryInUse(func() error { return replaceFile(tmpName, path) })
	})
}

// CreateNew は、path がまだ無いときだけ、data を書いたファイルとして作る。
//
// Replace と同じく一時ファイルへ書き切ってから、置き換えない名前の変更（moveNoReplace）で
// 置く。書きかけのファイルを、ほかのアプリ（taggo 自身のウォッチャーを含む）に読ませない。
// 確かめてから置くまでの間に同じ名前のファイルが現れても上書きせず、fs.ErrExist になるエラーを返す。
func CreateNew(path string, data []byte) error {
	return withTemp(path, data, func(tmpName string) error {
		return retryInUse(func() error { return moveNoReplace(tmpName, path) })
	})
}

// withTemp は path と同じフォルダの一時ファイルに data を書き切ってから、place で置く。
// 置けなかったときは一時ファイルを消す。
func withTemp(path string, data []byte, place func(tmpName string) error) error {
	tmp, err := createTemp(path)
	if err != nil {
		return err
	}
	tmpName := tmp.Name()
	defer func() {
		tmp.Close()
		os.Remove(tmpName) // 置けていれば何もしない
	}()

	if _, err := tmp.Write(data); err != nil {
		return err
	}
	if err := tmp.Sync(); err != nil {
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	return place(tmpName)
}

// tempPrefix は、path の置き換えに使う一時ファイルの名前の、乱数より前の部分を返す。
func tempPrefix(path string) string {
	base := strings.TrimPrefix(filepath.Base(path), ".")
	if len(base) > maxTempBase {
		end := maxTempBase
		for end > 0 && !utf8.RuneStart(base[end]) {
			end-- // 文字の途中で切らない
		}
		base = base[:end]
	}
	return "." + base + tempMarker
}

// Rename は from を to へ名前を変える。ほかのプロセスが使用中で失敗したときは、少し待ってやり直す。
// 置き換え先が既にあるときの扱いは os.Rename と同じ。
func Rename(from, to string) error {
	return retryInUse(func() error { return os.Rename(from, to) })
}

// retryInUse は rename を呼び、ほかのプロセスが使用中で失敗したときは、
// 間隔を少しずつ延ばしながら renameRetryFor のあいだやり直す。
func retryInUse(rename func() error) error {
	deadline := time.Now().Add(renameRetryFor)
	wait := 10 * time.Millisecond
	for {
		err := rename()
		if err == nil || !inUse(err) {
			return err
		}
		if time.Now().Add(wait).After(deadline) {
			return errors.Join(ErrInUse, err)
		}
		time.Sleep(wait)
		wait = min(wait*2, 200*time.Millisecond)
	}
}

// ReadFile は Open で開いてファイル全体を読む。
func ReadFile(path string) ([]byte, error) {
	f, err := Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	return io.ReadAll(f)
}

// IsTemp は、ファイル名 name が Replace の書き込みに使う一時ファイルかを判定する。
func IsTemp(name string) bool {
	return strings.HasPrefix(name, ".") && strings.Contains(name, tempMarker)
}
