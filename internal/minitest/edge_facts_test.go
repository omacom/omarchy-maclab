package minitest

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// edge-facts is what the Front door's tests ask the mini: where the tunnel
// leads, who listens, and what the caller log holds for a path. It prints
// counts and words, never an address.

func sha(text string) string {
	sum := sha256.Sum256([]byte(text))
	return hex.EncodeToString(sum[:])
}

// edgeMini is a mini with a Deployed route file and labd's socket for the
// tunnel. It is not set up for the web: nothing of /var/lab-web is there.
func edgeMini(t *testing.T) *mini {
	t.Helper()
	m := newMini(t)
	write(t, filepath.Join(m.tree, "deploy", labdLabel+".plist"), read(t, filepath.Join(repo(t), "deploy", labdLabel+".plist")), 0o644)
	write(t, m.path("usr/local/lab/current/deploy/cloudflared.yml"), read(t, filepath.Join(repo(t), labdRoutes)), 0o644)
	m.socket("var/lab/run/labd.sock", 0o600, -1)
	return m
}

// socket is a listening Unix socket at path with mode, in the group gid if
// one is given, as labd leaves one of its own.
func (m *mini) socket(path string, mode os.FileMode, gid int) {
	m.t.Helper()
	at := m.path(path)
	if err := os.MkdirAll(filepath.Dir(at), 0o755); err != nil {
		m.t.Fatal(err)
	}
	ln, err := net.Listen("unix", at)
	if err != nil {
		m.t.Fatal(err)
	}
	m.t.Cleanup(func() { ln.Close() })
	if err := os.Chown(at, -1, gid); err != nil {
		m.t.Fatal(err)
	}
	if err := os.Chmod(at, mode); err != nil {
		m.t.Fatal(err)
	}
}

const listening = "labd 10 lab 7u IPv4 0x1 0t0 TCP 127.0.0.1:7770 (LISTEN)\n" +
	"cloudflar 11 lab 9u IPv4 0x2 0t0 TCP 127.0.0.1:20241 (LISTEN)\n" +
	"oobd 12 root 5u IPv4 0x3 0t0 TCP 127.0.0.1:7780 (LISTEN)\n" +
	"sshd 13 root 5u IPv4 0x4 0t0 TCP *:22 (LISTEN)\n" +
	"tailscale 14 root 5u IPv4 0x5 0t0 TCP 100.64.0.7:40000 (LISTEN)\n"

func TestEdgeFactsSaysWhereTheTunnelLeadsAndWhoListens(t *testing.T) {
	m := edgeMini(t)
	m.set("lsof.-sTCP:LISTEN", listening)
	want := "tunnel_origin=socket\ntunnel_socket=ok\nweb_socket=none\nlabd_routes=2\nweb_next_routes=0\nweb_routes=0\nlab_listeners=3\nbeyond_loopback=0\nbeyond_loopback_ports=\n"
	if out := m.ok("edge-facts", "origin"); out != want {
		t.Errorf("origin said:\n%swant:\n%s", out, want)
	}

	// A daemon of the lab's that listens beyond this machine is named by
	// its port, whatever account it runs as.
	m.set("lsof.-sTCP:LISTEN", listening+"labd 10 lab 8u IPv6 0x6 0t0 TCP *:7770 (LISTEN)\noobd 12 root 6u IPv4 0x7 0t0 TCP 192.168.1.20:7780 (LISTEN)\n")
	out := m.ok("edge-facts", "origin")
	if !strings.Contains(out, "lab_listeners=5\nbeyond_loopback=2\nbeyond_loopback_ports=labd:7770,oobd:7780\n") || strings.Contains(out, "192.168") {
		t.Errorf("with two ports open beyond loopback it said:\n%s", out)
	}

	// A route that leads anywhere but the socket, and a socket others open.
	routes := m.path("usr/local/lab/current/deploy/cloudflared.yml")
	write(t, routes, strings.Replace(read(t, routes), "unix:/var/lab/run/labd.sock", "http://127.0.0.1:7770", 1), 0o644)
	if err := os.Chmod(m.path("var/lab/run/labd.sock"), 0o666); err != nil {
		t.Fatal(err)
	}
	if out := m.ok("edge-facts", "origin"); !strings.Contains(out, "tunnel_origin=other\ntunnel_socket=open\n") {
		t.Errorf("with a route to a port and an open socket it said:\n%s", out)
	}
	os.Remove(m.path("var/lab/run/labd.sock"))
	if out := m.ok("edge-facts", "origin"); !strings.Contains(out, "tunnel_socket=missing\n") {
		t.Errorf("with no socket it said:\n%s", out)
	}
}

// webFolders makes /var/lab-web and the folder labd's socket for the web
// goes in, as the set-up makes them: root's own, and in it one the lab
// account's and the web's group's alone.
func (m *mini) webFolders(web int) {
	m.t.Helper()
	for _, d := range []struct {
		path string
		mode os.FileMode
		gid  int
	}{{"var/lab-web", 0o755, os.Getgid()}, {"var/lab-web/run", 0o750, web}} {
		if err := os.MkdirAll(m.path(d.path), 0o755); err != nil {
			m.t.Fatal(err)
		}
		m.give(d.path, d.mode, d.gid)
	}
}

// give sets the mode and the group of what is at path.
func (m *mini) give(path string, mode os.FileMode, gid int) {
	m.t.Helper()
	if err := os.Chown(m.path(path), -1, gid); err != nil {
		m.t.Fatal(err)
	}
	if err := os.Chmod(m.path(path), mode); err != nil {
		m.t.Fatal(err)
	}
}

// labd's sockets are told apart by name, each by its own rule: the tunnel's
// is the lab account's alone, and the web's is the lab account's and the
// web's group's. A socket is no TCP port, so the count of listeners is the
// same with the web's socket as without it.
func TestEdgeFactsNamesLabdsSocketForTheWeb(t *testing.T) {
	m := edgeMini(t)
	name, web, distinct := webGroup(t)
	m.env = append(m.env, "LAB_WEB_GROUP="+name)
	m.set("lsof.-sTCP:LISTEN", listening)
	const at = "var/lab-web/run/labd.sock"
	said := func(want, when string) {
		t.Helper()
		want = "tunnel_origin=socket\ntunnel_socket=ok\nweb_socket=" + want + "\nlabd_routes=2\nweb_next_routes=0\nweb_routes=0\nlab_listeners=3\nbeyond_loopback=0\nbeyond_loopback_ports=\n"
		if out := m.ok("edge-facts", "origin"); out != want {
			t.Errorf("%s, origin said:\n%swant:\n%s", when, out, want)
		}
	}

	said("none", "on a mini that is not set up for the web")

	// Something that is no folder where a folder of the web's goes: labd
	// does not start with that in its socket's way, so the mini is not one
	// that is only not set up for the web.
	elsewhere := m.path("elsewhere")
	if err := os.MkdirAll(elsewhere, 0o755); err != nil {
		t.Fatal(err)
	}
	for _, at := range []string{"var/lab-web", "var/lab-web/run"} {
		write(t, m.path(at), "", 0o644)
		said("missing", "with a file at /"+at)
		os.Remove(m.path(at))
		if err := os.Symlink(elsewhere, m.path(at)); err != nil {
			t.Fatal(err)
		}
		said("missing", "with a symbolic link at /"+at)
		os.Remove(m.path(at))

		// The folder above the socket's own, as the set-up makes it, and
		// nothing in it: labd finds no folder for its socket and opens none.
		if err := os.MkdirAll(m.path("var/lab-web"), 0o755); err != nil {
			t.Fatal(err)
		}
		m.give("var/lab-web", 0o755, os.Getgid())
		said("none", "with /var/lab-web and no folder for the socket in it")
	}

	// /var/lab-web is there and not as the set-up makes it: labd, which is
	// not root, may not get to look in it, and does not start then.
	for _, mode := range []os.FileMode{0o700, 0o750, 0o775} {
		m.give("var/lab-web", mode, os.Getgid())
		said("open", "with no folder for the socket in a /var/lab-web at "+mode.String())
	}
	m.give("var/lab-web", 0o755, os.Getgid())
	said("none", "with /var/lab-web as the set-up makes it and no folder for the socket in it")

	// Set up for the web, and labd has not opened its socket there.
	m.webFolders(web)
	said("missing", "with the web's folder and no socket in it")

	// As labd makes it: its own account's and the web's group's.
	m.socket(at, 0o660, web)
	said("ok", "with labd's socket for the web as labd makes it")

	// Anyone else who may open it could name any caller's address to labd.
	for _, mode := range []os.FileMode{0o666, 0o662, 0o664} {
		if err := os.Chmod(m.path(at), mode); err != nil {
			t.Fatal(err)
		}
		said("open", "with a socket for the web at "+mode.String())
	}
	if distinct {
		if err := os.Chown(m.path(at), -1, os.Getgid()); err != nil {
			t.Fatal(err)
		}
		if err := os.Chmod(m.path(at), 0o660); err != nil {
			t.Fatal(err)
		}
		said("open", "with a socket for the web that another group opens")
		if err := os.Chown(m.path(at), -1, web); err != nil {
			t.Fatal(err)
		}
	}

	// One the web cannot open is no use to it.
	if err := os.Chmod(m.path(at), 0o600); err != nil {
		t.Fatal(err)
	}
	said("closed", "with a socket for the web that only the lab account opens")
	m.give(at, 0o660, web)
	said("ok", "with the socket as labd makes it again")

	// Who may open the socket is who may also enter its folder, and whoever
	// may write in a folder that leads to it can put another in its place:
	// the folders are judged with the socket.
	m.give("var/lab-web/run", 0o700, web)
	said("closed", "with the socket's folder closed to the web's group")
	for _, mode := range []os.FileMode{0o755, 0o770, 0o751} {
		m.give("var/lab-web/run", mode, web)
		said("open", "with the socket's folder at "+mode.String())
	}
	if distinct {
		m.give("var/lab-web/run", 0o750, os.Getgid())
		said("open", "with the socket's folder another group's")
	}
	m.give("var/lab-web/run", 0o750, web)
	for _, mode := range []os.FileMode{0o775, 0o757} {
		m.give("var/lab-web", mode, os.Getgid())
		said("open", "with /var/lab-web at "+mode.String())
	}
	m.give("var/lab-web", 0o755, os.Getgid())
	said("ok", "with everything as the set-up and labd make it again")
}

// The tunnel leads to labd's socket for the tunnel and to no other of
// labd's: on its socket for the web labd believes the address the caller
// names, so a route to it would let anyone on the internet name one.
func TestEdgeFactsRefusesARouteToLabdsSocketForTheWeb(t *testing.T) {
	m := edgeMini(t)
	_, web, _ := webGroup(t)
	m.set("lsof.-sTCP:LISTEN", listening)
	m.webFolders(web)
	m.socket("var/lab-web/run/labd.sock", 0o660, web)
	routes := m.path("usr/local/lab/current/deploy/cloudflared.yml")
	led := strings.Replace(read(t, routes), "unix:/var/lab/run/labd.sock", "unix:/var/lab-web/run/labd.sock", 1)
	if led == read(t, routes) {
		t.Fatal("the route file does not name labd's socket as unix:/var/lab/run/labd.sock")
	}
	write(t, routes, led, 0o644)

	if out := m.ok("edge-facts", "origin"); !strings.Contains(out, "tunnel_origin=other\n") {
		t.Errorf("with a route to labd's socket for the web it said:\n%s", out)
	}
}

// Asked for something it does not know, each script says how it is used,
// to the last line of what it says of itself and no further.
func TestTheScriptsThatNameTheWebSayHowTheyAreUsed(t *testing.T) {
	m := edgeMini(t)
	for _, c := range []struct {
		script, names, ends string
	}{
		{"edge-facts", "web_socket=none|ok|missing|open|closed", "Needs only what macOS has.\n"},
		{"setup", "--web ", " after this.\n"},
		{"web-facts", "labd_key=web|other|missing", "Needs only what macOS has.\n"},
	} {
		out := m.refused(c.script, "--no-such-thing")
		if !strings.Contains(out, c.names) || !strings.HasSuffix(out, c.ends) || strings.Contains(out, "set -euo pipefail") {
			t.Errorf("%s says of its use:\n%s\nwant it to name %q and to end with %q", c.script, out, c.names, c.ends)
		}
	}
}

func TestEdgeFactsCountsTheCallerLogAndNamesNoAddress(t *testing.T) {
	m := edgeMini(t)
	line := func(addr, ray, path string) string {
		if ray != "" {
			ray = `"ray":"` + ray + `",`
		}
		return fmt.Sprintf(`{"time":"2026-11-15T00:00:00Z","addr":"%s",%s"method":"GET","path":"%s","status":404,"ms":1,"agent":"curl/8"}`+"\n", addr, ray, path)
	}
	today := time.Now().UTC().Format("2006-01-02")
	yesterday := time.Now().UTC().Add(-24 * time.Hour).Format("2006-01-02")
	write(t, m.path("var/lab/data/callers/"+yesterday+".log"), line("192.0.2.10", "aaaa-BNE", "/fd08-x-plain"), 0o600)
	write(t, m.path("var/lab/data/callers/"+today+".log"),
		line("192.0.2.10", "bbbb-BNE", "/fd08-x-plain")+
			line("192.0.2.10", "cccc-BNE", "/fd08-x-forged")+
			line("203.0.113.77", "dddd-BNE", "/fd08-x-believed")+
			line("127.0.0.1", "", "/fd08-x-loopback")+
			line("192.0.2.99", "eeee-BNE", "/fd08-x-plain-not-this"), 0o600)

	for _, c := range []struct {
		args []string
		want string
	}{
		{[]string{"/fd08-x-plain", "203.0.113.77", sha("192.0.2.10")}, "lines=2\nwith_ray=2\nforged=0\naddresses=1\nas_expected=2\n"},
		{[]string{"/fd08-x-forged", "203.0.113.77", sha("192.0.2.10")}, "lines=1\nwith_ray=1\nforged=0\naddresses=1\nas_expected=1\n"},
		{[]string{"/fd08-x-believed", "203.0.113.77", sha("192.0.2.10")}, "lines=1\nwith_ray=1\nforged=1\naddresses=1\nas_expected=0\n"},
		{[]string{"/fd08-x-loopback", "203.0.113.77", sha("127.0.0.1")}, "lines=1\nwith_ray=0\nforged=0\naddresses=1\nas_expected=1\n"},
		{[]string{"/fd08-x-loopback"}, "lines=1\nwith_ray=0\nforged=0\naddresses=1\nas_expected=0\n"},
		{[]string{"/fd08-nobody-asked"}, "lines=0\nwith_ray=0\nforged=0\naddresses=0\nas_expected=0\n"},
	} {
		out := m.ok("edge-facts", append([]string{"callers"}, c.args...)...)
		if out != c.want {
			t.Errorf("callers %v said:\n%swant:\n%s", c.args[:1], out, c.want)
		}
		if strings.Contains(out, "192.0.2") || strings.Contains(out, "BNE") {
			t.Errorf("callers named an address or a ray id:\n%s", out)
		}
	}
	// The log is read as the lab account.
	if calls := m.calls(); !strings.Contains(calls, "as-lab cat ") {
		t.Errorf("the caller log was not read as the lab account:\n%s", calls)
	}

	for _, bad := range [][]string{{}, {"callers"}, {"callers", "no-slash"}, {"callers", "/a b"}, {"callers", "/x", "not an address"}, {"callers", "/x", "203.0.113.77", "short"},
		{"callers", "/x", "203.0.113.77", sha("x"), "more"}, {"origin", "more"}, {"everything"}} {
		if out, code := m.run("edge-facts", bad...); code != 2 || !strings.Contains(out, "edge-facts origin") {
			t.Errorf("edge-facts %v: exit %d\n%s", bad, code, out)
		}
	}
}

// A link planted where the caller log is kept is refused, and nothing is
// read through it.
func TestEdgeFactsRefusesAPlantedCallerLog(t *testing.T) {
	m := edgeMini(t)
	elsewhere := t.TempDir()
	write(t, filepath.Join(elsewhere, time.Now().UTC().Format("2006-01-02")+".log"), `{"addr":"192.0.2.10","path":"/x","status":200}`+"\n", 0o600)
	if err := os.MkdirAll(m.path("var/lab/data"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(elsewhere, m.path("var/lab/data/callers")); err != nil {
		t.Fatal(err)
	}
	if out := m.refused("edge-facts", "callers", "/x"); !strings.Contains(out, "is a symbolic link") || strings.Contains(out, "lines=") {
		t.Errorf("with a link for the caller log it said:\n%s", out)
	}
}

func TestEdgeFactsCountsTheWebRoutesBySocket(t *testing.T) {
	m := edgeMini(t)
	m.set("lsof.-sTCP:LISTEN", listening+"node 14 _labweb 9u IPv4 0x1 0t0 TCP *:7770 (LISTEN)\n")
	file := m.path("usr/local/lab/current/deploy/cloudflared.yml")
	config := read(t, filepath.Join(repo(t), sideRoutes))
	write(t, file, config, 0644)
	out := m.ok("edge-facts", "origin")
	if !strings.HasPrefix(out, "tunnel_origin=socket\n") || !strings.Contains(out, "labd_routes=2\nweb_next_routes=1\nweb_routes=1\nlab_listeners=4\nbeyond_loopback=1\nbeyond_loopback_ports=node:7770\n") {
		t.Errorf("with both web builds: %s", out)
	}
	for _, bad := range []string{"/var/lab-web/run/labd.sock", "/var/lab-web/web/web.sock", "/var/lab/run/ops.sock"} {
		write(t, file, strings.Replace(config, "/var/lab-web/web/web-next.sock", bad, 1), 0644)
		if out := m.ok("edge-facts", "origin"); !strings.Contains(out, "tunnel_origin=other\n") {
			t.Errorf("with a misplaced route: %s", out)
		}
	}
}

func TestEdgeFactsChecksTheTunnelRulesInOrder(t *testing.T) {
	m := edgeMini(t)
	file := m.path("usr/local/lab/current/deploy/cloudflared.yml")
	config := read(t, filepath.Join(repo(t), sideRoutes))
	parts := strings.Split(config, "\n  - ")
	if len(parts) != 6 {
		t.Fatal("want five rules")
	}
	preview, docs, pages := parts[1], parts[2], parts[3]
	swap := func(a, b string) string {
		// Leave the Alias on labd when swapping the first three rules.
		first := strings.Join(parts[1:4], "\n  - ")
		return strings.Replace(config, first, strings.NewReplacer(a, b, b, a).Replace(first), 1)
	}
	for _, c := range []struct {
		name, routes, web string
	}{
		{"preview and Docs sockets swapped", swap("web-next.sock", "web.sock"), "1"},
		{"preview and Lab pages sockets swapped", swap("/var/lab-web/web/web-next.sock", labdSocket), "1"},
		{"Lab pages before preview", swap(preview, pages), "1"},
		{"unanchored path", strings.Replace(config, "^/next", "/next", 1), "1"},
		{"extra Docs rule", strings.Replace(config, docs, docs+"\n  - "+docs, 1), "2"},
		{"Docs on the Lab address", strings.Replace(config, "docs.omarchy-mac.org", "lab.omarchy-mac.org", 1), "1"},
	} {
		t.Run(c.name, func(t *testing.T) {
			write(t, file, c.routes, 0o644)
			out := m.ok("edge-facts", "origin")
			if !strings.HasPrefix(out, "tunnel_origin=other\n") || !strings.Contains(out, "labd_routes=2\nweb_next_routes=1\nweb_routes="+c.web+"\n") {
				t.Errorf("misplaced route: %s", out)
			}
		})
	}
}

func TestEdgeFactsRefusesDriftAfterTheSwitch(t *testing.T) {
	m := edgeMini(t)
	config := read(t, filepath.Join(repo(t), switchRoutes))
	for _, bad := range []string{strings.TrimPrefix(labdPaths, "^"), strings.Replace(labdPaths, "join", "auth/.*", 1), strings.Replace(labdPaths, "[^/]+", ".*", 1)} {
		write(t, m.path("usr/local/lab/current/deploy/cloudflared.yml"), strings.Replace(config, labdPaths, bad, 1), 0644)
		if out := m.ok("edge-facts", "origin"); !strings.HasPrefix(out, "tunnel_origin=other\n") {
			t.Errorf("accepted %s: %s", bad, out)
		}
	}
}
