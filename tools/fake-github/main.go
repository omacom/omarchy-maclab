// Command fake-github serves internal/githubtest on a loopback port, so a
// labd under development has something to sign people in against, with a
// browser or, for a Mac, with the device flow (the code a Mac shows is
// typed at /login/device):
//
//	go run ./tools/fake-github --files /tmp/lab/sign-in --user ada:1001 --user grace:1002:private
//	labd --sign-in /tmp/lab/sign-in --github-url http://127.0.0.1:7791 ...
//
// --docs-site makes a commit of this repository on the stand-in's main whose
// tarball holds the folder as docs/site/, for labd's docs hook and lab docs
// sync to fetch: repeated, each commit follows the one before, and main is
// at the last. Each commit's id is logged.
//
// An account given as handle:id:private keeps its e-mail address private, as
// GitHub lets one: its profile names none.
//
// --files writes the two files labd's --sign-in reads for the OAuth app
// (github-client-id, github-client-secret); the admins file beside them is
// yours to write, one account id a line. It is not GitHub and signs anyone in
// as any account it was given: it listens on loopback only, and labd takes
// --github-url only for a loopback address and never beside --socket.
package main

import (
	"archive/tar"
	"crypto/sha1"
	"encoding/hex"
	"flag"
	"fmt"
	"io/fs"
	"log"
	"net"
	"net/http"
	"net/netip"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/omacom/omarchy-maclab/internal/githubtest"
)

type folders []string

func (f *folders) String() string     { return strings.Join(*f, ",") }
func (f *folders) Set(v string) error { *f = append(*f, v); return nil }

// docsCommit makes a commit whose tarball holds the regular files of dir
// as docs/site/, following parent.
func docsCommit(g *githubtest.Server, n int, dir, parent string) (string, error) {
	entries := []githubtest.TarEntry{{Name: "docs/", Type: tar.TypeDir}, {Name: "docs/site/", Type: tar.TypeDir}}
	err := filepath.WalkDir(dir, func(path string, d fs.DirEntry, err error) error {
		if err != nil || path == dir {
			return err
		}
		rel, _ := filepath.Rel(dir, path)
		switch {
		case d.IsDir():
			entries = append(entries, githubtest.TarEntry{Name: "docs/site/" + filepath.ToSlash(rel) + "/", Type: tar.TypeDir})
		case d.Type().IsRegular():
			b, err := os.ReadFile(path)
			if err != nil {
				return err
			}
			entries = append(entries, githubtest.TarEntry{Name: "docs/site/" + filepath.ToSlash(rel), Body: string(b), Size: int64(len(b))})
		}
		return nil
	})
	if err != nil {
		return "", err
	}
	// The commit's id comes from what it holds and what it follows, so a
	// folder changed between two runs is a new commit.
	h := sha1.New()
	fmt.Fprintf(h, "%d %s\n", n, parent)
	for _, e := range entries {
		fmt.Fprintf(h, "%s %d\n%s", e.Name, len(e.Body), e.Body)
	}
	sha := hex.EncodeToString(h.Sum(nil))
	var parents []string
	if parent != "" {
		parents = []string{parent}
	}
	g.AddCommit(sha, githubtest.Tar("omacom-omarchy-maclab-"+sha[:7], sha, entries...), parents...)
	return sha, nil
}

type account struct {
	githubtest.User
	private bool
}

type users []account

func (u *users) String() string { return fmt.Sprint(*u) }

func (u *users) Set(v string) error {
	login, raw, ok := strings.Cut(v, ":")
	raw, mark, marked := strings.Cut(raw, ":")
	id, err := strconv.ParseInt(raw, 10, 64)
	if !ok || login == "" || err != nil || id <= 0 || marked && mark != "private" {
		return fmt.Errorf("want handle:account-id, such as ada:1001, or handle:account-id:private")
	}
	*u = append(*u, account{githubtest.User{ID: id, Login: login}, marked})
	return nil
}

func main() {
	listen := flag.String("listen", "127.0.0.1:7791", "the loopback address to serve on")
	files := flag.String("files", "", "a folder to write github-client-id and github-client-secret into, for labd --sign-in")
	var us users
	flag.Var(&us, "user", "an account as handle:account-id, or handle:account-id:private for one whose e-mail address is private; repeat for more (default ada:1001)")
	var sites folders
	flag.Var(&sites, "docs-site", "a folder of docs pages, made a commit on main as docs/site/; repeat for more, each following the one before")
	flag.Parse()
	if len(us) == 0 {
		us = users{{User: githubtest.User{ID: 1001, Login: "ada"}}}
	}
	ap, err := netip.ParseAddrPort(*listen)
	if err != nil || !ap.Addr().IsLoopback() {
		log.Fatalf("--listen %s: fake-github serves on a loopback address only, such as 127.0.0.1:7791", *listen)
	}
	g := githubtest.New("fake-client-id", "fake-client-secret")
	for _, u := range us {
		g.AddUser(u.ID, u.Login)
		if u.private {
			g.HideEmail(u.ID)
		}
	}
	main := ""
	for i, dir := range sites {
		sha, err := docsCommit(g, i, dir, main)
		if err != nil {
			log.Fatal(err)
		}
		main = sha
		log.Printf("commit %s: %s as docs/site/", sha, dir)
	}
	if main != "" {
		g.SetBranch("main", main)
	}
	if *files != "" {
		if err := os.MkdirAll(*files, 0o700); err != nil {
			log.Fatal(err)
		}
		for name, value := range map[string]string{"github-client-id": g.ClientID, "github-client-secret": g.ClientSecret} {
			if err := os.WriteFile(filepath.Join(*files, name), []byte(value+"\n"), 0o600); err != nil {
				log.Fatal(err)
			}
		}
	}
	ln, err := net.Listen("tcp", *listen)
	if err != nil {
		log.Fatal(err)
	}
	log.Printf("fake GitHub (not GitHub) on http://%s with %d account(s); point labd at it with --github-url http://%s", ln.Addr(), len(us), ln.Addr())
	hs := &http.Server{Handler: g, ReadHeaderTimeout: 10 * time.Second}
	log.Fatal(hs.Serve(ln))
}
