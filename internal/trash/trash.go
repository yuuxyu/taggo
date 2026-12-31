// Package trash は、ファイルを OS のごみ箱へ移す。
//
// ノートを消しても取り返しがつくよう、完全には消さずにごみ箱へ移す。
//
// Windows では SHFileOperationW で移す。golang.org/x/sys/windows には無いので shell32.dll から
// 直接呼ぶ。ごみ箱の無いドライブ（ネットワークドライブなど）では Windows が完全に消すかどうかを
// 確かめるダイアログを出し、利用者がやめれば何もしない（ErrCancelled）。
//
// Linux では、デスクトップ環境が共通で使うごみ箱（FreeDesktop.org Trash Specification）の
// ホームのごみ箱へ移す。ホームとは別のドライブにあるファイルもそこへ写してから消すので、
// 完全に消すことは無い。
package trash

import "errors"

// ErrCancelled は、ごみ箱の無いドライブで、完全に消す確認を利用者がやめたことを表す。
// Linux では返さない。
var ErrCancelled = errors.New("削除をやめました")
