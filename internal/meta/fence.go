package meta

import (
	"regexp"
	"strings"
)

// listMarkerRe は行頭にあるリストの記号（-、*、+、1.、1) など）。後ろに空白が要る。
var listMarkerRe = regexp.MustCompile(`^(?:[-*+]|[0-9]{1,9}[.)])[ \t]`)

// CodeFence は、本文を先頭から 1 行ずつ読みながら、コードブロックの中かどうかを見分ける。
// ゼロ値は、コードブロックの外から読み始める状態を表す。
//
// 始まりの行は、3 個以上並んだ ` か ~ で始まる行。前にリストの記号があってもよい。
// 終わりの行は、始まりと同じ記号が同じ数以上並び、ほかに何も書かれていない行とする。
// これに合わない記号の行は、コードの例として書かれた中身とみなす。
type CodeFence struct {
	mark   string // 始まりの行に並んでいた記号。コードブロックの外では空
	column int    // 始まりの行で、記号が始まる桁（行頭は 0）
	inItem bool   // リストの記号と同じ行で始まったか
}

// Contains は次の 1 行を読み、その行がコードブロックの一部（始まりと終わりの行を含む）かを返す。
func (f *CodeFence) Contains(line string) bool {
	column, text := skipSpaces(line, 0)
	if f.inItem && column < f.column && strings.TrimSpace(text) != "" {
		// リストの項目の外へ出たので、閉じていなくてもコードブロックは終わっている。
		*f = CodeFence{}
	}
	if f.mark != "" {
		// 始まりより 4 文字以上深く字下げした記号は、Markdown では終わりにならない。
		mark, rest := cutFenceMark(text)
		if strings.HasPrefix(mark, f.mark) && rest == "" && column < f.column+4 {
			*f = CodeFence{}
		}
		return true
	}

	if !strings.Contains(text, "```") && !strings.Contains(text, "~~~") {
		return false
	}
	inItem := false
	for m := listMarkerRe.FindString(text); m != ""; m = listMarkerRe.FindString(text) {
		end := column + len(m) - 1
		next, content := skipSpaces(text[len(m)-1:], end)
		if next > end+4 {
			return false // 空白が 5 個以上あると、Markdown では字下げしたコードになる
		}
		column, text, inItem = next, content, true
	}
	mark, rest := cutFenceMark(text)
	// ```code``` のように 1 行に収まるものは、インラインコードなので始まりにしない。
	if mark == "" || mark[0] == '`' && strings.Contains(rest, "`") {
		return false
	}
	*f = CodeFence{mark: mark, column: column, inItem: inItem}
	return true
}

// skipSpaces は、column 桁目から始まる s の先頭の空白とタブを飛ばし、次の文字の桁と残りを返す。
// タブは、次の 4 の倍数の桁まで進むものとして数える。
func skipSpaces(s string, column int) (int, string) {
	for i, c := range s {
		switch c {
		case ' ':
			column++
		case '\t':
			column += 4 - column%4
		default:
			return column, s[i:]
		}
	}
	return column, ""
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
