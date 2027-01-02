package app

import (
	"os"
	"path/filepath"
	"testing"
)

// Linux では、大文字小文字だけが違う名前のファイルが別々に並びうる。どちらも同じタグを表すノートだが、
// ファイルとしては別なので、片方への操作でもう片方の中身を失わないことを確かめる。

func readNote(t *testing.T, root, name string) string {
	t.Helper()
	raw, err := os.ReadFile(filepath.Join(root, name))
	if err != nil {
		t.Fatalf("%s を読めない: %v", name, err)
	}
	return string(raw)
}

// 大文字小文字だけを変えるときも、変更後の名前のファイルが別にあれば断り、上書きしないこと。
func TestRenameNoteKeepsOtherCase(t *testing.T) {
	a, root := newTestApp(t, map[string]string{
		"foo.md": "# foo\n\n小文字\n",
		"Foo.md": "# Foo\n\n大文字\n",
	})
	if _, err := a.RenameNote(filepath.Join(root, "foo.md"), "Foo"); err == nil {
		t.Error("別のファイルがある名前に変えられた")
	}
	if got := readNote(t, root, "Foo.md"); got != "# Foo\n\n大文字\n" {
		t.Errorf("別のノートを上書きした: %q", got)
	}
	if got := readNote(t, root, "foo.md"); got != "# foo\n\n小文字\n" {
		t.Errorf("元のノートが変わった: %q", got)
	}
}

// 名前を変えるノートと大文字小文字だけが違うノートの参照は、そのノート自身に書き戻すこと。
func TestRenameNoteRewritesOtherCaseInPlace(t *testing.T) {
	a, root := newTestApp(t, map[string]string{
		"foo.md": "# foo\n\n小文字\n",
		"Foo.md": "# 大文字\n\n[[foo]] を参照\n",
	})
	if _, err := a.RenameNote(filepath.Join(root, "foo.md"), "bar"); err != nil {
		t.Fatalf("名前の変更に失敗: %v", err)
	}
	if got := readNote(t, root, "bar.md"); got != "# bar\n\n小文字\n" {
		t.Errorf("名前を変えたノートの中身が違う: %q", got)
	}
	if got := readNote(t, root, "Foo.md"); got != "# 大文字\n\n[[bar]] を参照\n" {
		t.Errorf("別のノートの中身が違う: %q", got)
	}
}

// 読み込みの上限で一覧に載っていないノートでも、大文字小文字だけが違う名前なら同じノートとして扱い、
// 新しく作らないこと。
func TestPrepareNoteFindsOtherCase(t *testing.T) {
	a, root := newTestApp(t, nil)
	want := filepath.Join(root, "Foo.md")
	if err := os.WriteFile(want, []byte("# Foo\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	path, created, err := a.prepareNote(filepath.Join(root, "foo.md"))
	if err != nil || created || path != want {
		t.Fatalf("既にあるノートにならない: %q, %v, %v", path, created, err)
	}
}

// 大文字小文字だけが違うノートが並んでいるとき、リンクとタグは書かれたとおりの名前のノートを指すこと。
func TestExactCaseWins(t *testing.T) {
	a, root := newTestApp(t, map[string]string{
		"foo.md": "# 小文字\n",
		"Foo.md": "# 大文字\n",
		"a.md":   "# A\n\n[小](./foo.md) [大](./Foo.md) [[foo]]\n",
	})
	from := filepath.Join(root, "a.md")
	for _, name := range []string{"foo", "Foo"} {
		want := filepath.Join(root, name+".md")
		if e, err := a.LinkedNote(from, "./"+name+".md"); err != nil || e.Path != want {
			t.Errorf("リンク %s の行き先が違う: %+v, %v", name, e, err)
		}
		if e, err := a.TagNote(name); err != nil || e.Path != want {
			t.Errorf("タグ %s を表すノートが違う: %+v, %v", name, e, err)
		}
	}
	// 書かれたとおりの名前のノートが無ければ、大文字小文字の違うノートを指す。
	if e, err := a.TagNote("FOO"); err != nil || e.Missing {
		t.Errorf("大文字小文字の違うノートが見つからない: %+v, %v", e, err)
	}
}

// 名前を変えるノートと大文字小文字だけが違うノートへのリンクは、書き換えないこと。
func TestRenameNoteKeepsLinksToOtherCase(t *testing.T) {
	a, root := newTestApp(t, map[string]string{
		"foo.md": "# 小文字\n",
		"Foo.md": "# 大文字\n",
		"a.md":   "[小](./foo.md) [大](./Foo.md)\n",
	})
	if _, err := a.RenameNote(filepath.Join(root, "foo.md"), "bar"); err != nil {
		t.Fatalf("名前の変更に失敗: %v", err)
	}
	if got := readNote(t, root, "a.md"); got != "[小](./bar.md) [大](./Foo.md)\n" {
		t.Errorf("リンクが違う: %q", got)
	}
}
