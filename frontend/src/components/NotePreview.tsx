/**
 * カードの上部に出すノートの中身。一覧のカードと、関連ページのカードで共有する。
 *
 * 本文で画像か YouTube 動画を使っていれば、その最初のもののサムネイルを、
 * そうでなければ本文の抜粋を出す。抜粋の欄の高さと行数は、カード（Card）に合わせてある。
 */

import { useState } from "react";
import { PlayIcon } from "@heroicons/react/16/solid";
import { imageURL, type Entry } from "../api/taggo";
import { resolveLocalPath } from "../notePath";

/** 中身を出すのに要るノートの情報。 */
export type PreviewSource = Pick<Entry, "path" | "relPath" | "title" | "preview" | "thumbnail">;

interface Props {
  note: PreviewSource;
}

export function NotePreview({ note }: Props) {
  if (note.thumbnail) {
    return <Thumbnail key={note.thumbnail} note={note} thumbnail={note.thumbnail} />;
  }
  return <Excerpt note={note} />;
}

/**
 * 本文の抜粋。抜粋は見出しから始まることが多く、そのままではすぐ下のタイトルと同じ文字が
 * 並ぶので、頭のタイトルは省く。
 */
function Excerpt({ note }: { note: PreviewSource }) {
  const { title, preview = "" } = note;
  const repeated = preview === title || preview.startsWith(`${title} `);
  const text = repeated ? preview.slice(title.length).trimStart() : preview;
  return (
    <span className="line-clamp-4 m-2.5 text-xs leading-relaxed wrap-anywhere text-ink-muted">
      {text || "（本文なし）"}
    </span>
  );
}

/** Go 側が YouTube 動画から組み立てたサムネイルの URL。 */
const YOUTUBE_THUMBNAIL_RE = /^https:\/\/i\.ytimg\.com\//;

/**
 * 本文で最初に使われている画像か、YouTube 動画のサムネイル。
 * フォルダ内の画像は taggo の配信 URL で読み込む。読み込めなければ
 * （フォルダの外・画像でない など）本文の抜粋に戻す。
 */
function Thumbnail({ note, thumbnail }: { note: PreviewSource; thumbnail: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <Excerpt note={note} />;

  const localPath = resolveLocalPath(thumbnail, note);
  const src = localPath === null ? thumbnail : imageURL(localPath);
  return (
    <>
      <img
        src={src}
        alt=""
        loading="lazy"
        decoding="async"
        draggable={false}
        className="size-full object-cover"
        onError={() => setFailed(true)}
      />
      {YOUTUBE_THUMBNAIL_RE.test(thumbnail) && (
        <span className="absolute inset-0 grid place-items-center" aria-hidden="true">
          <span className="grid size-9 place-items-center rounded-full bg-black/60 text-white">
            <PlayIcon className="ml-0.5 size-4.5" />
          </span>
        </span>
      )}
    </>
  );
}
