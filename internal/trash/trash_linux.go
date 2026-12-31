package trash

import (
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"
	"unicode/utf8"

	"golang.org/x/sys/unix"
)

// infoExt は、ごみ箱へ移したファイルの元の場所と日時を書くファイルの拡張子。
const infoExt = ".trashinfo"

// maxName は、Linux のファイル名 1 つの長さの上限（バイト）。
const maxName = 255

// Move は path のファイルをごみ箱へ移す。シンボリックリンクは、リンクそのものを移す。
//
// ごみ箱の info に元の場所を書いて名前を取ってから、ファイルを files へ移す。
// 移せなければ info を消し、path は元のまま残す。
func Move(path string) error {
	abs, err := filepath.Abs(path)
	if err != nil {
		return err
	}
	if _, err := os.Lstat(abs); err != nil {
		return err
	}
	dir, err := homeTrash()
	if err != nil {
		return err
	}
	name, err := reserveName(dir, abs, time.Now())
	if err != nil {
		return fmt.Errorf("ごみ箱へ移す準備ができませんでした: %w", err)
	}
	if err := moveFile(abs, filepath.Join(dir, "files", name)); err != nil {
		os.Remove(filepath.Join(dir, "info", name+infoExt))
		return fmt.Errorf("ごみ箱へ移せませんでした: %w", err)
	}
	return nil
}

// homeTrash は、ホームのごみ箱（$XDG_DATA_HOME/Trash。既定は ~/.local/share/Trash）を返す。
// まだ無ければ、ほかの利用者が見られない権限で作る。
func homeTrash() (string, error) {
	data := os.Getenv("XDG_DATA_HOME")
	if !filepath.IsAbs(data) { // 相対パスは無効とみなす決まり
		home, err := os.UserHomeDir()
		if err != nil {
			return "", fmt.Errorf("ごみ箱の場所を決められませんでした: %w", err)
		}
		data = filepath.Join(home, ".local", "share")
	}
	dir := filepath.Join(data, "Trash")
	for _, sub := range []string{"files", "info"} {
		if err := os.MkdirAll(filepath.Join(dir, sub), 0o700); err != nil {
			return "", fmt.Errorf("ごみ箱を作れませんでした: %w", err)
		}
	}
	return dir, nil
}

// reserveName は、path をごみ箱へ入れるときの名前を決め、info に元の場所と日時を書く。
// 同じ名前のものが既にごみ箱にあれば、名前に番号を付ける。
//
// info のファイルは O_EXCL で作るので、ほかのアプリと同時に同じ名前を取ることは無い。
func reserveName(dir, path string, now time.Time) (string, error) {
	info := fmt.Sprintf("[Trash Info]\nPath=%s\nDeletionDate=%s\n",
		(&url.URL{Path: path}).EscapedPath(), now.Format("2006-01-02T15:04:05"))

	for i := 1; i <= 10000; i++ {
		name := trashName(filepath.Base(path), i)
		// info の無いファイルだけが残っていても、上書きしない。
		if _, err := os.Lstat(filepath.Join(dir, "files", name)); !errors.Is(err, fs.ErrNotExist) {
			if err != nil {
				return "", err
			}
			continue
		}
		infoPath := filepath.Join(dir, "info", name+infoExt)
		f, err := os.OpenFile(infoPath, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
		if errors.Is(err, fs.ErrExist) {
			continue
		}
		if err != nil {
			return "", err
		}
		_, err = f.WriteString(info)
		if cerr := f.Close(); err == nil {
			err = cerr
		}
		if err != nil {
			os.Remove(infoPath)
			return "", err
		}
		return name, nil
	}
	return "", errors.New("ごみ箱の中での名前を決められませんでした")
}

// trashName は、ごみ箱の中での名前を返す。2 つ目からは拡張子の前に番号を付ける（a.md → a.2.md）。
// info のファイル名が長さの上限を超えるなら、拡張子の前を縮める（元の名前は info に残る）。
func trashName(base string, i int) string {
	ext := filepath.Ext(base)
	stem := strings.TrimSuffix(base, ext)
	if i > 1 {
		ext = fmt.Sprintf(".%d%s", i, ext)
	}
	if room := max(maxName-len(infoExt)-len(ext), 0); len(stem) > room {
		for room > 0 && !utf8.RuneStart(stem[room]) {
			room-- // 文字の途中で切らない
		}
		stem = stem[:room]
	}
	return stem + ext
}

// moveFile は from を to へ移す。別のファイルシステムへは名前の変更で移せないので、
// 写し終えてから元のファイルを消す。
func moveFile(from, to string) error {
	err := os.Rename(from, to)
	if !errors.Is(err, unix.EXDEV) {
		return err
	}
	if err := copyFile(from, to); err != nil {
		os.Remove(to)
		return err
	}
	if err := os.Remove(from); err != nil {
		os.Remove(to)
		return err
	}
	return nil
}

// copyFile は from を to へ写す。権限と更新日時も引き継ぐ。to は無いこと。
func copyFile(from, to string) error {
	info, err := os.Lstat(from)
	if err != nil {
		return err
	}
	switch {
	case info.Mode()&fs.ModeSymlink != 0:
		target, err := os.Readlink(from)
		if err != nil {
			return err
		}
		return os.Symlink(target, to)
	case !info.Mode().IsRegular():
		return fmt.Errorf("ふつうのファイルではありません: %s", from)
	}

	src, err := os.Open(from)
	if err != nil {
		return err
	}
	defer src.Close()
	dst, err := os.OpenFile(to, os.O_WRONLY|os.O_CREATE|os.O_EXCL, info.Mode().Perm())
	if err != nil {
		return err
	}
	defer dst.Close()
	if _, err := io.Copy(dst, src); err != nil {
		return err
	}
	// 元のファイルを消す前に、写した中身をディスクへ書き終える。
	if err := dst.Sync(); err != nil {
		return err
	}
	if err := dst.Close(); err != nil {
		return err
	}
	return os.Chtimes(to, time.Time{}, info.ModTime())
}
