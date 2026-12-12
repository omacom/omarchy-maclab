package server

import (
	"testing"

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
