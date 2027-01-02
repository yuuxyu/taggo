package notefile

// maxNameBytes は、Linux のファイル名 1 つの長さの上限（バイト）。
const maxNameBytes = 255

// SamePath は、a と b が同じファイルを指すパスかを判定する。
//
// Linux ではパスの大文字小文字を区別する。foo.md と Foo.md は同じタグを表すノートだが、
// ファイルとしては別なので、読み書きする先を決めるときは混ぜない。
func SamePath(a, b string) bool { return a == b }

// NameTooLong は、ファイル名 name が OS の上限より長いかを判定する。
func NameTooLong(name string) bool { return len(name) > maxNameBytes }

// NameLimit は、拡張子（.md）を除いたファイル名の長さの上限の、利用者への説明。
const NameLimit = "UTF-8 で 252 バイトまで。日本語なら 84 文字ほど"
