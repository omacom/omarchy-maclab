package agent

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/omacom/omarchy-maclab/internal/api"
)

func TestFleetBootConfirmsOnlyItsOneShot(t *testing.T) {
	for _, status := range []int{200, 409} {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			var req api.FleetBootRequest
			if r.URL.Path != "/api/agent/fleet-boot" || r.Header.Get("Authorization") != "Bearer dev_test" || json.NewDecoder(r.Body).Decode(&req) != nil || req.Request != "one" {
				t.Error("unexpected Fleet confirmation")
			}
			w.WriteHeader(status)
		}))
		sys := &fleetSim{}
		a := &Agent{sys: sys, life: context.Background(), cfg: &Config{Server: srv.URL, Secret: "dev_test"}}
		req := api.FleetBootRequest{Request: "one"}
		after := a.fleetAfterAck(req)
		after.dropped()
		if sys.macOSNext || sys.rebooted {
			t.Fatal("a dropped report armed a boot")
		}
		err := a.restartForFleet(context.Background(), req)
		srv.Close()
		want := status == 200
		if (err == nil) != want || sys.rebooted != want || sys.macOSNext != want {
			t.Fatalf("status %d, reboot %v, one-shot %v, err %v", status, sys.rebooted, sys.macOSNext, err)
		}
	}
}

type fleetSim struct {
	Sim
	rebooted bool
}

func (s *fleetSim) Reboot() error { s.rebooted = true; return nil }

func TestFleetBootRollbackAfterCancelledConfirmation(t *testing.T) {
	for _, prior := range []string{"Omarchy", "Another boot", "Duplicate"} {
		volumes := "1) Macintosh HD\n*2) Omarchy\n"
		current := prior
		if prior == "Duplicate" {
			volumes += "3) Omarchy\n"
			current = "Omarchy"
		}
		bless, calls := fakeBless(t, volumes)
		f, err := os.OpenFile(bless, os.O_APPEND|os.O_WRONLY, 0)
		if err != nil {
			t.Fatal(err)
		}
		_, err = f.WriteString("if [ \"$1\" = --get-boot ]; then echo '" + current + "'; fi\n")
		if err != nil {
			t.Fatal(err)
		}
		f.Close()
		ctx, cancel := context.WithCancel(context.Background())
		err = blessMacOSNext(ctx, MacOSBoot{Bless: bless, fleet: true}, func() error { cancel(); return ctx.Err() })
		cancel()
		b, _ := os.ReadFile(calls)
		if err == nil || strings.Contains(string(b), "--set-boot") != (prior == "Omarchy") || strings.Contains(string(b), "--clear-next") != (prior == "Omarchy") {
			t.Fatalf("%s: %v, %s", prior, err, b)
		}
	}
}
