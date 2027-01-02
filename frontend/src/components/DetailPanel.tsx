/**
 * カードをクリックしたときに開く、ノートの画面。本文は常に編集できる（NoteEditor）。
 *
 * 要件どおり画面遷移はせず、同じ画面にオーバーレイとして重ねる。
 * ウィンドウ全体を使い、上からヘッダー、目次と本文、フッターを積む。スクロールするのは
 * 目次と本文だけで、ヘッダーとフッターはいつも同じ場所に出しておく。
 *
 * タグは本文の [[タグ]] と関連ノートの見出しに出るので、ヘッダーには並べない。
 * 付け外しは本文を書き換えて行う。
 *
 * ヘッダーの「ピン留め」で、このノートを一覧の先頭にピン留めする。
 * 「名前を変更」で、ファイル名と、このノートを指す [[タグ]] とリンクをまとめて書き換える。
 * 「削除」で、このノートのファイルをごみ箱へ移す（確かめるダイアログは App が出す）。
 *
 * まだ無いノート（表すノートの無いタグや、行き先の無いリンク）も、ファイルを作らずにここで開く。
 * 本文の代わりに「md ファイルを作成する」ボタンを出し、関連ノートはふつうのノートと同じく並べる。
 * 作ると、そのまま本文を書き始められる。
 *
 * ヘッダー左端の「戻る／進む」で、リンクをたどる前のノートや、開く前の一覧へ戻れる。
 * その右の家のボタンで、すべてのノートの一覧へ移れる。
 * ノートの画面を閉じるボタンは置かず、開く前の一覧へは「戻る」か Esc で戻る。
 * 履歴そのものと、Alt + 左右・Ctrl + [ / ]・マウスの戻る／進むボタンは App が受け持つ。
 *
 * 本文の末尾で Ctrl + N を押すと、本文の下の関連ノートのカードへフォーカスを移す。
 * 関連ノートの先頭のカードで Ctrl + P を押すと、本文の末尾へ戻る。
 *
 * 左には目次をいつも出しておく。本文の見出しと関連ノートのグループを並べ、クリックで
 * その位置までスクロールする。
 *
 * フッターには本文の文字数を表示する。
 *
 * Ctrl + / で、ヘッダーのすぐ下に本文の中を探す入力欄（FindBar）を出す。Esc はまずこの欄を閉じ、
 * もう一度押すと一覧へ戻る。
 *
 * 本文中の画像をクリックすると、画像ビューアをこの上に重ねて開く。画像はノートでは
 * ないので履歴には積まず、ビューアを閉じればそのまま同じ位置の本文へ戻る。
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { DocumentPlusIcon, MapPinIcon, PencilIcon, TrashIcon } from "@heroicons/react/20/solid";
import type { Entry, RelatedNote } from "../api/taggo";
import type { NavHistory, ScrollSpot } from "../hooks/useNavHistory";
import type { FindStatus } from "../editor/find";
import { NoteEditor, type EditorHandle } from "../editor/NoteEditor";
import type { Heading } from "../editor/outline";
import { keepAligned } from "../keepAligned";
import { useScrollKeys } from "../scrollKeys";
import { Button, ICON_BUTTON } from "./Button";
import { FindBar } from "./FindBar";
import { HistoryNav } from "./HistoryNav";
import { ImagePreview } from "./ImagePreview";
import {
  focusFirstRelatedCard,
  missingLinksOf,
  missingTagsOf,
  relatedCardAt,
  relatedCardTop,
  relatedGroupTop,
  RelatedNotes,
  useRelatedNotes,
} from "./RelatedNotes";
import { TableOfContents } from "./TableOfContents";

interface Props {
  entry: Entry;
  onClose: () => void;
  /** すべてのノートの一覧へ移る。 */
  onHome: () => void;
  /**
   * リンクをたどる。link は本文に書かれたパスを、フラグメントを除いてデコードしたもの。
   * 実体のパスが分かっている場合は一緒に渡す。行き先がまだ無ければ、まだ無いノートとして開く。
   */
  onFollowLink: (link: string, path?: string) => void;
  /** タグを表すノート（ファイル名がそのタグのノート）を開く。まだ無ければ、まだ無いノートとして開く。 */
  onFollowTag: (tag: string) => void;
  /** まだ無いノートの md ファイルを作る。作ると、このノートがそのまま編集画面になる。 */
  onCreateNote: (entry: Entry) => Promise<void>;
  /** 一覧の先頭にピン留めしているか。 */
  pinned: boolean;
  onTogglePin: (pinned: boolean) => void;
  /** 名前の変更ダイアログを開く。 */
  onRename: () => void;
  /** 削除を確かめるダイアログを開く。 */
  onDelete: () => void;
  onError: (message: string) => void;
  /** 移動の履歴。戻る／進むと、戻ったときのスクロール位置の復元に使う。 */
  history: NavHistory;
}

/** 目次で移ったとき、本文の欄の上端との間に空ける高さ（px）。本文の上の余白（pt-4）と同じにする。 */
const JUMP_GAP = 16;

/** 本文中の画像をクリックして開いた画像ビューアの対象。 */
interface OpenImage {
  path: string;
  alt?: string;
}

export function DetailPanel({
  entry,
  onClose,
  onHome,
  onFollowLink,
  onFollowTag,
  onCreateNote,
  pinned,
  onTogglePin,
  onRename,
  onDelete,
  onError,
  history,
}: Props) {
  const { go: goHistory, trackSpot, navId } = history;
  // 本文中の画像から開いた画像ビューア。閉じれば null に戻り、本文がそのまま見える。
  const [image, setImage] = useState<OpenImage | null>(null);

  // 関連ノート。本文の下に、タグごとのグループにしてグリッドで並べる。
  const related = useRelatedNotes(entry);
  const missingLinks = useMemo(() => missingLinksOf(related), [related]);
  const missingTags = useMemo(() => missingTagsOf(related), [related]);

  // 本文の文字数。本文を読み込むまでと、本文の無いノートでは null。
  const [charCount, setCharCount] = useState<number | null>(null);
  // 目次に出す本文の見出し。文字数と同じく、本文が無い間は null。
  const [headings, setHeadings] = useState<Heading[] | null>(null);
  // 本文の中を探す入力欄。Ctrl + / を押すたびに増やし、0 なら出さない。
  const [findSignal, setFindSignal] = useState(0);
  const [findStatus, setFindStatus] = useState<FindStatus>({ current: 0, total: 0 });

  // 別のノートへ移ったら、前のノートの画像と探す欄は閉じ、文字数と見出しも数え直す。
  useEffect(() => {
    setImage(null);
    setFindSignal(0);
    setCharCount(null);
    setHeadings(null);
  }, [entry.path]);
  const closeImage = useCallback(() => setImage(null), []);
  const openImage = useCallback((path: string, alt?: string) => setImage({ path, alt }), []);
  const countBody = useCallback((body: string) => setCharCount(countChars(body)), []);

  // 本文と関連ノートの間を Ctrl + N / Ctrl + P で行き来する。
  const relatedRef = useRef<HTMLElement>(null);
  const [focusEndSignal, setFocusEndSignal] = useState(0);
  const enterRelated = useCallback(() => focusFirstRelatedCard(relatedRef.current), []);
  const leaveRelated = useCallback(() => setFocusEndSignal((n) => n + 1), []);

  // 関連ノートは件数に上限が無い。本文を 1 文字打つたびにすべてのカードを描き直さないよう、
  // 渡す関数は作り直さず、中で最新の受け口を呼ぶ。
  const follow = useRef({ onFollowLink, onFollowTag });
  useLayoutEffect(() => {
    follow.current = { onFollowLink, onFollowTag };
  });
  const followTag = useCallback((tag: string) => follow.current.onFollowTag(tag), []);
  const openRelated = useCallback((note: RelatedNote) => {
    // 行き先があれば開く。まだ無ければ、リンクなら書かれた場所に、タグならフォルダの直下に作る。
    if (note.path || note.target) {
      follow.current.onFollowLink(note.target ?? "", note.path);
    } else if (note.tag) {
      follow.current.onFollowTag(note.tag);
    }
  }, []);

  const contentRef = useRef<HTMLDivElement>(null);
  useScrollKeys(useCallback(() => contentRef.current, []));

  // 開いたら、フォーカスをこの画面の中へ移す。一覧から開いた直後は後ろのカードに
  // フォーカスが残っていて、Enter などのキーを後ろの一覧が受けてしまうため。
  // 編集画面などに既にフォーカスがあれば、そのままにする。
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = rootRef.current;
    if (root && !root.contains(document.activeElement)) root.focus({ preventScroll: true });
  }, [entry.path]);

  /**
   * 本文の欄の上端から gap（px）だけ下に、topOf の答える位置が来るようにスクロールし、しばらく保つ。
   * topOf は、合わせたいものの上端の、ウィンドウの中での位置を返す。
   */
  const holdAt = (topOf: () => number | null | undefined, gap: number) =>
    keepAligned(() => {
      const el = contentRef.current;
      const top = topOf();
      if (!el || top == null) return;
      const delta = top - el.getBoundingClientRect().top - gap;
      if (Math.abs(delta) >= 1) el.scrollTop += delta;
    });

  // 移動するたびに、その項目で読んでいた位置へ合わせる（新しく開いたノートなら先頭）。
  // 本文が読み込まれ、関連ノートのカードに合わせるときはそれも届いてから合わせる。
  // 同じノートへ戻った場合は読み直しが起きないので、その場で合わせる。
  const editorRef = useRef<EditorHandle>(null);
  const pendingSpot = useRef<ScrollSpot | null>(null);
  const bodyReady = useRef(false);
  const shownPath = useRef<string | null>(null);
  const restoreSpot = () => {
    const el = contentRef.current;
    const spot = pendingSpot.current;
    if (!el || !spot || !bodyReady.current) return;
    const { at, top } = spot;
    if (!related && (at ? at.area === "related" : top > 0)) return;
    pendingSpot.current = null;
    el.scrollTop = top;
    if (at) {
      holdAt(
        () => (at.area === "body" ? editorRef.current?.lineTop(at.pos) : relatedCardTop(relatedRef.current, at.key)),
        -at.offset,
      );
    }
  };
  const handleBodyLoaded = (path: string) => {
    // 続けて移ったときに、前のノートの知らせが後から届くことがある。
    if (path !== entry.path) return;
    bodyReady.current = true;
    restoreSpot();
  };
  useLayoutEffect(() => {
    pendingSpot.current = history.current.kind === "note" ? history.current.spot : null;
    const samePath = shownPath.current === entry.path;
    shownPath.current = entry.path;
    // まだ無いノートは読み込む本文が無い。
    if (!samePath) bodyReady.current = entry.missing ?? false;
    restoreSpot();
    // 移動（navId）ごとに一度だけ合わせる。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [navId]);
  useLayoutEffect(() => {
    if (related) restoreSpot();
    // 関連ノートが届いたときだけ合わせる。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [related]);

  // 読んでいる位置を、離れるときに履歴から聞けるようにしておく。
  useLayoutEffect(() => {
    trackSpot(() => {
      // 前の位置へ合わせる前にまた離れるなら、その位置のままにする。
      if (pendingSpot.current) return pendingSpot.current;
      const el = contentRef.current;
      if (!el) return { at: null, top: 0 };
      const y = el.getBoundingClientRect().top;
      const line = editorRef.current?.lineAt(y);
      const card = line ? null : relatedCardAt(relatedRef.current, y);
      return {
        at: line ? { area: "body", ...line } : card ? { area: "related", ...card } : null,
        top: el.scrollTop,
      };
    });
    return () => trackSpot(null);
  }, [trackSpot]);

  // Ctrl + / で、本文の中を探す入力欄を出す。入力欄や編集画面の中でも効かせる。本文の無いノートと、
  // ダイアログや画像ビューアが重なっている間は何もしない。
  const missing = entry.missing ?? false;
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "/" || !e.ctrlKey || e.altKey || e.shiftKey || e.metaKey || e.isComposing) return;
      e.preventDefault();
      if (missing || !bodyReady.current) return;
      if (document.querySelectorAll('[role="dialog"][aria-modal="true"]').length > 1) return;
      pendingSpot.current = null;
      setFindSignal((n) => n + 1);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [missing]);

  // 探す欄を閉じ、フォーカスを本文へ戻す。本文にカーソルを置かずに探していて見つからなければ、
  // この画面に戻すだけにする（開いた直後と同じく、どこにもカーソルの無い状態）。
  const closeFind = useCallback(() => {
    setFindSignal(0);
    if (!editorRef.current?.endFind()) rootRef.current?.focus({ preventScroll: true });
  }, []);

  // Esc で、探す欄を出していればそれを閉じ、出していなければ一覧へ戻る。画像ビューアを開いている間は、
  // ビューアが先に受けて止める。本文の入力補完を閉じるなど、エディタが使った Esc と、日本語入力の
  // 変換を取り消す Esc では動かさない。
  const finding = findSignal > 0;
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing) return;
      if (finding) closeFind();
      else onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [finding, closeFind, onClose]);

  // 目次から、見出しや関連ノートのグループへ移る。前の位置に合わせる途中なら、そちらはやめる。
  const jumpToHeading = ({ pos }: Heading) => {
    pendingSpot.current = null;
    holdAt(() => editorRef.current?.lineTop(pos), JUMP_GAP);
  };
  const jumpToGroup = (index: number) => {
    pendingSpot.current = null;
    holdAt(() => relatedGroupTop(relatedRef.current, index), JUMP_GAP);
  };

  return (
    <div
      ref={rootRef}
      className="fixed inset-0 z-[100] outline-hidden"
      role="dialog"
      aria-modal="true"
      // フォーカスを受けられるようにするが、Tab でたどる順には入れない。
      tabIndex={-1}
    >
      <div className="flex size-full flex-col overflow-hidden bg-canvas">
        {/* ---- ヘッダー ----
            左と上の余白は、一覧の画面のヘッダー（App）とそろえる。履歴の一覧が本文に隠れないよう、手前に重ねる。 */}
        <header className="relative z-10 flex shrink-0 items-start gap-3 border-b border-line bg-surface px-4.5 py-1.5">
          <HistoryNav items={history.items} index={history.index} onGo={goHistory} onHome={onHome} />
          <h2 className="m-0 min-w-0 flex-1 py-1 text-base leading-6 wrap-anywhere" title={entry.path}>
            {entry.title}
          </h2>
          {/* まだ無いノートは一覧に無いので、ピン留めも名前の変更も削除もできない。 */}
          {!entry.missing && (
            <div className="-mr-1.5 flex shrink-0 items-center text-ink-muted">
              <Button
                variant="ghost"
                className={`${ICON_BUTTON} ${pinned ? "bg-accent-soft text-accent-ink" : "hover:text-ink"}`}
                aria-pressed={pinned}
                aria-label={pinned ? "ピン留めを外す" : "ピン留め"}
                title={pinned ? "ピン留め中（クリックで外す）" : "ピン留め（一覧の先頭に出す）"}
                onClick={() => onTogglePin(!pinned)}
              >
                <MapPinIcon className="size-4" aria-hidden="true" />
              </Button>
              <Button
                variant="ghost"
                className={`${ICON_BUTTON} hover:text-ink`}
                aria-label="名前を変更"
                title="名前を変更（このノートを指す [[タグ]] とリンクも書き換える）"
                onClick={onRename}
              >
                <PencilIcon className="size-4" aria-hidden="true" />
              </Button>
              <Button
                variant="ghost"
                className={`${ICON_BUTTON} hover:text-ink`}
                aria-label="削除"
                title="削除（ファイルをごみ箱へ移す）"
                onClick={onDelete}
              >
                <TrashIcon className="size-4" aria-hidden="true" />
              </Button>
            </div>
          )}
        </header>

        <div className="flex min-h-0 flex-1">
          {/* ---- 目次 ---- */}
          <TableOfContents
            headings={headings}
            groups={related?.groups ?? []}
            onHeading={jumpToHeading}
            onGroup={jumpToGroup}
          />

          {/* ---- 本文。探す欄は本文と左右の端をそろえて上に置き、スクロールさせない ---- */}
          <div className="flex min-w-0 flex-1 flex-col">
            {finding && (
              <FindBar
                signal={findSignal}
                status={findStatus}
                onStart={() => editorRef.current?.startFind(contentRef.current?.getBoundingClientRect().top ?? 0) ?? ""}
                onFind={(query) => editorRef.current?.find(query)}
                onStep={(delta) => editorRef.current?.findStep(delta)}
                onClose={closeFind}
              />
            )}
            <div
              ref={contentRef}
              // キー操作で移った関連ノートのカードの、フォーカスの印が端で切れないよう、少し空けて止める。
              className="min-h-0 flex-1 scroll-py-2 overflow-auto"
            >
              <div
                // 関連ノートのグリッドは本文より広く取り、カードを横に多く並べる。
                className="mx-auto flex min-h-full max-w-243 flex-col items-center px-5 pt-4 pb-8"
              >
                {/* 本文の 1 行が長くなりすぎないよう、横幅は本文の最大幅
                    （全角 38 文字 = 18px × 38 = 42.75rem = 171）で止める。 */}
                <div className="w-full max-w-171">
                  {entry.missing ? (
                    <MissingNoteNotice entry={entry} onCreate={onCreateNote} />
                  ) : (
                    <NoteEditor
                      entry={entry}
                      onFollowLink={onFollowLink}
                      missingLinks={missingLinks}
                      onFollowTag={onFollowTag}
                      missingTags={missingTags}
                      onOpenImage={openImage}
                      onError={onError}
                      onLoaded={handleBodyLoaded}
                      onBodyChange={countBody}
                      onOutlineChange={setHeadings}
                      onFindChange={setFindStatus}
                      onExitBottom={enterRelated}
                      focusEndSignal={focusEndSignal}
                      ref={editorRef}
                    />
                  )}
                </div>
                {/* 関連ノートは本文の下にグリッドで並べ、本文と一緒にスクロールする。
                    読み込み中は出さず、「無い」表示が一瞬出るのを避ける。 */}
                {related && (
                  <aside ref={relatedRef} className="mt-14 w-full border-t border-line pt-6" aria-label="関連ノート">
                    <RelatedNotes
                      related={related}
                      noteName={entry.name.slice(0, entry.name.length - entry.ext.length)}
                      onOpen={openRelated}
                      onFollowTag={followTag}
                      onExitTop={leaveRelated}
                    />
                  </aside>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* ---- 文字数のフッター。数え終わるまでも場所は空けておき、本文の欄の高さを変えない ---- */}
        {!entry.missing && (
          <footer className="flex h-6.5 shrink-0 items-center justify-end border-t border-line bg-surface px-5 text-xs tabular-nums text-ink-faint">
            {charCount !== null && `${charCount.toLocaleString()} 文字`}
          </footer>
        )}
      </div>

      {image && <ImagePreview path={image.path} alt={image.alt} onClose={closeImage} />}
    </div>
  );
}

/**
 * 本文の文字数を数える。改行は数えない。
 * 絵文字や結合文字が 2 文字以上に数えられないよう、見た目の 1 文字（書記素）ごとに数える。
 */
function countChars(source: string): number {
  const text = source.replace(/\r?\n/g, "");
  return [...new Intl.Segmenter("ja", { granularity: "grapheme" }).segment(text)].length;
}

/**
 * まだ無いノートで、本文の代わりに出す案内。md ファイルを作ると、このノートが
 * そのまま編集画面に切り替わる。
 */
function MissingNoteNotice({ entry, onCreate }: { entry: Entry; onCreate: (entry: Entry) => Promise<void> }) {
  const [creating, setCreating] = useState(false);
  return (
    <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed border-line px-6 py-10 text-center">
      <p className="m-0 text-base font-semibold text-ink">このノートはまだありません</p>
      <p className="m-0 text-sm text-ink-muted">
        「{entry.name}」を作ると、ここで本文を書けるようになります。
        下に、このノートを指しているノートが並びます。
      </p>
      <Button
        variant="primary"
        disabled={creating}
        onClick={() => {
          setCreating(true);
          void onCreate(entry).finally(() => setCreating(false));
        }}
      >
        <DocumentPlusIcon className="size-4" aria-hidden="true" />
        md ファイルを作成する
      </Button>
    </div>
  );
}
