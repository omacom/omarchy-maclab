package minitest

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

// webEntries is what a bundle carries of the web from the Lab release that
// first carries it on (release/lib.sh): the Node, and two builds that share
// their dependencies' files, a link from node_modules into pnpm's store and a
// second name for each shared file, as GNU tar packs them; and from ticket
// 147 on, the LaunchDaemon file of each build.
var webEntries = []tar.Header{
	{Name: "lab-server/node/bin/node", Typeflag: tar.TypeReg, Mode: 0o755},
	{Name: "lab-server/node/LICENSE", Typeflag: tar.TypeReg, Mode: 0o644},
	{Name: "lab-server/web/server.mjs", Typeflag: tar.TypeReg, Mode: 0o644},
	{Name: "lab-server/web/.next/BUILD_ID", Typeflag: tar.TypeReg, Mode: 0o644},
	{Name: "lab-server/web/node_modules/.pnpm/next@16.5.3/node_modules/next/package.json", Typeflag: tar.TypeReg, Mode: 0o644},
	{Name: "lab-server/web/node_modules/next", Typeflag: tar.TypeSymlink, Linkname: ".pnpm/next@16.5.3/node_modules/next", Mode: 0o777},
	{Name: "lab-server/web-next/server.mjs", Typeflag: tar.TypeLink, Linkname: "lab-server/web/server.mjs"},
	{Name: "lab-server/web-next/.next/BUILD_ID", Typeflag: tar.TypeReg, Mode: 0o644},
	{Name: "lab-server/web-next/node_modules/.pnpm/next@16.5.3/node_modules/next/package.json", Typeflag: tar.TypeLink, Linkname: "lab-server/web/node_modules/.pnpm/next@16.5.3/node_modules/next/package.json"},
	{Name: "lab-server/web-next/node_modules/next", Typeflag: tar.TypeSymlink, Linkname: ".pnpm/next@16.5.3/node_modules/next", Mode: 0o777},
	{Name: "lab-server/deploy/org.omarchy-mac.lab.web.plist", Typeflag: tar.TypeReg, Mode: 0o644},
	{Name: "lab-server/deploy/org.omarchy-mac.lab.web-next.plist", Typeflag: tar.TypeReg, Mode: 0o644},
}

// carryTheWeb adds webEntries to the bundle of tag in dir and signs it again.
func carryTheWeb(t *testing.T, k key, dir string) {
	t.Helper()
	file := filepath.Join(dir, bundleName)
	f, err := os.Open(file)
	if err != nil {
		t.Fatal(err)
	}
	gz, err := gzip.NewReader(f)
	if err != nil {
		t.Fatal(err)
	}
	var buf bytes.Buffer
	out := gzip.NewWriter(&buf)
	tw := tar.NewWriter(out)
	tr := tar.NewReader(gz)
	for {
		h, err := tr.Next()
		if err == io.EOF {
			break
		}
		if err != nil {
			t.Fatal(err)
		}
		if err := tw.WriteHeader(h); err != nil {
			t.Fatal(err)
		}
		if _, err := io.Copy(tw, tr); err != nil {
			t.Fatal(err)
		}
	}
	f.Close()
	for _, h := range webEntries {
		text := ""
		if h.Typeflag == tar.TypeReg {
			text = "stands in for " + h.Name + "\n"
		}
		h.Size, h.Uid, h.Gid = int64(len(text)), 54321, 54321
		if err := tw.WriteHeader(&h); err != nil {
			t.Fatal(err)
		}
		io.WriteString(tw, text)
	}
	tw.Close()
	out.Close()
	write(t, file, buf.String(), 0o644)
	k.sign(t, file)
}

// The Deploy installed on the mini when the first Lab release that carries
// the web comes is one that has never heard of it: main's before ticket
// 147. It takes that release as any other: what it does and says for labd is
// what it does and says for the same release without the web, the web is
// unpacked into the build with its links, and nothing of it is started.
func TestTheDeployFromBeforeTheWebTakesABundleThatCarriesItAndStartsNothingOfIt(t *testing.T) {
	tag := "v0.2.0-rc.1"
	deploy := func(web bool) (m *mini, said, calls string) {
		m, k, r := deployed(t)
		dir := filepath.Join(r.dir, tag)
		bundle(t, k, dir, tag, true)
		if web {
			carryTheWeb(t, k, dir)
		}
		before := filepath.Join(filepath.Dir(m.tree), "before")
		for name, text := range beforeWeb(t) {
			write(t, filepath.Join(before, name), text, 0o755)
		}
		cmd := exec.Command(filepath.Join(before, "scripts", "mini", "deploy"), "--from", r.from(tag), tag)
		cmd.Env = m.env
		out, err := cmd.CombinedOutput()
		if err != nil {
			t.Fatalf("the Deploy from before: %v\n%s", err, out)
		}
		said = string(out)
		// What tells one made-up machine from another: its folders, its
		// release server's address, and the number of the Deploy's process.
		same := func(s string) string {
			s = strings.ReplaceAll(s, filepath.Dir(m.root), "MINI")
			s = strings.ReplaceAll(s, r.srv.URL, "RELEASES")
			return regexp.MustCompile(`\.incoming\.\d+`).ReplaceAllString(s, ".incoming.N")
		}
		return m, same(said), same(m.calls())
	}
	_, saidWithout, callsWithout := deploy(false)
	m, said, calls := deploy(true)

	if m.current() != tag {
		t.Fatalf("the mini runs %q, not %s\n%s", m.current(), tag, said)
	}
	if !strings.Contains(calls, "launchctl bootstrap system MINI/r/Library/LaunchDaemons/"+labdLabel+".plist") || !strings.Contains(said, "Deployed "+tag) {
		t.Errorf("labd was not started and checked:\n%s\n%s", said, calls)
	}
	if said != saidWithout {
		t.Errorf("Deploy says, of a release that carries the web:\n%s\nand of the same release without it:\n%s", said, saidWithout)
	}
	if calls != callsWithout {
		t.Errorf("Deploy asks the machine, for a release that carries the web:\n%s\nand for the same release without it:\n%s", calls, callsWithout)
	}
	if strings.Contains(strings.ToLower(calls), "web") || strings.Contains(calls, "node") {
		t.Errorf("Deploy started something of the web:\n%s", calls)
	}
	build := m.path("usr/local/lab/builds/" + tag)
	for _, h := range webEntries {
		path := filepath.Join(build, strings.TrimPrefix(h.Name, "lab-server/"))
		info, err := os.Lstat(path)
		if err != nil {
			t.Errorf("the build lacks %s: %v", h.Name, err)
			continue
		}
		if h.Typeflag == tar.TypeSymlink {
			if to, _ := os.Readlink(path); to != h.Linkname {
				t.Errorf("%s links to %q, want %q", h.Name, to, h.Linkname)
			}
		} else if info.Mode()&0o022 != 0 {
			t.Errorf("%s is writable by others: %v", h.Name, info.Mode())
		}
	}
	if info, err := os.Stat(filepath.Join(build, "node", "bin", "node")); err != nil || info.Mode()&0o111 == 0 {
		t.Errorf("the build's node is not executable: %v", err)
	}
	if got := read(t, filepath.Join(build, "web-next", "server.mjs")); got != "stands in for lab-server/web/server.mjs\n" {
		t.Errorf("web-next/server.mjs, a second name of web's, holds %q", got)
	}
	entries, _ := os.ReadDir(m.path("Library/LaunchDaemons"))
	for _, e := range entries {
		if strings.Contains(e.Name(), "web") {
			t.Errorf("Deploy installed %s", e.Name())
		}
	}
}
