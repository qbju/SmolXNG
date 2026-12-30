package main

import (
	"bufio"
	"crypto/tls"
	"fmt"
	"io"
	"net"
	"net/url"
	"regexp"
	"strings"
	"time"
)

type Result struct {
	URL     string   `json:"url"`
	Title   string   `json:"title"`
	Snippet string   `json:"snippet"`
	Engines []string `json:"engines"`
	Score   float64  `json:"score"`
}

type Engine struct {
	ID, Name, Proto, Home string
	Search               func(q string) ([]Result, error)
}

const maxBody = 1 << 20

func dial(addr string, d time.Duration) (net.Conn, error) {
	c, err := net.DialTimeout("tcp", addr, d)
	if err != nil {
		return nil, err
	}
	c.SetDeadline(time.Now().Add(d))
	return c, nil
}

func geminiGet(raw string, d time.Duration) (string, string, error) {
	for hop := 0; hop < 4; hop++ {
		u, err := url.Parse(raw)
		if err != nil {
			return "", "", err
		}
		host := u.Host
		if u.Port() == "" {
			host = net.JoinHostPort(u.Hostname(), "1965")
		}
		c, err := dial(host, d)
		if err != nil {
			return "", "", err
		}
		tc := tls.Client(c, &tls.Config{ServerName: u.Hostname(), InsecureSkipVerify: true, MinVersion: tls.VersionTLS12})
		if _, err := tc.Write([]byte(raw + "\r\n")); err != nil {
			tc.Close()
			return "", "", err
		}
		br := bufio.NewReader(tc)
		hdr, err := br.ReadString('\n')
		if err != nil {
			tc.Close()
			return "", "", err
		}
		hdr = strings.TrimSpace(hdr)
		body, _ := io.ReadAll(io.LimitReader(br, maxBody))
		tc.Close()
		if len(hdr) < 2 {
			return "", "", fmt.Errorf("bad header")
		}
		meta := strings.TrimSpace(hdr[2:])
		switch hdr[0] {
		case '2':
			return string(body), meta, nil
		case '3':
			nu, err := u.Parse(meta)
			if err != nil {
				return "", "", err
			}
			raw = nu.String()
			continue
		default:
			return "", "", fmt.Errorf("status %s %s", hdr[:2], meta)
		}
	}
	return "", "", fmt.Errorf("too many redirects")
}

func spartanGet(host string, port int, path, data string, d time.Duration) (string, error) {
	c, err := dial(net.JoinHostPort(host, fmt.Sprint(port)), d)
	if err != nil {
		return "", err
	}
	defer c.Close()
	fmt.Fprintf(c, "%s %s %d\r\n%s", host, path, len(data), data)
	br := bufio.NewReader(c)
	hdr, err := br.ReadString('\n')
	if err != nil {
		return "", err
	}
	if !strings.HasPrefix(hdr, "2") {
		return "", fmt.Errorf("spartan status %s", strings.TrimSpace(hdr))
	}
	b, _ := io.ReadAll(io.LimitReader(br, maxBody))
	return string(b), nil
}

func gopherGet(host string, port int, sel string, d time.Duration) (string, error) {
	c, err := dial(net.JoinHostPort(host, fmt.Sprint(port)), d)
	if err != nil {
		return "", err
	}
	defer c.Close()
	fmt.Fprintf(c, "%s\r\n", sel)
	b, _ := io.ReadAll(io.LimitReader(c, maxBody))
	return string(b), nil
}

var (
	reNum   = regexp.MustCompile(`^\d+\.\s+`)
	reMeta  = regexp.MustCompile(`\s*\((text|image|application|audio|video)/[^)]*\)\s*$`)
	reMeta2 = regexp.MustCompile(`•.*\d.*(Lines|KB|MB|B)\b`)
	smolSch = map[string]bool{"gemini": true, "spartan": true, "gopher": true, "gophers": true, "nex": true, "finger": true, "scroll": true, "guppy": true, "scorpion": true, "text": true}
)

// parseGemtext pulls result links out of a search engine's gemtext page.
func parseGemtext(body, base string) []Result {
	bu, _ := url.Parse(base)
	var out []Result
	var cur *Result
	flush := func() {
		if cur != nil {
			cur.Snippet = strings.TrimSpace(cur.Snippet)
			out = append(out, *cur)
			cur = nil
		}
	}
	for _, ln := range strings.Split(body, "\n") {
		ln = strings.TrimRight(ln, "\r")
		if strings.HasPrefix(ln, "=>") {
			f := strings.Fields(strings.TrimSpace(ln[2:]))
			if len(f) == 0 {
				continue
			}
			lu, err := bu.Parse(f[0])
			if err != nil || !smolSch[lu.Scheme] || lu.Hostname() == bu.Hostname() {
				// nav links end the current result's snippet
				if cur != nil && lu != nil && lu.Hostname() == bu.Hostname() {
					flush()
				}
				continue
			}
			title := strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(ln[2:]), f[0]))
			if strings.Contains(title, "Archived") || strings.Contains(title, "More Info") {
				continue
			}
			flush()
			title = reMeta.ReplaceAllString(reNum.ReplaceAllString(title, ""), "")
			if title == "" {
				title = lu.String()
			}
			cur = &Result{URL: lu.String(), Title: title}
			continue
		}
		if cur == nil {
			continue
		}
		t := strings.TrimSpace(ln)
		if t == "" || strings.HasPrefix(t, "* ") || strings.HasPrefix(t, "#") || strings.HasPrefix(t, "---") || reMeta2.MatchString(t) {
			continue
		}
		t = strings.TrimSpace(strings.TrimPrefix(t, ">"))
		t = strings.NewReplacer("«", "", "»", "", "[", "", "]", "").Replace(t)
		if len(cur.Snippet) < 300 {
			cur.Snippet += " " + t
		}
	}
	flush()
	return out
}

func gemEngine(id, name, proto, home, tmpl string, cut ...string) Engine {
	return Engine{ID: id, Name: name, Proto: proto, Home: home, Search: func(q string) ([]Result, error) {
		u := fmt.Sprintf(tmpl, gemEscape(q))
		body, _, err := geminiGet(u, 15*time.Second)
		if err != nil {
			return nil, err
		}
		return parseGemtext(cutBody(body, cut...), u), nil
	}}
}

func gemEscape(q string) string { return strings.ReplaceAll(url.QueryEscape(q), "+", "%20") }

func veronica(q string) ([]Result, error) {
	body, err := gopherGet("gopher.floodgap.com", 70, "/v2/vs\t"+q, 20*time.Second)
	if err != nil {
		return nil, err
	}
	var out []Result
	for _, ln := range strings.Split(body, "\n") {
		ln = strings.TrimRight(ln, "\r")
		if len(ln) < 2 || ln == "." {
			continue
		}
		t := ln[0]
		f := strings.Split(ln[1:], "\t")
		if len(f) < 4 || t == 'i' || t == '3' {
			continue
		}
		host, port, sel := f[2], strings.TrimSpace(f[3]), f[1]
		if host == "gopher.floodgap.com" && (strings.HasPrefix(sel, "/v2") || sel == "/") {
			continue
		}
		if strings.HasPrefix(sel, "URL:") {
			out = append(out, Result{URL: sel[4:], Title: f[0]})
			continue
		}
		if port == "" {
			port = "70"
		}
		hp := host
		if port != "70" {
			hp += ":" + port
		}
		out = append(out, Result{URL: "gopher://" + hp + "/" + string(t) + sel, Title: strings.Join(strings.Fields(f[0]), " ")})
	}
	return out, nil
}

// cutBody keeps the text between the first start marker and the next end marker.
func cutBody(body string, cut ...string) string {
	if len(cut) > 0 {
		if i := strings.Index(body, cut[0]); i >= 0 {
			body = body[i+len(cut[0]):]
		}
	}
	if len(cut) > 1 {
		if i := strings.Index(body, cut[1]); i >= 0 {
			body = body[:i]
		}
	}
	return body
}

func truckSpartan(q string) ([]Result, error) {
	body, err := spartanGet("search.spartan.truckguy.pro", 300, "/q", q, 15*time.Second)
	if err != nil {
		return nil, err
	}
	return parseGemtext(cutBody(body, "\n---", "\n---"), "spartan://search.spartan.truckguy.pro/q"), nil
}

func atlas(q string) ([]Result, error) {
	body, err := spartanGet("l3.f5.si", 37130, "/search", q, 15*time.Second)
	if err != nil {
		return nil, err
	}
	return parseGemtext(body, "spartan://l3.f5.si:37130/search"), nil
}

var engines = []Engine{
	gemEngine("kennedy", "Kennedy", "Gemini", "gemini://kennedy.gemi.dev/", "gemini://kennedy.gemi.dev/search?%s"),
	gemEngine("tlgs", "TLGS", "Gemini", "gemini://tlgs.one/", "gemini://tlgs.one/search?%s"),
	gemEngine("gsi", "geminispace.info", "Gemini", "gemini://geminispace.info/", "gemini://geminispace.info/search?%s"),
	gemEngine("gemplex", "Gemplex", "Gemini", "gemini://gemplex.space/", "gemini://gemplex.space/search?%s"),
	gemEngine("aura", "AuraSearch", "Gemini/Spartan/Nex/Scroll", "gemini://aurasearch.ddns.net/", "gemini://aurasearch.ddns.net/s/?%s"),
	gemEngine("truck", "Truck Guy", "Gemini", "gemini://search.gemini.truckguy.pro/", "gemini://search.gemini.truckguy.pro/search?%s", "\n---", "\n---"),
	{ID: "veronica", Name: "Veronica-2", Proto: "Gopher", Home: "gopher://gopher.floodgap.com/1/v2", Search: veronica},
	{ID: "truck-spartan", Name: "Truck Guy Spartan", Proto: "Spartan", Home: "spartan://search.spartan.truckguy.pro/", Search: truckSpartan},
	{ID: "atlas", Name: "Spartan Atlas", Proto: "Spartan", Home: "spartan://l3.f5.si:37130/", Search: atlas},
}
