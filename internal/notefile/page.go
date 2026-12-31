package notefile

import (
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"

	"github.com/yuuxyu/taggo/internal/atomicfile"
	"github.com/yuuxyu/taggo/internal/model"
)

// SamePage は、root の直下にある、ページ名（拡張子を除いたファイル名）が name のページのファイルを集める。
//
// ページはタグと同じく大文字小文字を区別しないので、.md と .markdown の違いに加えて、
// 大文字小文字の違いも同じページとみなす。Linux のように大文字小文字を区別するファイルシステムでは
// 別々に並びうるので、名前を決めうちにせず列挙して比べる。同じ名前のフォルダも含む。
//
// 読み込みの上限で一覧に載っていないファイルも見つけられるよう、フォルダそのものを見る。
func SamePage(root, name string) ([]fs.DirEntry, error) {
	entries, err := os.ReadDir(root)
	if err != nil {
		return nil, fmt.Errorf("フォルダを読めませんでした: %w", err)
	}
	var out []fs.DirEntry
	for _, d := range entries {
		file := d.Name()
		if !model.IsMarkdown(file) || atomicfile.IsTemp(file) {
			continue
		}
		if strings.EqualFold(strings.TrimSuffix(file, filepath.Ext(file)), name) {
			out = append(out, d)
		}
	}
	return out, nil
}
