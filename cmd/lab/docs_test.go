package main

import (
	"context"
	"net/http"
	"slices"
	"strings"
	"testing"
)

// lab docs sync asks labd to publish main's docs pages and says what labd
// answered; labd's refusal is lab's error.
func TestLabDocsSyncCallsTheAPI(t *testing.T) {
	var got []string
	refuse := false
	c := labAt(t, func(w http.ResponseWriter, r *http.Request) {
		got = append(got, r.Method+" "+r.URL.Path)
		if refuse {
			http.Error(w, "Only an Admin syncs the docs pages.", http.StatusForbidden)
			return
		}
		w.Write([]byte("Published the docs pages of 0123456789abcdef0123456789abcdef01234567.\n"))
	})
	var out strings.Builder
	if err := docsCmd(context.Background(), c, []string{"sync"}, &out); err != nil {
		t.Fatal(err)
	}
	if out.String() != "Published the docs pages of 0123456789abcdef0123456789abcdef01234567.\n" {
		t.Errorf("lab docs sync said %q", out.String())
	}
	refuse = true
	if err := docsCmd(context.Background(), c, []string{"sync"}, &out); err == nil || err.Error() != "Only an Admin syncs the docs pages." {
		t.Errorf("a refused sync: %v", err)
	}
	if !slices.Equal(got, []string{"POST /api/docs/sync", "POST /api/docs/sync"}) {
		t.Errorf("asked %v", got)
	}
	for _, bad := range [][]string{nil, {"pull"}, {"sync", "main"}} {
		if err := docsCmd(context.Background(), c, bad, &out); err == nil {
			t.Errorf("lab docs %v did something", bad)
		}
	}
	if len(got) != 2 {
		t.Errorf("a wrong command asked the lab: %v", got)
	}
}
