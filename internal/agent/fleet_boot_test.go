package agent

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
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
		sys := &Sim{}
		a := &Agent{sys: sys, cfg: &Config{Server: srv.URL, Secret: "dev_test"}}
		after, err := a.bootMacOS(context.Background(), api.FleetBootRequest{Request: "one"})
		srv.Close()
		want := status == 200
		if (err == nil) != want || (after != nil) != want || sys.macOSNext != want {
			t.Fatalf("status %d, reboot %v, one-shot %v, err %v", status, after != nil, sys.macOSNext, err)
		}
	}
}
