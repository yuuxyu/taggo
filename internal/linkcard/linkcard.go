// Package linkcard は、Markdown 本文に貼られた URL から、リンクカードに出す
// タイトル・説明・画像を集める。
//
// 一般のページは HTML の OGP（og:title など）を読む。
// YouTube と X は、それぞれが公開している oEmbed を使う。X のページは
// ブラウザ以外に OGP を返さず、YouTube は地域によって同意画面へ飛ばされるため、
// HTML を読むより oEmbed のほうが確実に情報を取れる。
// X のプロフィールは oEmbed でも名前や画像が分からないので、oEmbed が案内する
// 埋め込み用のタイムラインのページから読む。
//
// 取得先は外部の公開サーバーに限る。本文に書かれた URL を手掛かりに、
// 手元のネットワーク内の機器へリクエストを送らせないため。
package linkcard

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"path"
	"regexp"
	"slices"
	"strings"
	"sync"
	"syscall"
	"time"

	"golang.org/x/net/html"
	"golang.org/x/net/html/charset"
	"golang.org/x/sync/singleflight"
)

// カードの種類。フロントエンドはこれを見てカードの見た目を変える。
const (
	KindPage    = "page"
	KindYouTube = "youtube"
	KindX       = "x"
)

// Preview はリンクカードに出す内容。
type Preview struct {
	// URL は本文に書かれていた URL。リダイレクト後の URL ではない。
	URL string `json:"url"`
	// Kind は KindPage / KindYouTube / KindX のいずれか。
	Kind string `json:"kind"`
	// Title はページの題名。X では、投稿者かプロフィールの持ち主の表示名。
	Title string `json:"title"`
	// Description はページの説明。X では、投稿の本文かプロフィールの自己紹介。
	Description string `json:"description,omitempty"`
	// Image はサムネイル画像の絶対 URL。X のプロフィールではアイコン。X の投稿には付かない。
	Image string `json:"image,omitempty"`
	// SiteName はサイト名。
	SiteName string `json:"siteName,omitempty"`
	// Author は動画のチャンネル名や、投稿者の @ から始まる ID。
	Author string `json:"author,omitempty"`
	// Start は動画の再生を始める位置（秒）。URL で指定されていなければ 0。
	Start int `json:"start,omitempty"`
}

const (
	// maxBody は読み込む HTML の上限。OGP はページの先頭近くにあるので、先頭だけ読めば足りる。
	maxBody = 1 << 20
	// maxTimeline は読み込む X のタイムラインのページの上限。最近の投稿が 100 件ほど入っていて、
	// 途中で切れると読めないので、大きめに取る。
	maxTimeline = 8 << 20
	// maxDescription は説明文を切り詰める文字数。カードでは数行しか出さない。
	maxDescription = 300
	// maxCache はキャッシュに持つ URL の数の上限。
	maxCache = 500
	// okTTL と errTTL はキャッシュの有効期間。失敗は一時的なこともあるので短めにする。
	okTTL  = time.Hour
	errTTL = 5 * time.Minute
	// thumbnailTimeout は、大きいサムネイルがあるかを確かめるのに使う時間の上限。
	thumbnailTimeout = 3 * time.Second

	userAgent = "Mozilla/5.0 (compatible; taggo link preview)"
)

const (
	youtubeOEmbed = "https://www.youtube.com/oembed"
	xOEmbed       = "https://publish.twitter.com/oembed"
	// xTimeline の後ろに @ を除いた ID を付けると、ほかのサイトに埋め込むためのタイムラインのページになる。
	xTimeline = "https://syndication.twitter.com/srv/timeline-profile/screen-name/"
)

// xHandle は X の ID（@ を除く）として使える文字の並び。
var xHandle = regexp.MustCompile(`^[A-Za-z0-9_]{1,15}$`)

// xPages は、x.com の直下にあってプロフィールではないページ。
var xPages = []string{
	"compose", "download", "explore", "home", "i", "jobs", "login", "logout", "messages",
	"notifications", "privacy", "search", "settings", "signup", "tos",
}

// youtubeStart は、YouTube の URL の t に書く再生位置（20285・6870s・1h2m3s）。
var youtubeStart = regexp.MustCompile(`^(\d+|(\d+h)?(\d+m)?(\d+s)?)$`)

// ErrBlockedAddress は、取得先が外部の公開アドレスでないときに返る。
var ErrBlockedAddress = errors.New("ローカルネットワークのアドレスには接続しません")

// Client は URL ごとのプレビューを取得し、しばらくのあいだ覚えておく。
type Client struct {
	http          *http.Client
	youtubeOEmbed string
	xOEmbed       string
	xTimeline     string
	now           func() time.Time

	group singleflight.Group
	mu    sync.Mutex
	cache map[string]cached
}

type cached struct {
	preview *Preview
	err     error
	expires time.Time
}

// New は外部の公開アドレスにだけ接続するクライアントを返す。
func New() *Client {
	dialer := &net.Dialer{
		Timeout: 5 * time.Second,
		// 名前解決したあとの接続先アドレスで判定する。ホスト名だけ見ても、
		// 公開ドメインがローカルのアドレスを指していれば素通りしてしまう。
		Control: func(_, address string, _ syscall.RawConn) error {
			ap, err := netip.ParseAddrPort(address)
			if err != nil {
				return err
			}
			if !isPublic(ap.Addr()) {
				return ErrBlockedAddress
			}
			return nil
		},
	}
	transport := &http.Transport{
		DialContext:           dialer.DialContext,
		ForceAttemptHTTP2:     true,
		TLSHandshakeTimeout:   5 * time.Second,
		ResponseHeaderTimeout: 10 * time.Second,
		MaxIdleConns:          10,
		IdleConnTimeout:       30 * time.Second,
	}
	return newClient(&http.Client{
		Transport:     transport,
		Timeout:       15 * time.Second,
		CheckRedirect: checkRedirect,
	}, youtubeOEmbed, xOEmbed, xTimeline)
}

func newClient(hc *http.Client, youtube, x, timeline string) *Client {
	return &Client{
		http:          hc,
		youtubeOEmbed: youtube,
		xOEmbed:       x,
		xTimeline:     timeline,
		now:           time.Now,
		cache:         make(map[string]cached),
	}
}

// checkRedirect はリダイレクトを 5 回までに抑え、http(s) 以外への転送を断る。
func checkRedirect(req *http.Request, via []*http.Request) error {
	if len(via) >= 5 {
		return errors.New("リダイレクトが多すぎます")
	}
	if req.URL.Scheme != "http" && req.URL.Scheme != "https" {
		return fmt.Errorf("http(s) 以外へのリダイレクトは追いません: %s", req.URL.Scheme)
	}
	return nil
}

// isPublic は、そのアドレスがインターネット上の公開アドレスかどうかを返す。
func isPublic(addr netip.Addr) bool {
	addr = addr.Unmap()
	return addr.IsValid() &&
		!addr.IsLoopback() &&
		!addr.IsPrivate() &&
		!addr.IsLinkLocalUnicast() &&
		!addr.IsLinkLocalMulticast() &&
		!addr.IsInterfaceLocalMulticast() &&
		!addr.IsMulticast() &&
		!addr.IsUnspecified() &&
		// 100.64.0.0/10（キャリアグレード NAT）も手元のネットワークとみなす。
		!netip.MustParsePrefix("100.64.0.0/10").Contains(addr)
}

// Fetch は URL のプレビューを返す。同じ URL は一定時間キャッシュから返し、
// 同時に来た同じ URL の要求は 1 回の取得にまとめる。
func (c *Client) Fetch(ctx context.Context, raw string) (*Preview, error) {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return nil, fmt.Errorf("http(s) の URL ではありません: %s", raw)
	}
	key := u.String()

	if p, err, ok := c.lookup(key); ok {
		return p, err
	}
	v, err, _ := c.group.Do(key, func() (any, error) {
		p, err := c.fetch(ctx, u)
		c.store(key, p, err)
		return p, err
	})
	if err != nil {
		return nil, err
	}
	return v.(*Preview), nil
}

func (c *Client) lookup(key string) (*Preview, error, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	e, ok := c.cache[key]
	if !ok || c.now().After(e.expires) {
		return nil, nil, false
	}
	return e.preview, e.err, true
}

func (c *Client) store(key string, p *Preview, err error) {
	// 呼び出し元の都合で打ち切られた取得は、次に開いたときにやり直せるよう覚えない。
	if errors.Is(err, context.Canceled) {
		return
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	now := c.now()
	if len(c.cache) >= maxCache {
		for k, e := range c.cache {
			if now.After(e.expires) {
				delete(c.cache, k)
			}
		}
		// 期限切れを捨てても空かなければ、全部を捨てて作り直す。
		if len(c.cache) >= maxCache {
			c.cache = make(map[string]cached)
		}
	}
	ttl := okTTL
	if err != nil {
		ttl = errTTL
	}
	c.cache[key] = cached{preview: p, err: err, expires: now.Add(ttl)}
}

func (c *Client) fetch(ctx context.Context, u *url.URL) (*Preview, error) {
	handle := xProfile(u)
	switch {
	case isYouTube(u):
		p, err := c.fetchYouTube(ctx, u)
		if err == nil {
			return p, nil
		}
		// チャンネルのページのように oEmbed が扱わない URL は、ページの OGP を読む。
		return c.fetchPage(ctx, u)
	case isXPost(u):
		return c.fetchX(ctx, u)
	case handle != "":
		return c.fetchXProfile(ctx, u, handle)
	default:
		return c.fetchPage(ctx, u)
	}
}

// hostOf は、比較しやすいように小文字にして先頭の www. / m. を落としたホスト名を返す。
func hostOf(u *url.URL) string {
	h := strings.ToLower(u.Hostname())
	for _, prefix := range []string{"www.", "m.", "mobile."} {
		h = strings.TrimPrefix(h, prefix)
	}
	return h
}

func isYouTube(u *url.URL) bool {
	switch hostOf(u) {
	case "youtube.com", "music.youtube.com", "youtu.be":
		return true
	}
	return false
}

// xPath は、X（Twitter）の URL のパスを / で区切って返す。X の URL でなければ nil。
func xPath(u *url.URL) []string {
	switch hostOf(u) {
	case "x.com", "twitter.com":
		return strings.Split(strings.Trim(u.Path, "/"), "/")
	}
	return nil
}

// isXPost は、X の個別の投稿を指す URL かどうかを返す。
func isXPost(u *url.URL) bool {
	parts := xPath(u)
	return len(parts) >= 3 && parts[1] == "status" && parts[2] != ""
}

// xProfile は、X のプロフィールを指す URL なら、その ID（@ を除く）を返す。違えば空を返す。
func xProfile(u *url.URL) string {
	parts := xPath(u)
	if len(parts) != 1 || !xHandle.MatchString(parts[0]) || slices.Contains(xPages, strings.ToLower(parts[0])) {
		return ""
	}
	return parts[0]
}

// get は target へ query を付けて GET し、本体を返す。呼び出し側で閉じる。
func (c *Client) get(ctx context.Context, target string, query url.Values, accept string) (io.ReadCloser, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, target+"?"+query.Encode(), nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", userAgent)
	req.Header.Set("Accept", accept)
	resp, err := c.http.Do(req)
	if err != nil {
		return nil, err
	}
	if resp.StatusCode != http.StatusOK {
		resp.Body.Close()
		return nil, fmt.Errorf("埋め込み用の情報の取得に失敗しました: %s", resp.Status)
	}
	return resp.Body, nil
}

// getJSON は endpoint へ query を付けて GET し、JSON を v へ読み込む。
func (c *Client) getJSON(ctx context.Context, endpoint string, query url.Values, v any) error {
	body, err := c.get(ctx, endpoint, query, "application/json")
	if err != nil {
		return err
	}
	defer body.Close()
	return json.NewDecoder(io.LimitReader(body, maxBody)).Decode(v)
}

func (c *Client) fetchYouTube(ctx context.Context, u *url.URL) (*Preview, error) {
	var res struct {
		Title        string `json:"title"`
		AuthorName   string `json:"author_name"`
		ThumbnailURL string `json:"thumbnail_url"`
	}
	q := url.Values{"url": {u.String()}, "format": {"json"}}
	if err := c.getJSON(ctx, c.youtubeOEmbed, q, &res); err != nil {
		return nil, err
	}
	if res.Title == "" {
		return nil, errors.New("動画のタイトルが見つかりません")
	}
	return &Preview{
		URL:      u.String(),
		Kind:     KindYouTube,
		Title:    clean(res.Title),
		Image:    c.largestThumbnail(ctx, absoluteURL(u, res.ThumbnailURL)),
		SiteName: "YouTube",
		Author:   clean(res.AuthorName),
		Start:    startSeconds(u.Query().Get("t")),
	}, nil
}

// startSeconds は、YouTube の URL の t の値を秒にする。読めない値は 0 にする。
func startSeconds(t string) int {
	if !youtubeStart.MatchString(t) {
		return 0
	}
	if !strings.ContainsAny(t, "hms") {
		t += "s"
	}
	// 桁があふれたときもエラーになる。
	d, err := time.ParseDuration(t)
	if err != nil {
		return 0
	}
	return int(d / time.Second)
}

// largestThumbnail は、動画のサムネイルのうち、いちばん大きいものの URL を返す。
//
// oEmbed が返す hqdefault は 480×360 で、画面の拡大率が高いと引き伸ばされて荒くなる。
// 大きい画像は動画によっては無い（404 が返る）ので、あるかどうかを確かめてから使う。
// 見つからないときや確かめられないときは、oEmbed の画像をそのまま使う。
func (c *Client) largestThumbnail(ctx context.Context, image string) string {
	base, ok := strings.CutSuffix(image, "/hqdefault.jpg")
	if !ok {
		return image
	}
	// 画像を選ぶためだけに、カードの表示を長く待たせない。
	ctx, cancel := context.WithTimeout(ctx, thumbnailTimeout)
	defer cancel()
	// 順に 1280×720 と 640×480。
	for _, name := range []string{"/maxresdefault.jpg", "/sddefault.jpg"} {
		if c.exists(ctx, base+name) {
			return base + name
		}
	}
	return image
}

// exists は、URL の中身があるかどうかを、本体を読まずに確かめる。
func (c *Client) exists(ctx context.Context, target string) bool {
	req, err := http.NewRequestWithContext(ctx, http.MethodHead, target, nil)
	if err != nil {
		return false
	}
	req.Header.Set("User-Agent", userAgent)
	resp, err := c.http.Do(req)
	if err != nil {
		return false
	}
	defer resp.Body.Close()
	return resp.StatusCode == http.StatusOK
}

func (c *Client) fetchX(ctx context.Context, u *url.URL) (*Preview, error) {
	var res struct {
		AuthorName string `json:"author_name"`
		AuthorURL  string `json:"author_url"`
		HTML       string `json:"html"`
	}
	q := url.Values{
		"url":         {u.String()},
		"omit_script": {"true"},
		"dnt":         {"true"},
		"lang":        {"ja"},
	}
	if err := c.getJSON(ctx, c.xOEmbed, q, &res); err != nil {
		return nil, err
	}
	text := tweetText(res.HTML)
	if res.AuthorName == "" && text == "" {
		return nil, errors.New("投稿の内容が見つかりません")
	}

	author := ""
	if au, err := url.Parse(res.AuthorURL); err == nil {
		if name := strings.Trim(au.Path, "/"); name != "" {
			author = "@" + name
		}
	}
	return &Preview{
		URL:         u.String(),
		Kind:        KindX,
		Title:       clean(res.AuthorName),
		Description: truncate(strings.TrimSpace(text), maxDescription),
		SiteName:    "X",
		Author:      author,
	}, nil
}

// xUser は、埋め込み用のタイムラインに入っている、投稿者の情報。
type xUser struct {
	Name        string `json:"name"`
	ScreenName  string `json:"screen_name"`
	Description string `json:"description"`
	Image       string `json:"profile_image_url_https"`
	Entities    struct {
		Description struct {
			URLs []struct {
				URL     string `json:"url"`
				Display string `json:"display_url"`
			} `json:"urls"`
		} `json:"description"`
	} `json:"entities"`
}

// fetchXProfile は、X のプロフィールの表示名・自己紹介・アイコンを、埋め込み用のタイムラインから読む。
//
// このページは続けて取ると断られる（429）ことがある。投稿が 1 件も無い人や非公開の人も読めない。
// 読めなければエラーを返し、カードにせずただのリンクを出させる。
func (c *Client) fetchXProfile(ctx context.Context, u *url.URL, handle string) (*Preview, error) {
	body, err := c.get(ctx, c.xTimeline+handle, url.Values{"dnt": {"true"}, "lang": {"ja"}}, "text/html")
	if err != nil {
		return nil, err
	}
	defer body.Close()

	var data struct {
		Props struct {
			PageProps struct {
				Timeline struct {
					Entries []struct {
						Content struct {
							Tweet struct {
								User xUser `json:"user"`
							} `json:"tweet"`
						} `json:"content"`
					} `json:"entries"`
				} `json:"timeline"`
			} `json:"pageProps"`
		} `json:"props"`
	}
	if err := json.Unmarshal(nextData(io.LimitReader(body, maxTimeline)), &data); err != nil {
		return nil, fmt.Errorf("プロフィールを読めません: %w", err)
	}
	for _, e := range data.Props.PageProps.Timeline.Entries {
		user := e.Content.Tweet.User
		// ほかの人の投稿が混ざっていても、取り違えない。
		if !strings.EqualFold(user.ScreenName, handle) {
			continue
		}
		text := user.Description
		for _, link := range user.Entities.Description.URLs {
			// 自己紹介の中のリンクは短縮 URL で入っているので、画面に出る形へ戻す。
			text = strings.ReplaceAll(text, link.URL, link.Display)
		}
		return &Preview{
			URL:         u.String(),
			Kind:        KindX,
			Title:       clean(first(user.Name, user.ScreenName)),
			Description: truncate(strings.TrimSpace(text), maxDescription),
			Image:       c.largestIcon(ctx, absoluteURL(u, user.Image)),
			SiteName:    "X",
			Author:      "@" + user.ScreenName,
		}, nil
	}
	return nil, errors.New("プロフィールが見つかりません")
}

// largestIcon は、X のアイコンの 400×400 の画像の URL を返す。
// タイムラインに入っている _normal は 48×48 で、カードに出すと荒い。
func (c *Client) largestIcon(ctx context.Context, image string) string {
	ext := path.Ext(image)
	base, ok := strings.CutSuffix(image, "_normal"+ext)
	if !ok {
		return image
	}
	ctx, cancel := context.WithTimeout(ctx, thumbnailTimeout)
	defer cancel()
	if large := base + "_400x400" + ext; c.exists(ctx, large) {
		return large
	}
	return image
}

// nextData は、HTML の <script id="__NEXT_DATA__"> の中身（ページの元になる JSON）を返す。
func nextData(r io.Reader) []byte {
	z := html.NewTokenizer(r)
	for {
		switch z.Next() {
		case html.ErrorToken:
			return nil
		case html.StartTagToken:
			name, more := z.TagName()
			if string(name) != "script" {
				continue
			}
			for more {
				var k, v []byte
				if k, v, more = z.TagAttr(); string(k) == "id" && string(v) == "__NEXT_DATA__" {
					z.Next()
					return z.Raw()
				}
			}
		}
	}
}

// tweetText は、oEmbed が返す埋め込み用 HTML から投稿の本文を取り出す。
// 本文は <blockquote> の最初の <p> に入っていて、改行は <br> で表される。
func tweetText(src string) string {
	z := html.NewTokenizer(strings.NewReader(src))
	var b strings.Builder
	inP := false
	for {
		switch z.Next() {
		case html.ErrorToken:
			return b.String()
		case html.StartTagToken, html.SelfClosingTagToken:
			name, _ := z.TagName()
			switch string(name) {
			case "p":
				inP = true
			case "br":
				if inP {
					b.WriteByte('\n')
				}
			}
		case html.EndTagToken:
			if name, _ := z.TagName(); string(name) == "p" && inP {
				return b.String()
			}
		case html.TextToken:
			if inP {
				b.Write(z.Text())
			}
		}
	}
}

func (c *Client) fetchPage(ctx context.Context, u *url.URL) (*Preview, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", userAgent)
	req.Header.Set("Accept", "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1")
	req.Header.Set("Accept-Language", "ja,en;q=0.8")
	resp, err := c.http.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("ページの取得に失敗しました: %s", resp.Status)
	}

	contentType := resp.Header.Get("Content-Type")
	if contentType != "" {
		mt, _, _ := mime.ParseMediaType(contentType)
		if mt != "text/html" && mt != "application/xhtml+xml" {
			return nil, fmt.Errorf("HTML ではありません: %s", mt)
		}
	}
	// Shift_JIS や EUC-JP のページもあるので、宣言された文字コードから UTF-8 へ直す。
	body, err := charset.NewReader(io.LimitReader(resp.Body, maxBody), contentType)
	if err != nil {
		return nil, err
	}
	h := parseHead(body)

	// 相対 URL の画像は、リダイレクトを追ったあとの URL を基準に解決する。
	base := resp.Request.URL
	p := &Preview{
		URL:         u.String(),
		Kind:        KindPage,
		Title:       clean(first(h.meta["og:title"], h.meta["twitter:title"], h.title)),
		Description: truncate(clean(first(h.meta["og:description"], h.meta["twitter:description"], h.meta["description"])), maxDescription),
		Image: absoluteURL(base, first(
			h.meta["og:image"], h.meta["og:image:url"], h.meta["og:image:secure_url"],
			h.meta["twitter:image"], h.meta["twitter:image:src"],
		)),
		SiteName: clean(first(h.meta["og:site_name"], base.Hostname())),
	}
	if p.Title == "" {
		return nil, errors.New("ページのタイトルが見つかりません")
	}
	return p, nil
}

// head は HTML から読み取った内容。meta はキーを小文字にしてあり、最初に現れた値を持つ。
type head struct {
	title string
	meta  map[string]string
}

// parseHead は HTML から <title> と <meta> を集める。
// YouTube のように <body> の中へ <meta> を置くページもあるので、<head> を
// 抜けても読み続ける。同じキーが何度も現れたら、最初の値を使う。
func parseHead(r io.Reader) head {
	h := head{meta: make(map[string]string)}
	z := html.NewTokenizer(r)
	inTitle, sawTitle := false, false
	for {
		switch z.Next() {
		case html.ErrorToken:
			return h
		case html.StartTagToken, html.SelfClosingTagToken:
			name, hasAttr := z.TagName()
			switch string(name) {
			case "meta":
				if hasAttr {
					addMeta(z, h.meta)
				}
			case "title":
				// <svg> の中の <title> などを拾わないよう、最初の 1 つだけ使う。
				inTitle = !sawTitle
				sawTitle = true
			}
		case html.EndTagToken:
			if name, _ := z.TagName(); string(name) == "title" {
				inTitle = false
			}
		case html.TextToken:
			if inTitle {
				h.title += string(z.Text())
			}
		}
	}
}

// addMeta は <meta property="og:…" content="…"> や <meta name="…" content="…"> を meta へ足す。
func addMeta(z *html.Tokenizer, meta map[string]string) {
	var key, content string
	hasContent := false
	for {
		k, v, more := z.TagAttr()
		switch string(k) {
		case "property", "name":
			if key == "" {
				key = strings.ToLower(strings.TrimSpace(string(v)))
			}
		case "content":
			content, hasContent = string(v), true
		}
		if !more {
			break
		}
	}
	if key == "" || !hasContent || strings.TrimSpace(content) == "" {
		return
	}
	if _, ok := meta[key]; !ok {
		meta[key] = content
	}
}

// absoluteURL は ref を base 基準の絶対 URL にする。http(s) でなければ空を返す。
func absoluteURL(base *url.URL, ref string) string {
	ref = strings.TrimSpace(ref)
	if ref == "" {
		return ""
	}
	u, err := base.Parse(ref)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") {
		return ""
	}
	return u.String()
}

func first(values ...string) string {
	for _, v := range values {
		if strings.TrimSpace(v) != "" {
			return v
		}
	}
	return ""
}

// clean は改行や連続する空白を 1 つの空白へまとめる。
func clean(s string) string {
	return strings.Join(strings.Fields(s), " ")
}

// truncate は s を n 文字（バイトではなく文字）までに切り詰める。
func truncate(s string, n int) string {
	r := []rune(s)
	if len(r) <= n {
		return s
	}
	return strings.TrimSpace(string(r[:n])) + "…"
}
