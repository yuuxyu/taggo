.PHONY: dev build test lint bindings clean

# Linux の画面は WebKitGTK で描く。Wails の既定は webkit2gtk-4.0 だが、今のディストリビューションの
# 多くは 4.1 しか持たないので、4.1 があればそちらを使うビルドタグを付ける。
ifneq ($(OS),Windows_NT)
ifeq ($(shell pkg-config --exists webkit2gtk-4.1 && echo yes),yes)
WAILS_TAGS := -tags webkit2_41
endif
endif

## dev: ホットリロード付きで起動する
dev:
	wails dev $(WAILS_TAGS)

## build: デスクトップアプリを build/bin/taggo.exe（Linux では build/bin/taggo）へ書き出す
## -trimpath でローカルのファイルパスを、-s -w でシンボル表とデバッグ情報を取り除く
build:
	wails build $(WAILS_TAGS) -trimpath -ldflags "-s -w"

## test: Go 側のテストを実行する
test:
	go test ./...

## lint: 整形と静的解析を確認する
lint:
	gofmt -l . | grep -v node_modules | grep -v frontend/dist; go vet ./...
	cd frontend && npx tsc --noEmit

## bindings: Go の公開 API から TypeScript のバインディングを作り直す
bindings:
	wails generate module

## clean: ビルド成果物を消す
clean:
	rm -rf build/bin frontend/dist
