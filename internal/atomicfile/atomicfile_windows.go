package atomicfile

import (
	"encoding/binary"
	"errors"
	"os"
	"path/filepath"
	"unsafe"

	"golang.org/x/sys/windows"
)

// createTemp は path の置き換えに使う一時ファイルを、同じフォルダに作る。
func createTemp(path string) (*os.File, error) {
	return os.CreateTemp(filepath.Dir(path), tempPrefix(path)+"*")
}

// replaceTarget は、path を置き換えるときに実際に書き換えるファイルを返す。Windows では path そのもの。
func replaceTarget(path string) string { return path }

// moveNoReplace は from を to へ名前を変える。to が既にあれば置き換えずに失敗する
// （ERROR_ALREADY_EXISTS。errors.Is で fs.ErrExist になる）。
func moveNoReplace(from, to string) error {
	src, err := windows.UTF16PtrFromString(from)
	if err != nil {
		return err
	}
	dst, err := windows.UTF16PtrFromString(to)
	if err != nil {
		return err
	}
	if err := windows.MoveFileEx(src, dst, 0); err != nil {
		return &os.LinkError{Op: "rename", Old: from, New: to, Err: err}
	}
	return nil
}

// FILE_RENAME_INFO の Flags に入れる値。
const (
	fileRenameReplaceIfExists = 0x1
	fileRenamePosixSemantics  = 0x2
)

// replaceFile は from を to へ名前を変え、to が既にあれば置き換える。
//
// まず POSIX 方式で置き換える。この方式は、to をほかが開いていても（名前の変更を許して
// 開いていれば）重ねられる。置き換えられた古いファイルは、開いている側が閉じるまで中身が残る。
// POSIX 方式で置き換えられなかったとき（FAT などのファイルシステム・古い Windows・同期サービスの
// フィルタが断ったときなど）は、その場で従来の os.Rename でも試す。どちらも使用中で失敗したら、
// 呼び出し側（retryInUse）が少し待ってやり直す。
func replaceFile(from, to string) error {
	if err := posixReplace(from, to); err == nil {
		return nil
	}
	return os.Rename(from, to)
}

// posixReplace は SetFileInformationByHandle（FileRenameInfoEx）で、POSIX 方式の名前の変更をする。
func posixReplace(from, to string) error {
	src, err := windows.UTF16PtrFromString(from)
	if err != nil {
		return err
	}
	dst, err := windows.UTF16FromString(to)
	if err != nil {
		return err
	}
	h, err := windows.CreateFile(src, windows.DELETE|windows.SYNCHRONIZE,
		windows.FILE_SHARE_READ|windows.FILE_SHARE_WRITE|windows.FILE_SHARE_DELETE,
		nil, windows.OPEN_EXISTING, windows.FILE_ATTRIBUTE_NORMAL, 0)
	if err != nil {
		return &os.LinkError{Op: "rename", Old: from, New: to, Err: err}
	}
	defer windows.CloseHandle(h)

	// FILE_RENAME_INFO（64 ビット）: Flags(4) 詰め物(4) RootDirectory(8) FileNameLength(4) FileName(…)
	nameLen := (len(dst) - 1) * 2             // 末尾の 0 を除いたバイト数
	buf := make([]uint64, (20+nameLen+2+7)/8) // 構造体の境界をそろえるため 8 バイト単位で確保する
	b := unsafe.Slice((*byte)(unsafe.Pointer(&buf[0])), len(buf)*8)
	binary.LittleEndian.PutUint32(b[0:], fileRenameReplaceIfExists|fileRenamePosixSemantics)
	binary.LittleEndian.PutUint32(b[16:], uint32(nameLen))
	for i, c := range dst {
		binary.LittleEndian.PutUint16(b[20+i*2:], c)
	}
	if err := windows.SetFileInformationByHandle(h, windows.FileRenameInfoEx, &b[0], uint32(len(b))); err != nil {
		return &os.LinkError{Op: "rename", Old: from, New: to, Err: err}
	}
	return nil
}

// inUse は、ほかのプロセスがファイルを開いているために失敗したかを判定する。
// 名前の変更を許さずに開かれていると、Windows は「アクセスが拒否されました」を返す。
func inUse(err error) bool {
	return errors.Is(err, windows.ERROR_ACCESS_DENIED) ||
		errors.Is(err, windows.ERROR_SHARING_VIOLATION) ||
		errors.Is(err, windows.ERROR_LOCK_VIOLATION)
}

// Open は、読んでいる間もほかから名前の変更や置き換え（Replace）ができるようにファイルを開く。
// os.Open は名前の変更を許さずに開くので、読んでいる最中の Replace や名前の変更が失敗してしまう。
func Open(path string) (*os.File, error) {
	p, err := windows.UTF16PtrFromString(path)
	if err != nil {
		return nil, &os.PathError{Op: "open", Path: path, Err: err}
	}
	h, err := windows.CreateFile(p, windows.GENERIC_READ,
		windows.FILE_SHARE_READ|windows.FILE_SHARE_WRITE|windows.FILE_SHARE_DELETE,
		nil, windows.OPEN_EXISTING, windows.FILE_ATTRIBUTE_NORMAL, 0)
	if err != nil {
		return nil, &os.PathError{Op: "open", Path: path, Err: err}
	}
	return os.NewFile(uintptr(h), path), nil
}
