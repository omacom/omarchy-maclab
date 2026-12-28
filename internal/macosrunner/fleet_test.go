package macosrunner

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"sync/atomic"
	"testing"

	"github.com/omacom/omarchy-maclab/internal/api"
)

func TestFleetDaemonDoesNotPollBenchmarksOrRestartWithoutConsent(t *testing.T) {
	path := filepath.Join(t.TempDir(), "mac.json")
	var calls, reboots atomic.Int32
	var optOut, stale atomic.Bool
	var cfg Config
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		calls.Add(1)
		if req.RequestURI != "/api/macos/runner/heartbeat" || req.Header.Get("Authorization") != "Bearer mos_test" || req.Method != "POST" {
			t.Error("unexpected request")
		}
		var pulse api.FleetHeartbeat
		if json.NewDecoder(req.Body).Decode(&pulse) != nil {
			t.Error("invalid pulse")
		}
		if pulse.Boot != "" && (pulse.Mode != "switch" || len(pulse.Boot) != 32) {
			t.Error("unexpected session")
		}
		if optOut.Load() {
			off := cfg
			off.Fleet = "off"
			if err := saveConfig(path, off); err != nil {
				t.Error(err)
			}
		}
		if stale.Load() {
			pulse.Boot = "another-boot"
		}
		json.NewEncoder(w).Encode(api.FleetRestart{Boot: pulse.Boot})
	}))
	defer srv.Close()
	ctx := context.Background()
	cfg = Config{Server: srv.URL, Mac: "desk", Secret: "mos_test", GUIUser: "private"}
	if err := saveConfig(path, cfg); err != nil {
		t.Fatal(err)
	}
	if err := Heartbeat(ctx, path); err != nil || calls.Load() != 0 {
		t.Fatal("old enrollment contacted the lab")
	}
	if ConfigureFleet(ctx, path, []string{"switch"}) == nil {
		t.Fatal("startup disk confirmation missing")
	}
	if err := ConfigureFleet(ctx, path, []string{"presence"}); err != nil {
		t.Fatal(err)
	}
	if err := Heartbeat(ctx, path); err != nil || calls.Load() != 2 {
		t.Fatal(err)
	}
	if err := ConfigureFleet(ctx, path, []string{"switch", "--omarchy-default"}); err != nil {
		t.Fatal(err)
	}
	cfg.Fleet = "switch"
	cfg.FleetRevision = 2
	r := Runner{Config: cfg, Host: &fakeHost{session: "boot-session"}, Reboot: func() error { reboots.Add(1); return nil }}
	if err := r.beat(ctx, path, true); err != nil || reboots.Load() != 1 {
		t.Fatalf("consented restart: %v", err)
	}
	stale.Store(true)
	if r.beat(ctx, path, true) == nil || reboots.Load() != 1 {
		t.Fatal("accepted another boot")
	}
	stale.Store(false)
	optOut.Store(true)
	if r.beat(ctx, path, true) == nil || reboots.Load() != 1 {
		t.Fatal("ignored opt-out in flight")
	}
	before := calls.Load()
	if err := Heartbeat(ctx, path); err != nil || calls.Load() != before {
		t.Fatal("disabled runner contacted the lab")
	}
}

func TestFleetOffAfterRevocation(t *testing.T) {
	var revoked atomic.Bool
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if revoked.Load() {
			w.Header().Set("X-Lab-Runner-Revoked", "1")
		}
		w.WriteHeader(http.StatusUnauthorized)
	}))
	defer srv.Close()
	path := filepath.Join(t.TempDir(), "runner.json")
	if err := saveConfig(path, Config{Mac: "desk", Server: srv.URL, Secret: "mos_test", Fleet: "switch", FleetRevision: 2}); err != nil {
		t.Fatal(err)
	}
	if err := ConfigureFleet(context.Background(), path, []string{"off"}); err == nil {
		t.Fatal("accepted a generic 401 as a confirmed revocation")
	}
	revoked.Store(true)
	if err := ConfigureFleet(context.Background(), path, []string{"off"}); err != nil {
		t.Fatal(err)
	}
	if err := ConfigureFleet(context.Background(), path, []string{"presence"}); err == nil {
		t.Fatal("revoked runner allowed to report")
	}
}
