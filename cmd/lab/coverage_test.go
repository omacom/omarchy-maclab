package main

import (
	"encoding/json"
	"net/http"
	"reflect"
	"testing"

	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/omacom/omarchy-maclab/internal/api"
)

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
	if err != nil || page.NextOffset != 1 || page.Total != 2 || page.Ready != 1 || len(page.Items) != 1 {
		t.Fatalf("page one: %+v %v", page, err)
	}
	page, err = queryCoverage(ctx, c, coverageArgs{Offset: 1})
	if err != nil || len(page.Items) != 1 || page.Items[0].GPU != 8 || page.NextOffset != 0 {
		t.Fatalf("page two: %+v %v", page, err)
	}
	for _, args := range []coverageArgs{{Channel: "edge"}, {Board: "j293"}, {Feature: "gpu"}} {
		if q, err := queryCoverage(ctx, c, args); err != nil || q.Total != 0 || len(q.Unavailable) != 1 {
			t.Fatalf("filters: %+v %v", q, err)
		}
	}
	for _, args := range []coverageArgs{{Channel: "custom"}, {Offset: -1}, {Limit: 101}, {Feature: "typo"}} {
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
	result, err := session.CallTool(ctx, &mcp.CallToolParams{Name: name, Arguments: map[string]any{"channel": "rc", "board": "j313", "feature": "deep", "ready_only": true}})
	if err != nil {
		t.Fatal(err)
	}
	var want any
	if err := json.Unmarshal([]byte(body), &want); err != nil || result.IsError || !reflect.DeepEqual(want, result.StructuredContent) {
		t.Fatalf("MCP: %+v, CLI: %s", result, body)
	}
}
