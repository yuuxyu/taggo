package meta

import "strings"

// CodeFence は、本文を先頭から 1 行ずつ読みながら、コードブロックの中かどうかを見分ける。
// ゼロ値は、コードブロックの外から読み始める状態を表す。
//
// 始まりの行は、3 個以上並んだ ` か ~ で始まる行。終わりの行は、始まりと同じ記号が同じ数以上並び、
// ほかに何も書かれていない行とする。これに合わない記号の行は、コードの例として書かれた中身とみなす。
type CodeFence struct {
	mark   string // 始まりの行に並んでいた記号。コードブロックの外では空
	indent int    // 始まりの行の字下げの幅
}

// Contains は次の 1 行を読み、その行がコードブロックの一部（始まりと終わりの行を含む）かを返す。
func (f *CodeFence) Contains(line string) bool {
	mark, rest, indent := splitFence(line)
	if f.mark == "" {
		// ```code``` のように 1 行に収まるものは、インラインコードなので始まりにしない。
		if mark == "" || mark[0] == '`' && strings.Contains(rest, "`") {
			return false
		}
		f.mark, f.indent = mark, indent
		return true
	}
	// 始まりより 4 文字以上深く字下げした記号は、Markdown では終わりにならない。
	if strings.HasPrefix(mark, f.mark) && rest == "" && indent < f.indent+4 {
		f.mark = ""
	}
	return true
}

// splitFence は 1 行を、行頭に 3 個以上並んだ ` か ~ と、その後ろの文字（前後の空白を除く）に分け、
// 字下げの幅と一緒に返す。並んでいなければ mark は空になる。
func splitFence(line string) (mark, rest string, indent int) {
	trimmed := strings.TrimLeft(line, " \t")
	if !strings.HasPrefix(trimmed, "```") && !strings.HasPrefix(trimmed, "~~~") {
		return "", "", 0
	}
	for _, c := range line[:len(line)-len(trimmed)] {
		if c == '\t' {
			indent += 4 - indent%4
		} else {
			indent++
		}
	}
	rest = strings.TrimLeft(trimmed, trimmed[:1])
	return trimmed[:len(trimmed)-len(rest)], strings.TrimSpace(rest), indent
}
