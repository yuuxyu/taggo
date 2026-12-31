package meta

import (
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

func writeTemp(t *testing.T, name, content string) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), name)
	if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
		t.Fatalf("テストファイルの作成に失敗: %v", err)
	}
	return path
}

func TestMarkdownRead(t *testing.T) {
	path := writeTemp(t, "note.md", `# ここから本文

本文の 1 行目です。[別のノート](./other.md) と [参照先](sub/ref.markdown) を参照。[[golang]] の話。

`+"```go\nfmt.Println(\"コードは抜粋に含めない\")\n```"+`

締めの行。[[開発メモ]]
`)

	got, err := readMarkdown(path)
	if err != nil {
		t.Fatalf("Markdown の読み取りに失敗: %v", err)
	}
	if want := []string{"golang", "開発メモ"}; !reflect.DeepEqual(got.Tags, want) {
		t.Fatalf("タグが一致しない: got %v, want %v", got.Tags, want)
	}
	if got.Title != "ここから本文" {
		t.Fatalf("タイトルが見出しから取れていない: %q", got.Title)
	}
	if want := []string{"./other.md", "sub/ref.markdown"}; !reflect.DeepEqual(got.Links, want) {
		t.Fatalf("リンクが一致しない: got %v, want %v", got.Links, want)
	}
	if strings.Contains(got.Preview, "コードは抜粋に含めない") {
		t.Fatalf("コードブロックが抜粋に混ざっている: %q", got.Preview)
	}
	if !strings.Contains(got.Preview, "本文の 1 行目です") {
		t.Fatalf("本文が抜粋に入っていない: %q", got.Preview)
	}
	if strings.Contains(got.Preview, "](") || strings.Contains(got.Preview, "[[") {
		t.Fatalf("リンクの記法が抜粋に残っている: %q", got.Preview)
	}
	if !strings.Contains(got.Preview, "別のノート") || !strings.Contains(got.Preview, "golang の話") {
		t.Fatalf("リンクやタグの表示文字が抜粋から消えている: %q", got.Preview)
	}
}

// 先頭の「---」で囲んだブロック（ほかのツールの Front Matter）は、中身を読まずに本文から外すこと。
// tags: や title: を書いてあっても、タグや見出しにはならない。
func TestMarkdownIgnoresFrontMatter(t *testing.T) {
	path := writeTemp(t, "note.md", "---\ntags: [golang]\ntitle: 使わないタイトル\n---\n\n本文だけ。[[本文のタグ]]\n")
	info, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	e, err := Read(path, info)
	if err != nil {
		t.Fatalf("読み取りに失敗: %v", err)
	}
	if !reflect.DeepEqual(e.Tags, []string{"本文のタグ"}) {
		t.Fatalf("Front Matter の tags: がタグになっている: %v", e.Tags)
	}
	if e.Title != "note.md" {
		t.Fatalf("Front Matter の title: が見出しになっている: %q", e.Title)
	}
	if e.Preview != "本文だけ。本文のタグ" {
		t.Fatalf("Front Matter が抜粋に混ざっている: %q", e.Preview)
	}
}

func TestStripFrontMatter(t *testing.T) {
	cases := map[string]struct{ in, want string }{
		"あり":         {"---\na: 1\n---\n本文\n", "本文\n"},
		"CRLF":       {"---\r\na: 1\r\n---\r\n本文\r\n", "本文\r\n"},
		"... で閉じる":   {"---\na: 1\n...\n本文\n", "本文\n"},
		"閉じていない":     {"---\n本文\n", "---\n本文\n"},
		"先頭ではない":     {"本文\n---\na\n---\n", "本文\n---\na\n---\n"},
		"YAML でなくても": {"---\n: [壊れた\n---\n本文\n", "本文\n"},
	}
	for name, c := range cases {
		if got := string(StripFrontMatter([]byte(c.in))); got != c.want {
			t.Errorf("%s: got %q, want %q", name, got, c.want)
		}
	}
}

func TestMarkdownExcerptSkipsTableMarkup(t *testing.T) {
	path := writeTemp(t, "table.md", `# 表のあるノート

| 形式 | 保存先 |
| --- | --- |
| Markdown | 本文 |
`)

	got, err := readMarkdown(path)
	if err != nil {
		t.Fatalf("読み取りに失敗: %v", err)
	}
	if strings.Contains(got.Preview, "---") || strings.Contains(got.Preview, "|") {
		t.Fatalf("表の記号が抜粋に残っている: %q", got.Preview)
	}
	if !strings.Contains(got.Preview, "保存先") {
		t.Fatalf("表のセルの中身が抜粋に入っていない: %q", got.Preview)
	}
}

func TestNoteLinks(t *testing.T) {
	body := []byte(`[通常リンク](./sub/別のノート.md) と
[アンカー付き](other.markdown#見出し) と [空白入り](note%20a.md)。
外部は対象外: [web](https://example.com/page.md)。
画像も対象外: ![図](./img/a.png)、![md風](./x.md)。
Markdown 以外へのリンクも対象外: [メモ帳](./memo.txt)。
[[タグ]] はタグとして読むので、リンクには含めない: [[別のノート]]。
同じ行き先は 1 回だけ: [再掲](./SUB/別のノート.md)。
`)

	// 行き先はパスのまま残す。どのノートを指すかの解決は store 側。
	want := []string{"./sub/別のノート.md", "other.markdown", "note a.md"}
	if got := noteLinks(body); !reflect.DeepEqual(got, want) {
		t.Fatalf("リンクの抽出が一致しない: got %v, want %v", got, want)
	}
}

// コードブロックの中の「#」で始まる行（シェルのコメントなど）を、見出しとして読まないこと。
func TestParseTitleIgnoresCodeBlocks(t *testing.T) {
	cases := []struct {
		name string
		body string
		want string
	}{
		{"見出しが無い", "手順。\n\n```sh\n# install\nmake\n```\n", ""},
		{"見出しより前にコードがある", "~~~sh\n# install\n~~~\n\n# 手順 #\n", "手順"},
		{"CRLF", "```sh\r\n# install\r\n```\r\n\r\n## 手順\r\n", "手順"},
		{"見出しの中のインラインコードは残す", "# `make` の使い方\n", "`make` の使い方"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if got := Parse([]byte(c.body)).Title; got != c.want {
				t.Fatalf("見出しが違う: got %q, want %q", got, c.want)
			}
		})
	}
}

// コードブロックの中に、例として書いたコードブロックの記号があっても、外側の終わりまでをコードとして読むこと。
func TestParseNestedCodeBlocks(t *testing.T) {
	const inner = "# 例\n[[例]] [例](example.md) ![](example.png)\n"
	cases := []struct {
		name string
		code string
	}{
		{"長い記号で囲む", "````md\n```sh\n" + inner + "```\n" + inner + "````\n"},
		{"別の記号で囲む", "~~~md\n```\n" + inner + "~~~\n"},
		{"言語名の付いた行では終わらない", "```md\n```sh\n" + inner + "```\n"},
		{"深く字下げした記号では終わらない", "```md\n- 項目\n\n    ```\n" + inner + "```\n"},
		{"長い記号で終わる", "```md\n" + inner + "`````  \n"},
		{"字下げしたコードブロック", "- 項目\n\n    ````md\n    ```\n    # 例\n    [[例]]\n    ````\n"},
		{"CRLF", strings.ReplaceAll("````md\n```\n"+inner+"````\n", "\n", "\r\n")},
		{"1 行に収まるコードは始まりにしない", "```[[例]]```\n"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			checkCodeSkipped(t, c.code)
		})
	}
}

// リストの記号と同じ行で始まるコードブロックも、終わりまでをコードとして読むこと。
func TestParseCodeBlocksInListItems(t *testing.T) {
	const inner = "[[例]] [例](example.md) ![](example.png)\n"
	cases := []struct {
		name string
		code string
	}{
		{"箇条書き", "- ```sh\n  " + inner + "  ```\n"},
		{"番号", "10. ~~~\n    " + inner + "    ~~~\n"},
		{"入れ子のリスト", "* 1) ```\n     " + inner + "     ```\n"},
		{"記号の後ろがタブ", "-\t```\n\t" + inner + "\t```\n"},
		{"入れ子のコードブロック", "- ````md\n  ```\n  " + inner + "  ````\n"},
		{"続く項目", "- ```\n  " + inner + "  ```\n- ```\n\n  " + inner + "  ```\n"},
		{"閉じないまま項目が終わる", "- ```\n  " + inner + "- ```\n  " + inner},
		{"コードの中にあるリストの記号", "```md\n- ```\n" + inner + "```\n"},
		{"1 行に収まるコードは始まりにしない", "- ```[[例]]```\n"},
		{"記号の後ろに空白が無ければリストではない", "-```\n"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			checkCodeSkipped(t, c.code)
			checkCodeSkipped(t, strings.ReplaceAll(c.code, "\n", "\r\n"))
		})
	}
}

// 引用やリストの項目の中にあるコードブロックを読み、閉じていなくても、その引用や項目が終われば終わりとみなすこと。
func TestParseCodeBlocksInContainers(t *testing.T) {
	const inner = "[[例]] [例](example.md) ![](example.png)\n"
	cases := []struct {
		name string
		code string
	}{
		{"引用", "> ```sh\n> # 例\n> " + inner + "> ```\n"},
		{"空白の無い引用", ">```\n>" + inner + ">```\n"},
		{"入れ子の引用", "> > ~~~\n> > " + inner + "> > ~~~\n"},
		{"引用の中のリスト", "> - ```\n>   " + inner + ">   ```\n"},
		{"リストの中の引用", "- 項目\n\n  > ```\n  > " + inner + "  > ```\n"},
		{"引用が終わる", "> ```\n> " + inner},
		{"内側の引用が終わる", "> > ```\n> > " + inner + ">\n> 引用\n"},
		{"項目の途中の行から始まり、項目が終わる", "- 項目\n\n  ```\n  " + inner + "\n  " + inner + "- 次の項目\n"},
		{"入れ子の項目が終わる", "1. 項目\n   - 項目\n     ```\n     " + inner + "   - 次の項目\n"},
		{"コードの中にある引用の記号", "```\n> ```\n" + inner + "```\n"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			checkCodeSkipped(t, c.code)
			checkCodeSkipped(t, strings.ReplaceAll(c.code, "\n", "\r\n"))
		})
	}
}

// checkCodeSkipped は、code の中からは何も読まず、その後ろの本文は読んでいることを確かめる。
func checkCodeSkipped(t *testing.T, code string) {
	t.Helper()
	got := Parse([]byte(code + "\n# 見出し\n\n[[タグ]] [本文](after.md)\n\n![](after.png)\n"))
	if got.Title != "見出し" {
		t.Errorf("見出しが違う: %q", got.Title)
	}
	if !reflect.DeepEqual(got.Tags, []string{"タグ"}) {
		t.Errorf("タグが違う: %v", got.Tags)
	}
	if !reflect.DeepEqual(got.Links, []string{"after.md"}) {
		t.Errorf("リンクが違う: %v", got.Links)
	}
	if got.Thumbnail != "after.png" {
		t.Errorf("サムネイルが違う: %q", got.Thumbnail)
	}
	if !strings.HasSuffix(got.Preview, "見出し タグ 本文") || strings.Contains(got.Preview, "example") {
		t.Errorf("抜粋が違う: %q", got.Preview)
	}
}

// コードの中に書いたリンクは、リンクとして読まないこと。名前の変更（RenameRefs）もコードの中は
// 書き換えないので、読むとリンク元に数えたまま、行き先の名前だけが古くなる。
func TestParseIgnoresLinksInCode(t *testing.T) {
	body := strings.Join([]string{
		"# 見出し",
		"",
		"[前](before.md) と `[インライン](inline.md)` と [`code` の説明](label.md)。",
		"",
		"```md",
		"[コードブロック](fence.md)",
		"```",
		"",
		"~~~",
		"[波線のコードブロック](tilde.md)",
		"~~~",
		"",
		"[後](after.md)",
	}, "\n")
	want := []string{"before.md", "label.md", "after.md"}
	if got := Parse([]byte(body)).Links; !reflect.DeepEqual(got, want) {
		t.Fatalf("リンクの抽出が違う: got %v, want %v", got, want)
	}
}

// リンクは 1 行に納めて書いたものだけを読むこと。閉じ忘れた括弧が、後の行のリンクを巻き込まない。
func TestParseReadsLinksWithinLine(t *testing.T) {
	cases := []struct {
		name string
		body string
		want []string
	}{
		{"閉じ忘れの後のリンクを読む", "[閉じ忘れ](other.md と書いた\n\n次の段落の [Go](golang.md)\n", []string{"golang.md"}},
		{"すぐ次の行のリンクも読む", "[閉じ忘れ](other.md\r\n[Go](golang.md)\r\n", []string{"golang.md"}},
		{"表示文字が行をまたぐ", "[行を\nまたぐ](golang.md)\n", nil},
		{"行き先の前後で改行する", "[Go](\ngolang.md) [Go](golang.md\n\"題\")\n", nil},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if got := Parse([]byte(c.body)).Links; !reflect.DeepEqual(got, c.want) {
				t.Fatalf("リンクの抽出が違う: got %v, want %v", got, c.want)
			}
		})
	}
}

// 本文の [[タグ]] を、出てくる順に集めること。コードの中は読まない。
func TestBodyTags(t *testing.T) {
	body := []byte(strings.Join([]string{
		"# 見出し",
		"",
		"[[golang]] と [[開発 メモ]] について。[[golang]] はもう一度。",
		"`[[インラインコード]]` と ``a ` [[二重]] b`` は対象外、閉じない ` の後の [[閉じない]] は対象。",
		"[[]] と [[改行",
		"をまたぐ]] と [ [空白入り] ] は対象外。",
		"```",
		"[[コードブロック]]",
		"```",
		"[[最後]]",
	}, "\n"))
	want := []string{"golang", "開発 メモ", "golang", "閉じない", "最後"}
	if got := bodyTags(body); !reflect.DeepEqual(got, want) {
		t.Fatalf("[[タグ]] の抽出が違う: got %v, want %v", got, want)
	}
}

// エントリのタグは、本文の [[タグ]] を正規化して重複を除いたものになること。
func TestReadNormalizesTags(t *testing.T) {
	path := writeTemp(t, "note.md", "# 見出し\n\n[[Golang]] と [[ 並行  処理 ]] と [[golang]] の話。\n")
	info, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	e, err := Read(path, info)
	if err != nil {
		t.Fatalf("読み取りに失敗: %v", err)
	}
	if want := []string{"Golang", "並行 処理"}; !reflect.DeepEqual(e.Tags, want) {
		t.Fatalf("タグが違う: got %v, want %v", e.Tags, want)
	}
}

func TestMarkdownThumbnail(t *testing.T) {
	cases := []struct {
		name string
		body string
		want string
	}{
		{"画像なし", "# 見出し\n\n本文だけ。\n", ""},
		{"ローカル画像", "# 見出し\n\n説明。\n\n![図](./img/figure.png \"図の説明\")\n", "./img/figure.png"},
		{"山括弧で囲んだ画像", "![図](<assets/a.png>)\n", "assets/a.png"},
		{"外部 URL の画像", "![](https://example.com/a.jpg)\n", "https://example.com/a.jpg"},
		{"Windows の絶対パス", "![](C:/notes/a.png)\n", "C:/notes/a.png"},
		{"YouTube の watch URL", "紹介。\n\nhttps://www.youtube.com/watch?v=dQw4w9WgXcQ\n", "https://i.ytimg.com/vi/dQw4w9WgXcQ/mqdefault.jpg"},
		{"YouTube の短縮 URL", "[動画](https://youtu.be/dQw4w9WgXcQ?t=10)\n", "https://i.ytimg.com/vi/dQw4w9WgXcQ/mqdefault.jpg"},
		{"YouTube の他のパラメータ付き", "<https://youtube.com/watch?list=PL1&v=dQw4w9WgXcQ>\n", "https://i.ytimg.com/vi/dQw4w9WgXcQ/mqdefault.jpg"},
		{"YouTube ショート", "https://m.youtube.com/shorts/dQw4w9WgXcQ\n", "https://i.ytimg.com/vi/dQw4w9WgXcQ/mqdefault.jpg"},
		{"先に書かれた動画を使う", "https://youtu.be/dQw4w9WgXcQ\n\n![](a.png)\n", "https://i.ytimg.com/vi/dQw4w9WgXcQ/mqdefault.jpg"},
		{"同じ行なら先に書かれた画像を使う", "![](a.png) https://youtu.be/dQw4w9WgXcQ\n", "a.png"},
		{"ふつうのリンクは使わない", "[資料](doc.png)\n\n![](b.png)\n", "b.png"},
		{"data URI は使わない", "![](data:image/png;base64,AAAA)\n\n![](c.png)\n", "c.png"},
		{"コードブロックの中は使わない", "```md\n![](code.png)\n```\n\n![](real.png)\n", "real.png"},
		{"YouTube 以外の動画サイトは使わない", "https://www.youtube.com/channel/abc\n", ""},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if got := thumbnail([]byte(c.body)); got != c.want {
				t.Fatalf("サムネイルが一致しない: got %q, want %q", got, c.want)
			}
		})
	}
}

// Parse は、ファイルから読むときと同じ情報を、中身から取り出すこと。
func TestParse(t *testing.T) {
	got := Parse([]byte("---\ntags: [x]\n---\n# 見出し\n\n[[golang]] と [実装](impl.md)\n"))
	if got.Title != "見出し" || len(got.Tags) != 1 || got.Tags[0] != "golang" || len(got.Links) != 1 || got.Links[0] != "impl.md" {
		t.Fatalf("取り出した情報が違う: %+v", got)
	}
}
