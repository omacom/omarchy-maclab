package detect

import "testing"

func TestReportCoreCountsRequireAgreement(t *testing.T) {
	const log = "kernel: smp: Brought up 1 node, 10 CPUs\naurora 406400000.gpu: Core masks: [\n  0xff,\n  0xff,\n]\naurora 406400000.gpu:   Active cores: 16\n"
	if cpu, gpu, conflict := ReportCoreCounts(log); cpu != 10 || gpu != 16 || conflict {
		t.Fatalf("repeated agreeing observations: %d %d %t", cpu, gpu, conflict)
	}
	for _, extra := range []string{
		"smp: Brought up 1 node, 8 CPUs",
		"asahi 406400000.gpu: Active cores: 14",
		"aurora 406400000.gpu: Core masks: [0x3fff]",
		"aurora 406400000.gpu:   Active cores: 14",
	} {
		if _, _, conflict := ReportCoreCounts(log + extra + "\n"); !conflict {
			t.Errorf("missed disagreement with %q", extra)
		}
	}
}
