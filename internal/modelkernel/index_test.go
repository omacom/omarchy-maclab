package modelkernel

import (
	"archive/tar"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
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
	if err := inspect(b, &f, startupRulesAuraVersion); err != nil {
		t.Fatal(err)
	}
	if f.Model != "MacBook Air (M1, 2020)" || f.WiFi != "disabled" || f.GPU != "listed" || f.Display != "" || f.Sleep != "listed" {
		t.Fatalf("wrong declarations: %+v", f)
	}
	for _, offset := range []int{4, 8, 12, 32, 36, 56} {
		broken := bytes.Clone(b)
		binary.BigEndian.PutUint32(broken[offset:], 0xffffffff)
		if inspect(broken, &BoardFile{}, startupRulesAuraVersion) == nil {
			t.Errorf("accepted invalid tree at %d", offset)
		}
	}
}

func archive(t *testing.T, name string, data []byte) []byte {
	t.Helper()
	return archiveEntries(t, map[string][]byte{name: data})
}

func archiveEntries(t *testing.T, files map[string][]byte) []byte {
	t.Helper()
	var buf bytes.Buffer
	enc, err := zstd.NewWriter(&buf)
	if err != nil {
		t.Fatal(err)
	}
	ar := tar.NewWriter(enc)
	for name, data := range files {
		if err := ar.WriteHeader(&tar.Header{Name: name, Size: int64(len(data)), Mode: 0644}); err != nil {
			t.Fatal(err)
		}
		if _, err := ar.Write(data); err != nil {
			t.Fatal(err)
		}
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

func (d *dtbBuilder) propU32s(key string, vals ...uint32) {
	d.word(3)
	d.word(uint32(len(vals) * 4))
	d.word(d.nameOff(key))
	for _, v := range vals {
		d.word(v)
	}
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

type boardSpec struct {
	model                       string
	chassisType                 string
	minimalBoot                 bool
	displaySubsystem            bool
	displaySubsystemStatus      string
	displaySubsystemIOMMUs      []uint32
	gpuAlias                    bool
	dcpAlias                    bool
	disp0Alias                  bool
	disp0PiodmaAlias            bool
	gpuReservedNodes            []string
	gpuStatus                   string
	gpuCompat                   []string
	dcpStatus, dcpCompat        string
	hasPanel                    bool
	extDCPStatus, extDCPCompat  string
	ibootDisplay                bool
	pcieHostDisabled            bool
	port0Disabled, wifiDisabled bool
	sleepStatus, sleepCompat    string
}

var allT6050GPUReserved = []string{
	"uat-ttbs", "uat-pagetables", "uat-l2-pagetables",
	"uat-handoff", "gpu-fw-text", "gpu-fw-data",
}

func makeBoardDTB(opts boardSpec) []byte {
	d := newDTB()
	d.begin("")
	if opts.model != "" {
		d.propStrings("model", opts.model)
	}
	if opts.chassisType != "" {
		d.propStrings("chassis-type", opts.chassisType)
	}
	if opts.minimalBoot {
		d.propEmpty("aurora,minimal-boot")
	}
	if opts.gpuAlias || opts.dcpAlias || opts.disp0Alias || opts.disp0PiodmaAlias {
		d.begin("aliases")
		if opts.gpuAlias {
			d.propStrings("gpu", "/soc/gpu@1000")
		}
		if opts.dcpAlias {
			d.propStrings("dcp", "/soc/dcp@2000")
		}
		if opts.disp0Alias {
			d.propStrings("disp0", "/display-subsystem")
		}
		if opts.disp0PiodmaAlias {
			d.propStrings("disp0-piodma", "/soc/disp0-piodma@2200")
		}
		d.end()
	}
	if opts.displaySubsystem {
		d.begin("display-subsystem")
		d.propStrings("compatible", "apple,display-subsystem")
		if len(opts.displaySubsystemIOMMUs) > 0 {
			d.propU32s("iommus", opts.displaySubsystemIOMMUs...)
		}
		status := opts.displaySubsystemStatus
		if status == "" {
			status = "disabled"
		}
		d.propStrings("status", status)
		d.end()
	}
	if len(opts.gpuReservedNodes) > 0 {
		d.begin("reserved-memory")
		for _, name := range opts.gpuReservedNodes {
			d.begin(name)
			d.propStrings("status", "disabled")
			d.end()
		}
		d.end()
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
	if opts.extDCPCompat != "" {
		d.begin("dcp@2100")
		d.propStrings("compatible", opts.extDCPCompat)
		if opts.extDCPStatus != "" {
			d.propStrings("status", opts.extDCPStatus)
		}
		d.end()
	}
	if opts.ibootDisplay {
		d.begin("display@286e00000")
		d.propStrings("compatible", "apple,t8152-dcp-iboot")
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
	if fRaw.Display != "disabled" || fRaw.DisplayEndpoint != "panel" {
		t.Fatalf("panel DCP was overridden by external DCP: got %q, want disabled", fRaw.Display)
	}

	// Unknown SoC with no startup rule stays disabled, not listed.
	fOther := BoardFile{SoC: "t9999", Board: "j999"}
	if err := inspect(raw, &fOther, startupRulesAuraVersion); err != nil {
		t.Fatal(err)
	}
	if fOther.Display != "disabled" {
		t.Fatalf("unknown SoC panel DCP got %q, want disabled", fOther.Display)
	}

	// On t6050/j716c with audited aura, startup rules upgrade the disabled panel DCP to startup.
	fStartup := BoardFile{SoC: "t6050", Board: "j716c"}
	if err := inspect(raw, &fStartup, startupRulesAuraVersion); err != nil {
		t.Fatal(err)
	}
	if fStartup.Display != "startup" {
		t.Fatalf("t6050/j716c panel DCP got %q, want startup", fStartup.Display)
	}

	// Without audited aura, t6050/j716c stays disabled.
	fPlain := BoardFile{SoC: "t6050", Board: "j716c"}
	if err := inspect(raw, &fPlain, ""); err != nil {
		t.Fatal(err)
	}
	if fPlain.Display != "disabled" {
		t.Fatalf("t6050/j716c without aura got %q, want disabled", fPlain.Display)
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
	if err := inspect(desk.bytes(), &fDesk, startupRulesAuraVersion); err != nil {
		t.Fatal(err)
	}
	if fDesk.Display != "listed" {
		t.Fatalf("desktop without panel child got %q, want listed", fDesk.Display)
	}
}

func TestStartupEnablement(t *testing.T) {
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
			tree: makeBoardDTB(boardSpec{
				gpuStatus: "disabled", gpuCompat: []string{"apple,agx-t8122"},
				dcpStatus: "disabled", dcpCompat: "apple,t8122-dcp", hasPanel: true,
				sleepStatus: "okay", sleepCompat: "apple,t8122-sleep",
			}),
			wantGPU: "startup", wantDisp: "startup", wantWiFi: "listed", wantSleep: "listed",
		},
		{
			name:  "m3 imac j433 gpu and panel display enabled at startup",
			soc:   "t8122",
			board: "j433",
			tree: makeBoardDTB(boardSpec{
				chassisType: "all-in-one",
				gpuStatus:   "disabled", gpuCompat: []string{"apple,agx-t8122"},
				dcpStatus: "disabled", dcpCompat: "apple,t8122-dcp", hasPanel: true,
			}),
			wantGPU: "startup", wantDisp: "startup", wantWiFi: "listed", wantSleep: "",
		},
		{
			name:  "m3 imac j434 gpu and panel display enabled at startup",
			soc:   "t8122",
			board: "j434",
			tree: makeBoardDTB(boardSpec{
				chassisType: "all-in-one",
				gpuStatus:   "disabled", gpuCompat: []string{"apple,agx-t8122"},
				dcpStatus: "disabled", dcpCompat: "apple,t8122-dcp", hasPanel: true,
			}),
			wantGPU: "startup", wantDisp: "startup", wantWiFi: "listed", wantSleep: "",
		},
		{
			name:  "m3 pro sleep stays disabled",
			soc:   "t6030",
			board: "j514s",
			tree: makeBoardDTB(boardSpec{
				gpuStatus: "disabled", gpuCompat: []string{"apple,agx-t6030"},
				dcpStatus: "disabled", dcpCompat: "apple,t6030-dcp", hasPanel: true,
				sleepStatus: "disabled", sleepCompat: "apple,t6030-sleep",
			}),
			wantGPU: "startup", wantDisp: "startup", wantWiFi: "listed", wantSleep: "disabled",
		},
		{
			name:  "m3 max 16-core gpu and panel display enabled at startup",
			soc:   "t6031",
			board: "j514c",
			tree: makeBoardDTB(boardSpec{
				gpuStatus: "disabled", gpuCompat: []string{"apple,agx-t6031"},
				dcpStatus: "disabled", dcpCompat: "apple,t6031-dcp", hasPanel: true,
				sleepStatus: "disabled", sleepCompat: "apple,t6031-sleep",
			}),
			wantGPU: "startup", wantDisp: "startup", wantWiFi: "listed", wantSleep: "disabled",
		},
		{
			name:  "m3 max 14-core j514m gets 14.8.3-only partial startup state",
			soc:   "t6034",
			board: "j514m",
			tree: makeBoardDTB(boardSpec{
				gpuStatus: "disabled", gpuCompat: []string{"apple,agx-t6034"},
				dcpStatus: "disabled", dcpCompat: "apple,t6034-dcp", hasPanel: true,
				sleepStatus: "disabled", sleepCompat: "apple,t6034-sleep",
			}),
			wantGPU: "startup-14", wantDisp: "startup-14", wantWiFi: "listed", wantSleep: "disabled",
		},
		{
			name:  "m3 max 14-core j516m gets 14.8.3-only partial startup state",
			soc:   "t6034",
			board: "j516m",
			tree: makeBoardDTB(boardSpec{
				gpuStatus: "disabled", gpuCompat: []string{"apple,agx-t6034"},
				dcpStatus: "disabled", dcpCompat: "apple,t6034-dcp", hasPanel: true,
				sleepStatus: "disabled", sleepCompat: "apple,t6034-sleep",
			}),
			wantGPU: "startup-14", wantDisp: "startup-14", wantWiFi: "listed", wantSleep: "disabled",
		},
		{
			name:  "m4 pro display enabled at startup, gpu stays listed",
			soc:   "t6040",
			board: "j616s",
			tree: makeBoardDTB(boardSpec{
				gpuStatus: "okay", gpuCompat: []string{"apple,agx-t6040"},
				dcpStatus: "disabled", dcpCompat: "apple,t6041-dcp", hasPanel: true,
				sleepStatus: "okay", sleepCompat: "apple,t6040-sleep",
			}),
			wantGPU: "listed", wantDisp: "startup", wantWiFi: "listed", wantSleep: "listed",
		},
		{
			name:  "m4 pro panel-less stub without dcpext stays disabled",
			soc:   "t6040",
			board: "j773s",
			tree: makeBoardDTB(boardSpec{
				chassisType: "desktop",
				gpuStatus:   "okay", gpuCompat: []string{"apple,agx-t6040"},
				dcpStatus: "disabled", dcpCompat: "apple,t6041-dcp", hasPanel: false,
			}),
			wantGPU: "listed", wantDisp: "disabled", wantWiFi: "listed", wantSleep: "",
		},
		{
			name:  "macbook neo display enabled at startup",
			soc:   "t8140",
			board: "j700",
			tree: makeBoardDTB(boardSpec{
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
			tree: makeBoardDTB(boardSpec{
				gpuStatus: "okay", gpuCompat: []string{"apple,agx-t8142"},
				dcpStatus: "disabled", dcpCompat: "apple,t8142-dcp", hasPanel: true,
				sleepStatus: "okay", sleepCompat: "apple,t8142-sleep",
			}),
			wantGPU: "listed", wantDisp: "startup", wantWiFi: "listed", wantSleep: "listed",
		},
		{
			name:  "m5 pro laptop gpu display and port0 wifi enabled at startup",
			soc:   "t6050",
			board: "j714s",
			tree: makeBoardDTB(boardSpec{
				gpuAlias: true, gpuReservedNodes: allT6050GPUReserved,
				gpuStatus: "disabled", gpuCompat: []string{"apple,agx-g17s"},
				dcpStatus: "disabled", dcpCompat: "apple,t6050-dcp", hasPanel: true,
				port0Disabled: true,
			}),
			wantGPU: "startup", wantDisp: "startup", wantWiFi: "startup", wantSleep: "",
		},
		{
			name:  "m5 max laptop g17c enables gpu without gpu alias",
			soc:   "t6050",
			board: "j714c",
			tree: makeBoardDTB(boardSpec{
				gpuAlias: false, gpuReservedNodes: allT6050GPUReserved,
				gpuStatus: "disabled", gpuCompat: []string{"apple,agx-g17c", "apple,agx-g17s"},
				dcpStatus: "disabled", dcpCompat: "apple,t6050-dcp", hasPanel: true,
				port0Disabled: true,
			}),
			wantGPU: "startup", wantDisp: "startup", wantWiFi: "startup", wantSleep: "",
		},
		{
			name:  "mac mini m5 pro stub gpu and display stay disabled while wifi enables",
			soc:   "t6050",
			board: "j873s",
			tree: makeBoardDTB(boardSpec{
				chassisType: "desktop",
				gpuAlias:    false, gpuReservedNodes: nil,
				gpuStatus: "disabled", gpuCompat: []string{"apple,agx-t6050"},
				dcpStatus: "disabled", dcpCompat: "apple,t6050-dcp", hasPanel: false,
				extDCPStatus: "disabled", extDCPCompat: "apple,t6050-dcpext",
				port0Disabled: true,
			}),
			wantGPU: "disabled", wantDisp: "disabled", wantWiFi: "startup", wantSleep: "",
		},
		{
			name:  "mac studio m5 max g17c multi-iommu display requires HDMI at boot",
			soc:   "t6050",
			board: "j775c",
			tree: makeBoardDTB(boardSpec{
				chassisType:      "desktop",
				displaySubsystem: true, displaySubsystemIOMMUs: []uint32{0x39, 0, 0xb8, 0},
				gpuAlias: false, gpuReservedNodes: allT6050GPUReserved,
				gpuStatus: "disabled", gpuCompat: []string{"apple,agx-g17c", "apple,agx-g17s", "apple,agx-t6050"},
				extDCPStatus: "disabled", extDCPCompat: "apple,t6050-dcpext",
				port0Disabled: true,
			}),
			wantGPU: "startup", wantDisp: "startup-hdmi", wantWiFi: "startup", wantSleep: "",
		},
		{
			name:  "mac studio m5 ultra g17d single-iommu external display enables at startup",
			soc:   "t6050",
			board: "j775d",
			tree: makeBoardDTB(boardSpec{
				chassisType:      "desktop",
				displaySubsystem: true, displaySubsystemIOMMUs: []uint32{0x6c, 0},
				gpuAlias: true, gpuReservedNodes: allT6050GPUReserved,
				gpuStatus: "disabled", gpuCompat: []string{"apple,agx-g17d", "apple,agx-g17s"},
				extDCPStatus: "disabled", extDCPCompat: "apple,t6050-dcpext",
				wifiDisabled: true,
			}),
			wantGPU: "startup", wantDisp: "startup", wantWiFi: "disabled", wantSleep: "",
		},
		{
			name:  "t6050 non-desktop without panel child stays disabled",
			soc:   "t6050",
			board: "j716c",
			tree: makeBoardDTB(boardSpec{
				chassisType:      "laptop",
				displaySubsystem: true, displaySubsystemIOMMUs: []uint32{0x6c, 0},
				extDCPStatus: "disabled", extDCPCompat: "apple,t6050-dcpext",
			}),
			wantGPU: "", wantDisp: "disabled", wantWiFi: "listed", wantSleep: "",
		},
		{
			name:  "t6050 desktop with enabled display-subsystem stays disabled",
			soc:   "t6050",
			board: "j775d",
			tree: makeBoardDTB(boardSpec{
				chassisType:            "desktop",
				displaySubsystem:       true,
				displaySubsystemStatus: "okay",
				displaySubsystemIOMMUs: []uint32{0x6c, 0},
				extDCPStatus:           "disabled", extDCPCompat: "apple,t6050-dcpext",
			}),
			wantGPU: "", wantDisp: "disabled", wantWiFi: "listed", wantSleep: "",
		},
		{
			name:  "t6050 desktop with missing display-subsystem iommus stays disabled",
			soc:   "t6050",
			board: "j775c",
			tree: makeBoardDTB(boardSpec{
				chassisType:      "desktop",
				displaySubsystem: true,
				extDCPStatus:     "disabled", extDCPCompat: "apple,t6050-dcpext",
			}),
			wantGPU: "", wantDisp: "disabled", wantWiFi: "listed", wantSleep: "",
		},
		{
			name:  "t6050 desktop with malformed display-subsystem iommus stays disabled",
			soc:   "t6050",
			board: "j775c",
			tree: makeBoardDTB(boardSpec{
				chassisType:            "desktop",
				displaySubsystem:       true,
				displaySubsystemIOMMUs: []uint32{0x39, 0, 0xb8},
				extDCPStatus:           "disabled", extDCPCompat: "apple,t6050-dcpext",
			}),
			wantGPU: "", wantDisp: "disabled", wantWiFi: "listed", wantSleep: "",
		},
		{
			name:  "t6050 desktop with dcp and disp0 aliases stays disabled",
			soc:   "t6050",
			board: "j775d",
			tree: makeBoardDTB(boardSpec{
				chassisType:            "desktop",
				dcpAlias:               true,
				disp0Alias:             true,
				displaySubsystem:       true,
				displaySubsystemIOMMUs: []uint32{0x6c, 0},
				extDCPStatus:           "disabled", extDCPCompat: "apple,t6050-dcpext",
			}),
			wantGPU: "", wantDisp: "disabled", wantWiFi: "listed", wantSleep: "",
		},
		{
			name:  "t6050 gpu missing reserved-memory placeholder stays disabled",
			soc:   "t6050",
			board: "j714s",
			tree: makeBoardDTB(boardSpec{
				gpuAlias: true, gpuReservedNodes: allT6050GPUReserved[:5],
				gpuStatus: "disabled", gpuCompat: []string{"apple,agx-g17s"},
			}),
			wantGPU: "disabled", wantDisp: "", wantWiFi: "listed", wantSleep: "",
		},
		{
			name:  "t6050 g17s gpu without gpu alias stays disabled",
			soc:   "t6050",
			board: "j714s",
			tree: makeBoardDTB(boardSpec{
				gpuAlias: false, gpuReservedNodes: allT6050GPUReserved,
				gpuStatus: "disabled", gpuCompat: []string{"apple,agx-g17s"},
			}),
			wantGPU: "disabled", wantDisp: "", wantWiFi: "listed", wantSleep: "",
		},
		{
			name:  "t6050 gpu with apple,agx-t6050 and gpu alias enables at startup",
			soc:   "t6050",
			board: "j714s",
			tree: makeBoardDTB(boardSpec{
				gpuAlias: true, gpuReservedNodes: allT6050GPUReserved,
				gpuStatus: "disabled", gpuCompat: []string{"apple,agx-t6050"},
			}),
			wantGPU: "startup", wantDisp: "", wantWiFi: "listed", wantSleep: "",
		},
		{
			name:  "mac mini m4 pro external display enables at startup",
			soc:   "t6040",
			board: "j773s",
			tree: makeBoardDTB(boardSpec{
				chassisType: "desktop",
				gpuStatus:   "okay", gpuCompat: []string{"apple,agx-t6040"},
				dcpStatus: "disabled", dcpCompat: "apple,t6041-dcp", hasPanel: false,
				extDCPStatus: "disabled", extDCPCompat: "apple,t6041-dcpext",
			}),
			wantGPU: "listed", wantDisp: "startup", wantWiFi: "listed", wantSleep: "",
		},
		{
			name:  "mac studio m4 max external display enables at startup",
			soc:   "t6041",
			board: "j575c",
			tree: makeBoardDTB(boardSpec{
				chassisType: "desktop",
				gpuStatus:   "okay", gpuCompat: []string{"apple,agx-t6041"},
				dcpStatus: "disabled", dcpCompat: "apple,t6041-dcp", hasPanel: false,
				extDCPStatus: "disabled", extDCPCompat: "apple,t6041-dcpext",
			}),
			wantGPU: "listed", wantDisp: "startup", wantWiFi: "listed", wantSleep: "",
		},
		{
			name:  "mac mini m4 external display enables at startup",
			soc:   "t8132",
			board: "j773g",
			tree: makeBoardDTB(boardSpec{
				chassisType: "desktop",
				gpuStatus:   "okay", gpuCompat: []string{"apple,agx-t8132"},
				dcpStatus: "disabled", dcpCompat: "apple,t8132-dcp", hasPanel: false,
				extDCPStatus: "disabled", extDCPCompat: "apple,t8132-dcpext",
			}),
			wantGPU: "listed", wantDisp: "startup", wantWiFi: "listed", wantSleep: "",
		},
		{
			name:  "m4 imac all-in-one display stays disabled",
			soc:   "t8132",
			board: "j623",
			tree: makeBoardDTB(boardSpec{
				chassisType: "all-in-one",
				gpuStatus:   "okay", gpuCompat: []string{"apple,agx-t8132"},
				dcpStatus: "disabled", dcpCompat: "apple,t8132-dcp", hasPanel: false,
				extDCPStatus: "disabled", extDCPCompat: "apple,t8132-dcpext",
			}),
			wantGPU: "listed", wantDisp: "disabled", wantWiFi: "listed", wantSleep: "",
		},
		{
			name:  "m3 ultra gpu and display stay disabled",
			soc:   "t6032",
			board: "j575d",
			tree: makeBoardDTB(boardSpec{
				chassisType: "desktop",
				gpuStatus:   "disabled", gpuCompat: []string{"apple,agx-t6032"},
				extDCPStatus: "disabled", extDCPCompat: "apple,t6031-dcpext",
			}),
			wantGPU: "disabled", wantDisp: "disabled", wantWiFi: "listed", wantSleep: "",
		},
		{
			name:  "m6 display needs aurora,minimal-boot and dcp/disp0/disp0-piodma aliases",
			soc:   "t8152",
			board: "j804",
			tree: makeBoardDTB(boardSpec{
				minimalBoot: true, dcpAlias: true, disp0Alias: true, disp0PiodmaAlias: true,
				gpuStatus: "okay", gpuCompat: []string{"apple,agx-t8152"},
				dcpStatus: "disabled", dcpCompat: "apple,t8152-dcp", hasPanel: true,
				ibootDisplay: true,
			}),
			wantGPU: "listed", wantDisp: "startup", wantWiFi: "listed", wantSleep: "",
		},
		{
			name:  "m6 display without aurora,minimal-boot stays disabled",
			soc:   "t8152",
			board: "j804",
			tree: makeBoardDTB(boardSpec{
				minimalBoot: false, dcpAlias: true, disp0Alias: true, disp0PiodmaAlias: true,
				gpuStatus: "okay", gpuCompat: []string{"apple,agx-t8152"},
				dcpStatus: "disabled", dcpCompat: "apple,t8152-dcp", hasPanel: true,
				ibootDisplay: true,
			}),
			wantGPU: "listed", wantDisp: "disabled", wantWiFi: "listed", wantSleep: "",
		},
		{
			name:  "m6 display without disp0-piodma alias stays disabled",
			soc:   "t8152",
			board: "j804",
			tree: makeBoardDTB(boardSpec{
				minimalBoot: true, dcpAlias: true, disp0Alias: true, disp0PiodmaAlias: false,
				gpuStatus: "okay", gpuCompat: []string{"apple,agx-t8152"},
				dcpStatus: "disabled", dcpCompat: "apple,t8152-dcp", hasPanel: true,
				ibootDisplay: true,
			}),
			wantGPU: "listed", wantDisp: "disabled", wantWiFi: "listed", wantSleep: "",
		},
		{
			name:  "mac mini m6 display@ iboot controller counts as listed",
			soc:   "t8152",
			board: "j873g",
			tree: makeBoardDTB(boardSpec{
				minimalBoot: true,
				gpuStatus:   "okay", gpuCompat: []string{"apple,agx-t8152"},
				ibootDisplay: true,
			}),
			wantGPU: "listed", wantDisp: "listed", wantWiFi: "listed", wantSleep: "",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			f := BoardFile{SoC: tc.soc, Board: tc.board}
			if err := inspect(tc.tree, &f, startupRulesAuraVersion); err != nil {
				t.Fatal(err)
			}
			if f.GPU != tc.wantGPU || f.Display != tc.wantDisp || f.WiFi != tc.wantWiFi || f.Sleep != tc.wantSleep {
				t.Fatalf("got GPU=%q Display=%q WiFi=%q Sleep=%q; want GPU=%q Display=%q WiFi=%q Sleep=%q",
					f.GPU, f.Display, f.WiFi, f.Sleep, tc.wantGPU, tc.wantDisp, tc.wantWiFi, tc.wantSleep)
			}
		})
	}
}

func TestReviewedHandoffs(t *testing.T) {
	// The generic T6050 fallback is synthetic. Real G17C boards also have
	// an explicit compatible that works on both loaders.
	for _, tc := range []struct{ board, soc, aura, gpu, display string }{
		{"j613", "t8122", legacyAuraVersion, "startup", "startup"},
		{"j615", "t8122", legacyAuraVersion, "startup-25g83", "startup-25g83"},
		{"j615", "t8122", startupRulesAuraVersion, "startup-25g83", "startup-25g83"},
		{"j615", "t8122", "unknown", "disabled", "disabled"},
		{"j514c", "t6031", legacyAuraVersion, "startup-14", "startup"},
		{"j514c", "t6031", startupRulesAuraVersion, "startup", "startup"},
		{"j716c", "t6050", legacyAuraVersion, "startup", "startup"},
		{"k114s", "t6050", legacyAuraVersion, "disabled", "startup"},
		{"k114s", "t6050", startupRulesAuraVersion, "startup", "startup"},
		{"j716c", "t6050", startupRulesAuraVersion, "startup", "startup"},
		{"j804", "t8152", legacyAuraVersion, "disabled", "disabled"},
		{"j804", "t8152", startupRulesAuraVersion, "disabled", "startup"},
	} {
		file := BoardFile{Board: tc.board, SoC: tc.soc}
		gpu := "apple,agx-" + tc.soc
		if tc.board == "j716c" {
			gpu = "apple,agx-g17c"
		}
		tree := makeBoardDTB(boardSpec{model: "Apple MacBook Pro", gpuStatus: "disabled", gpuCompat: []string{gpu}, gpuReservedNodes: allT6050GPUReserved, gpuAlias: true,
			dcpAlias: true, disp0Alias: true, disp0PiodmaAlias: true,
			dcpStatus: "disabled", dcpCompat: "apple," + tc.soc + "-dcp", hasPanel: true, minimalBoot: true})
		if err := inspect(tree, &file, tc.aura); err != nil {
			t.Fatal(err)
		}
		if file.GPU != tc.gpu || file.Display != tc.display || file.DisplayEndpoint != "panel" {
			t.Errorf("%s on %s: %+v", tc.board, tc.aura, file)
		}
	}
}

func TestRefreshGatesStartupOnReviewedPackages(t *testing.T) {
	// All three channels ship the exact same linux-aurora archive (same SHA256),
	// but stable has no aura, rc has an older aura, and edge has the audited aura.
	tree := makeBoardDTB(boardSpec{
		model:     "Apple MacBook Air (13-inch, M3, 2024)",
		gpuStatus: "disabled", gpuCompat: []string{"apple,agx-t8122"},
		dcpStatus: "disabled", dcpCompat: "apple,t8122-dcp", hasPanel: true,
	})
	pkg := archive(t, "usr/lib/modules/7.3.0-23-1-ARCH/dtbs/t8122-j613.dtb", tree)
	sum := fmt.Sprintf("%x", sha256.Sum256(pkg))

	// Replace only the kernel digest with that of this synthetic DTB archive.
	original := auditedProfiles[0]
	t.Cleanup(func() { auditedProfiles[0] = original })
	auditedProfiles[0].kernelSHA = sum
	ubootSHA := original.ubootSHA
	makeDB := func(auraVer string) []byte {
		entries := map[string][]byte{
			"linux-aurora-7.3.0.aurora23-1/desc": []byte(
				"%FILENAME%\nlinux-aurora-7.3.0.aurora23-1-aarch64.pkg.tar.zst\n\n%VERSION%\n7.3.0.aurora23-1\n\n%NAME%\nlinux-aurora\n\n%SHA256SUM%\n" + sum + "\n\n",
			),
		}
		if auraVer != "" {
			entries["aura-"+auraVer+"/desc"] = []byte("%NAME%\naura\n\n%VERSION%\n" + auraVer + "\n\n%SHA256SUM%\n" + original.auraSHA + "\n\n")
			entries["uboot-aurora-"+original.uboot+"/desc"] = []byte("%NAME%\nuboot-aurora\n\n%VERSION%\n" + original.uboot + "\n\n%SHA256SUM%\n" + ubootSHA + "\n\n")
		}
		return archiveEntries(t, entries)
	}
	dbs := map[string][]byte{
		"/stable/aarch64/omarchy.db": makeDB(""),
		"/rc/aarch64/omarchy.db":     makeDB("1.0.0b20-1"),
		"/edge/aarch64/omarchy.db":   makeDB(startupRulesAuraVersion),
	}

	var downloads atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if db, ok := dbs[r.URL.Path]; ok {
			w.Write(db)
			return
		}
		downloads.Add(1)
		w.Write(pkg)
	}))
	defer srv.Close()

	var logs bytes.Buffer
	var idx Index
	got := idx.refresh(t.Context(), srv.Client(), srv.URL+"/", log.New(&logs, "", 0))
	if len(got) != 3 {
		t.Fatalf("expected 3 channels, got %d", len(got))
	}
	// Each channel has a distinct (SHA256, auraVersion), so none may share cached trees.
	if downloads.Load() != 3 {
		t.Fatalf("expected 3 downloads for 3 distinct aura versions, got %d", downloads.Load())
	}
	byCh := map[string]ChannelKernel{}
	for _, c := range got {
		byCh[c.Channel] = c
	}
	if byCh["stable"].Aura != "" || byCh["stable"].StartupRules || byCh["stable"].Trees[0].GPU != "disabled" || byCh["stable"].Trees[0].Display != "disabled" {
		t.Fatalf("stable (missing aura) wrong state: %+v", byCh["stable"])
	}
	if byCh["rc"].Aura != "1.0.0b20-1" || byCh["rc"].StartupRules || byCh["rc"].Trees[0].GPU != "disabled" || byCh["rc"].Trees[0].Display != "disabled" {
		t.Fatalf("rc (mismatched aura) wrong state: %+v", byCh["rc"])
	}
	if byCh["edge"].Aura != startupRulesAuraVersion || !byCh["edge"].StartupRules || byCh["edge"].Trees[0].GPU != "startup" || byCh["edge"].Trees[0].Display != "startup" {
		t.Fatalf("edge (audited aura) wrong state: %+v", byCh["edge"])
	}

	logText := logs.String()
	if !strings.Contains(logText, "Models kernel stable: unaudited") {
		t.Errorf("expected missing-aura log for stable, got %q", logText)
	}
	if !strings.Contains(logText, "Models kernel rc: unaudited") {
		t.Errorf("expected mismatched-aura log for rc, got %q", logText)
	}
	if strings.Contains(logText, "Models kernel edge:") {
		t.Errorf("unexpected warning logged for matching edge aura: %q", logText)
	}

	// Second refresh with the same (SHA256, auraVersion) pairs hits cache with 0 downloads.
	idx.put(got)
	next := idx.refresh(t.Context(), srv.Client(), srv.URL+"/", log.New(io.Discard, "", 0))
	if len(next) != 3 || downloads.Load() != 3 {
		t.Fatalf("unchanged (sha256, aura) entries triggered re-download: downloads=%d", downloads.Load())
	}
	ubootSHA = strings.Repeat("0", 64)
	dbs["/edge/aarch64/omarchy.db"] = makeDB(startupRulesAuraVersion)
	next = idx.refresh(t.Context(), srv.Client(), srv.URL+"/", log.New(io.Discard, "", 0))
	if len(next) != 3 || next[2].StartupRules || next[2].Trees[0].GPU != "disabled" || next[2].UBoot != original.uboot {
		t.Fatalf("reused startup predictions after U-Boot rebuild: %+v", next)
	}

}

func TestDiskCacheValidation(t *testing.T) {
	dir := t.TempDir()
	file := filepath.Join(dir, "model-kernels.json")

	sample := []ChannelKernel{{
		Channel: "edge", Version: "7.3.0.aurora23-1", Kernel: "7.3.0-23-1-ARCH",
		SHA256: strings.Repeat("a", 64), Aura: startupRulesAuraVersion, StartupRules: true,
		Trees: []BoardFile{{Board: "j613", SoC: "t8122", Model: "MacBook Air", GPU: "startup"}},
	}}

	// 1. Old-format JSON array cache is ignored cleanly.
	oldArray, err := json.Marshal(sample)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(file, oldArray, 0600); err != nil {
		t.Fatal(err)
	}
	if _, ok := loadDiskCache(file); ok {
		t.Fatal("accepted old-format JSON array disk cache")
	}

	// 2. Object cache from before rule revision (revision 0) is rejected.
	noRev := fmt.Sprintf(`{"rules":%q,"channels":[{"Channel":"edge","Kernel":"k"}]}`, profileID())
	if err := os.WriteFile(file, []byte(noRev), 0600); err != nil {
		t.Fatal(err)
	}
	if _, ok := loadDiskCache(file); ok {
		t.Fatal("accepted disk cache without rule revision")
	}

	// 3. Object cache with older rule revision is rejected.
	oldRev, _ := json.Marshal(diskCache{Rules: profileID(), Revision: startupRulesRevision - 1, Channels: sample})
	if err := os.WriteFile(file, oldRev, 0600); err != nil {
		t.Fatal(err)
	}
	if _, ok := loadDiskCache(file); ok {
		t.Fatal("accepted disk cache with older rule revision")
	}

	// 4. Object cache with a different profile list is rejected.
	wrongProfile, _ := json.Marshal(diskCache{Rules: "1.0.0b20-1", Revision: startupRulesRevision, Channels: sample})
	if err := os.WriteFile(file, wrongProfile, 0600); err != nil {
		t.Fatal(err)
	}
	if _, ok := loadDiskCache(file); ok {
		t.Fatal("accepted disk cache with a different profile list")
	}

	// 5. Current rules + revision loads cleanly, marks entries stale, and preserves Aura and StartupRules.
	if err := saveDiskCache(file, sample); err != nil {
		t.Fatal(err)
	}
	loaded, ok := loadDiskCache(file)
	if !ok || len(loaded) != 1 || !loaded[0].Stale || loaded[0].Aura != startupRulesAuraVersion || !loaded[0].StartupRules {
		t.Fatalf("failed to load valid disk cache: ok=%v loaded=%+v", ok, loaded)
	}
}

func TestDesktopDisplayEndpointFollowsStatus(t *testing.T) {
	tree := makeBoardDTB(boardSpec{model: "Apple Mac Studio", dcpStatus: "okay", dcpCompat: "apple,t6000-dcp", extDCPStatus: "disabled", extDCPCompat: "apple,t6000-dcpext"})
	f := BoardFile{Board: "j375d", SoC: "t6000"}
	if err := inspect(tree, &f, startupRulesAuraVersion); err != nil {
		t.Fatal(err)
	}
	if f.Display != "listed" || f.DisplayEndpoint != "dcp" {
		t.Fatal(f)
	}
}

func TestDiskCacheRejectsChangedTree(t *testing.T) {
	path := filepath.Join(t.TempDir(), "cache")
	if err := saveDiskCache(path, []ChannelKernel{{Trees: []BoardFile{{GPU: "disabled"}}}}); err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, bytes.ReplaceAll(data, []byte("disabled"), []byte("startup")), 0600); err != nil {
		t.Fatal(err)
	}
	if _, ok := loadDiskCache(path); ok {
		t.Fatal("accepted changed disk cache")
	}
}

func TestKernel24ProfileAndJ804KnownGaps(t *testing.T) {
	j804Tree := makeBoardDTB(boardSpec{
		model: "Apple MacBook Pro (14-inch, M6)", chassisType: "laptop",
		minimalBoot: true, dcpAlias: true, disp0Alias: true, disp0PiodmaAlias: true,
		gpuStatus: "okay", gpuCompat: []string{"apple,agx-t8152"},
		dcpStatus: "disabled", dcpCompat: "apple,t8152-dcp", hasPanel: true,
	})
	j815Tree := makeBoardDTB(boardSpec{
		model: "Apple MacBook Air (15-inch, M5, 2026)", chassisType: "laptop",
		gpuStatus: "okay", gpuCompat: []string{"apple,agx-t8142"},
		dcpStatus: "disabled", dcpCompat: "apple,t8142-dcp", hasPanel: true,
	})
	pkg := archiveEntries(t, map[string][]byte{
		"usr/lib/modules/7.3.0-24-1-ARCH/dtbs/t8152-j804.dtb": j804Tree,
		"usr/lib/modules/7.3.0-24-1-ARCH/dtbs/t8142-j815.dtb": j815Tree,
	})
	sum := fmt.Sprintf("%x", sha256.Sum256(pkg))

	k24Idx := -1
	for i, p := range auditedProfiles {
		if p.kernel == "7.3.0.aurora24-1" {
			k24Idx = i
			break
		}
	}
	if k24Idx < 0 {
		t.Fatal("missing audited profile for 7.3.0.aurora24-1")
	}
	original := auditedProfiles[k24Idx]
	t.Cleanup(func() { auditedProfiles[k24Idx] = original })
	auditedProfiles[k24Idx].kernelSHA = sum

	db := archiveEntries(t, map[string][]byte{
		"linux-aurora-7.3.0.aurora24-1/desc": []byte(
			"%FILENAME%\nlinux-aurora-7.3.0.aurora24-1-aarch64.pkg.tar.zst\n\n%VERSION%\n7.3.0.aurora24-1\n\n%NAME%\nlinux-aurora\n\n%SHA256SUM%\n" + sum + "\n\n",
		),
		"aura-" + original.aura + "/desc": []byte(
			"%NAME%\naura\n\n%VERSION%\n" + original.aura + "\n\n%SHA256SUM%\n" + original.auraSHA + "\n\n",
		),
		"uboot-aurora-" + original.uboot + "/desc": []byte(
			"%NAME%\nuboot-aurora\n\n%VERSION%\n" + original.uboot + "\n\n%SHA256SUM%\n" + original.ubootSHA + "\n\n",
		),
	})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasSuffix(r.URL.Path, "/omarchy.db") {
			w.Write(db)
			return
		}
		w.Write(pkg)
	}))
	defer srv.Close()

	c, err := readChannel(t.Context(), srv.Client(), srv.URL+"/edge/aarch64/", nil)
	if err != nil {
		t.Fatal(err)
	}
	if !c.StartupRules {
		t.Fatalf("expected StartupRules=true for 7.3.0.aurora24-1, got %+v", c)
	}
	byBoard := map[string]BoardFile{}
	for _, tree := range c.Trees {
		byBoard[tree.Board] = tree
	}
	j804 := byBoard["j804"]
	if j804.Display != "startup" || j804.DisplayEndpoint != "panel" || j804.GPU != "listed" {
		t.Fatalf("j804 wrong state: %+v", j804)
	}
	wantAreas := []string{"Speakers", "Headphone jack", "Microphone", "Camera", "Built-in HDMI"}
	if len(j804.KnownGaps) != len(wantAreas) {
		t.Fatalf("j804 known gaps count = %d, want %d: %+v", len(j804.KnownGaps), len(wantAreas), j804.KnownGaps)
	}
	for i, area := range wantAreas {
		if j804.KnownGaps[i].Area != area || j804.KnownGaps[i].Detail == "" || j804.KnownGaps[i].Source == "" {
			t.Errorf("gap %d = %+v, want area %q with detail and source", i, j804.KnownGaps[i], area)
		}
		if i < 4 && !strings.Contains(j804.KnownGaps[i].Source, "aurora-silicon/linux#7927") {
			t.Errorf("gap %d (%s) missing #7927 source: %+v", i, area, j804.KnownGaps[i])
		}
	}
	if !strings.Contains(j804.KnownGaps[4].Source, "aurora-silicon/linux#8258") ||
		!strings.Contains(j804.KnownGaps[4].Detail, "on hotplug") {
		t.Errorf("HDMI gap missing #8258 source or hotplug wording: %+v", j804.KnownGaps[4])
	}
	// A loader rebuild drops the startup predictions but keeps the kernel's gaps.
	// A rebuilt kernel drops both.
	auditedProfiles[k24Idx].ubootSHA = strings.Repeat("0", 64)
	rebuilt, err := readChannel(t.Context(), srv.Client(), srv.URL+"/edge/aarch64/", nil)
	if err != nil {
		t.Fatal(err)
	}
	auditedProfiles[k24Idx].kernelSHA = strings.Repeat("0", 64)
	unreviewed, err := readChannel(t.Context(), srv.Client(), srv.URL+"/edge/aarch64/", nil)
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		name    string
		release ChannelKernel
		gaps    int
	}{{"loader rebuild", rebuilt, len(wantAreas)}, {"kernel rebuild", unreviewed, 0}} {
		if tc.release.StartupRules {
			t.Errorf("%s kept the startup rules", tc.name)
		}
		for _, tree := range tc.release.Trees {
			if tree.Board == "j804" && len(tree.KnownGaps) != tc.gaps {
				t.Errorf("%s: j804 known gaps = %d, want %d", tc.name, len(tree.KnownGaps), tc.gaps)
			}
		}
	}
	j815 := byBoard["j815"]
	if j815.Display != "startup" || len(j815.KnownGaps) != 0 {
		t.Fatalf("j815 unexpected state or leaked gaps: %+v", j815)
	}
	// Earlier kernel versions do not inherit kernel-24 gaps.
	var earlier BoardFile
	earlier.Board = "j804"
	applyKnownGaps(&earlier, "7.3.0.aurora23-1")
	if len(earlier.KnownGaps) != 0 {
		t.Fatalf("kernel 23 inherited kernel 24 gaps: %+v", earlier.KnownGaps)
	}
}
