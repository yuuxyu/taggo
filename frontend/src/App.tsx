/**
 * taggo のメイン画面。
 *
 * 最上部の検索バーと、ノートを並べたカード型グリッドの 2 層だけ。
 * フォルダーツリーは持たない。ノートは画面遷移せず、オーバーレイの編集画面で開く。
 *
 * 一覧（検索結果）と開いたノートは、1 本の履歴に順に積む。
 * ノートの画面でタグをクリックして始めた検索も履歴に残るので、「戻る」で元のノートへ戻れる。
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ExclamationTriangleIcon,
  FolderOpenIcon,
  InformationCircleIcon,
  XMarkIcon,
} from "@heroicons/react/20/solid";
import {
  createNote,
  deleteNote,
  Events,
  getEntry,
  on,
  setPinned,
  linkedNote,
  tagNote,
  takeStartupWarnings,
  type Entry,
  type EntryChanged,
  type EntryRenamed,
  type RenameResult,
  type Settings,
} from "./api/taggo";
import { Quit } from "../wailsjs/runtime/runtime";
import { Button } from "./components/Button";
import { CardGrid } from "./components/CardGrid";
import { ConfirmDialog } from "./components/ConfirmDialog";
import { DetailPanel } from "./components/DetailPanel";
import { HistoryNav } from "./components/HistoryNav";
import { KeyHelpDialog } from "./components/KeyHelpDialog";
import { LoadMoreBanner, NotLoadedHint } from "./components/LoadMore";
import { NewTagNoteBar } from "./components/NewTagNoteBar";
import { RenameDialog } from "./components/RenameDialog";
import { SearchBar } from "./components/SearchBar";
import { SettingsDialog } from "./components/SettingsDialog";
import { Toolbar } from "./components/Toolbar";
import { flushAllEditors, requestEditorFocus } from "./editor/NoteEditor";
import { useLibrary } from "./hooks/useLibrary";
import { useNavHistory } from "./hooks/useNavHistory";
import { findByPath } from "./notePath";
import { applyTheme } from "./theme";

/**
 * 読み込み後の合計がこれを超える「すべて読み込む」は、確認を挟む。
 * 上限は RAM の使いすぎを防ぐ安全弁なので、大きく超えるときは一度立ち止まってもらう。
 */
const LOAD_ALL_CONFIRM_THRESHOLD = 100_000;

interface Props {
  /** 起動時に読み込んだ設定。 */
  initialSettings: Settings;
}

export default function App({ initialSettings }: Props) {
  const [settings, setSettings] = useState(initialSettings);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const closeHelp = useCallback(() => setHelpOpen(false), []);
  const library = useLibrary(initialSettings.sort);
  // 見てきた一覧とノートは、戻る／進むのための履歴として持つ。
  const history = useNavHistory();
  const {
    current,
    navId,
    go: goHistory,
    pushNote,
    pushAllNotes,
    replaceSearch,
    backToList,
    remove: removeFromHistory,
    renamePath: renameHistoryPath,
    reset: resetHistory,
  } = history;
  const historyIndex = history.index;
  const detailPath = current.kind === "note" ? current.path : null;
  // 履歴にあるノートのエントリ。リンク先やタグを表すノートは絞り込みの外にあることが多く、
  // 一覧から開いたノートも、別の検索をすると一覧から外れる。戻ったときにも開けるよう、
  // 一覧とは別に持っておく。
  const [visited, setVisited] = useState<ReadonlyMap<string, Entry>>(new Map());
  // 「すべて読み込む」の確認ダイアログを出しているか。
  const [confirmLoadAll, setConfirmLoadAll] = useState(false);
  // 名前の変更ダイアログで名前を変えようとしているノート。
  const [renaming, setRenaming] = useState<Entry | null>(null);
  // 削除の確認ダイアログで削除しようとしているノート。
  const [deleting, setDeleting] = useState<Entry | null>(null);
  // オーバーレイを閉じたあと、キー入力の行き先を検索バーへ戻すための合図。
  const [focusSignal, setFocusSignal] = useState(0);
  // 検索バーへフォーカスを移し、検索語をすべて選ぶための合図（Ctrl + L）。
  const [selectSignal, setSelectSignal] = useState(0);
  // 一覧を先頭までスクロールするための合図。
  const [topSignal, setTopSignal] = useState(0);
  // ノートの画面で Ctrl + L を押して一覧へ戻るところか。戻った一覧で検索語を選ぶ。
  const selectOnList = useRef(false);

  const { entries, query, setQuery, notify } = library;

  // 履歴で一覧へ移ったら、その一覧の検索語で引き直し、キー入力の行き先を検索バーへ戻す。
  // 検索バーへの入力は履歴の検索語を書き換えるだけで移動ではないので、ここは通らない。
  // 検索語を差し替えると選択が外れるので、選ぶ合図も差し替えと同じここで出す。
  useEffect(() => {
    if (current.kind !== "search") return;
    setQuery(current.query);
    if (selectOnList.current) {
      selectOnList.current = false;
      setSelectSignal((n) => n + 1);
    } else {
      setFocusSignal((n) => n + 1);
    }
    // 移動（navId）ごとに一度だけ合わせる。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [navId]);

  // 別のフォルダを開いたら、前のフォルダのノートを指す履歴は捨てる。
  const root = library.status?.root ?? "";
  const shownRoot = useRef(root);
  useEffect(() => {
    if (shownRoot.current === root) return;
    shownRoot.current = root;
    resetHistory(query);
    // 開き直した時点の検索語を使うだけなので、検索語の変化では捨てない。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [root, resetHistory]);

  // 履歴から外れたノートのエントリは、持っておく必要がない。
  useEffect(() => {
    const paths = new Set(history.items.flatMap((item) => (item.kind === "note" ? [item.path] : [])));
    setVisited((prev) =>
      [...prev.keys()].every((path) => paths.has(path))
        ? prev
        : new Map([...prev].filter(([path]) => paths.has(path))),
    );
  }, [history.items]);

  // 起動時に開けなかったフォルダなど、画面の準備ができる前に起きたことを知らせる。
  useEffect(() => {
    void takeStartupWarnings().then((warnings) => {
      for (const warning of warnings ?? []) notify("error", warning);
    });
  }, [notify]);

  // 一覧が入れ替わっても、開いているノートの画面は最新のエントリを指し続ける。
  const detailEntry = useMemo(
    () =>
      detailPath === null
        ? null
        : (entries.find((e) => e.path === detailPath) ?? visited.get(detailPath) ?? null),
    [detailPath, entries, visited],
  );

  // 一覧に無いノートも、外部での変更や削除に追従させる。
  useEffect(
    () =>
      on<EntryChanged>(Events.entryChanged, (change) => {
        setVisited((prev) => {
          if (!prev.has(change.path)) return prev;
          const next = new Map(prev);
          if (change.removed || !change.entry) {
            next.delete(change.path);
          } else {
            next.set(change.path, change.entry);
          }
          return next;
        });
      }),
    [],
  );

  // ノートの名前を変えたら、履歴と手元のエントリを新しいパスへ付け替える。
  // 古いパスは消えたものとして扱わないので、見ていたノートはそのまま開いたままになる。
  useEffect(
    () =>
      on<EntryRenamed>(Events.entryRenamed, ({ from, to, entry }) => {
        setVisited((prev) => {
          const next = new Map(prev);
          next.delete(from);
          return next.set(to, entry);
        });
        renameHistoryPath(from, to, entry.title);
      }),
    [renameHistoryPath],
  );

  // ウィンドウを閉じる前に、書きかけのノートを保存してから閉じる。
  useEffect(
    () =>
      on(Events.beforeClose, () => {
        void flushAllEditors().finally(() => Quit());
      }),
    [],
  );

  // 見ていたノートが消えたら、履歴から除いて手前の画面へ戻る。
  useEffect(() => {
    if (detailPath !== null && detailEntry === null) removeFromHistory(detailPath);
  }, [detailPath, detailEntry, removeFromHistory]);

  /**
   * ノート（まだ無いノートを含む）を開き、履歴に積む。
   * 一覧に載っていればその項目を開く。どちらでも、戻ってきたときに開けるよう持っておく。
   */
  const openEntry = useCallback(
    (entry: Entry) => {
      const note = findByPath(entries, entry.path) ?? entry;
      setVisited((prev) => new Map(prev).set(note.path, note));
      pushNote(note.path, note.title);
    },
    [entries, pushNote],
  );

  /**
   * パスの分かっているノートを開き、履歴に積む。
   * 一覧に無ければ Go 側から取り寄せる。開けなければ false を返す。
   */
  const openPath = useCallback(
    async (path: string): Promise<boolean> => {
      const inList = findByPath(entries, path);
      if (inList) {
        openEntry(inList);
        return true;
      }
      try {
        openEntry(await getEntry(path));
        return true;
      } catch {
        return false;
      }
    },
    [entries, openEntry],
  );

  const focusSearchBar = useCallback(() => setFocusSignal((n) => n + 1), []);

  // すべてのノートの一覧へ移る。既にその一覧にいるときも、先頭まで戻す。
  const goHome = useCallback(() => {
    pushAllNotes();
    setTopSignal((n) => n + 1);
    focusSearchBar();
  }, [pushAllNotes, focusSearchBar]);

  const closeSettings = useCallback(() => {
    setSettingsOpen(false);
    focusSearchBar();
  }, [focusSearchBar]);

  const { setSort, reload } = library;
  const handleSettingsSaved = useCallback(
    (saved: Settings) => {
      applyTheme(saved.theme);
      // 既定の並び順を変えたときは、今の一覧もその並び順にする。
      if (saved.sort !== settings.sort) setSort(saved.sort);
      // 「続きを読み込む」で増える件数などの表示を、新しい上限にする。
      if (saved.scanLimit !== settings.scanLimit) void reload();
      setSettings(saved);
      closeSettings();
      notify("info", "設定を保存しました。");
    },
    [settings, setSort, reload, closeSettings, notify],
  );

  // 検索バーへの入力は、今の一覧の検索語を書き換える（1 文字ごとに履歴を積まない）。
  const handleQueryChange = useCallback(
    (q: string) => {
      setQuery(q);
      replaceSearch(q);
    },
    [setQuery, replaceSearch],
  );

  // Alt + 左右・Ctrl + [ / ]・マウスの戻る／進むボタン（ボタン 3 / 4）で、ブラウザと同じく履歴を移動する。
  // 一覧でもノートの画面でも、入力欄の中でも効かせる。ダイアログを開いている間は動かさない。
  // 画像ビューアを開いている間は、ビューアが先に受けて止める。
  const historyBlocked =
    settingsOpen || helpOpen || confirmLoadAll || renaming !== null || deleting !== null;
  useEffect(() => {
    const move = (delta: number) => {
      if (!historyBlocked) goHistory(historyIndex + delta);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      const alt = e.altKey && !e.ctrlKey && (e.key === "ArrowLeft" || e.key === "ArrowRight");
      // 記号の位置はキーボードの配列で違う（JIS では [ と ] が US 配列と別の位置）ので、
      // 押したキーの位置ではなく入力される文字で見る。
      const ctrl = e.ctrlKey && !e.altKey && !e.shiftKey && (e.key === "[" || e.key === "]");
      if (!alt && !ctrl) return;
      e.preventDefault();
      move(e.key === "ArrowLeft" || e.key === "[" ? -1 : 1);
    };
    // WebView 自体のページ遷移に使われないよう、押した時点で既定の動作を止める。
    const onMouseDown = (e: MouseEvent) => {
      if (e.button === 3 || e.button === 4) e.preventDefault();
    };
    const onMouseUp = (e: MouseEvent) => {
      if (e.button !== 3 && e.button !== 4) return;
      e.preventDefault();
      move(e.button === 3 ? -1 : 1);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("mousedown", onMouseDown);
    window.addEventListener("mouseup", onMouseUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("mouseup", onMouseUp);
    };
  }, [goHistory, historyIndex, historyBlocked]);

  // Ctrl + L で、一覧では検索バーへフォーカスを移して検索語をすべて選ぶ。ノートの画面では手前の
  // 一覧へ戻り、同じく検索バーの検索語を選ぶ。Ctrl + / も、一覧では同じに働く（ノートの画面では
  // 本文の中を探すので、DetailPanel が受ける）。Ctrl + ? でキー操作の一覧を開く。
  // 入力欄や編集画面の中でも効かせる。
  // ダイアログや画像ビューアが重なっている間は、そちらの操作を邪魔しないよう動かさない。
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!e.ctrlKey || e.altKey || e.metaKey || e.isComposing) return;
      // ? は Shift を押しながら打つ。
      const help = e.key === "?";
      const ctrlL = !e.shiftKey && e.key.toLowerCase() === "l";
      const find = !e.shiftKey && e.key === "/" && detailPath === null;
      if (!help && !ctrlL && !find) return;
      e.preventDefault();
      // ノートの画面自身も aria-modal の画面なので、それより多ければ何かが重なっている。
      const screens = document.querySelectorAll('[role="dialog"][aria-modal="true"]').length;
      if (screens > (detailPath === null ? 0 : 1)) return;
      if (help) {
        setHelpOpen(true);
        return;
      }
      if (detailPath === null) {
        setSelectSignal((n) => n + 1);
        return;
      }
      selectOnList.current = true;
      backToList();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [detailPath, backToList]);

  // ピン留めを切り替える。一覧はピン留めの変更イベントで引き直す。
  const handleTogglePin = useCallback(
    (entry: Entry, pinned: boolean) => {
      void setPinned(entry.path, pinned).catch((err) => notify("error", String(err)));
    },
    [notify],
  );

  // ノート間のリンクをたどる。行き先のパスが分かっていればそれを開く。
  // 一覧の外にあっても、登録済みのノートならそのまま開ける。行き先がまだ無ければ、
  // ファイルは作らずに「まだ無いノート」として開く（作るのはそのノートのボタンから）。
  const handleFollowLink = useCallback(
    async (from: string, link: string, path?: string) => {
      if (path !== undefined && (await openPath(path))) return;
      try {
        openEntry(await linkedNote(from, link));
      } catch (err) {
        notify("error", String(err));
      }
    },
    [notify, openPath, openEntry],
  );

  // 本文の [[タグ]] と、関連ノートの見出しのタグから、そのタグを表すノートを開く。
  // ノートがあればそれを、無ければ「まだ無いノート」として開く。
  const handleFollowTag = useCallback(
    async (tag: string) => {
      try {
        openEntry(await tagNote(tag));
      } catch (err) {
        notify("error", String(err));
      }
    },
    [notify, openEntry],
  );

  // まだ無いノートの md ファイルを作って、本文を書き始められるようにする。
  // まだ無いノートとして開いていたなら、作ったノートの知らせでそのまま編集画面に切り替わる。
  // 検索結果の上のボタンから作ったときは、作ったノートを開く。
  const handleCreateNote = useCallback(
    async (entry: Entry) => {
      try {
        const result = await createNote(entry.path);
        const note = result.entry;
        if (!note) return;
        if (result.created) requestEditorFocus(note.path);
        if (detailPath !== note.path) openEntry(note);
        if (!result.created) notify("info", `「${note.name}」は既にあるため、そのノートを開きました。`);
      } catch (err) {
        notify("error", String(err));
      }
    },
    [notify, detailPath, openEntry],
  );

  // 名前を変える前に、書きかけのノートを保存しておく。参照の書き換えが古い内容を読まないように。
  const startRename = useCallback(
    (entry: Entry) => {
      void flushAllEditors().finally(() => setRenaming(entry));
    },
    [],
  );

  const closeRename = useCallback(() => setRenaming(null), []);

  // 名前を変え終えたら結果を知らせる。一覧と開いているノートの画面は、名前の変更イベントと
  // 書き換えたノートの変更イベントで新しくなる。
  const handleRenamed = useCallback(
    (before: Entry, result: RenameResult) => {
      setRenaming(null);
      const title = (entry: Entry) => entry.name.slice(0, entry.name.length - entry.ext.length);
      const after = result.entry ? `「${title(result.entry)}」` : "新しい名前";
      notify(
        "info",
        `「${title(before)}」を${after}に変更しました（書き換えたノート ${result.rewritten.toLocaleString()} 件）。`,
      );
      if (result.failed.length > 0) {
        notify("error", `書き換えられなかったノートがあります: ${result.failed.join("、")}`);
      }
      if (result.skipped.length > 0) {
        notify("error", `大きすぎるため書き換えなかったノートがあります: ${result.skipped.join("、")}`);
      }
      if (result.warning) notify("error", result.warning);
    },
    [notify],
  );

  // 削除を確かめる前に、書きかけのノートを保存しておく。ごみ箱から戻したときに書きかけが失われないように。
  const startDelete = useCallback((entry: Entry) => {
    void flushAllEditors().finally(() => setDeleting(entry));
  }, []);

  const cancelDelete = useCallback(() => setDeleting(null), []);

  // ノートのファイルをごみ箱へ移す。一覧と、開いていたノートの画面は、削除の変更イベントで
  // 閉じる（見ていたノートが消えたときと同じく、手前の画面へ戻る）。
  const handleDelete = useCallback(
    async (entry: Entry) => {
      setDeleting(null);
      try {
        const result = await deleteNote(entry.path);
        if (result.cancelled) return;
        notify("info", `「${entry.name}」をごみ箱へ移しました。`);
        if (result.warning) notify("error", result.warning);
      } catch (err) {
        notify("error", String(err));
      }
    },
    [notify],
  );

  const hasFolder = (library.status?.root ?? "") !== "";

  // 検索語と同じ名前のタグを表すノートが結果の先頭に無ければ、まだ無いノートとして取り寄せ、
  // 作成を促す帯を出す。ファイル名にできない検索語では取り寄せに失敗するので、何も出さない。
  // 取り寄せは検索語が変わるたびに走るので、どの検索語に対するものかも一緒に持つ。
  const { resultQuery, head } = library;
  const lacksTagNote = hasFolder && resultQuery.trim() !== "" && head === 0;
  const [newTagNote, setNewTagNote] = useState<{ query: string; note: Entry } | null>(null);
  useEffect(() => {
    if (!lacksTagNote) return;
    let stale = false;
    tagNote(resultQuery).then(
      (note) => {
        if (!stale) setNewTagNote(note.missing ? { query: resultQuery, note } : null);
      },
      () => {
        if (!stale) setNewTagNote(null);
      },
    );
    return () => {
      stale = true;
    };
  }, [lacksTagNote, resultQuery]);
  const shownNewTagNote =
    lacksTagNote && newTagNote?.query === resultQuery ? newTagNote.note : null;

  // 検索バーで Enter を押したとき、「タグ.md を作成する」が出ていれば、そのノートを作る。
  // 打ったばかりで結果がまだ追いついていないときは、前の検索語のノートを作らないよう何もしない。
  // 続けて押しても 1 回だけ作る。
  const creatingFromSearch = useRef(false);
  const handleSearchEnter = useCallback(() => {
    if (!shownNewTagNote || resultQuery !== query || creatingFromSearch.current) return;
    creatingFromSearch.current = true;
    void handleCreateNote(shownNewTagNote).finally(() => {
      creatingFromSearch.current = false;
    });
  }, [shownNewTagNote, resultQuery, query, handleCreateNote]);

  const remaining = library.status?.remaining ?? 0;
  // 読み込み中は重ねて始められないので、続きを読む操作は出さないか押せなくする。
  const busy = library.progress !== null;

  const { loadMore, setLoadMoreBannerOpen } = library;
  const requestLoadMore = useCallback(
    (all: boolean) => {
      const total = (library.status?.entryCount ?? 0) + remaining;
      if (all && total > LOAD_ALL_CONFIRM_THRESHOLD) {
        setConfirmLoadAll(true);
        return;
      }
      setLoadMoreBannerOpen(false);
      void loadMore(all);
    },
    [library.status?.entryCount, remaining, loadMore, setLoadMoreBannerOpen],
  );

  return (
    <div className="flex h-full flex-col bg-canvas text-sm">
      {/* 戻る・進む・履歴のボタンがノートの画面と同じ位置に来るよう、左と上の余白をノートの画面の
          ヘッダー（DetailPanel）にそろえる。検索バーの高さもボタンに合わせてある。 */}
      <header className="sticky top-0 z-10 flex flex-col gap-2.5 border-b border-line bg-canvas px-4.5 pt-1.5 pb-3">
        <div className="flex items-center gap-2">
          {/* 履歴の一覧が検索バーの下に隠れないよう、検索バーより手前に重ねる。 */}
          <div className="relative z-30">
            <HistoryNav items={history.items} index={historyIndex} onGo={goHistory} onHome={goHome} />
          </div>
          <div className="min-w-0 flex-1">
            <SearchBar
              value={query}
              onChange={handleQueryChange}
              total={library.total}
              entryCount={library.status?.entryCount ?? 0}
              disabled={!hasFolder}
              focusSignal={focusSignal}
              selectSignal={selectSignal}
              onEnter={handleSearchEnter}
            />
          </div>
        </div>
        <Toolbar
          status={library.status}
          progress={library.progress}
          sort={library.sort}
          onSortChange={library.setSort}
          onChooseFolder={() => void library.chooseFolder()}
          onShowLoadMore={() => setLoadMoreBannerOpen(true)}
          onCancelLoadMore={() => void library.cancelLoadMore()}
          onOpenHelp={() => setHelpOpen(true)}
          onOpenSettings={() => setSettingsOpen(true)}
        />
      </header>

      {/* ノートの画面は一覧に重なるので、開いている間の知らせはその手前に、フッターを避けて出す。 */}
      {library.notices.length > 0 && (
        <ul
          className={`m-0 flex list-none flex-col gap-1.5 ${
            detailEntry
              ? "fixed inset-x-0 bottom-12 z-[105] mx-auto w-fit max-w-[min(100%-2.5rem,48rem)] p-0 *:shadow-pop"
              : "px-4.5 pt-2.5"
          }`}
        >
          {library.notices.map((notice) => (
            <li
              key={notice.id}
              className={`flex items-start gap-3 rounded-md px-3 py-2 text-xs ${
                notice.kind === "error"
                  ? "bg-danger-soft text-danger"
                  : "bg-accent-soft text-accent-ink"
              }`}
            >
              {notice.kind === "error" ? (
                <ExclamationTriangleIcon className="mt-px size-4 shrink-0" aria-hidden="true" />
              ) : (
                <InformationCircleIcon className="mt-px size-4 shrink-0" aria-hidden="true" />
              )}
              <span className="flex-1">{notice.message}</span>
              <button
                type="button"
                className="shrink-0 opacity-60 hover:opacity-100"
                aria-label="この通知を閉じる"
                onClick={() => library.dismissNotice(notice.id)}
              >
                <XMarkIcon className="size-4" />
              </button>
            </li>
          ))}
        </ul>
      )}

      {library.status && remaining > 0 && library.loadMoreBannerOpen && !busy && (
        <LoadMoreBanner
          status={library.status}
          onLoadMore={requestLoadMore}
          onDismiss={() => setLoadMoreBannerOpen(false)}
        />
      )}

      {shownNewTagNote && <NewTagNoteBar note={shownNewTagNote} onCreate={handleCreateNote} />}

      <main className="flex min-h-0 flex-1 flex-col bg-canvas">
        {!hasFolder ? (
          <div className="flex h-full flex-col items-center justify-center gap-2.5 p-10 text-center text-ink-muted">
            <FolderOpenIcon className="size-10 text-ink-faint" aria-hidden="true" />
            <p className="m-0 text-base font-semibold text-ink">
              フォルダを選ぶと、そこが Wiki になります
            </p>
            <p className="m-0 max-w-105">
              選んだフォルダの直下にある Markdown をノートとして読み込み、
              タグとリンクでたどれるようにします。ノートのファイル名は、そのままタグになります。
              タグは本文に [[タグ]] と書くので、taggo を使わなくなっても情報は残ります。
            </p>
            <Button variant="primary" onClick={() => void library.chooseFolder()}>
              <FolderOpenIcon className="size-4" aria-hidden="true" />
              フォルダを選択
            </Button>
          </div>
        ) : entries.length === 0 ? (
          <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2.5 p-10 text-center text-ink-muted">
            <p className="m-0 text-base font-semibold text-ink">
              {library.progress ? "読み込み中です…" : "条件に合うノートがありません"}
            </p>
            {!library.progress && query !== "" && (
              <p className="m-0 max-w-105">
                空白で区切った語は、すべてを含むノートだけに絞り込みます。語を減らしてみてください。
              </p>
            )}
            {!library.progress && remaining > 0 && (
              <NotLoadedHint remaining={remaining} onLoadMore={() => requestLoadMore(false)} />
            )}
          </div>
        ) : (
          <>
            <div className="min-h-0 flex-1">
              <CardGrid
                entries={entries}
                head={library.head}
                pins={library.pins}
                onOpen={openEntry}
                onTogglePin={handleTogglePin}
                keyboardNav={detailEntry === null}
                onExitTop={focusSearchBar}
                topSignal={topSignal}
              />
            </div>
            {/* 絞り込んでいるときは、読み込んでいない分が結果に入っていないことを
                常に見える位置で伝える。グリッドの末尾に置くと、2 万件を
                スクロールしきるまで気付けないため、下端に固定する。 */}
            {query !== "" && remaining > 0 && (
              <div className="border-t border-line px-4.5 py-1.5">
                <NotLoadedHint
                  remaining={remaining}
                  onLoadMore={() => requestLoadMore(false)}
                  disabled={busy}
                />
              </div>
            )}
          </>
        )}
      </main>

      {detailEntry && (
        <DetailPanel
          entry={detailEntry}
          onClose={backToList}
          onHome={goHome}
          onFollowLink={(link, path) => void handleFollowLink(detailEntry.path, link, path)}
          onFollowTag={(tag) => void handleFollowTag(tag)}
          onCreateNote={handleCreateNote}
          pinned={library.pins.has(detailEntry.path)}
          onTogglePin={(pinned) => handleTogglePin(detailEntry, pinned)}
          onRename={() => startRename(detailEntry)}
          onDelete={() => startDelete(detailEntry)}
          onError={(message) => notify("error", message)}
          history={history}
        />
      )}

      {confirmLoadAll && library.status && (
        <ConfirmDialog
          title={`残りの ${remaining.toLocaleString()} 件をすべて読み込みますか？`}
          lines={[
            `読み込み後は合計 ${(library.status.entryCount + remaining).toLocaleString()} 件になり、` +
              "メモリを多く使います。読み込み中も一覧は使えます。",
            `少しずつ読みたい場合は「続きを読み込む」で ${library.status.maxEntries.toLocaleString()} 件ずつ読めます。`,
          ]}
          confirmLabel="すべて読み込む"
          onConfirm={() => {
            setConfirmLoadAll(false);
            setLoadMoreBannerOpen(false);
            void loadMore(true);
          }}
          onCancel={() => setConfirmLoadAll(false)}
        />
      )}

      {renaming && (
        <RenameDialog
          entry={renaming}
          onClose={closeRename}
          onRenamed={(result) => handleRenamed(renaming, result)}
        />
      )}

      {deleting && (
        <ConfirmDialog
          title={`「${deleting.name}」を削除しますか？`}
          lines={[
            "ファイルをごみ箱へ移します。元に戻すときは、ごみ箱から戻してください。",
            "このノートを指す [[タグ]] とリンクは書き換えません。まだ無いノートを指すようになります。",
          ]}
          confirmLabel="削除する"
          onConfirm={() => void handleDelete(deleting)}
          onCancel={cancelDelete}
        />
      )}

      {settingsOpen && (
        <SettingsDialog
          settings={settings}
          currentRoot={library.status?.root ?? ""}
          onClose={closeSettings}
          onSaved={handleSettingsSaved}
        />
      )}

      {helpOpen && <KeyHelpDialog onClose={closeHelp} />}
    </div>
  );
}
