package server

import (
	"strings"
	"testing"
	"time"

	"github.com/omacom/omarchy-maclab/internal/api"
)

// What a script changed of the Mac's boot, and what lab-agent put back
// before the restore reboot, is in the job's record (issue 89).
func TestAJobSaysWhatItsScriptChangedOfTheBoot(t *testing.T) {
	l := newLab(t, false)
	l.baseline()
	j := l.run(api.JobSpec{Kernel: l.artifact("krel=7.3-rc1 behavior=ok"),
		Tests: []api.TestSpec{{Name: "boot-change", Script: l.artifact("#!/bin/bash\npacman -Syu --noconfirm\n")}}})
	l.expect(j, api.OutcomePass)
	if !hasEvent(j, "test boot-change: the script changed the Mac's boot (omarchy-mac-boot 20261121-1 to 20261129-3") {
		t.Fatalf("the job does not say what its script changed of the boot: %v", j.Events)
	}
	var said string
	for _, tr := range j.Result.Tests {
		if tr.Name == "boot-change" {
			said = tr.Boot
		}
	}
	if said == "" {
		t.Fatalf("the test's result does not carry it: %+v", j.Result.Tests)
	}
}

// A job canceled during an uploaded script has lab-agent stop it and put
// back what it changed of the boot before the restore reboot, and its
// record still says what that was.
func TestACanceledScriptSaysWhatItsPutBackDid(t *testing.T) {
	l := newLab(t, false)
	l.baseline()
	l.sim.TestFiles = func(test, kernel string) map[string][]byte {
		if strings.HasPrefix(test, "slow-") {
			time.Sleep(3 * time.Second)
		}
		return nil
	}
	j, _, err := l.s.Submit(api.JobSpec{Device: l.name, Kernel: l.artifact("krel=7.2-ok behavior=ok"),
		Tests: []api.TestSpec{{Name: "slow-boot-change", Script: l.artifact("#!/bin/bash\npacman -Syu --noconfirm\n")}}})
	if err != nil {
		t.Fatal(err)
	}
	l.cancelWhen(j.ID, "test slow-boot-change: running")
	j = l.wait(j.ID, 60*time.Second)
	if !hasEvent(j, "test slow-boot-change: lab-agent stops the script and puts back what it changed of the boot") ||
		!hasEvent(j, "test slow-boot-change: the script changed the Mac's boot (omarchy-mac-boot 20261121-1 to 20261129-3") ||
		!hasEvent(j, "back on") {
		t.Fatalf("events: %v", j.Events)
	}
	if hasEvent(j, "lab-agent reboots once it has put back") {
		t.Fatalf("labd waited for a put-back it had already heard: %v", j.Events)
	}
	var said string
	for _, tr := range j.Result.Tests {
		if tr.Name == "slow-boot-change" {
			said = tr.Boot
		}
	}
	if said == "" {
		t.Fatalf("the canceled test's result does not carry the put-back: %+v", j.Result.Tests)
	}
}
