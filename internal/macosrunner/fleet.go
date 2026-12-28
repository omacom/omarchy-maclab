package macosrunner

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"time"

	"github.com/omacom/omarchy-maclab/internal/api"
)

// ConfigureFleet is local consent, independent of enrollment, attendance,
// FileVault and benchmarks. Changing the setting never performs a restart.
func ConfigureFleet(ctx context.Context, path string, args []string) error {
	cfg, err := LoadConfig(path)
	if err != nil {
		return err
	}
	switch {
	case len(args) == 1 && (args[0] == "presence" || args[0] == "off"):
	case len(args) == 2 && args[0] == "switch" && args[1] == "--omarchy-default":
	default:
		return fmt.Errorf("use fleet presence, fleet off, or fleet switch --omarchy-default on a dedicated Mac with Omarchy as its startup disk")
	}
	cfg.Fleet = args[0]
	cfg.FleetRevision++
	if err := saveConfig(path, cfg); err != nil {
		return err
	}
	r := Runner{Config: cfg}
	if err := r.beat(ctx, path, false); err != nil {
		var status *statusError
		if cfg.Fleet == "off" && errors.As(err, &status) && status.Code == 401 && status.revoked {
			// Revoking the enrollment already removed this runner's consent.
			return nil
		}
		return fmt.Errorf("setting saved locally, could not update Fleet: %w", err)
	}
	return nil
}

// Heartbeat is a separate periodic launchd invocation. No benchmark poll,
// login, user data, or network request on Macs which have not opted in.
func Heartbeat(ctx context.Context, path string) error {
	cfg, err := LoadConfig(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	if cfg.Fleet == "" || cfg.Fleet == "off" {
		return nil
	}
	return (&Runner{Config: cfg}).beat(ctx, path, true)
}

func (r *Runner) beat(ctx context.Context, path string, allowRestart bool) error {
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	pulse := api.FleetHeartbeat{Mode: r.Config.Fleet, Revision: r.Config.FleetRevision}
	if pulse.Mode == "switch" && allowRestart {
		pulse.Boot = r.bootFacts(ctx).Session
	}
	var reply api.FleetRestart
	if err := call(ctx, r.client(), "POST", r.url("/api/macos/runner/heartbeat"), r.Config.Secret, pulse, &reply); err != nil {
		return err
	}
	if reply.Boot == "" {
		return nil
	}
	// Re-read local consent after the network round trip. A slow or replayed
	// response from an earlier boot must not restart a new desktop.
	current, err := LoadConfig(path)
	if err != nil {
		return err
	}
	if ctx.Err() != nil || !allowRestart || current.Fleet != "switch" || current != r.Config || reply.Boot != pulse.Boot {
		return errors.New("refusing a restart outside this Fleet session")
	}
	if r.Reboot != nil {
		return r.Reboot()
	}
	return exec.Command("/sbin/shutdown", "-r", "now").Run()
}
