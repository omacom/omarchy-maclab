package modelkernel

import (
	"archive/tar"
	"bytes"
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
	broken.Store(true)
	next := update()
	if len(next) != 2 || !next[0].Stale || next[1].SHA256 != got[1].SHA256 || got[0].Stale {
		t.Fatal("failed refresh replaced good data or mutated a published snapshot")
	}
}

type dtbBuilder struct {
	body   []byte
	names  []byte
	offset map[string]int
}

func newDTB() *dtbBuilder {
	return &dtbBuilder{offset: map[string]int{}}
}

func (d *dtbBuilder) word(n uint32) { d.body = binary.BigEndian.AppendUint32(d.body, n) }

func (d *dtbBuilder) padded(b []byte) {
	d.body = append(d.body, b...)
	for len(d.body)%4 != 0 {
		d.body = append(d.body, 0)
	}
}

func (d *dtbBuilder) nameOff(key string) uint32 {
	if off, ok := d.offset[key]; ok {
		return uint32(off)
	}
	off := len(d.names)
	d.offset[key] = off
	d.names = append(d.names, key...)
	d.names = append(d.names, 0)
	return uint32(off)
}

func (d *dtbBuilder) begin(name string) {
	d.word(1)
	d.padded(append([]byte(name), 0))
}

func (d *dtbBuilder) end() { d.word(2) }

func (d *dtbBuilder) propStrings(key string, vals ...string) {
	var raw []byte
	for _, v := range vals {
		raw = append(raw, v...)
		raw = append(raw, 0)
	}
	d.word(3)
	d.word(uint32(len(raw)))
	d.word(d.nameOff(key))
	d.padded(raw)
}

func (d *dtbBuilder) propEmpty(key string) {
	d.word(3)
	d.word(0)
	d.word(d.nameOff(key))
}

func (d *dtbBuilder) bytes() []byte {
	d.word(9)
	header := make([]byte, 56)
	for i, v := range []uint32{
		0xd00dfeed,
		uint32(len(header) + len(d.body) + len(d.names)),
		uint32(len(header)),
		uint32(len(header) + len(d.body)),
		40, 17, 16, 0,
		uint32(len(d.names)),
		uint32(len(d.body)),
	} {
		binary.BigEndian.PutUint32(header[i*4:], v)
	}
	return append(append(header, d.body...), d.names...)
}

func TestPanelDCPSelectedOverExternalDCP(t *testing.T) {
	// Models J716C: external dcpext nodes are enabled, built-in panel dcp is disabled.
	d := newDTB()
	d.begin("")
	d.propStrings("model", "Apple MacBook Pro (16-inch, M5 Max, 2026)")
	d.begin("soc")
	d.begin("dcp@2b2e00000")
	d.propStrings("compatible", "apple,t6050-dcpext")
	d.propStrings("status", "okay")
	d.end()
	d.begin("dcp@48ae00000")
	d.propStrings("compatible", "apple,t6050-dcp")
	d.propStrings("status", "disabled")
	d.begin("panel")
	d.end()
	d.end()
	d.end()
	d.end()
	raw := d.bytes()

	// Raw DTB inspection must report disabled (the panel controller), not listed.
	fRaw := BoardFile{SoC: "t6050", Board: "j716c"}
	if _, err := inspectRaw(raw, &fRaw); err != nil {
		t.Fatal(err)
	}
	if fRaw.Display != "disabled" {
		t.Fatalf("panel DCP was overridden by external DCP: got %q, want disabled", fRaw.Display)
	}

	// Unknown SoC with no startup rule stays disabled, not listed.
	fOther := BoardFile{SoC: "t9999", Board: "j999"}
	if err := inspect(raw, &fOther); err != nil {
		t.Fatal(err)
	}
	if fOther.Display != "disabled" {
		t.Fatalf("unknown SoC panel DCP got %q, want disabled", fOther.Display)
	}

	// On t6050/j716c, startup rules upgrade the disabled panel DCP to startup.
	fStartup := BoardFile{SoC: "t6050", Board: "j716c"}
	if err := inspect(raw, &fStartup); err != nil {
		t.Fatal(err)
	}
	if fStartup.Display != "startup" {
		t.Fatalf("t6050/j716c panel DCP got %q, want startup", fStartup.Display)
	}

	// Panel-less desktop falls back to any dcp@ node.
	desk := newDTB()
	desk.begin("")
	desk.propStrings("model", "Apple Mac mini (M1, 2020)")
	desk.begin("soc")
	desk.begin("dcp@231c00000")
	desk.propStrings("compatible", "apple,t8103-dcp")
	desk.propStrings("status", "okay")
	desk.end()
	desk.end()
	desk.end()
	fDesk := BoardFile{SoC: "t8103", Board: "j274"}
	if err := inspect(desk.bytes(), &fDesk); err != nil {
		t.Fatal(err)
	}
	if fDesk.Display != "listed" {
		t.Fatalf("desktop without panel child got %q, want listed", fDesk.Display)
	}
}

func TestStartupEnablement(t *testing.T) {
	type boardSpec struct {
		minimalBoot                 bool
		gpuStatus                   string
		gpuCompat                   []string
		dcpStatus, dcpCompat        string
		hasPanel                    bool
		pcieHostDisabled            bool
		port0Disabled, wifiDisabled bool
		sleepStatus, sleepCompat    string
	}
	makeBoard := func(opts boardSpec) []byte {
		d := newDTB()
		d.begin("")
		if opts.minimalBoot {
			d.propEmpty("aurora,minimal-boot")
		}
		d.begin("soc")
		if len(opts.gpuCompat) > 0 {
			d.begin("gpu@1000")
			d.propStrings("compatible", opts.gpuCompat...)
			if opts.gpuStatus != "" {
				d.propStrings("status", opts.gpuStatus)
			}
			d.end()
		}
		if opts.dcpCompat != "" {
			d.begin("dcp@2000")
			d.propStrings("compatible", opts.dcpCompat)
			if opts.dcpStatus != "" {
				d.propStrings("status", opts.dcpStatus)
			}
			if opts.hasPanel {
				d.begin("panel")
				d.end()
			}
			d.end()
		}
		if opts.sleepCompat != "" {
			d.begin("sleep-controller@3000")
			d.propStrings("compatible", opts.sleepCompat)
			if opts.sleepStatus != "" {
				d.propStrings("status", opts.sleepStatus)
			}
			d.end()
		}
		d.end()
		d.begin("pcie@1cb0000000")
		if opts.pcieHostDisabled {
			d.propStrings("status", "disabled")
		}
		d.begin("pci@0,0")
		if opts.port0Disabled {
			d.propStrings("status", "disabled")
		}
		d.begin("wifi@0,1")
		if opts.wifiDisabled {
			d.propStrings("status", "disabled")
		}
		d.end()
		d.end()
		d.end()
		d.end()
		return d.bytes()
	}

	cases := []struct {
		name      string
		soc       string
		board     string
		tree      []byte
		wantGPU   string
		wantDisp  string
		wantWiFi  string
		wantSleep string
	}{
		{
			name:  "m3 air gpu and panel display enabled at startup",
			soc:   "t8122",
			board: "j613",
			tree: makeBoard(boardSpec{
				gpuStatus: "disabled", gpuCompat: []string{"apple,agx-t8122"},
				dcpStatus: "disabled", dcpCompat: "apple,t8122-dcp", hasPanel: true,
				sleepStatus: "okay", sleepCompat: "apple,t8122-sleep",
			}),
			wantGPU: "startup", wantDisp: "startup", wantWiFi: "listed", wantSleep: "listed",
		},
		{
			name:  "m3 pro sleep stays disabled",
			soc:   "t6030",
			board: "j514s",
			tree: makeBoard(boardSpec{
				gpuStatus: "disabled", gpuCompat: []string{"apple,agx-t6030"},
				dcpStatus: "disabled", dcpCompat: "apple,t6030-dcp", hasPanel: true,
				sleepStatus: "disabled", sleepCompat: "apple,t6030-sleep",
			}),
			wantGPU: "startup", wantDisp: "startup", wantWiFi: "listed", wantSleep: "disabled",
		},
		{
			name:  "m3 max 14-core on edge 14.8.3 enabled at startup",
			soc:   "t6034",
			board: "j514m",
			tree: makeBoard(boardSpec{
				gpuStatus: "disabled", gpuCompat: []string{"apple,agx-t6034"},
				dcpStatus: "disabled", dcpCompat: "apple,t6034-dcp", hasPanel: true,
				sleepStatus: "disabled", sleepCompat: "apple,t6034-sleep",
			}),
			wantGPU: "startup", wantDisp: "startup", wantWiFi: "listed", wantSleep: "disabled",
		},
		{
			name:  "m4 pro display enabled at startup, gpu stays listed",
			soc:   "t6040",
			board: "j616s",
			tree: makeBoard(boardSpec{
				gpuStatus: "okay", gpuCompat: []string{"apple,agx-t6040"},
				dcpStatus: "disabled", dcpCompat: "apple,t6041-dcp", hasPanel: true,
				sleepStatus: "okay", sleepCompat: "apple,t6040-sleep",
			}),
			wantGPU: "listed", wantDisp: "startup", wantWiFi: "listed", wantSleep: "listed",
		},
		{
			name:  "macbook neo display enabled at startup",
			soc:   "t8140",
			board: "j700",
			tree: makeBoard(boardSpec{
				gpuStatus: "okay", gpuCompat: []string{"apple,agx-t8140"},
				dcpStatus: "disabled", dcpCompat: "apple,t8140-dcp", hasPanel: true,
				sleepStatus: "okay", sleepCompat: "apple,t8140-sleep",
			}),
			wantGPU: "listed", wantDisp: "startup", wantWiFi: "listed", wantSleep: "listed",
		},
		{
			name:  "m5 air display enabled at startup",
			soc:   "t8142",
			board: "j815",
			tree: makeBoard(boardSpec{
				gpuStatus: "okay", gpuCompat: []string{"apple,agx-t8142"},
				dcpStatus: "disabled", dcpCompat: "apple,t8142-dcp", hasPanel: true,
				sleepStatus: "okay", sleepCompat: "apple,t8142-sleep",
			}),
			wantGPU: "listed", wantDisp: "startup", wantWiFi: "listed", wantSleep: "listed",
		},
		{
			name:  "m5 pro gpu display and port0 wifi enabled at startup",
			soc:   "t6050",
			board: "j714s",
			tree: makeBoard(boardSpec{
				gpuStatus: "disabled", gpuCompat: []string{"apple,agx-g17s"},
				dcpStatus: "disabled", dcpCompat: "apple,t6050-dcp", hasPanel: true,
				port0Disabled: true,
			}),
			wantGPU: "startup", wantDisp: "startup", wantWiFi: "startup", wantSleep: "",
		},
		{
			name:  "m5 ultra two-die g17d gpu stays disabled",
			soc:   "t6050",
			board: "j775d",
			tree: makeBoard(boardSpec{
				gpuStatus:    "disabled",
				gpuCompat:    []string{"apple,agx-g17d", "apple,agx-g17s"},
				wifiDisabled: true,
			}),
			wantGPU: "disabled", wantDisp: "", wantWiFi: "disabled", wantSleep: "",
		},
		{
			name:  "m3 ultra gpu refused by aura stays disabled",
			soc:   "t6032",
			board: "j575d",
			tree: makeBoard(boardSpec{
				gpuStatus: "disabled", gpuCompat: []string{"apple,agx-t6032"},
			}),
			wantGPU: "disabled", wantDisp: "", wantWiFi: "listed", wantSleep: "",
		},
		{
			name:  "m6 display needs aurora,minimal-boot",
			soc:   "t8152",
			board: "j804",
			tree: makeBoard(boardSpec{
				minimalBoot: true,
				gpuStatus:   "okay", gpuCompat: []string{"apple,agx-t8152"},
				dcpStatus: "disabled", dcpCompat: "apple,t8152-dcp", hasPanel: true,
			}),
			wantGPU: "listed", wantDisp: "startup", wantWiFi: "listed", wantSleep: "",
		},
		{
			name:  "m6 display without aurora,minimal-boot stays disabled",
			soc:   "t8152",
			board: "j804",
			tree: makeBoard(boardSpec{
				minimalBoot: false,
				gpuStatus:   "okay", gpuCompat: []string{"apple,agx-t8152"},
				dcpStatus: "disabled", dcpCompat: "apple,t8152-dcp", hasPanel: true,
			}),
			wantGPU: "listed", wantDisp: "disabled", wantWiFi: "listed", wantSleep: "",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			f := BoardFile{SoC: tc.soc, Board: tc.board}
			if err := inspect(tc.tree, &f); err != nil {
				t.Fatal(err)
			}
			if f.GPU != tc.wantGPU || f.Display != tc.wantDisp || f.WiFi != tc.wantWiFi || f.Sleep != tc.wantSleep {
				t.Fatalf("got GPU=%q Display=%q WiFi=%q Sleep=%q; want GPU=%q Display=%q WiFi=%q Sleep=%q",
					f.GPU, f.Display, f.WiFi, f.Sleep, tc.wantGPU, tc.wantDisp, tc.wantWiFi, tc.wantSleep)
			}
		})
	}
}

func TestAuraVersionDriftLogged(t *testing.T) {
	pkg := archive(t, "usr/lib/modules/7.3.0-23-1-ARCH/dtbs/t8103-j313.dtb", exampleTree())
	sum := fmt.Sprintf("%x", sha256.Sum256(pkg))

	var dbBuf bytes.Buffer
	enc, err := zstd.NewWriter(&dbBuf)
	if err != nil {
		t.Fatal(err)
	}
	ar := tar.NewWriter(enc)
	writeEntry := func(name, content string) {
		if err := ar.WriteHeader(&tar.Header{Name: name, Size: int64(len(content)), Mode: 0644}); err != nil {
			t.Fatal(err)
		}
		if _, err := ar.Write([]byte(content)); err != nil {
			t.Fatal(err)
		}
	}
	writeEntry("linux-aurora-7.3.0.aurora23-1/desc",
		"%FILENAME%\nlinux-aurora-7.3.0.aurora23-1-aarch64.pkg.tar.zst\n\n%VERSION%\n7.3.0.aurora23-1\n\n%NAME%\nlinux-aurora\n\n%SHA256SUM%\n"+sum+"\n\n")
	writeEntry("aura-1.0.0b99-1/desc", "%NAME%\naura\n\n%VERSION%\n1.0.0b99-1\n\n")
	if err := ar.Close(); err != nil {
		t.Fatal(err)
	}
	if err := enc.Close(); err != nil {
		t.Fatal(err)
	}

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasSuffix(r.URL.Path, "/omarchy.db") {
			w.Write(dbBuf.Bytes())
			return
		}
		w.Write(pkg)
	}))
	defer srv.Close()

	var logs bytes.Buffer
	var idx Index
	got := idx.refresh(t.Context(), srv.Client(), srv.URL+"/", log.New(&logs, "", 0))
	if len(got) != 3 {
		t.Fatalf("expected 3 channels, got %d", len(got))
	}
	if !strings.Contains(logs.String(), "aura 1.0.0b99-1 differs from audited startup rules "+startupRulesAuraVersion) {
		t.Fatalf("expected aura version drift log, got %q", logs.String())
	}
}
