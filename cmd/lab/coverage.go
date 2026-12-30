package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"os"
	"slices"
	"strings"

	"github.com/omacom/omarchy-maclab/internal/api"
	"github.com/omacom/omarchy-maclab/internal/client"
)

type coverageArgs struct {
	Channel   string `json:"channel,omitempty" jsonschema:"all (default), stable, rc or edge"`
	Board     string `json:"board,omitempty" jsonschema:"Board ID, e.g. j313"`
	Feature   string `json:"feature,omitempty" jsonschema:"Show tasks including a gap for gpu, dcp, wifi, sleep.lid-suspend, s2idle or deep"`
	ReadyOnly bool   `json:"ready_only,omitempty" jsonschema:"Only tasks with a matching Mac available to lease now"`
	Limit     int    `json:"limit,omitempty" jsonschema:"Page size, 1 to 100 (default 10)"`
	Offset    int    `json:"offset,omitempty" jsonschema:"Skip this many matching tasks"`
}

type coverageResult struct {
	api.CoverageQueue
	Total      int `json:"total" jsonschema:"Matching tasks before pagination"`
	Ready      int `json:"ready" jsonschema:"Matching tasks with candidates before pagination"`
	NextOffset int `json:"next_offset,omitempty"`
}

func coverageCmd(ctx context.Context, c *client.Client, fs *flag.FlagSet, args []string) error {
	var a coverageArgs
	fs.StringVar(&a.Channel, "channel", "all", "all, stable, rc or edge")
	fs.StringVar(&a.Board, "board", "", "board ID")
	fs.StringVar(&a.Feature, "feature", "", "tasks including this feature gap")
	fs.BoolVar(&a.ReadyOnly, "ready-only", false, "require an available Mac")
	fs.IntVar(&a.Limit, "limit", 10, "tasks per page (1-100)")
	fs.IntVar(&a.Offset, "offset", 0, "tasks to skip")
	if len(parse(fs, args)) != 0 {
		return fmt.Errorf("lab coverage-queue takes flags only")
	}
	out, err := queryCoverage(ctx, c, a)
	if err != nil {
		return err
	}
	return json.NewEncoder(os.Stdout).Encode(out)
}

func queryCoverage(ctx context.Context, c *client.Client, a coverageArgs) (coverageResult, error) {
	var out coverageResult
	a.Channel = strings.ToLower(a.Channel)
	a.Feature = strings.ToLower(a.Feature)
	a.Board = strings.ToLower(a.Board)
	if !slices.Contains([]string{"", "all", "stable", "rc", "edge"}, a.Channel) {
		return out, fmt.Errorf("channel must be all, stable, rc or edge")
	}
	if !slices.Contains([]string{"", "gpu", "dcp", "wifi", "sleep.lid-suspend", "s2idle", "deep"}, a.Feature) {
		return out, fmt.Errorf("feature must be gpu, dcp, wifi, sleep.lid-suspend, s2idle or deep")
	}
	if a.Limit == 0 {
		a.Limit = 10
	}
	if a.Limit < 1 || a.Limit > 100 || a.Offset < 0 {
		return out, fmt.Errorf("limit must be 1 to 100 and offset must be nonnegative")
	}
	q, err := c.CoverageQueue(ctx)
	if err != nil {
		return out, err
	}
	out.CoverageQueue = q
	out.Items = []api.CoverageTask{}
	for _, task := range q.Items {
		if a.Channel != "" && a.Channel != "all" && !slices.Contains(task.Channels, a.Channel) ||
			a.Board != "" && a.Board != task.Board ||
			a.ReadyOnly && len(task.Devices) == 0 ||
			a.Feature != "" && !slices.ContainsFunc(task.Gaps, func(g api.CoverageGap) bool { return g.Feature == a.Feature }) {
			continue
		}
		if len(task.Devices) > 0 {
			out.Ready++
		}
		if out.Total >= a.Offset && len(out.Items) < a.Limit {
			out.Items = append(out.Items, task)
		}
		out.Total++
	}
	if out.Total-a.Offset > len(out.Items) {
		out.NextOffset = a.Offset + len(out.Items)
	}
	return out, nil
}
