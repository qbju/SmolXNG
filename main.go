package main

import (
	"bufio"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/json"
	"encoding/pem"
	"flag"
	"fmt"
	"html/template"
	"log"
	"math/big"
	"net"
	"net/http"
	"net/url"
	"os"
	"sort"
	"strings"
	"sync"
	"time"
)

type EngineStatus struct {
	ID, Name string
	Count    int
	Ms       int64
	Err      string
}

type Answer struct {
	Query   string         `json:"query"`
	Results []Result       `json:"results"`
	Status  []EngineStatus `json:"engines"`
	At      time.Time      `json:"at"`
}

type cacheEnt struct {
	res  []Result
	err  error
	ms   int64
	when time.Time
}

var (
	cmu   sync.Mutex
	cache = map[string]cacheEnt{}
)

func runEngine(e Engine, q string) cacheEnt {
	k := e.ID + "\x00" + q
	cmu.Lock()
	if c, ok := cache[k]; ok && time.Since(c.when) < 15*time.Minute {
		cmu.Unlock()
		return c
	}
	cmu.Unlock()
	t := time.Now()
	r, err := e.Search(q)
	c := cacheEnt{r, err, time.Since(t).Milliseconds(), time.Now()}
	if err != nil {
		c.when = time.Now().Add(-14 * time.Minute) // retry failures after ~1 min
	}
	cmu.Lock()
	if len(cache) > 3000 {
		cache = map[string]cacheEnt{}
	}
	cache[k] = c
	cmu.Unlock()
	return c
}

func normURL(s string) string {
	u, err := url.Parse(s)
	if err != nil {
		return s
	}
	u.Host = strings.ToLower(u.Host)
	switch {
	case u.Scheme == "gemini" && u.Port() == "1965", u.Scheme == "gopher" && u.Port() == "70", u.Scheme == "spartan" && u.Port() == "300":
		u.Host = u.Hostname()
	}
	if u.Path == "" {
		u.Path = "/"
	}
	u.Fragment = ""
	return u.String()
}

func search(q string, sel map[string]bool) Answer {
	var wg sync.WaitGroup
	type out struct {
		e Engine
		c cacheEnt
	}
	var es []Engine
	for _, e := range engines {
		if len(sel) == 0 || sel[e.ID] {
			es = append(es, e)
		}
	}
	outs := make([]out, len(es))
	for i, e := range es {
		wg.Add(1)
		go func(i int, e Engine) { defer wg.Done(); outs[i] = out{e, runEngine(e, q)} }(i, e)
	}
	wg.Wait()
	merged := map[string]*Result{}
	var order []string
	var st []EngineStatus
	for _, o := range outs {
		s := EngineStatus{ID: o.e.ID, Name: o.e.Name, Count: len(o.c.res), Ms: o.c.ms}
		if o.c.err != nil {
			s.Err = o.c.err.Error()
		}
		st = append(st, s)
		seen := map[string]bool{}
		rank := 0
		for _, r := range o.c.res {
			k := normURL(r.URL)
			if seen[k] {
				continue
			}
			seen[k] = true
			rank++
			m, ok := merged[k]
			if !ok {
				m = &Result{URL: r.URL, Title: r.Title, Snippet: r.Snippet}
				merged[k] = m
				order = append(order, k)
			}
			if len(r.Snippet) > len(m.Snippet) {
				m.Snippet = r.Snippet
			}
			m.Engines = append(m.Engines, o.e.Name)
			m.Score += 1.0 / float64(60+rank) * 60
		}
	}
	res := make([]Result, 0, len(order))
	for _, k := range order {
		res = append(res, *merged[k])
	}
	sort.SliceStable(res, func(i, j int) bool { return res[i].Score > res[j].Score })
	return Answer{Query: q, Results: res, Status: st, At: time.Now()}
}

func selFrom(v []string) map[string]bool {
	m := map[string]bool{}
	for _, s := range v {
		for _, x := range strings.Split(s, ",") {
			if x = strings.TrimSpace(x); x != "" {
				m[x] = true
			}
		}
	}
	return m
}

func proxyURL(s string) string {
	u, err := url.Parse(s)
	if err != nil {
		return ""
	}
	switch u.Scheme {
	case "gemini", "gopher", "spartan", "finger":
		return "https://portal.mozz.us/" + u.Scheme + "/" + strings.TrimPrefix(s, u.Scheme+"://")
	}
	return ""
}

var tpl = template.Must(template.New("p").Funcs(template.FuncMap{
	"proxy":  proxyURL,
	"scheme": func(s string) string { u, _ := url.Parse(s); if u == nil { return "" }; return u.Scheme },
	"join":   func(a []string) string { return strings.Join(a, " · ") },
	"on":     func(m map[string]bool, id string) bool { return len(m) == 0 || m[id] },
}).Parse(page))

func httpHandler(w http.ResponseWriter, r *http.Request) {
	q := strings.TrimSpace(r.URL.Query().Get("q"))
	sel := selFrom(r.URL.Query()["e"])
	if r.URL.Path == "/search.json" {
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.Header().Set("Access-Control-Allow-Origin", "*")
		if q == "" {
			json.NewEncoder(w).Encode(map[string]any{"engines": engines})
			return
		}
		json.NewEncoder(w).Encode(search(q, sel))
		return
	}
	if r.URL.Path == "/opensearch.xml" {
		w.Header().Set("Content-Type", "application/opensearchdescription+xml")
		base := "https://" + r.Host
		fmt.Fprintf(w, `<?xml version="1.0"?><OpenSearchDescription xmlns="http://a9.com/-/spec/opensearch/1.1/"><ShortName>SmolXNG</ShortName><Description>Smolnet metasearch</Description><InputEncoding>UTF-8</InputEncoding><Url type="text/html" template="%s/?q={searchTerms}"/></OpenSearchDescription>`, base)
		return
	}
	if r.URL.Path != "/" {
		http.NotFound(w, r)
		return
	}
	data := map[string]any{"Q": q, "Engines": engines, "Sel": sel}
	if q != "" {
		a := search(q, sel)
		data["A"] = a
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	tpl.Execute(w, data)
}

// ---- Gemini frontend ----

func selfCert(dir string) (tls.Certificate, error) {
	cp, kp := dir+"/cert.pem", dir+"/key.pem"
	if c, err := tls.LoadX509KeyPair(cp, kp); err == nil {
		return c, nil
	}
	k, _ := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	t := x509.Certificate{SerialNumber: big.NewInt(time.Now().UnixNano()), Subject: pkix.Name{CommonName: "smolxng"},
		NotBefore: time.Now().Add(-time.Hour), NotAfter: time.Now().AddDate(20, 0, 0), DNSNames: []string{"smolxng", "localhost"}}
	der, err := x509.CreateCertificate(rand.Reader, &t, &t, &k.PublicKey, k)
	if err != nil {
		return tls.Certificate{}, err
	}
	kb, _ := x509.MarshalECPrivateKey(k)
	os.WriteFile(cp, pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der}), 0644)
	os.WriteFile(kp, pem.EncodeToMemory(&pem.Block{Type: "EC PRIVATE KEY", Bytes: kb}), 0600)
	return tls.LoadX509KeyPair(cp, kp)
}

func gemText(q string) string {
	var b strings.Builder
	b.WriteString("# SmolXNG\n\nSmolnet metasearch: ")
	var names []string
	for _, e := range engines {
		names = append(names, e.Name)
	}
	b.WriteString(strings.Join(names, ", ") + "\n\n=> /search 🔍 Search\n\n")
	if q == "" {
		return b.String()
	}
	a := search(q, nil)
	fmt.Fprintf(&b, "## %s — %d results\n\n", q, len(a.Results))
	for i, r := range a.Results {
		if i >= 100 {
			break
		}
		fmt.Fprintf(&b, "=> %s %s\n", r.URL, r.Title)
		if r.Snippet != "" {
			fmt.Fprintf(&b, "> %s\n", r.Snippet)
		}
		fmt.Fprintf(&b, "* %s\n\n", strings.Join(r.Engines, " · "))
	}
	b.WriteString("## Engines\n")
	for _, s := range a.Status {
		if s.Err != "" {
			fmt.Fprintf(&b, "* %s: error (%s)\n", s.Name, s.Err)
		} else {
			fmt.Fprintf(&b, "* %s: %d (%d ms)\n", s.Name, s.Count, s.Ms)
		}
	}
	return b.String()
}

func serveGemini(addr, dir string) {
	cert, err := selfCert(dir)
	if err != nil {
		log.Print(err)
		return
	}
	ln, err := tls.Listen("tcp", addr, &tls.Config{Certificates: []tls.Certificate{cert}, MinVersion: tls.VersionTLS12})
	if err != nil {
		log.Print("gemini: ", err)
		return
	}
	log.Print("gemini on ", addr)
	for {
		c, err := ln.Accept()
		if err != nil {
			continue
		}
		go func(c net.Conn) {
			defer c.Close()
			c.SetDeadline(time.Now().Add(90 * time.Second))
			line, err := bufio.NewReader(c).ReadString('\n')
			if err != nil {
				return
			}
			u, err := url.Parse(strings.TrimSpace(line))
			if err != nil {
				fmt.Fprint(c, "59 bad request\r\n")
				return
			}
			q, _ := url.QueryUnescape(u.RawQuery)
			switch u.Path {
			case "", "/":
				fmt.Fprint(c, "20 text/gemini; lang=en\r\n"+gemText(""))
			case "/search":
				if q == "" {
					fmt.Fprint(c, "10 Search smolnet\r\n")
					return
				}
				fmt.Fprint(c, "20 text/gemini; lang=en\r\n"+gemText(q))
			default:
				fmt.Fprint(c, "51 not found\r\n")
			}
		}(c)
	}
}

func main() {
	addr := flag.String("http", ":8130", "http listen")
	gaddr := flag.String("gemini", "", "gemini listen (e.g. [::]:1965)")
	dir := flag.String("dir", ".", "data dir for gemini cert")
	cli := flag.String("q", "", "search once and print JSON")
	flag.Parse()
	if *cli != "" {
		json.NewEncoder(os.Stdout).Encode(search(*cli, nil))
		return
	}
	if *gaddr != "" {
		go serveGemini(*gaddr, *dir)
	}
	log.Print("http on ", *addr)
	log.Fatal(http.ListenAndServe(*addr, http.HandlerFunc(httpHandler)))
}
