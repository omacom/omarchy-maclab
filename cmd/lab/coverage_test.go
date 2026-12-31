package main

import (
	"encoding/json"
	"net/http"
	"reflect"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/omacom/omarchy-maclab/internal/api"
)

func TestCoverageCursorRejectsLeaseChanges(t *testing.T) {
	var leased atomic.Bool
	c := labAt(t, func(w http.ResponseWriter, r *http.Request) {
		a := api.CoverageTask{Board: "j313", Devices: []string{"air"}}
		b := api.CoverageTask{Board: "j314s", Devices: []string{"pro"}}
		tasks := []api.CoverageTask{a, b}
		if leased.Load() {
			a.Devices, a.Blocked = []string{}, "unavailable"
			tasks = []api.CoverageTask{b, a}
		}
		json.NewEncoder(w).Encode(api.CoverageQueue{Items: tasks})
	})
	for _, ready := range []bool{true, false} {
		leased.Store(false)
		args := coverageArgs{ReadyOnly: ready, Limit: 1}
		first, err := queryCoverage(t.Context(), c, args)
		if err != nil || first.NextCursor == "" {
			t.Fatalf("first page: %+v %v", first, err)
		}
		leased.Store(true)
		args.Cursor = first.NextCursor
		if _, err := queryCoverage(t.Context(), c, args); err == nil || !strings.Contains(err.Error(), "restart") {
			t.Fatalf("accepted stale cursor, ready_only=%t: %v", ready, err)
		}
		args.Cursor = ""
		page, err := queryCoverage(t.Context(), c, args)
		if err != nil || len(page.Items) != 1 || page.Items[0].Board != "j314s" {
			t.Fatalf("restart: %+v %v", page, err)
		}
	}
}

func TestCoverageQueueMCPAndCLI(t *testing.T) {
	task := api.CoverageTask{Channels: []string{"stable", "rc"}, Board: "j313", CPU: 8, GPU: 7, Kernel: "k", Version: "1", Devices: []string{"air"},
		Gaps: []api.CoverageGap{{Feature: "deep", State: "untested", NeedsPerson: true}}}
	blocked := task
	blocked.GPU, blocked.Devices, blocked.Blocked = 8, []string{}, "unavailable"
	c := labAt(t, func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "GET" || r.URL.RequestURI() != "/api/coverage-queue" || r.Header.Get("Authorization") != "Bearer tok" {
			t.Error("expected authenticated GET /api/coverage-queue")
		}
		json.NewEncoder(w).Encode(api.CoverageQueue{Unavailable: []string{"edge"}, Items: []api.CoverageTask{task, blocked}})
	})
	ctx := t.Context()
	page, err := queryCoverage(ctx, c, coverageArgs{Limit: 1})
	if err != nil || page.NextCursor == "" || page.Total != 2 || page.Ready != 1 || len(page.Items) != 1 {
		t.Fatalf("page one: %+v %v", page, err)
	}
	page, err = queryCoverage(ctx, c, coverageArgs{Channel: "all", Cursor: page.NextCursor})
	if err != nil || len(page.Items) != 1 || page.Items[0].GPU != 8 || page.NextCursor != "" {
		t.Fatalf("page two: %+v %v", page, err)
	}
	for _, args := range []coverageArgs{{Channel: "edge"}, {Board: "j293"}, {Feature: "gpu"}, {Feature: "speakers"}, {Feature: "power.sleep-drain"}, {Feature: "sleep.clamshell"}} {
		if q, err := queryCoverage(ctx, c, args); err != nil || q.Total != 0 || len(q.Unavailable) != 1 {
			t.Fatalf("filters: %+v %v", q, err)
		}
	}
	for _, args := range []coverageArgs{{Channel: "custom"}, {Cursor: "invalid"}, {Limit: 101}, {Feature: "typo"}} {
		if _, err := queryCoverage(ctx, c, args); err == nil {
			t.Errorf("accepted %+v", args)
		}
	}
	body, err := printed(t, c, "coverage-queue", "--channel", "rc", "--board", "J313", "--feature", "deep", "--ready-only")
	if err != nil {
		t.Fatal(err)
	}
	var got coverageResult
	if err := json.Unmarshal([]byte(body), &got); err != nil || got.Total != 1 || len(got.Items) != 1 || !reflect.DeepEqual(got.Items[0], task) {
		t.Fatalf("CLI: %s %v", body, err)
	}
	st, ct := mcp.NewInMemoryTransports()
	server, err := newMCP(c).Connect(ctx, st, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer server.Close()
	session, err := mcp.NewClient(&mcp.Implementation{Name: "test", Version: "0"}, nil).Connect(ctx, ct, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer session.Close()
	for _, phrase := range []string{"Known-good", "lab_publish", "lab test", "needs_person"} {
		if !strings.Contains(session.InitializeResult().Instructions, phrase) {
			t.Errorf("missing coverage guidance for %s", phrase)
		}
	}
	list, err := session.ListTools(ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	const name = "lab_coverage_queue"
	readonly := false
	for _, tool := range list.Tools {
		if tool.Name == name && tool.Annotations != nil {
			readonly = tool.Annotations.ReadOnlyHint && tool.OutputSchema != nil
		}
	}
	if !readonly {
		t.Fatal("missing structured read-only coverage tool")
	}
	first, err := session.CallTool(ctx, &mcp.CallToolParams{Name: name, Arguments: map[string]any{"limit": 1}})
	if err != nil || first.IsError {
		t.Fatalf("first page: %v %v", first, err)
	}
	cursor, _ := first.StructuredContent.(map[string]any)["next_cursor"].(string)
	if cursor == "" || !strings.Contains(usage, "[--cursor <next_cursor>]") {
		t.Fatal("missing queue cursor or CLI usage")
	}
	next, err := printed(t, c, "coverage-queue", "--cursor", cursor)
	var second coverageResult
	if err != nil || json.Unmarshal([]byte(next), &second) != nil || len(second.Items) != 1 || second.Items[0].GPU != 8 {
		t.Fatalf("CLI continuation from MCP: %s %v", next, err)
	}
	result, err := session.CallTool(ctx, &mcp.CallToolParams{Name: name, Arguments: map[string]any{"channel": "rc", "board": "j313", "feature": "deep", "ready_only": true}})
	if err != nil {
		t.Fatal(err)
	}
	var want any
	if err := json.Unmarshal([]byte(body), &want); err != nil || result.IsError || !reflect.DeepEqual(want, result.StructuredContent) {
		t.Fatalf("MCP: %+v, CLI: %s", result, body)
	}
}

func TestCoverageReadyNeoFeatureFilter(t *testing.T) {
	c := labAt(t, func(w http.ResponseWriter, r *http.Request) {
		json.NewEncoder(w).Encode(api.CoverageQueue{Items: []api.CoverageTask{
			{Board: "j700", Devices: []string{"neo"}, Gaps: []api.CoverageGap{{Feature: "speakers", NeedsPerson: true}}},
			{Board: "j700", Devices: []string{}, Blocked: "touch_id_sensor_unconfirmed", Gaps: []api.CoverageGap{{Feature: "touch-id", Condition: "touch-id-sensor", NeedsPerson: true}}},
		}})
	})
	for feature, want := range map[string]int{"touch-id": 0, "speakers": 1} {
		got, err := queryCoverage(t.Context(), c, coverageArgs{Board: "j700", ReadyOnly: true, Feature: feature})
		if err != nil || got.Total != want || got.Ready != want {
			t.Fatalf("ready %s: %+v %v", feature, got, err)
		}
	}
}
