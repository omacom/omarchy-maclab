package main

import (
	"context"
	"encoding/json"
	"net/http"
	"reflect"
	"strings"
	"testing"

	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/omacom/omarchy-maclab/internal/api"
	"github.com/omacom/omarchy-maclab/internal/client"
)

func modelsLab(t *testing.T) *client.Client {
	t.Helper()
	early := api.ModelPoint{Day: "2026-12-01", Reports: 1, Verified: 1, Latest: "early", Evidence: []api.ModelEvidence{
		{Feature: "gpu", State: "works", Verified: true, Sources: []string{"early"}},
	}}
	late := api.ModelPoint{Day: "2026-12-12", Reports: 2, Verified: 1, Latest: "late", Evidence: []api.ModelEvidence{
		{Feature: "gpu", State: "regression", Sources: []string{"late", "early"}},
		{Feature: "wifi", State: "unconfirmed", Tentative: "works", Sources: []string{"late"}},
		{Feature: "deep", State: "logged", Measurement: "9 s", Sources: []string{"late"}},
	}}
	data := api.ModelsData{Today: "2026-12-31", Agreement: 2,
		Channels: []api.ChannelKernel{
			{Channel: "edge", Version: "22", Kernel: "k", Aura: "1.0.0b21.3-1", StartupRules: true, Stale: true, Trees: []api.BoardFile{
				{Board: "j313", SoC: "t8103", GPU: "disabled", Display: "startup", WiFi: "listed", KnownGaps: []api.BoardGap{
					{Area: "Speakers", Detail: "Not supported yet.", Source: "aurora-silicon/linux#7927"},
				}},
				{Board: "j514m", SoC: "t6034", GPU: "startup-14", Display: "startup-14", WiFi: "listed", Sleep: "disabled"},
				{Board: "j775c", SoC: "t6050", GPU: "startup", Display: "startup-hdmi", WiFi: "startup"},
				{Board: "j293", SoC: "different", GPU: "listed"},
			}},
			{Channel: "stable", Version: "11", Kernel: "k11", Aura: "1.0.0b18.r20261203-2", StartupRules: false, Trees: []api.BoardFile{
				{Board: "j313", SoC: "t8103", GPU: "disabled", Display: "disabled", WiFi: "listed"},
			}},
		},
		Support: []api.ModelSupport{
			{Board: "j313", SoC: "t8103", Name: "MacBook Air", Bin: "mixed",
				History: []api.ModelPoint{early, late},
				Configurations: []api.ModelConfiguration{
					{Bin: "binned", CPUCores: 8, GPUCores: 7, History: []api.ModelPoint{early}, Packages: []api.ModelPackage{{Version: "22", Kernel: "k", History: []api.ModelPoint{early}}}},
					{Bin: "full", CPUCores: 8, GPUCores: 8},
					{Bin: "unknown", History: []api.ModelPoint{{Day: late.Day, Reports: 1, Latest: "late", Evidence: late.Evidence[1:]}}},
				},
				Packages: []api.ModelPackage{
					{Version: "21", Kernel: "k", History: []api.ModelPoint{late}},
					{Version: "22", Kernel: "other", History: []api.ModelPoint{late}},
					{Version: "22", Kernel: "k", History: []api.ModelPoint{early}},
				},
				Runs: []api.ModelRun{{ID: "early", Day: early.Day, Verified: true, CoreEvidence: api.CoreEvidence{CPUCores: 8, GPUCores: 7, CPUSource: "frequency-scaling", GPUSource: "fleet"}}, {ID: "late", Day: late.Day}, {ID: "unrelated", Day: late.Day}}},
			{Board: "j293", SoC: "t8103", Name: "MacBook Pro", Bin: "full", ReferenceSince: "2026-12-07"},
			{Board: "j514m", SoC: "t6034", Name: "MacBook Pro (14-inch, M3 Max, 2023)", Bin: "binned"},
			{Board: "j775c", SoC: "t6050", Name: "Mac Studio (M5 Max, 2026)", Bin: "full"},
			{Board: "j457", Name: "iMac", Bin: "binned"},
		},
	}
	return labAt(t, func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "GET" || r.URL.RequestURI() != "/api/models" || r.Header.Get("Authorization") != "" {
			t.Error("expected an anonymous GET /api/models")
		}
		json.NewEncoder(w).Encode(data)
	})
}

func TestModelsExport(t *testing.T) {
	c := modelsLab(t)
	query := func(a modelArgs) modelExport {
		t.Helper()
		out, err := queryModels(t.Context(), c, a)
		if err != nil {
			t.Fatal(err)
		}
		return out
	}
	out := query(modelArgs{Family: "macbook", Details: true})
	if out.Channel != "edge" || out.Release == nil || !out.Release.Stale || out.Release.Aura != "1.0.0b21.3-1" || !out.Release.StartupRules || out.Total != 3 || out.WithReports != 1 || out.Count != 3 {
		t.Fatalf("wrong scope %+v", out)
	}
	if st := query(modelArgs{Channel: "stable", Board: "j313"}); st.Release == nil || st.Release.Aura != "1.0.0b18.r20261203-2" || st.Release.StartupRules {
		t.Fatalf("expected unaudited stable aura fallback metadata: %+v", st.Release)
	} else if raw, err := json.Marshal(st.Release); err != nil || !strings.Contains(string(raw), `"startup_rules":false`) {
		t.Fatalf("startup_rules=false must serialize explicitly in JSON: %s %v", raw, err)
	}
	row := out.Models[0]
	if row.Kernel["gpu"] != "disabled" || row.Kernel["dcp"] != "startup" || row.Kernel["wifi"] != "enabled" || row.Tests["gpu"].State != "works" ||
		len(row.Tests) != 1 || len(row.Runs) != 1 || row.Runs[0].ID != "early" || row.Runs[0].CPUSource != "frequency-scaling" || row.Runs[0].GPUSource != "fleet" ||
		len(row.KnownGaps) != 1 || row.KnownGaps[0].Area != "Speakers" || row.KnownGaps[0].Source != "aurora-silicon/linux#7927" {
		t.Fatalf("device tree settings or package evidence mixed: %+v", row)
	}
	if raw, err := json.Marshal(row.KnownGaps); err != nil || string(raw) != `[{"area":"Speakers","detail":"Not supported yet.","source":"aurora-silicon/linux#7927"}]` {
		t.Fatalf("known_gaps JSON must use lowercase field names: %s %v", raw, err)
	}
	if r := out.Models[1]; r.BoardFile == nil || *r.BoardFile || r.Kernel["gpu"] != "unknown" || r.matches(modelArgs{Gap: "kernel"}) {
		t.Fatalf("wrong SoC matched %+v", r)
	}
	past := query(modelArgs{Channel: "all", Date: "2026-12-05", Details: true})
	if past.Models[1].ReferenceOnly || len(past.Models[0].Runs) != 1 || past.Models[0].Latest != "early" || past.Models[0].Kernel != nil {
		t.Fatalf("historical view %+v", past)
	}
	all := query(modelArgs{Channel: "all", Gap: "untested", Family: "macbook"})
	if all.Total != 3 || all.WithReports != 1 || all.Count != 2 || !all.Models[0].ReferenceOnly {
		t.Fatalf("unreported boards %+v", all)
	}
	for _, tc := range []struct {
		args  modelArgs
		board string
	}{
		{modelArgs{Channel: "all", Board: "j293", Feature: "deep", Gap: "untested"}, "j293"},
		{modelArgs{Channel: "all", Gap: "issue", Feature: "gpu"}, "j313"},
		{modelArgs{Channel: "all", Gap: "unconfirmed", Feature: "wifi"}, "j313"},
		{modelArgs{Gap: "kernel", Feature: "gpu", Bin: "mixed"}, "j313"},
		{modelArgs{Family: "desktop", Bin: "binned"}, "j457"},
		{modelArgs{Channel: "all", Board: "J313", Date: "2026-11-01", Gap: "untested"}, "j313"},
	} {
		o := query(tc.args)
		if o.Count != 1 || o.Models[0].Board != tc.board || len(o.Models[0].Runs) > 0 {
			t.Errorf("filters %+v gave %+v", tc.args, o)
		}
	}
	if o := query(modelArgs{Channel: "all", Board: "j313", Gap: "untested"}); o.Models == nil || o.Count != 0 {
		t.Fatalf("expected empty list, got %+v", o)
	}
	// Startup-enabled nodes count as enabled and must not appear as kernel gaps,
	// while conditional startup-14 and startup-hdmi nodes still count as kernel gaps.
	if o := query(modelArgs{Board: "j313", Feature: "dcp", Gap: "kernel"}); o.Count != 0 {
		t.Fatalf("startup-enabled display counted as a kernel gap: %+v", o)
	}
	if o := query(modelArgs{Board: "j514m", Feature: "gpu", Gap: "kernel"}); o.Count != 1 || o.Models[0].Kernel["gpu"] != "startup-14" {
		t.Fatalf("startup-14 GPU must count as a kernel gap: %+v", o)
	}
	if o := query(modelArgs{Board: "j775c", Feature: "dcp", Gap: "kernel"}); o.Count != 1 || o.Models[0].Kernel["dcp"] != "startup-hdmi" {
		t.Fatalf("startup-hdmi display must count as a kernel gap: %+v", o)
	}
	if o := query(modelArgs{Board: "j775c", Feature: "gpu", Gap: "kernel"}); o.Count != 0 {
		t.Fatalf("startup-enabled j775c GPU counted as a kernel gap: %+v", o)
	}
}

func TestModelsRejectMisleadingGaps(t *testing.T) {
	c := modelsLab(t)
	for _, a := range []modelArgs{
		{Channel: "rc"}, {Channel: "all", Gap: "kernel"}, {Channel: "broken"}, {Feature: "deep", Gap: "kernel"},
		{Gap: "untested", Feature: "sleep"}, {Feature: "deeep"}, {Family: "book"}, {Bin: "other"}, {Gap: "other"},
		{Date: "2026-02-31"}, {Date: "2027-01-01"}, {GPUCores: 257}, {CPUCores: -1}, {Configurations: true, Gap: "kernel"},
	} {
		if _, err := queryModels(t.Context(), c, a); err == nil {
			t.Errorf("accepted %+v", a)
		}
	}
	old := labAt(t, func(w http.ResponseWriter, _ *http.Request) { w.Write([]byte(`{"Models":[],"Boards":2}`)) })
	if _, err := queryModels(t.Context(), old, modelArgs{Channel: "all"}); err == nil || !strings.Contains(err.Error(), "labd") {
		t.Errorf("expected upgrade error, got %v", err)
	}
}

func TestModelsConfigurationFilters(t *testing.T) {
	c := modelsLab(t)
	run := func(flags ...string) modelExport {
		t.Helper()
		body, err := printed(t, c, "models", append([]string{"--board", "j313"}, flags...)...)
		if err != nil {
			t.Fatal(err)
		}
		var out modelExport
		if err := json.Unmarshal([]byte(body), &out); err != nil {
			t.Fatal(err)
		}
		return out
	}
	all := run("--configurations", "--channel", "all", "--details")
	if !all.Configurations || all.Total != 2 || all.WithReports != 1 || all.UnmatchedReports != 1 || all.Count != 3 {
		t.Fatalf("wrong split totals: %+v", all)
	}
	b := all.Models[0]
	if b.Bin != "binned" || b.GPUCores != 7 || len(b.Runs) != 1 || b.Runs[0].CPUCores != 8 || b.Runs[0].GPUCores != 7 ||
		b.Tests["gpu"].State != "works" || b.Tests["deep"].State != "" || all.Models[2].Tests["deep"].State != "logged" {
		t.Fatalf("evidence crossed configurations: %+v", all.Models)
	}
	if unknown := run("--configurations", "--channel", "all", "--gap", "unconfirmed"); unknown.Count != 0 || unknown.UnmatchedReports != 1 {
		t.Fatalf("unknown configuration counted as a gap: %+v", unknown)
	}
	gaps := run("--configurations", "--gap", "untested")
	if gaps.Count != 1 || gaps.Models[0].Bin != "full" || gaps.UnmatchedReports != 0 || gaps.Models[0].BoardFile != nil {
		t.Fatalf("wrong channel gaps %+v", gaps)
	}
	exact := run("--cpu-cores", "8", "--gpu-cores", "7")
	if exact.Count != 1 || exact.Models[0].Reports != 1 || exact.Models[0].Bin != "binned" {
		t.Fatalf("wrong pair %+v", exact)
	}
	early := run("--configurations", "--date", "2026-12-05", "--channel", "all")
	if early.Count != 2 || early.UnmatchedReports != 0 {
		t.Fatalf("future evidence %+v", early)
	}
	full := run("--configurations", "--bin", "full", "--channel", "all")
	if full.Count != 1 || full.Models[0].Reports != 0 || len(full.Models[0].Tests) != 0 {
		t.Fatalf("untested variant %+v", full)
	}
}

func TestModelsMCPAndCLISharePublicEvidence(t *testing.T) {
	c := modelsLab(t)
	body, err := printed(t, c, "models", "--channel", "all", "--board", "J313", "--feature", "deep", "--details")
	if err != nil {
		t.Fatal(err)
	}
	var out modelExport
	if err := json.Unmarshal([]byte(body), &out); err != nil {
		t.Fatal(err)
	}
	if out.Count != 1 || out.Agreement != 2 {
		t.Fatalf("unexpected data %+v", out)
	}
	r := out.Models[0]
	if r.Bin != "mixed" || len(r.Tests) != 1 || r.Tests["deep"].Measurement != "9 s" || len(r.Runs) != 1 || r.Runs[0].ID != "late" ||
		r.Runs[0].Path != "/results/reports/late" || !reflect.DeepEqual(r.Tests["deep"].Sources, []string{"late"}) {
		t.Fatalf("wrong sources %+v", r)
	}
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	st, ct := mcp.NewInMemoryTransports()
	if _, err := newMCP(c).Connect(ctx, st, nil); err != nil {
		t.Fatal(err)
	}
	s, err := mcp.NewClient(&mcp.Implementation{Name: "test", Version: "0"}, nil).Connect(ctx, ct, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	tools, err := s.ListTools(ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	readOnly := false
	for _, tool := range tools.Tools {
		if tool.Name == "lab_models" && tool.Annotations != nil {
			readOnly = tool.Annotations.ReadOnlyHint && tool.OutputSchema != nil
			if strings.Contains(tool.Description, "before boot") {
				t.Errorf("lab_models description still claims before boot: %q", tool.Description)
			}
			if !strings.Contains(tool.Description, "switched on at startup") || !strings.Contains(tool.Description, "startup-14") || !strings.Contains(tool.Description, "startup-hdmi") {
				t.Errorf("lab_models description missing startup semantics: %q", tool.Description)
			}
			schemaJSON, _ := json.Marshal(tool.OutputSchema)
			if !strings.Contains(string(schemaJSON), "defaults") || !strings.Contains(string(schemaJSON), "startup_firmware") || !strings.Contains(string(schemaJSON), "startup-14") || !strings.Contains(string(schemaJSON), "startup-hdmi") || !strings.Contains(string(schemaJSON), "startup_rules") {
				t.Errorf("lab_models output schema missing startup docs: %s", schemaJSON)
			}
		}
	}
	if !readOnly {
		t.Fatal("lab_models must advertise a read-only structured export")
	}
	res, err := s.CallTool(ctx, &mcp.CallToolParams{Name: "lab_models", Arguments: map[string]any{"channel": "all", "board": "j313", "feature": "deep", "details": true}})
	if err != nil {
		t.Fatal(err)
	}
	var want any
	if err := json.Unmarshal([]byte(body), &want); err != nil {
		t.Fatal(err)
	}
	if res.IsError || !reflect.DeepEqual(res.StructuredContent, want) {
		t.Errorf("MCP %+v differs from CLI %s", res, body)
	}
}

func TestModelsSeparatesInstallDefaultsFromTests(t *testing.T) {
	channel := api.ChannelKernel{Channel: "edge", Version: "24", Kernel: "k", StartupRules: true, PolicyPackage: "0.2.14-8", PolicySHA256: "policy",
		Trees: []api.BoardFile{{Board: "j614c", SoC: "t6041", Sleep: "listed"}},
		Defaults: &api.InstallDefaults{Installer: "2.5.0", Image: "reviewed", CatalogSHA256: "catalog", DeepSleep: map[string]api.SleepDefault{
			"j614c": {SoC: "t6041", Firmware: "26.6.2", State: "opt-in", Reason: "On by default with 27.2."},
		}},
	}
	board := api.ModelSupport{Board: "j614c", SoC: "t6041", Name: "MacBook Pro",
		Packages: []api.ModelPackage{{Version: "24", Kernel: "k", History: []api.ModelPoint{{
			Day: "2026-12-30", Reports: 1, Latest: "test", Evidence: []api.ModelEvidence{{Feature: "deep", State: "logged", Sources: []string{"test"}}},
		}}}},
		Runs: []api.ModelRun{{ID: "test", StartupFirmware: "27.2", Day: "2026-12-30"}},
	}
	for _, tc := range []struct {
		date  string
		stale bool
	}{
		{"", false}, {"2026-12-30", false}, {"", true},
	} {
		channel.Stale = tc.stale
		c := labAt(t, func(w http.ResponseWriter, r *http.Request) {
			json.NewEncoder(w).Encode(api.ModelsData{Today: "2027-01-01", Channels: []api.ChannelKernel{channel}, Support: []api.ModelSupport{board}})
		})
		out, err := queryModels(t.Context(), c, modelArgs{Date: tc.date, Details: true})
		if err != nil || len(out.Models) != 1 {
			t.Fatalf("export: %+v %v", out, err)
		}
		row := out.Models[0]
		if row.Kernel["sleep"] != "enabled" || row.Tests["deep"].State != "logged" || len(row.Runs) != 1 || row.Runs[0].StartupFirmware != "27.2" {
			t.Fatalf("lost evidence %+v", row)
		}
		if tc.stale || tc.date != "" {
			if row.Defaults != nil || out.Release.Image != "" {
				t.Fatalf("stock policy leaked: %+v", out)
			}
		} else if out.Release.Image != "reviewed" || row.Defaults["deep"].State != "opt-in" || row.Defaults["deep"].Firmware != "26.6.2" {
			t.Fatalf("wrong stock profile: %+v", out)
		}
	}
}

func TestModelsConfigurationDefaultsAndMissingProvenance(t *testing.T) {
	channel := api.ChannelKernel{Channel: "edge", Version: "24", Kernel: "k", StartupRules: true, PolicyPackage: "version", PolicySHA256: "policy",
		Trees: []api.BoardFile{{Board: "j314s", SoC: "t6000", Sleep: "listed"}},
		Defaults: &api.InstallDefaults{Installer: "2.5.0", Image: "reviewed", CatalogSHA256: "catalog", DeepSleep: map[string]api.SleepDefault{
			"j314s": {SoC: "t6000", Firmware: "13.5", State: "varies", Reason: "CPU dependent", ByCPU: map[string]string{"8": "opt-in", "10": "off"}},
		}},
	}
	board := api.ModelSupport{Board: "j314s", Name: "MacBook Pro", SoC: "t6000", Bin: "mixed", Configurations: []api.ModelConfiguration{
		{CPUCores: 8, GPUCores: 14, Bin: "binned"}, {CPUCores: 10, GPUCores: 14, Bin: "binned"}, {CPUCores: 10, GPUCores: 16, Bin: "full"},
	}}
	query := func(ch api.ChannelKernel, cpu int) []modelRow {
		c := labAt(t, func(w http.ResponseWriter, r *http.Request) {
			json.NewEncoder(w).Encode(api.ModelsData{Today: "2027-01-01", Channels: []api.ChannelKernel{ch}, Support: []api.ModelSupport{board}})
		})
		out, err := queryModels(t.Context(), c, modelArgs{CPUCores: cpu, Feature: "deep"})
		if err != nil {
			t.Fatal(err)
		}
		return out.Models
	}
	for _, tc := range []struct {
		cpu, n int
		want   string
	}{{0, 1, "varies"}, {8, 1, "opt-in"}, {10, 2, "off"}} {
		rows := query(channel, tc.cpu)
		if len(rows) != tc.n {
			t.Fatalf("%d CPUs: %+v", tc.cpu, rows)
		}
		for _, r := range rows {
			if r.Defaults["deep"].State != tc.want || (tc.cpu != 0 && r.BoardFile != nil) {
				t.Errorf("wrong policy: %+v", r)
			}
		}
	}
	if r := (modelArgs{Configurations: true}).modelRow(board, true, &channel, 0); r.Defaults != nil {
		t.Errorf("unknown CPU inherited a rule: %+v", r)
	}
	channel.Defaults.CatalogSHA256 = ""
	if rows := query(channel, 8); len(rows) != 1 || rows[0].Defaults != nil {
		t.Fatalf("missing catalogue: %+v", rows)
	}
}
