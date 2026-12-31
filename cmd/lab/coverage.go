package main

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"flag"
	"fmt"
	"os"
	"slices"
	"strconv"
	"strings"

	"github.com/omacom/omarchy-maclab/internal/api"
	"github.com/omacom/omarchy-maclab/internal/client"
)

type coverageArgs struct {
	Channel   string `json:"channel,omitempty" jsonschema:"all (default), stable, rc or edge"`
	Board     string `json:"board,omitempty" jsonschema:"Board ID, e.g. j313"`
	Feature   string `json:"feature,omitempty" jsonschema:"Show tasks with a gap in any Models hardware or sleep test, including speakers, touch-id and power.sleep-drain"`
	ReadyOnly bool   `json:"ready_only,omitempty" jsonschema:"Only tasks with a matching Mac available to lease now"`
	Limit     int    `json:"limit,omitempty" jsonschema:"Page size, 1 to 100 (default 10)"`
	Cursor    string `json:"cursor,omitempty" jsonschema:"Previous next_cursor with unchanged filters. If the queue changed, restart without a cursor."`
}

type coverageResult struct {
	api.CoverageQueue
	Total      int    `json:"total" jsonschema:"Matching tasks before pagination"`
	Ready      int    `json:"ready" jsonschema:"Matching tasks with candidates before pagination"`
	NextCursor string `json:"next_cursor,omitempty"`
}

func coverageCmd(ctx context.Context, c *client.Client, fs *flag.FlagSet, args []string) error {
	var a coverageArgs
	fs.StringVar(&a.Channel, "channel", "all", "all, stable, rc or edge")
	fs.StringVar(&a.Board, "board", "", "board ID")
	fs.StringVar(&a.Feature, "feature", "", "tasks including this feature gap")
	fs.BoolVar(&a.ReadyOnly, "ready-only", false, "require an available Mac")
	fs.IntVar(&a.Limit, "limit", 10, "tasks per page (1-100)")
	fs.StringVar(&a.Cursor, "cursor", "", "next_cursor from the previous page with the same filters")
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
	if a.Channel == "" {
		a.Channel = "all"
	}
	if !slices.Contains([]string{"all", "stable", "rc", "edge"}, a.Channel) {
		return out, fmt.Errorf("channel must be all, stable, rc or edge")
	}
	if a.Feature != "" && !slices.Contains(hardwareChecks, a.Feature) && !slices.Contains(sleepChecks, a.Feature) {
		return out, fmt.Errorf("unrecognized Models feature %q", a.Feature)
	}
	if a.Limit == 0 {
		a.Limit = 10
	}
	if a.Limit < 1 || a.Limit > 100 {
		return out, fmt.Errorf("limit must be 1 to 100")
	}
	offset := 0
	var previous string
	if a.Cursor != "" {
		index, digest, ok := strings.Cut(a.Cursor, ".")
		n, err := strconv.Atoi(index)
		if !ok || err != nil || n < 1 || len(digest) != 64 {
			return out, fmt.Errorf("invalid cursor, use next_cursor from the previous page")
		}
		offset, previous = n, digest
	}
	q, err := c.CoverageQueue(ctx)
	if err != nil {
		return out, err
	}
	out.CoverageQueue = q
	// A Lease can move an item between pages. Bind the cursor to the
	// ordered, filtered results, excluding the two check timestamps.
	hash := sha256.New()
	enc := json.NewEncoder(hash)
	if err := enc.Encode([]any{a.Channel, a.Board, a.Feature, a.ReadyOnly, q.Unavailable}); err != nil {
		return coverageResult{}, err
	}
	out.Items = []api.CoverageTask{}
	for _, task := range q.Items {
		if a.Channel != "all" && !slices.Contains(task.Channels, a.Channel) ||
			a.Board != "" && a.Board != task.Board ||
			a.ReadyOnly && len(task.Devices) == 0 ||
			a.Feature != "" && !slices.ContainsFunc(task.Gaps, func(g api.CoverageGap) bool { return g.Feature == a.Feature }) {
			continue
		}
		if len(task.Devices) > 0 {
			out.Ready++
		}
		if err := enc.Encode(task); err != nil {
			return coverageResult{}, err
		}
		if out.Total >= offset && len(out.Items) < a.Limit {
			out.Items = append(out.Items, task)
		}
		out.Total++
	}
	digest := fmt.Sprintf("%x", hash.Sum(nil))
	if a.Cursor != "" && (previous != digest || offset >= out.Total) {
		return coverageResult{}, fmt.Errorf("coverage queue changed or cursor expired, restart without a cursor")
	}
	if next := offset + len(out.Items); next < out.Total {
		out.NextCursor = strconv.Itoa(next) + "." + digest
	}
	return out, nil
}
