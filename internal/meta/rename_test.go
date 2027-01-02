package meta

import (
	"strings"
	"testing"
)

// linksToNote は、テストで名前を変えるノート note.md を指すリンクかを判定する。
// 本物では呼び出し側がリンク元の位置から解決するが、ここでは書かれたパスで決めうちにする。
func linksToNote(link string) bool {
	switch strings.ToLower(link) {
	case "note.md", "./note.md", "/note.md", "../wiki/note.md", "note.markdown", "./my note.md", "./[[note]]/../note.md":
		return true
	}
	return false
}

func TestRenameRefsRewrite(t *testing.T) {
	cases := []struct {
		name string
		old  string
		new  string
		self bool
		in   string
		want string
	}{
		{
			name: "タグ",
			in:   "[[note]] と [[ Note ]] と [[notes]] と [[other]]\n",
			want: "[[newnote]] と [[newnote]] と [[notes]] と [[other]]\n",
		},
		{
			name: "リンクの行き先と表示文字",
			in:   "[note](./note.md) [詳しく](note.md#節) [note.md](/note.md) [Note](../wiki/note.md)\n",
			want: "[newnote](./newnote.md) [詳しく](newnote.md#節) [newnote.md](/newnote.md) [newnote](../wiki/newnote.md)\n",
		},
		{
			name: "拡張子とタイトルはそのまま",
			in:   "[note](note.markdown \"題\") [ note ](<./note.md>)\n",
			want: "[newnote](newnote.markdown \"題\") [ newnote ](<./newnote.md>)\n",
		},
		{
			name: "ほかのノートへのリンクと画像は触らない",
			in:   "[note](./other.md) ![note](./note.md) [note](https://example.com/note.md)\n",
			want: "[note](./other.md) ![note](./note.md) [note](https://example.com/note.md)\n",
		},
		{
			name: "コードの中は触らない",
			in:   "`[[note]]` [[note]]\n```\n[[note]] [note](./note.md)\n```\n~~~\n[[note]]\n~~~\n",
			want: "`[[note]]` [[newnote]]\n```\n[[note]] [note](./note.md)\n```\n~~~\n[[note]]\n~~~\n",
		},
		{
			name: "表示文字やタイトルにコードを含むリンク",
			in:   "[`note` の説明](note.md) と [`note`](./note.md) と [a `]` b](note.md \"`題`\") と `x` [note](note.md) [[note]]\n",
			want: "[`note` の説明](newnote.md) と [`note`](./newnote.md) と [a `]` b](newnote.md \"`題`\") と `x` [newnote](newnote.md) [[newnote]]\n",
		},
		{
			name: "コードの一部だけがリンクに見えるものは触らない",
			in:   "`[note`](note.md) [note`](note.md)` [`x`](other.md) ![`x`](note.md)\n",
			want: "`[note`](note.md) [note`](note.md)` [`x`](other.md) ![`x`](note.md)\n",
		},
		{
			// 行き先とタグの範囲が重なるときは、行き先の書き換えを優先する。
			name: "リンクの行き先の途中とタイトルにあるタグ",
			in:   "[x](./[[note]]/../note.md) [y](note.md \"[[note]]\")\n",
			want: "[x](./[[note]]/../newnote.md) [y](newnote.md \"[[newnote]]\")\n",
		},
		{
			name: "Front Matter の中は触らない",
			in:   "---\ntags: [[note]]\n---\n[[note]]\n",
			want: "---\ntags: [[note]]\n---\n[[newnote]]\n",
		},
		{
			name: "空白を含む名前は % で書く",
			new:  "new note",
			in:   "[note](./note.md) [note](./other%20note.md) [[note]]\n",
			want: "[new note](./new%20note.md) [note](./other%20note.md) [[new note]]\n",
		},
		{
			name: "% で書かれた名前は新しい名前も % で書く",
			old:  "my note",
			new:  "日本語",
			in:   "[my note](./my%20note.md)\n",
			want: "[日本語](./%E6%97%A5%E6%9C%AC%E8%AA%9E.md)\n",
		},
		{
			name: "自身の見出し",
			self: true,
			in:   "# note\r\n\r\n## note\r\n[[note]]\r\n",
			want: "# newnote\r\n\r\n## note\r\n[[newnote]]\r\n",
		},
		{
			name: "自身の見出しより前にあるコードは触らない",
			self: true,
			in:   "```sh\n# note\n```\n\n# note\n",
			want: "```sh\n# note\n```\n\n# newnote\n",
		},
		{
			name: "入れ子のコードブロックの中は触らず、その後ろは書き換える",
			self: true,
			in:   "````md\n```\n# note\n[[note]] [note](note.md)\n````\n\n# note\n\n[[note]]\n",
			want: "````md\n```\n# note\n[[note]] [note](note.md)\n````\n\n# newnote\n\n[[newnote]]\n",
		},
		{
			name: "リストの記号と同じ行で始まるコードの中は触らず、その後ろは書き換える",
			in:   "- ```md\n  [[note]] [note](note.md)\n  ```\n- [[note]]\n",
			want: "- ```md\n  [[note]] [note](note.md)\n  ```\n- [[newnote]]\n",
		},
		{
			name: "引用の中のコードは触らず、引用の本文と後ろは書き換える",
			in:   "> [[note]]\n>\n> ```md\n> [[note]] [note](note.md)\n\n[[note]]\n",
			want: "> [[newnote]]\n>\n> ```md\n> [[note]] [note](note.md)\n\n[[newnote]]\n",
		},
		{
			name: "自身に見出しが無ければコードも触らない",
			self: true,
			in:   "```sh\n# note\n```\n",
			want: "```sh\n# note\n```\n",
		},
		{
			name: "自身でも見出しが名前と違えば触らない",
			self: true,
			in:   "# ノートの説明\n",
			want: "# ノートの説明\n",
		},
		{
			name: "ほかのノートの見出しは触らない",
			in:   "# note\n",
			want: "# note\n",
		},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			r := RenameRefs{OldName: "note", NewName: "newnote", LinksTo: linksToNote, Self: c.self}
			if c.old != "" {
				r.OldName = c.old
			}
			if c.new != "" {
				r.NewName = c.new
			}
			got, changed := r.Rewrite([]byte(c.in))
			if string(got) != c.want {
				t.Fatalf("書き換え結果が違う\n got: %q\nwant: %q", got, c.want)
			}
			if changed != (c.in != c.want) {
				t.Fatalf("changed = %v", changed)
			}
		})
	}
}
