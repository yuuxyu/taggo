/**
 * 検索語と同じ名前のタグを表すノートがまだ無いときに、検索結果の上へ出す帯。
 *
 * 検索語と同じ名前のノートがあれば結果の先頭に出るので、出ないときは
 * そのノートがまだ無いということ。その場で md ファイルを作れるようにする。
 */

import { useState } from "react";
import { DocumentPlusIcon } from "@heroicons/react/20/solid";
import type { Entry } from "../api/taggo";
import { Button } from "./Button";

interface Props {
  /** タグを表すまだ無いノート（tagNote が返したもの）。 */
  note: Entry;
  /** md ファイルを作り、そのノートを編集画面で開く。 */
  onCreate: (note: Entry) => Promise<void>;
}

export function NewTagNoteBar({ note, onCreate }: Props) {
  const [creating, setCreating] = useState(false);
  return (
    <div className="mx-4.5 mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border border-dashed border-line px-3 py-2 text-xs text-ink-muted">
      <span className="min-w-60 flex-1">
        「<strong className="text-ink">{note.title}</strong>」のノートはまだありません。
        作ると、このタグを表すノートとして一覧の先頭に出ます（検索バーで Enter を押しても作れます）。
      </span>
      <Button
        variant="primary"
        disabled={creating}
        onClick={() => {
          setCreating(true);
          void onCreate(note).finally(() => setCreating(false));
        }}
      >
        <DocumentPlusIcon className="size-4" aria-hidden="true" />
        {note.name} を作成する
      </Button>
    </div>
  );
}
