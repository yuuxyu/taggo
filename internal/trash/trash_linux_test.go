package trash

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
	"unicode/utf8"

	"golang.org/x/sys/unix"
)

// useTempTrash は、利用者のごみ箱を使わないよう、一時フォルダをごみ箱にする。
func useTempTrash(t *testing.T) string {
	t.Helper()
	data := t.TempDir()
	t.Setenv("XDG_DATA_HOME", data)
	return filepath.Join(data, "Trash")
}

func write(t *testing.T, path, content string) {
	t.Helper()
	if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}

func read(t *testing.T, path string) string {
	t.Helper()
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return string(raw)
}

// ファイルがごみ箱の files へ移り、info に元の場所（% で符号化）と日時が書かれること。
func TestMoveToHomeTrash(t *testing.T) {
	trash := useTempTrash(t)
	dir := t.TempDir()
	path := filepath.Join(dir, "メモ 100%.md")
	write(t, path, "# メモ\n")

	before := time.Now().Truncate(time.Second)
	if err := Move(path); err != nil {
		t.Fatalf("ごみ箱へ移せない: %v", err)
	}
	if _, err := os.Lstat(path); !os.IsNotExist(err) {
		t.Fatalf("ファイルが残っている: %v", err)
	}
	if got := read(t, filepath.Join(trash, "files", "メモ 100%.md")); got != "# メモ\n" {
		t.Fatalf("中身が違う: %q", got)
	}

	lines := strings.Split(read(t, filepath.Join(trash, "info", "メモ 100%.md.trashinfo")), "\n")
	if lines[0] != "[Trash Info]" {
		t.Fatalf("info の先頭が違う: %q", lines)
	}
	if want := "Path=" + dir + "/%E3%83%A1%E3%83%A2%20100%25.md"; lines[1] != want {
		t.Fatalf("元の場所が違う: got %q, want %q", lines[1], want)
	}
	at, err := time.ParseInLocation("DeletionDate=2006-01-02T15:04:05", lines[2], time.Local)
	if err != nil || at.Before(before) || at.After(time.Now()) {
		t.Fatalf("日時が違う: %q, %v", lines[2], err)
	}
	if info, err := os.Stat(trash); err != nil || info.Mode().Perm() != 0o700 {
		t.Fatalf("ごみ箱の権限が違う: %v, %v", info, err)
	}
}

// 同じ名前のものがごみ箱にあっても、上書きせずに別の名前で入れること。
func TestMoveSameName(t *testing.T) {
	trash := useTempTrash(t)
	path := filepath.Join(t.TempDir(), "a.md")
	for _, content := range []string{"1", "2", "3"} {
		write(t, path, content)
		if err := Move(path); err != nil {
			t.Fatal(err)
		}
	}
	for name, want := range map[string]string{"a.md": "1", "a.2.md": "2", "a.3.md": "3"} {
		if got := read(t, filepath.Join(trash, "files", name)); got != want {
			t.Errorf("%s の中身が違う: got %q, want %q", name, got, want)
		}
		if _, err := os.Stat(filepath.Join(trash, "info", name+infoExt)); err != nil {
			t.Errorf("%s の info が無い: %v", name, err)
		}
	}
}

// 名前の長いファイルも、info のファイル名が上限を超えずに移せること。
func TestMoveLongName(t *testing.T) {
	trash := useTempTrash(t)
	path := filepath.Join(t.TempDir(), strings.Repeat("長", 84)+".md") // 255 バイト
	write(t, path, "x")
	if err := Move(path); err != nil {
		t.Fatalf("名前の長いファイルを移せない: %v", err)
	}
	files, err := os.ReadDir(filepath.Join(trash, "files"))
	if err != nil || len(files) != 1 {
		t.Fatalf("ごみ箱の中身が違う: %v, %v", files, err)
	}
	if name := files[0].Name(); !utf8.ValidString(name) || !strings.HasSuffix(name, ".md") {
		t.Fatalf("名前が違う: %q", name)
	}
}

// シンボリックリンクは、行き先を残してリンクだけを移すこと。
func TestMoveSymlink(t *testing.T) {
	trash := useTempTrash(t)
	target := filepath.Join(t.TempDir(), "target.md")
	write(t, target, "x")
	link := filepath.Join(t.TempDir(), "link.md")
	if err := os.Symlink(target, link); err != nil {
		t.Fatal(err)
	}
	if err := Move(link); err != nil {
		t.Fatal(err)
	}
	if got := read(t, target); got != "x" {
		t.Fatalf("行き先が変わった: %q", got)
	}
	if got, err := os.Readlink(filepath.Join(trash, "files", "link.md")); err != nil || got != target {
		t.Fatalf("リンクが移っていない: %q, %v", got, err)
	}
}

// 移せなかったら、元のファイルを残し、info も残さないこと。
func TestMoveFailed(t *testing.T) {
	if os.Getuid() == 0 {
		t.Skip("root は書き込みを禁じたフォルダにも書けるため確認を飛ばす")
	}
	trash := useTempTrash(t)
	dir := t.TempDir()
	path := filepath.Join(dir, "a.md")
	write(t, path, "x")
	if err := os.Chmod(dir, 0o500); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { os.Chmod(dir, 0o700) })

	if err := Move(path); err == nil {
		t.Fatal("移せないのにエラーにならない")
	}
	if got := read(t, path); got != "x" {
		t.Fatalf("元のファイルが変わった: %q", got)
	}
	for _, sub := range []string{"files", "info"} {
		if left, err := os.ReadDir(filepath.Join(trash, sub)); err != nil || len(left) != 0 {
			t.Errorf("%s に残った: %v, %v", sub, left, err)
		}
	}
}

// 別のファイルシステムのファイルも、中身・権限・更新日時を保ったままごみ箱へ移すこと。
func TestMoveAcrossDevices(t *testing.T) {
	trash := useTempTrash(t)
	other, err := os.MkdirTemp("/dev/shm", "taggo-trash-test-")
	if err != nil {
		t.Skipf("別のファイルシステムを使えないため確認を飛ばす: %v", err)
	}
	t.Cleanup(func() { os.RemoveAll(other) })
	var a, b unix.Stat_t
	if unix.Stat(other, &a) != nil || unix.Stat(filepath.Dir(trash), &b) != nil || a.Dev == b.Dev {
		t.Skip("別のファイルシステムが無いため確認を飛ばす")
	}

	path := filepath.Join(other, "a.md")
	write(t, path, "中身")
	if err := os.Chmod(path, 0o600); err != nil {
		t.Fatal(err)
	}
	when := time.Date(2026, 1, 2, 3, 4, 5, 0, time.Local)
	if err := os.Chtimes(path, when, when); err != nil {
		t.Fatal(err)
	}
	if err := Move(path); err != nil {
		t.Fatalf("別のファイルシステムから移せない: %v", err)
	}
	if _, err := os.Lstat(path); !os.IsNotExist(err) {
		t.Fatalf("元のファイルが残っている: %v", err)
	}
	moved := filepath.Join(trash, "files", "a.md")
	if got := read(t, moved); got != "中身" {
		t.Fatalf("中身が違う: %q", got)
	}
	info, err := os.Stat(moved)
	if err != nil || info.Mode().Perm() != 0o600 || !info.ModTime().Equal(when) {
		t.Fatalf("権限か更新日時が違う: %v, %v", info, err)
	}
}
