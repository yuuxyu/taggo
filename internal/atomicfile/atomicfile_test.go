package atomicfile

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
	"unicode/utf8"
)

func writeTemp(t *testing.T, content string) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "a.md")
	if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
	return path
}

func readString(t *testing.T, path string) string {
	t.Helper()
	got, err := ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return string(got)
}

// このパッケージの Open で読んでいる最中でも、置き換えはすぐに通ること。
// ウォッチャーが保存直後のノートを読み直すのと、次の保存が重なっても失敗しないように。
func TestReplaceWhileOpenShared(t *testing.T) {
	path := writeTemp(t, "old")
	f, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()

	start := time.Now()
	if err := Replace(path, []byte("new")); err != nil {
		t.Fatalf("読んでいる最中の置き換えに失敗: %v", err)
	}
	if d := time.Since(start); d > time.Second {
		t.Fatalf("待たずに通るはずが %v かかった", d)
	}
	if got := readString(t, path); got != "new" {
		t.Fatalf("中身が違う: %q", got)
	}
}

// 無いファイルは、os.ReadFile と同じく fs.ErrNotExist で分かること。
func TestReadFileNotExist(t *testing.T) {
	_, err := ReadFile(filepath.Join(t.TempDir(), "無い.md"))
	if !errors.Is(err, fs.ErrNotExist) {
		t.Fatalf("fs.ErrNotExist になるはずが: %v", err)
	}
}

// CreateNew は無いファイルだけを作り、既にあるファイルは上書きしないこと。一時ファイルも残さないこと。
func TestCreateNew(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "a.md")

	if err := CreateNew(path, []byte("# 新しい\n")); err != nil {
		t.Fatalf("作れない: %v", err)
	}
	if got, err := os.ReadFile(path); err != nil || string(got) != "# 新しい\n" {
		t.Fatalf("中身が違う: %q, %v", got, err)
	}

	err := CreateNew(path, []byte("# 上書き\n"))
	if !errors.Is(err, fs.ErrExist) {
		t.Fatalf("既にあるファイルで fs.ErrExist にならない: %v", err)
	}
	if got, _ := os.ReadFile(path); string(got) != "# 新しい\n" {
		t.Fatalf("既にあるファイルを上書きした: %q", got)
	}

	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 1 {
		t.Fatalf("一時ファイルが残っている: %v", entries)
	}
}

// 名前の長いノートでも、一時ファイルの名前が長さの上限を超えずに保存できること。
// 一時ファイルの名前は、文字の途中で切らないこと。
func TestReplaceLongName(t *testing.T) {
	name := strings.Repeat("長", 84) + ".md" // UTF-8 で 255 バイト
	path := filepath.Join(t.TempDir(), name)
	if err := os.WriteFile(path, []byte("old"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := Replace(path, []byte("new")); err != nil {
		t.Fatalf("名前の長いファイルを置き換えられない: %v", err)
	}
	if got := readString(t, path); got != "new" {
		t.Fatalf("中身が違う: %q", got)
	}

	prefix := tempPrefix(path)
	if !utf8.ValidString(prefix) {
		t.Fatalf("文字の途中で切れている: %q", prefix)
	}
	if !IsTemp(prefix + "123") {
		t.Fatalf("一時ファイルと見分けられない: %q", prefix)
	}
}
