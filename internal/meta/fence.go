package meta

import "strings"

// CodeFence は、本文を先頭から 1 行ずつ読みながら、コードブロックの中かどうかを見分ける。
// ゼロ値は、コードブロックの外から読み始める状態を表す。
//
// 始まりの行は、3 個以上並んだ ` か ~ で始まる行。前に引用やリストの記号があってもよい。
// 終わりの行は、始まりと同じ記号が同じ数以上並び、ほかに何も書かれていない行とする。
// これに合わない記号の行は、コードの例として書かれた中身とみなす。
// 閉じていなくても、囲んでいる引用やリストの項目が終われば、コードブロックも終わる。
type CodeFence struct {
	// containers は、いまの行を囲んでいる引用とリストの項目。外側から順に並べる。
	// リストの項目は中身の字下げの幅で、引用は quote で表す。
	containers []int
	mark       string // 始まりの行に並んでいた記号。コードブロックの外では空
	column     int    // 始まりの行で、記号が始まる桁（行頭は 0）
}

// quote は CodeFence.containers で引用を表す値。リストの項目の幅は必ず 2 以上になる。
const quote = 0

// Contains は次の 1 行を読み、その行がコードブロックの一部（始まりと終わりの行を含む）かを返す。
func (f *CodeFence) Contains(line string) bool {
	var c lineCursor
	c.skipSpaces(strings.TrimRight(line, " \t\r\n"))
	for i, container := range f.containers {
		if !c.enter(container) {
			f.containers, f.mark = f.containers[:i], ""
			break
		}
	}
	if f.mark != "" {
		// 始まりより 4 文字以上深く字下げした記号は、Markdown では終わりにならない。
		mark, rest := cutFenceMark(c.text)
		if strings.HasPrefix(mark, f.mark) && rest == "" && c.column < f.column+4 {
			f.mark = ""
		}
		return true
	}

	for {
		if c.enter(quote) {
			f.containers = append(f.containers, quote)
		} else if width := c.openItem(); width > 0 {
			f.containers = append(f.containers, width)
		} else {
			break
		}
	}
	mark, rest := cutFenceMark(c.text)
	// ```code``` のように 1 行に収まるものは、インラインコードなので始まりにしない。
	if mark == "" || mark[0] == '`' && strings.Contains(rest, "`") {
		return false
	}
	f.mark, f.column = mark, c.column
	return true
}

// lineCursor は、1 行を引用やリストの記号に沿って読み進める位置。
type lineCursor struct {
	base   int    // 囲んでいる引用やリストの項目の、中身が始まる桁
	column int    // text が始まる桁
	text   string // まだ読んでいない残り。先頭の空白は飛ばしてある
}

// skipSpaces は、c.column 桁目から始まる s の先頭の空白とタブを飛ばし、残りを c.text にする。
// タブは、次の 4 の倍数の桁まで進むものとして数える。
func (c *lineCursor) skipSpaces(s string) {
	i := 0
	for ; i < len(s) && (s[i] == ' ' || s[i] == '\t'); i++ {
		if s[i] == '\t' {
			c.column += 4 - c.column%4
		} else {
			c.column++
		}
	}
	c.text = s[i:]
}

// enter は、この行が引用やリストの項目 container の続きなら、その中身まで読み進めて true を返す。
func (c *lineCursor) enter(container int) bool {
	if container != quote {
		// 空行は、字下げしていなくても項目の続きになる。
		if c.text != "" && c.column < c.base+container {
			return false
		}
		c.base += container
		return true
	}
	if !strings.HasPrefix(c.text, ">") || c.column >= c.base+4 {
		return false
	}
	c.column++
	c.base = c.column
	c.skipSpaces(c.text[1:])
	if c.column > c.base {
		c.base++ // 記号のすぐ後ろの空白 1 つは、引用の記号に含まれる
	}
	return true
}

// openItem は、この行がリストの記号で始まるなら、項目の中身まで読み進めて、中身の字下げの幅を返す。
// リストの記号で始まらなければ 0 を返す。
func (c *lineCursor) openItem() int {
	n := listMarkerLen(c.text)
	if n == 0 {
		return 0
	}
	from := c.base
	c.column += n
	c.base = c.column + 1
	c.skipSpaces(c.text[n:])
	switch {
	case c.text == "":
	case c.column > c.base+3:
		c.text = "" // 空白が 5 個以上あると、Markdown では字下げしたコードになる
	default:
		c.base = c.column
	}
	return c.base - from
}

// listMarkerLen は、text の先頭にあるリストの記号（-、*、+、1.、1) など）の長さを返す。
// 記号の後ろに空白が無ければリストではないので、0 を返す。
func listMarkerLen(text string) int {
	n, marks := 0, "-*+"
	for n < len(text) && n < 9 && '0' <= text[n] && text[n] <= '9' {
		n, marks = n+1, ".)"
	}
	if n == len(text) || strings.IndexByte(marks, text[n]) < 0 {
		return 0
	}
	n++
	if n < len(text) && text[n] != ' ' && text[n] != '\t' {
		return 0
	}
	return n
}

// cutFenceMark は text を、先頭に 3 個以上並んだ ` か ~ と、その後ろの文字（前後の空白を除く）に分ける。
// 並んでいなければ mark は空になる。
func cutFenceMark(text string) (mark, rest string) {
	if !strings.HasPrefix(text, "```") && !strings.HasPrefix(text, "~~~") {
		return "", ""
	}
	rest = strings.TrimLeft(text, text[:1])
	return text[:len(text)-len(rest)], strings.TrimSpace(rest)
}
