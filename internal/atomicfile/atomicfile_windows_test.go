package atomicfile

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// ほかのプロセス（同期サービスなど）が一瞬だけ使っているときは、待ってやり直して通ること。
func TestReplaceRetriesWhileInUse(t *testing.T) {
	path := writeTemp(t, "old")
	// os.Open は名前の変更を許さずに開くので、ほかのアプリが使用中の状態を再現できる。
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	time.AfterFunc(300*time.Millisecond, func() { f.Close() })

	if err := Replace(path, []byte("new")); err != nil {
		t.Fatalf("使用中が終わったあとも失敗した: %v", err)
	}
	if got := readString(t, path); got != "new" {
		t.Fatalf("中身が違う: %q", got)
	}
}

// 使われ続けているときは、待っても置き換えられなかったと分かるエラーを返し、元の中身を残すこと。
func TestReplaceGivesUpWhenStillInUse(t *testing.T) {
	path := writeTemp(t, "old")
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()

	err = Replace(path, []byte("new"))
	if !errors.Is(err, ErrInUse) {
		t.Fatalf("ErrInUse になるはずが: %v", err)
	}
	f.Close()
	if got := readString(t, path); got != "old" {
		t.Fatalf("元の中身が残っていない: %q", got)
	}
	// 一時ファイルを残さない。
	entries, _ := os.ReadDir(filepath.Dir(path))
	if len(entries) != 1 {
		t.Fatalf("一時ファイルが残った: %d 件", len(entries))
	}
}

// CreateNew は、大文字小文字だけが違う名前も、同じファイルとして断ること。
func TestCreateNewIgnoresCase(t *testing.T) {
	path := writeTemp(t, "old") // a.md
	err := CreateNew(filepath.Join(filepath.Dir(path), "A.md"), []byte("new"))
	if !errors.Is(err, fs.ErrExist) {
		t.Fatalf("既にあるファイルで fs.ErrExist にならない: %v", err)
	}
	if got := readString(t, path); got != "old" {
		t.Fatalf("既にあるファイルを上書きした: %q", got)
	}
}
