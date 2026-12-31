package scan

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// シンボリックリンクのノートは、リンクではなく行き先のファイルの更新日時とサイズで載せ、
// フォルダへのリンクと行き先の無いリンクは載せないこと。
func TestScanFollowsSymlinks(t *testing.T) {
	outside := t.TempDir()
	target := filepath.Join(outside, "target.md")
	if err := os.WriteFile(target, []byte("# 行き先\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	when := time.Date(2026, 1, 2, 3, 4, 5, 0, time.Local)
	if err := os.Chtimes(target, when, when); err != nil {
		t.Fatal(err)
	}

	root := t.TempDir()
	for name, to := range map[string]string{
		"link.md":    target,
		"folder.md":  outside,
		"missing.md": filepath.Join(outside, "無い.md"),
	} {
		if err := os.Symlink(to, filepath.Join(root, name)); err != nil {
			t.Fatal(err)
		}
	}
	result, err := Scan(context.Background(), Options{Root: root})
	if err != nil {
		t.Fatal(err)
	}
	if len(result.Entries) != 1 {
		t.Fatalf("載せる件数が違う: %+v", result.Entries)
	}
	e := result.Entries[0]
	if e.Name != "link.md" || e.Title != "行き先" || !e.ModTime.Equal(when) || e.Size != int64(len("# 行き先\n")) {
		t.Fatalf("エントリが違う: %+v", e)
	}
}
