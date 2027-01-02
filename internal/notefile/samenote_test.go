package notefile

import (
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

// 大文字小文字と .md / .markdown の違いを除いて同じ名前のものを集め、Markdown でないものと
// 書き込み途中の一時ファイルは除くこと。
func TestSameNoteFiles(t *testing.T) {
	root := t.TempDir()
	for _, name := range []string{"Foo.md", "foo.markdown", "foo.txt", "foobar.md", ".foo.md.taggo-1", "other.md"} {
		if err := os.WriteFile(filepath.Join(root, name), nil, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	got, err := SameNoteFiles(root, "FOO")
	if err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, d := range got {
		names = append(names, d.Name())
	}
	if want := []string{"Foo.md", "foo.markdown"}; !reflect.DeepEqual(names, want) {
		t.Fatalf("got %v, want %v", names, want)
	}
}
