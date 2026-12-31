package notefile

import (
	"strings"
	"unicode/utf16"
)

// maxNameUnits は、Windows のファイル名 1 つの長さの上限（UTF-16 で数える）。
const maxNameUnits = 255

// SamePath は、a と b が同じファイルを指すパスかを判定する。
// Windows ではパスの大文字小文字を区別しない。
func SamePath(a, b string) bool { return strings.EqualFold(a, b) }

// NameTooLong は、ファイル名 name が OS の上限より長いかを判定する。
func NameTooLong(name string) bool { return len(utf16.Encode([]rune(name))) > maxNameUnits }

// NameLimit は、拡張子（.md）を除いたファイル名の長さの上限の、利用者への説明。
const NameLimit = "252 文字ほどまで"
