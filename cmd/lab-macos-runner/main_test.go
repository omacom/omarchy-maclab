package main

import (
	"bytes"
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"syscall"
	"testing"

	"github.com/omacom/omarchy-maclab/internal/api"
	"github.com/omacom/omarchy-maclab/internal/macosrunner"
)

func TestRunLocalExitsNonZeroWhenRefusedByLock(t *testing.T) {
	dir := t.TempDir()
	lockPath := filepath.Join(dir, "bench.lock")
	f, err := os.OpenFile(lockPath, os.O_RDWR|os.O_CREATE, 0o600)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	if err := syscall.Flock(int(f.Fd()), syscall.LOCK_EX|syscall.LOCK_NB); err != nil {
		t.Fatal(err)
	}
	defer syscall.Flock(int(f.Fd()), syscall.LOCK_UN)

	var out bytes.Buffer
	code, err := runLocal(context.Background(), filepath.Join(dir, "missing.json"),
		"bench-5", api.TierDefault, "power-idle", dir, filepath.Join(dir, "cache"), lockPath, false, &out)
	if err != nil {
		t.Fatalf("runLocal returned err=%v, want nil with non-zero exit code", err)
	}
	if code == 0 {
		t.Fatalf("runLocal exit code = 0 on lock refusal, want non-zero")
	}
	var up macosrunner.Upload
	if err := json.Unmarshal(out.Bytes(), &up); err != nil {
		t.Fatalf("unmarshal stdout %q: %v", out.String(), err)
	}
	if up.State != macosrunner.Failed {
		t.Errorf("state = %q, want %q", up.State, macosrunner.Failed)
	}
	if len(up.Entries) != 1 || up.Entries[0].Reason != macosrunner.NotIdle {
		t.Errorf("entries = %+v, want single not_idle entry", up.Entries)
	}
}
