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
	for _, tc := range []struct {
		limit        string
		wantCPU      int
		wantConflict bool
	}{
		{"maxcpus=10", 0, false},
		{`maxcpus="10"`, 0, false},
		{"maxcpus=64", 10, false},
		{"maxcpus=0", 0, true},
		{"nr_cpus=10", 0, true},
		{"nr-cpus=10", 0, true},
		{"nr_cpus=64", 10, false},
		{"possible_cpus=10", 0, true},
		{"possible-cpus=10", 0, true},
		{"nosmp", 0, true},
		{`label="x -- y" nr_cpus=10`, 0, true},
		{`"nr_cpus=10"`, 0, true},
		{"nr_cpus=10 nr_cpus=64", 0, true},
	} {
		capped := "[    0.000000] Kernel command line: root=UUID=abc " + tc.limit + " quiet\n" + log
		cpu, gpu, conflict := ReportCoreCounts(capped)
		if cpu != tc.wantCPU || gpu != 16 || conflict != tc.wantConflict {
			t.Errorf("with %s: got (%d, %d, %t), want (%d, 16, %t)", tc.limit, cpu, gpu, conflict, tc.wantCPU, tc.wantConflict)
		}
	}
	wrappedInit := "[    0.000000] Kernel command line: root=UUID=abc -- \n[    0.000000] Kernel command line: nr_cpus=8\n" + log
	if cpu, gpu, conflict := ReportCoreCounts(wrappedInit); cpu != 10 || gpu != 16 || conflict {
		t.Errorf("wrapped init arg after -- wrongly treated as limit: (%d, %d, %t)", cpu, gpu, conflict)
	}
}
