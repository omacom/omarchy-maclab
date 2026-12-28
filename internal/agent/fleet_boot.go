package agent

import (
	"context"
	"errors"
	"os/exec"
	"time"

	"github.com/omacom/omarchy-maclab/internal/api"
)

// A report acknowledges receipt only. Until labd has accepted it there
// must be no change to the startup target, even on a lost connection.
func (a *Agent) fleetAfterAck(req api.FleetBootRequest) *afterAck {
	deadline := time.Now().Add(90 * time.Second)
	return &afterAck{
		dropped: func() {}, // nothing has been armed
		run: func() {
			ctx, cancel := context.WithDeadline(a.life, deadline)
			defer cancel()
			if err := a.restartForFleet(ctx, req); err != nil {
				a.log.Printf("Fleet restart cancelled: %v", err)
			}
		},
	}
}

func (a *Agent) restartForFleet(ctx context.Context, req api.FleetBootRequest) error {
	if ctx.Err() != nil {
		return ctx.Err()
	}
	confirm := func() error {
		if err := postJSON(ctx, a.cfg.client(10*time.Second), a.url("/api/agent/fleet-boot"), a.cfg.Secret, req, nil); err != nil {
			return err
		}
		return ctx.Err()
	}
	if linux, ok := a.sys.(*Linux); ok {
		// Finish pending disk work before the last authorization, not after it.
		linux.guards.settle(settleWait)
		if err := exec.CommandContext(ctx, "sync").Run(); err != nil {
			return err
		}
		return blessMacOSNext(ctx, MacOSBoot{fleet: true}, func() error {
			if err := confirm(); err != nil {
				return err
			}
			return exec.CommandContext(ctx, "systemctl", "reboot").Run()
		})
	}
	mb, ok := a.sys.(macOSBooter)
	if !ok {
		return errors.New("agent cannot boot macOS")
	}
	if err := mb.BootMacOS(ctx, confirm); err != nil {
		return err
	}
	return a.sys.Reboot()
}
