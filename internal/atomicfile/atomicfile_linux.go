package atomicfile

import (
	"errors"
	"io/fs"
	"math/rand/v2"
	"os"
	"path/filepath"
	"strconv"

	"golang.org/x/sys/unix"
)

// createTemp は path の置き換えに使う一時ファイルを、同じフォルダに作る。
//
// os.CreateTemp は所有者だけが読める権限（0600）で作るので、そのまま置き換えると、保存しただけで
// ほかの利用者や同期サービスがノートを読めなくなる。path が既にあればその権限を引き継ぎ、
// 無ければふつうに作ったファイルと同じ権限（0666 から umask を除いたもの）にする。
func createTemp(path string) (*os.File, error) {
	perm := fs.FileMode(0o666)
	info, statErr := os.Stat(path)
	if statErr == nil {
		perm = info.Mode().Perm()
	}
	prefix := filepath.Join(filepath.Dir(path), tempPrefix(path))
	for try := 0; ; try++ {
		name := prefix + strconv.FormatUint(uint64(rand.Uint32()), 10)
		f, err := os.OpenFile(name, os.O_RDWR|os.O_CREATE|os.O_EXCL, perm)
		if errors.Is(err, fs.ErrExist) && try < 1000 {
			continue
		}
		if err != nil {
			return nil, err
		}
		if statErr == nil {
			// 作るときに umask で落ちた権限を戻す。権限を持たないファイルシステム（FAT など）では
			// 失敗するが、書き込みはできるので続ける。
			_ = f.Chmod(perm)
		}
		return f, nil
	}
}

// replaceTarget は、path を置き換えるときに実際に書き換えるファイルを返す。
//
// path がシンボリックリンクなら、その行き先を返す。リンクそのものを置き換えると、リンクが
// ふつうのファイルに変わり、行き先のファイルには保存した内容が届かなくなる。
func replaceTarget(path string) string {
	info, err := os.Lstat(path)
	if err != nil || info.Mode()&fs.ModeSymlink == 0 {
		return path
	}
	target, err := filepath.EvalSymlinks(path)
	if err != nil {
		return path // 行き先が無い
	}
	return target
}

// moveNoReplace は from を to へ名前を変える。to が既にあれば置き換えずに失敗する
// （EEXIST。errors.Is で fs.ErrExist になる）。
func moveNoReplace(from, to string) error {
	err := unix.Renameat2(unix.AT_FDCWD, from, unix.AT_FDCWD, to, unix.RENAME_NOREPLACE)
	switch {
	case err == nil:
		return nil
	case errors.Is(err, unix.EINVAL), errors.Is(err, unix.ENOSYS), errors.Is(err, unix.ENOTSUP):
		// 置き換えない名前の変更ができないファイルシステム（NFS や一部の FUSE など）。
		return reserveAndRename(from, to)
	}
	return &os.LinkError{Op: "rename", Old: from, New: to, Err: err}
}

// reserveAndRename は、to を空のファイルとして作って場所を取ってから、from の名前を変えて重ねる。
// 空のファイルは O_EXCL で作るので、ほかが作ったファイルは上書きしない。
func reserveAndRename(from, to string) error {
	f, err := os.OpenFile(to, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		return err
	}
	f.Close()
	if err := os.Rename(from, to); err != nil {
		os.Remove(to)
		return err
	}
	return nil
}

// replaceFile は from を to へ名前を変え、to が既にあれば置き換える。
// Linux の rename は、to をほかが開いていても、途中の状態を見せずに置き換える。
//
// rename に要るのはフォルダの書き込み権限だけなので、書き込みを禁じたファイルでも置き換えられて
// しまう。利用者が書き換えられないようにしたノートを書き換えないよう、先に確かめる。
func replaceFile(from, to string) error {
	if err := unix.Access(to, unix.W_OK); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return &os.PathError{Op: "write", Path: to, Err: err}
	}
	return os.Rename(from, to)
}

// inUse は、ほかのプロセスがファイルを開いているために失敗したかを判定する。
// Linux では、開かれていても名前の変更は失敗しないので、いつも false を返す。
func inUse(error) bool { return false }

// Open は、読んでいる間もほかから名前の変更や置き換え（Replace）ができるようにファイルを開く。
// Linux ではふつうに開けばよい。
func Open(path string) (*os.File, error) { return os.Open(path) }
