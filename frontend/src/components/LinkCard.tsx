/**
 * Markdown 本文に URL だけを書いた行を、リンク先の OGP をもとにしたカードとして描く。
 *
 * 取得は Go 側で行う（WebView からは CORS で他サイトの HTML を読めないため）。
 * YouTube は動画のサムネイルを上に置き、X は投稿の本文（プロフィールなら自己紹介とアイコン）を主役に、
 * それ以外のページはタイトル・説明・画像を横に並べる。
 * 続けて書いた URL のカード（compact）は、横に並べられるよう、どの種類も同じ形で小さく描く。
 *
 * 取得できなかったときは、カードにせずただのリンクを出す。compact なら、URL だけを載せたカードを出す。
 */

import { useEffect, useState, type ReactNode } from "react";
import { GlobeAltIcon } from "@heroicons/react/20/solid";
import { BrowserOpenURL } from "../../wailsjs/runtime/runtime";
import { getLinkPreview, type LinkPreview } from "../api/taggo";
import { safeDecodeURI } from "../links";

interface Props {
  url: string;
  /** 横に並べるための小さいカードにするか。 */
  compact?: boolean;
}

/**
 * 取得済みのプレビュー。本文を読み直すとカードも作り直されるので、
 * ここに覚えておいて、2 回目以降は読み込み中の表示を挟まずに出す。
 * 失敗は覚えない。一時的な失敗なら、次に開いたときにやり直せるように。
 */
const loaded = new Map<string, LinkPreview>();
const inflight = new Map<string, Promise<LinkPreview>>();

function loadPreview(url: string): Promise<LinkPreview> {
  let p = inflight.get(url);
  if (!p) {
    p = getLinkPreview(url)
      .then((preview) => {
        loaded.set(url, preview);
        return preview;
      })
      .finally(() => inflight.delete(url));
    inflight.set(url, p);
  }
  return p;
}

type State = { status: "loading" } | { status: "ok"; preview: LinkPreview } | { status: "error" };

function initialState(url: string): State {
  const preview = loaded.get(url);
  return preview ? { status: "ok", preview } : { status: "loading" };
}

/** カードの外枠。クリックで OS の既定のブラウザに開かせる。 */
function Frame({ url, className, children }: { url: string; className: string; children: ReactNode }) {
  return (
    <a
      href={url}
      title={url}
      rel="noreferrer"
      className={`not-prose flex overflow-hidden rounded-lg border border-line bg-surface text-ink no-underline transition hover:border-line-strong hover:bg-sunken focus-visible:ring-3 focus-visible:ring-accent-soft focus-visible:outline-hidden ${className}`}
      onClick={(e) => {
        // target="_blank" に任せると WebView が自前のウィンドウを開いてしまう。
        e.preventDefault();
        BrowserOpenURL(url);
      }}
    >
      {children}
    </a>
  );
}

/** 秒を「5:38:05」「6:09」の形にする。 */
function clock(seconds: number): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const h = Math.floor(seconds / 3600);
  const m = Math.floor(seconds / 60) % 60;
  return `${h > 0 ? `${h}:${pad(m)}` : m}:${pad(seconds % 60)}`;
}

/** カード下部のサイト名。動画の途中から再生する URL なら、その位置（start 秒）を添える。 */
function Site({ name, extra, start }: { name?: string; extra?: string; start?: number }) {
  return (
    <span className="flex min-w-0 items-center gap-1 text-xs text-ink-faint">
      <GlobeAltIcon className="size-3.5 shrink-0" aria-hidden="true" />
      <span className="truncate">{[name, extra].filter(Boolean).join(" · ")}</span>
      {start ? (
        <span className="ml-1 shrink-0 rounded bg-accent-soft px-1.5 text-accent-ink tabular-nums">
          {clock(start)} から
        </span>
      ) : null}
    </span>
  );
}

/** 画像。読み込めなければ何も出さない。 */
function Thumbnail({ src, className }: { src: string; className: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  return (
    <img
      src={src}
      alt=""
      loading="lazy"
      referrerPolicy="no-referrer"
      className={`object-cover ${className}`}
      onError={() => setFailed(true)}
    />
  );
}

/**
 * YouTube の動画のカード。
 *
 * サムネイルは、どの動画にもある 480×360 の画像の幅に合わせ、本文の幅まで引き伸ばさずに
 * 左右の中央へ置く。
 * 482px は、その幅に左右の枠線を足したもの。
 */
function YouTubeCard({ preview }: { preview: LinkPreview }) {
  return (
    <Frame url={preview.url} className="mx-auto my-2 max-w-[482px] flex-col">
      {preview.image && <Thumbnail src={preview.image} className="aspect-video w-full bg-sunken" />}
      <span className="flex flex-col gap-1 px-4 py-3">
        <span className="line-clamp-2 text-base font-semibold">{preview.title}</span>
        <Site name={preview.siteName} extra={preview.author} start={preview.start} />
      </span>
    </Frame>
  );
}

function XCard({ preview }: { preview: LinkPreview }) {
  return (
    <Frame url={preview.url} className="my-2 gap-4 px-4 py-3">
      {/* 画像があるのはプロフィールだけ。アイコンなので、X と同じく丸く切り抜く。 */}
      {preview.image && <Thumbnail src={preview.image} className="size-20 shrink-0 rounded-full bg-sunken" />}
      <span className="flex min-w-0 flex-1 flex-col gap-2">
        <span className="flex min-w-0 items-baseline gap-1.5">
          <span className="truncate text-sm font-semibold">{preview.title}</span>
          {preview.author && <span className="truncate text-xs text-ink-muted">{preview.author}</span>}
        </span>
        {preview.description && (
          <span className="line-clamp-6 text-sm leading-relaxed whitespace-pre-wrap">{preview.description}</span>
        )}
        <Site name={preview.siteName} />
      </span>
    </Frame>
  );
}

function PageCard({ preview }: { preview: LinkPreview }) {
  return (
    <Frame url={preview.url} className="my-2 items-stretch">
      <span className="flex min-w-0 flex-1 flex-col gap-1 px-4 py-3">
        <span className="line-clamp-2 text-base font-semibold">{preview.title}</span>
        {preview.description && (
          <span className="line-clamp-2 text-sm leading-relaxed text-ink-muted">{preview.description}</span>
        )}
        <span className="mt-auto pt-1">
          <Site name={preview.siteName} />
        </span>
      </span>
      {preview.image && (
        // OGP 画像は 1.91:1 が標準。カードの高さに合わせて切り抜く。
        <Thumbnail
          src={preview.image}
          className="aspect-[1.91/1] w-[34%] max-w-60 shrink-0 self-center border-l border-line"
        />
      )}
    </Frame>
  );
}

/**
 * 横に並べる小さいカード。種類によらず、左に画像、右にタイトルとサイト名を置く。
 * X の投稿は、投稿者の名前だけでは何の投稿か分からないので、本文も出す。
 */
function CompactCard({ preview }: { preview: LinkPreview }) {
  const isX = preview.kind === "x";
  return (
    <Frame url={preview.url} className="min-h-20 items-center gap-3 px-3 py-2">
      {preview.image && (
        <Thumbnail
          src={preview.image}
          className={`shrink-0 bg-sunken ${isX ? "size-14 rounded-full" : "aspect-video h-14 rounded"}`}
        />
      )}
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="line-clamp-2 text-sm font-semibold wrap-anywhere">{preview.title}</span>
        {/* X で画像があるのはプロフィールだけ。 */}
        {isX && !preview.image && preview.description && (
          <span className="line-clamp-2 text-xs">{preview.description}</span>
        )}
        <Site name={preview.siteName} extra={preview.author} start={preview.start} />
      </span>
    </Frame>
  );
}

/** 取得できなかったときに、カードの代わりに出すただのリンク。 */
function PlainLink({ url }: { url: string }) {
  return (
    <a
      href={url}
      className="text-accent-ink underline"
      onClick={(e) => {
        e.preventDefault();
        BrowserOpenURL(url);
      }}
    >
      {url}
      <span className="ml-0.5 inline-block text-[0.8em]">↗</span>
    </a>
  );
}

/** 取得できなかった URL を小さいカードに出すときの内容。並びの中で、そこだけ形が崩れないようにする。 */
function bareLink(url: string): LinkPreview {
  const address = url.replace(/^https?:\/\//i, "");
  return { url, kind: "page", title: safeDecodeURI(address), siteName: address.split(/[/?#]/)[0] };
}

export function LinkCard({ url, compact }: Props) {
  const [state, setState] = useState<State>(() => initialState(url));

  useEffect(() => {
    setState(initialState(url));
    if (loaded.has(url)) return;

    let cancelled = false;
    loadPreview(url)
      .then((preview) => {
        if (!cancelled) setState({ status: "ok", preview });
      })
      .catch(() => {
        if (!cancelled) setState({ status: "error" });
      });
    return () => {
      cancelled = true;
    };
  }, [url]);

  if (state.status === "error") {
    return compact ? <CompactCard preview={bareLink(url)} /> : <PlainLink url={url} />;
  }
  if (state.status === "loading") {
    return (
      <Frame
        url={url}
        className={`flex-col gap-1 ${compact ? "min-h-20 justify-center px-3 py-2" : "my-2 px-4 py-3"}`}
      >
        <span className="text-sm text-ink-muted">リンク先を読み込み中…</span>
        <span className="truncate text-xs text-ink-faint">{url}</span>
      </Frame>
    );
  }

  const { preview } = state;
  if (compact) return <CompactCard preview={preview} />;
  switch (preview.kind) {
    case "youtube":
      return <YouTubeCard preview={preview} />;
    case "x":
      return <XCard preview={preview} />;
    default:
      return <PageCard preview={preview} />;
  }
}
