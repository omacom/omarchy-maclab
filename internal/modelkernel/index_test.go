package modelkernel

import (
	"archive/tar"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/binary"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/klauspost/compress/zstd"
)

func exampleTree() []byte {
	var b []byte
	word := func(n int) { b = binary.BigEndian.AppendUint32(b, uint32(n)) }
	text := func(s string) {
		b = append(b, s...)
		b = append(b, 0)
		for len(b)%4 != 0 {
			b = append(b, 0)
		}
	}
	node := func(s string) { word(1); text(s) }
	prop := func(key int, s string) { word(3); word(len(s) + 1); word(key); text(s) }
	node("")
	prop(18, "Apple MacBook Air (M1, 2020)")
	node("gpu@0")
	word(2)
	node("pcie@0")
	prop(0, "disabled")
	node("wifi@0")
	word(2)
	word(2)
	node("sleep-controller")
	prop(7, "apple,t8103-sleep")
	word(2)
	word(2)
	word(9)
	names := []byte("status\x00compatible\x00model\x00")
	header := make([]byte, 56)
	for i, v := range []int{0xd00dfeed, len(header) + len(b) + len(names), len(header), len(header) + len(b), 40, 17, 16, 0, len(names), len(b)} {
		binary.BigEndian.PutUint32(header[i*4:], uint32(v))
	}
	return append(append(header, b...), names...)
}

func TestBoardFile(t *testing.T) {
	b := exampleTree()
	var f BoardFile
	if err := inspect(b, &f); err != nil {
		t.Fatal(err)
	}
	if f.Model != "MacBook Air (M1, 2020)" || f.WiFi != "disabled" || f.GPU != "listed" || f.Display != "" || f.Sleep != "listed" {
		t.Fatalf("wrong declarations: %+v", f)
	}
	for _, offset := range []int{4, 8, 12, 32, 36, 56} {
		broken := bytes.Clone(b)
		binary.BigEndian.PutUint32(broken[offset:], 0xffffffff)
		if inspect(broken, &BoardFile{}) == nil {
			t.Errorf("accepted invalid tree at %d", offset)
		}
	}
}

func archive(t *testing.T, name string, data []byte) []byte {
	t.Helper()
	var buf bytes.Buffer
	enc, err := zstd.NewWriter(&buf)
	if err != nil {
		t.Fatal(err)
	}
	ar := tar.NewWriter(enc)
	if err := ar.WriteHeader(&tar.Header{Name: name, Size: int64(len(data)), Mode: 0644}); err != nil {
		t.Fatal(err)
	}
	if _, err := ar.Write(data); err != nil {
		t.Fatal(err)
	}
	if err := ar.Close(); err != nil {
		t.Fatal(err)
	}
	if err := enc.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func TestRefreshSharesArchivesAndKeepsOnlyObservedVersions(t *testing.T) {
	pkg := archive(t, "usr/lib/modules/7.3.0-11-1-ARCH/dtbs/t8103-j313.dtb", exampleTree())
	index := func(sum string) []byte {
		desc := "%FILENAME%\nlinux-aurora-7.3.0.aurora11-1-aarch64.pkg.tar.zst\n\n%VERSION%\n7.3.0.aurora11-1\n\n%NAME%\nlinux-aurora\n\n%SHA256SUM%\n" + sum + "\n\n"
		return archive(t, "linux-aurora-7.3.0.aurora11-1/desc", []byte(desc))
	}
	good := index(fmt.Sprintf("%x", sha256.Sum256(pkg)))
	bad := index(strings.Repeat("0", 64))
	var downloads atomic.Int32
	var broken atomic.Bool
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case strings.HasPrefix(r.URL.Path, "/edge/"):
			http.Error(w, "unavailable", 503)
		case strings.HasSuffix(r.URL.Path, "/omarchy.db"):
			if broken.Load() {
				w.Write(bad)
			} else {
				w.Write(good)
			}
		default:
			downloads.Add(1)
			w.Write(pkg)
		}
	}))
	defer srv.Close()
	var i Index
	update := func() []ChannelKernel {
		return i.refresh(t.Context(), srv.Client(), srv.URL+"/", log.New(io.Discard, "", 0))
	}
	got := update()
	if len(got) != 2 || got[0].Channel != "stable" || got[1].Channel != "rc" || downloads.Load() != 1 || got[0].Kernel != "7.3.0-11-1-ARCH" || len(got[1].Trees) != 1 {
		t.Fatalf("unexpected channels: %+v", got)
	}
	i.put(got)
	if next := update(); len(next) != 2 || downloads.Load() != 1 {
		t.Error("downloaded unchanged packages")
	}
	// The reconciliation callback must see the new channels immediately,
	// including on startup. Cancel inside it to avoid waiting on the timer.
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	seen := false
	i.watch(ctx, t.TempDir(), log.New(io.Discard, "", 0), srv.URL+"/", func() {
		seen = len(i.Channels()) == 2
		cancel()
	})
	if !seen {
		t.Fatal("missing startup refresh notification")
	}
	broken.Store(true)
	next := update()
	if len(next) != 2 || !next[0].Stale || next[1].SHA256 != got[1].SHA256 || got[0].Stale {
		t.Fatal("failed refresh replaced good data or mutated a published snapshot")
	}
}
