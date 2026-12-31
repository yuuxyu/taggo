package atomicfile

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"syscall"
	"testing"
)

func perm(t *testing.T, path string) fs.FileMode {
	t.Helper()
	info, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	return info.Mode().Perm()
}

// 置き換えても、元のファイルの権限を保つこと。umask で落ちる権限も戻すこと。
func TestReplaceKeepsPermission(t *testing.T) {
	for _, want := range []fs.FileMode{0o600, 0o644, 0o666} {
		path := writeTemp(t, "old")
		if err := os.Chmod(path, want); err != nil {
			t.Fatal(err)
		}
		if err := Replace(path, []byte("new")); err != nil {
			t.Fatal(err)
		}
		if got := perm(t, path); got != want {
			t.Errorf("権限が変わった: got %o, want %o", got, want)
		}
	}
}

// 新しいファイルは、ふつうに作ったファイルと同じ権限（umask に従う）になること。
func TestNewFilePermission(t *testing.T) {
	old := syscall.Umask(0o027)
	defer syscall.Umask(old)

	dir := t.TempDir()
	for name, create := range map[string]func(string, []byte) error{"new.md": CreateNew, "replace.md": Replace} {
		path := filepath.Join(dir, name)
		if err := create(path, []byte("x")); err != nil {
			t.Fatal(err)
		}
		if got := perm(t, path); got != 0o640 {
			t.Errorf("%s の権限が違う: got %o, want 640", name, got)
		}
	}
}

// シンボリックリンクを置き換えると、リンクは残り、行き先のファイルの中身が変わること。
func TestReplaceFollowsSymlink(t *testing.T) {
	target := writeTemp(t, "old")
	link := filepath.Join(t.TempDir(), "link.md")
	if err := os.Symlink(target, link); err != nil {
		t.Fatal(err)
	}
	if err := Replace(link, []byte("new")); err != nil {
		t.Fatal(err)
	}
	if info, err := os.Lstat(link); err != nil || info.Mode()&fs.ModeSymlink == 0 {
		t.Fatalf("リンクがふつうのファイルに変わった: %v, %v", info, err)
	}
	if got := readString(t, target); got != "new" {
		t.Fatalf("行き先の中身が変わらない: %q", got)
	}
}

// 書き込みを禁じたファイルは置き換えないこと。
func TestReplaceReadOnly(t *testing.T) {
	if os.Getuid() == 0 {
		t.Skip("root は書き込みを禁じたファイルにも書けるため確認を飛ばす")
	}
	path := writeTemp(t, "old")
	if err := os.Chmod(path, 0o444); err != nil {
		t.Fatal(err)
	}
	if err := Replace(path, []byte("new")); !errors.Is(err, fs.ErrPermission) {
		t.Fatalf("fs.ErrPermission になるはずが: %v", err)
	}
	if got := readString(t, path); got != "old" {
		t.Fatalf("元の中身が残っていない: %q", got)
	}
}

// 置き換えない名前の変更ができないファイルシステム向けの方法でも、既にあるファイルを上書きしないこと。
func TestReserveAndRename(t *testing.T) {
	from := writeTemp(t, "new")
	to := filepath.Join(filepath.Dir(from), "b.md")
	if err := os.WriteFile(to, []byte("old"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := reserveAndRename(from, to); !errors.Is(err, fs.ErrExist) {
		t.Fatalf("fs.ErrExist になるはずが: %v", err)
	}
	if got := readString(t, to); got != "old" {
		t.Fatalf("既にあるファイルを上書きした: %q", got)
	}

	if err := os.Remove(to); err != nil {
		t.Fatal(err)
	}
	if err := reserveAndRename(from, to); err != nil {
		t.Fatal(err)
	}
	if got := readString(t, to); got != "new" {
		t.Fatalf("中身が違う: %q", got)
	}
	if _, err := os.Lstat(from); !errors.Is(err, fs.ErrNotExist) {
		t.Fatalf("元の名前のファイルが残った: %v", err)
	}
}
