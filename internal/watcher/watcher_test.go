package watcher

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// waitChange は通知を 1 件待つ。時間内に来なければテストを失敗させる。
func waitChange(t *testing.T, w *Watcher) Change {
	t.Helper()
	select {
	case c := <-w.Changes():
		return c
	case <-time.After(3 * time.Second):
		t.Fatal("変更通知が届かなかった")
		return Change{}
	}
}

func startWatcher(t *testing.T, root string) *Watcher {
	t.Helper()
	w, err := New(root)
	if err != nil {
		t.Fatalf("監視の開始に失敗: %v", err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	go w.Run(ctx)
	t.Cleanup(func() {
		cancel()
		w.Close()
	})
	return w
}

func TestWatcherDetectsCreateAndUpdate(t *testing.T) {
	root := t.TempDir()
	w := startWatcher(t, root)

	path := filepath.Join(root, "note.md")
	if err := os.WriteFile(path, []byte("# 新規\n\n[[作成]]\n"), 0o644); err != nil {
		t.Fatalf("ファイル作成に失敗: %v", err)
	}

	c := waitChange(t, w)
	if c.Removed || c.Entry == nil {
		t.Fatalf("作成が検知されていない: %+v", c)
	}
	if len(c.Entry.Tags) != 1 || c.Entry.Tags[0] != "作成" {
		t.Fatalf("作成時のタグが読めていない: %v", c.Entry.Tags)
	}

	if err := os.WriteFile(path, []byte("# 更新後\n\n[[更新]]\n"), 0o644); err != nil {
		t.Fatalf("ファイル更新に失敗: %v", err)
	}
	c = waitChange(t, w)
	if c.Entry == nil || c.Entry.Tags[0] != "更新" {
		t.Fatalf("更新が反映されていない: %+v", c)
	}
}

func TestWatcherDetectsRemove(t *testing.T) {
	root := t.TempDir()
	path := filepath.Join(root, "note.md")
	if err := os.WriteFile(path, []byte("# 消される\n"), 0o644); err != nil {
		t.Fatalf("ファイル作成に失敗: %v", err)
	}

	w := startWatcher(t, root)
	if err := os.Remove(path); err != nil {
		t.Fatalf("ファイル削除に失敗: %v", err)
	}

	c := waitChange(t, w)
	if !c.Removed || c.Path != path {
		t.Fatalf("削除が検知されていない: %+v", c)
	}
}

// サブフォルダの中の変更は、走査と同じく対象にしないこと。
func TestWatcherIgnoresSubdirectories(t *testing.T) {
	root := t.TempDir()
	sub := filepath.Join(root, "sub")
	if err := os.Mkdir(sub, 0o755); err != nil {
		t.Fatalf("ディレクトリ作成に失敗: %v", err)
	}
	w := startWatcher(t, root)

	if err := os.WriteFile(filepath.Join(sub, "deep.md"), []byte("# 深い\n"), 0o644); err != nil {
		t.Fatalf("ファイル作成に失敗: %v", err)
	}
	if err := os.Mkdir(filepath.Join(root, "new"), 0o755); err != nil {
		t.Fatalf("ディレクトリ作成に失敗: %v", err)
	}

	select {
	case c := <-w.Changes():
		t.Fatalf("サブフォルダの変更が通知された: %+v", c)
	case <-time.After(700 * time.Millisecond):
		// 想定どおり無通知。
	}
}

// フォルダの設定ファイル（.taggo.json）の書き換えは、設定の変更として通知されること。
func TestWatcherReportsConfigChanges(t *testing.T) {
	root := t.TempDir()
	w := startWatcher(t, root)

	path := filepath.Join(root, ".taggo.json")
	if err := os.WriteFile(path, []byte(`{"pinned":["a.md"]}`), 0o644); err != nil {
		t.Fatalf("ファイル作成に失敗: %v", err)
	}
	c := waitChange(t, w)
	if !c.Config || c.Entry != nil || c.Removed {
		t.Fatalf("設定の変更として通知されていない: %+v", c)
	}
}

func TestWatcherIgnoresUnsupportedAndTempFiles(t *testing.T) {
	root := t.TempDir()
	w := startWatcher(t, root)

	// 対象外の拡張子と、taggo 自身の一時ファイルは通知されない。
	if err := os.WriteFile(filepath.Join(root, "memo.txt"), []byte("x"), 0o644); err != nil {
		t.Fatalf("ファイル作成に失敗: %v", err)
	}
	if err := os.WriteFile(filepath.Join(root, ".note.md.taggo-123"), []byte("x"), 0o644); err != nil {
		t.Fatalf("ファイル作成に失敗: %v", err)
	}

	select {
	case c := <-w.Changes():
		t.Fatalf("通知されるべきでない変更が届いた: %+v", c)
	case <-time.After(700 * time.Millisecond):
		// 想定どおり無通知。
	}
}

// 読み直しを待っている間に止めても、閉じた通知のチャネルへ送らないこと。
// 以前は、止めたあとに待ち時間が過ぎると、閉じたチャネルへ送って panic していた。
func TestStopWhileReloadIsPending(t *testing.T) {
	root := t.TempDir()
	w, err := New(root)
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	stopped := make(chan struct{})
	go func() {
		w.Run(ctx)
		close(stopped)
	}()

	if err := os.WriteFile(filepath.Join(root, "a.md"), []byte("# A\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	// 変更が届き、読み直しを待ち始めるまで待つ。
	deadline := time.Now().Add(3 * time.Second)
	for {
		w.mu.Lock()
		pending := len(w.pending)
		w.mu.Unlock()
		if pending > 0 {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("読み直しを待ち始めない")
		}
		time.Sleep(5 * time.Millisecond)
	}

	// 画面がフォルダを開き直すときと同じく、先に止めてから閉じる。
	cancel()
	<-stopped
	time.Sleep(debounceInterval + 200*time.Millisecond)
	w.Close()

	if _, ok := <-w.Changes(); ok {
		t.Fatal("止めたあとに通知が届いた")
	}
}

// 受け手が追いつかないほど一度に変わっても、1 件も取りこぼさないこと。
// 以前は、待っている通知が 64 件を超えると捨てていたため、同期サービスがまとめて
// 書き換えたノートの一部が、一覧に反映されないままになっていた。
func TestWatcherKeepsEveryChangeWhileReceiverIsSlow(t *testing.T) {
	const notes = 300
	root := t.TempDir()
	w := startWatcher(t, root)

	want := map[string]bool{}
	for i := range notes {
		path := filepath.Join(root, fmt.Sprintf("%03d.md", i))
		if err := os.WriteFile(path, []byte("# ノート\n"), 0o644); err != nil {
			t.Fatal(err)
		}
		want[path] = true
	}
	// 読み直しがすべて済むまで、受け取らずに待たせる。
	time.Sleep(debounceInterval + 700*time.Millisecond)

	for len(want) > 0 {
		select {
		case c := <-w.Changes():
			delete(want, c.Path)
		case <-time.After(3 * time.Second):
			t.Fatalf("%d 件のうち %d 件の通知が届かなかった", notes, len(want))
		}
	}
}

// 受け取られていない通知が残っていても、止めれば監視が終わり、通知のチャネルが閉じること。
func TestStopWhileChangesAreWaiting(t *testing.T) {
	root := t.TempDir()
	w, err := New(root)
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	stopped := make(chan struct{})
	go func() {
		w.Run(ctx)
		close(stopped)
	}()
	for i := range 100 {
		if err := os.WriteFile(filepath.Join(root, fmt.Sprintf("%03d.md", i)), []byte("# A\n"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	time.Sleep(debounceInterval + 400*time.Millisecond)

	cancel()
	select {
	case <-stopped:
	case <-time.After(3 * time.Second):
		t.Fatal("受け取られていない通知が残っていると、監視が終わらない")
	}
	w.Close()
	for range w.Changes() {
		// 残りがあっても、閉じられていれば抜けられる。
	}
}
