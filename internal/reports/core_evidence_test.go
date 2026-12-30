package reports

import (
	"encoding/json"
	"testing"
)

func coreRun(t *testing.T, board string, cpu, gpu int, lines ...string) *Run {
	t.Helper()
	mac := map[string]any{"board": board}
	if cpu != 0 {
		mac["cpu_cores"] = cpu
	}
	if gpu != 0 {
		mac["gpu_cores"] = gpu
	}
	body, err := json.Marshal(map[string]any{"machine": mac, "checks": []any{map[string]any{
		"id": "cpu.frequency-scaling", "kind": "automatic", "status": "pass", "evidence": lines,
	}}})
	if err != nil {
		t.Fatal(err)
	}
	rep := &Report{Body: body}
	return &Run{Report: rep, doc: rep.Document()}
}

func TestScalingCPULists(t *testing.T) {
	const suffix = ", apple-cpufreq, 600-3200 MHz, performance"
	const first = "policy0: CPUs 0-3" + suffix
	for _, tc := range []struct {
		name  string
		lines []string
		want  int
	}{
		{"ranges", []string{first, "policy4: CPUs 4-6" + suffix, "policy7: CPUs 7-9" + suffix}, 10},
		{"nonconsecutive", []string{"policy0: CPUs 0,7,8,9,10" + suffix, "policy1: CPUs 1-6" + suffix}, 11},
		{"incomplete", []string{first}, 0},
		{"hole", []string{first, "policy5: CPUs 5-8" + suffix}, 0},
		{"overlap", []string{first, "policy3: CPUs 3-7" + suffix}, 0},
		{"incorrect policy", []string{first, "policy6: CPUs 4-7" + suffix}, 0},
		{"unreadable", []string{first, "policy4: CPUs ?" + suffix}, 0},
		{"backwards", []string{first, "policy4: CPUs 4-3" + suffix}, 0},
		{"oversized", []string{first, "policy4: CPUs 4-999" + suffix}, 0},
		{"unexpected text", []string{first, "policy4: CPUs 4-7" + suffix, "8 CPUs"}, 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := coreRun(t, "j414s", 0, 0, tc.lines...)
			if n := r.scalingCPUs(); n != tc.want {
				t.Errorf("got %d CPUs, want %d", n, tc.want)
			}
			r.Checks()[0].Status = "fail"
			if r.scalingCPUs() != 0 {
				t.Error("used failed check")
			}
			r.Checks()[0].Status = "pass"
			r.checks = append(r.checks, r.checks[0])
			if r.scalingCPUs() != 0 {
				t.Error("used duplicate check")
			}
		})
	}
}

func TestHistoricalCoreEvidence(t *testing.T) {
	const p0 = "policy0: CPUs 0-1, apple-cpufreq, 600-2064 MHz, performance"
	const p2 = "policy2: CPUs 2-4, apple-cpufreq, 600-3036 MHz, performance"
	const p5 = "policy5: CPUs 5-7, apple-cpufreq, 600-3036 MHz, performance"
	r := coreRun(t, "j314s", 0, 0, p0, p2, p5)
	if e := r.CoreEvidence(); e.CPUCores != 8 || e.GPUCores != 14 || e.CPUSource != "frequency-scaling" || e.GPUSource != "catalogue" || e.CoreConflict {
		t.Fatalf("unique M1 Pro option: %+v", e)
	}
	if cpu, gpu := r.CoreCounts(); cpu != 0 || gpu != 0 {
		t.Fatal("inference changed the original counts")
	}
	for _, tc := range []struct {
		board                      string
		cpu, gpu, wantCPU, wantGPU int
		conflict                   bool
	}{
		{"j314s", 10, 0, 10, 0, false},
		{"j314s", 0, 14, 0, 14, false},
		{"j314s", 0, 16, 10, 16, false},
		{"j414s", 10, 0, 10, 16, false},
		{"j416c", 12, 0, 12, 0, false},
		{"j416c", 12, 37, 12, 37, true},
		{"j514m", 0, 0, 14, 30, false},
		{"j514m", 16, 0, 16, 0, true},
		{"j999", 8, 0, 8, 0, false},
	} {
		e := coreRun(t, tc.board, tc.cpu, tc.gpu).CoreEvidence()
		if e.CPUCores != tc.wantCPU || e.GPUCores != tc.wantGPU || e.CoreConflict != tc.conflict {
			t.Errorf("%+v gave %+v", tc, e)
		}
	}
	if e := coreRun(t, "j314s", 10, 16, p0, p2, p5).CoreEvidence(); !e.CoreConflict || e.CPUCores != 10 || e.CPUSource != "report" || e.GPUSource != "report" {
		t.Errorf("conflicting CPU list displaced observed counts: %+v", e)
	}
}

func TestCollectorConflictStopsCatalogueInference(t *testing.T) {
	rep := &Report{Body: []byte(`{"machine":{"board":"j414s","cpu_cores":10,"core_conflict":true}}`)}
	r := &Run{Report: rep, doc: rep.Document()}
	if e := r.CoreEvidence(); !e.CoreConflict || e.CPUCores != 10 || e.GPUCores != 0 {
		t.Fatalf("inferred a GPU despite disagreement: %+v", e)
	}
}
