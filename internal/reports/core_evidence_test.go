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

func TestOnlineLogCPUBelowPresentDoesNotConflict(t *testing.T) {
	const p0 = "policy0: CPUs 0-3, apple-cpufreq, 600-2064 MHz, performance"
	const p4 = "policy4: CPUs 4-7, apple-cpufreq, 600-3504 MHz, performance"
	const p8 = "policy8: CPUs 8-11, apple-cpufreq, 600-3504 MHz, performance"

	// Report has 12 present CPUs (e.g. booted with maxcpus=10); boot log saw 10 online.
	r := coreRun(t, "j416c", 12, 30)
	r.LabJob = "job-maxcpus"
	r.cores = JobCores{LogCPU: 10, LogGPU: 30, FleetCPU: 12, FleetGPU: 30}
	if e := r.CoreEvidence(); e.CoreConflict || e.CPUCores != 12 || e.CPUSource != "report" || e.GPUCores != 30 {
		t.Fatalf("capped online CPU log conflicted with present report count: %+v", e)
	}

	// Older report without machine.cpu_cores, recovered via frequency-scaling (12 present) while boot log saw 10 online.
	r2 := coreRun(t, "j416c", 0, 0, p0, p4, p8)
	r2.LabJob = "job-maxcpus-old"
	r2.cores = JobCores{LogCPU: 10, LogGPU: 30, FleetCPU: 12, FleetGPU: 30}
	if e := r2.CoreEvidence(); e.CoreConflict || e.CPUCores != 12 || e.CPUSource != "frequency-scaling" || e.GPUCores != 30 {
		t.Fatalf("capped online CPU log conflicted with scaling count: %+v", e)
	}

	// Boot log reporting MORE online CPUs than present IS a real conflict.
	r3 := coreRun(t, "j414s", 10, 16)
	r3.LabJob = "job-impossible"
	r3.cores = JobCores{LogCPU: 12, LogGPU: 16}
	if e := r3.CoreEvidence(); !e.CoreConflict {
		t.Fatalf("online CPUs exceeding present count must conflict: %+v", e)
	}

	// Without a higher same-boot present reading, log vs fleet CPU disagreement still conflicts
	// even when GPU counts agree (j314s has both 8/14 and 10/14 SKUs).
	r4 := coreRun(t, "j314s", 0, 0)
	r4.LabJob = "job-mismatch"
	r4.cores = JobCores{LogCPU: 8, LogGPU: 14, FleetCPU: 10, FleetGPU: 14}
	if e := r4.CoreEvidence(); !e.CoreConflict {
		t.Fatalf("unexplained log vs fleet CPU disagreement must still conflict: %+v", e)
	}

	// Present-limited boot (core_conflict from collector or boot log) stops frequency-scaling
	// from inferring a capped SKU (e.g. 10/14 j314s booted with nr_cpus=8).
	r5 := coreRun(t, "j314s", 0, 14,
		"policy0: CPUs 0-1, apple-cpufreq, 600-2064 MHz, performance",
		"policy2: CPUs 2-4, apple-cpufreq, 600-3036 MHz, performance",
		"policy5: CPUs 5-7, apple-cpufreq, 600-3036 MHz, performance",
	)
	r5.LabJob = "job-nrcpus"
	r5.cores = JobCores{LogGPU: 14, Conflict: true}
	if e := r5.CoreEvidence(); !e.CoreConflict {
		t.Fatalf("present-limited boot must not resolve via frequency-scaling: %+v", e)
	}

	// Stored fleet CPU count retained from an earlier maxcpus= boot (10 on a
	// 12-core-only j416c) must not conflict with a valid 12-core present count.
	r6 := coreRun(t, "j416c", 12, 30)
	r6.LabJob = "job-capped-fleet"
	r6.cores = JobCores{LogCPU: 10, LogGPU: 30, FleetCPU: 10, FleetGPU: 30}
	if e := r6.CoreEvidence(); e.CoreConflict || e.CPUCores != 12 || e.CPUSource != "report" || e.GPUCores != 30 {
		t.Fatalf("capped fleet CPU conflicted with present report count: %+v", e)
	}

	r7 := coreRun(t, "j416c", 0, 0, p0, p4, p8)
	r7.LabJob = "job-capped-fleet-scaling"
	r7.cores = JobCores{FleetCPU: 10, FleetGPU: 30}
	if e := r7.CoreEvidence(); e.CoreConflict || e.CPUCores != 12 || e.CPUSource != "frequency-scaling" || e.GPUCores != 30 || e.GPUSource != "fleet" {
		t.Fatalf("capped fleet CPU conflicted with frequency-scaling present count: %+v", e)
	}

	// Fleet GPU unknown (0): j416c still skips impossible CPU 10, while j414s
	// keeps CPU 10 (sold as 10/16) and flags conflict against 12/19.
	r7nogpu := coreRun(t, "j416c", 12, 30)
	r7nogpu.LabJob = "job-capped-fleet-no-gpu"
	r7nogpu.cores = JobCores{FleetCPU: 10}
	if e := r7nogpu.CoreEvidence(); e.CoreConflict || e.CPUCores != 12 || e.GPUCores != 30 {
		t.Fatalf("j416c capped FleetCPU=10 with unknown FleetGPU conflicted with 12/30 report: %+v", e)
	}

	r9nogpu := coreRun(t, "j414s", 12, 19)
	r9nogpu.LabJob = "job-j414s-fleet-cpu-only-conflict"
	r9nogpu.cores = JobCores{FleetCPU: 10}
	if e := r9nogpu.CoreEvidence(); !e.CoreConflict {
		t.Fatalf("j414s FleetCPU=10 with unknown FleetGPU must conflict against 12/19 report: %+v", e)
	}

	// Fleet GPU disagreement still conflicts even when capped FleetCPU is skipped.
	r7gpu := coreRun(t, "j416c", 12, 30)
	r7gpu.LabJob = "job-capped-fleet-gpu-mismatch"
	r7gpu.cores = JobCores{FleetCPU: 10, FleetGPU: 38}
	if e := r7gpu.CoreEvidence(); !e.CoreConflict {
		t.Fatalf("fleet GPU mismatch must still conflict when capped FleetCPU is skipped: %+v", e)
	}

	// On a mixed board, an impossible (FleetCPU, FleetGPU) pair below present
	// (e.g. 10/19 on j414s where only 10/16 and 12/19 exist, or 8/16 on j314s)
	// is clearly capped and does not conflict with the full present count.
	r8 := coreRun(t, "j414s", 12, 0)
	r8.LabJob = "job-j414s-capped-fleet"
	r8.cores = JobCores{FleetCPU: 10, FleetGPU: 19}
	if e := r8.CoreEvidence(); e.CoreConflict || e.CPUCores != 12 || e.GPUCores != 19 || e.GPUSource != "fleet" {
		t.Fatalf("impossible 10/19 fleet pair conflicted with valid 12-core j414s report: %+v", e)
	}

	r8pro := coreRun(t, "j314s", 10, 16)
	r8pro.LabJob = "job-j314s-capped-10-16"
	r8pro.cores = JobCores{LogCPU: 8, LogGPU: 16, FleetCPU: 8, FleetGPU: 16}
	if e := r8pro.CoreEvidence(); e.CoreConflict || e.CPUCores != 10 || e.GPUCores != 16 {
		t.Fatalf("impossible 8/16 fleet pair conflicted with valid 10/16 j314s report: %+v", e)
	}

	// Genuine sold SKU disagreement with matching GPU (j314s 8/14 fleet vs 10/14
	// report) MUST still conflict.
	r9 := coreRun(t, "j314s", 10, 14)
	r9.LabJob = "job-j314s-sku-disagreement"
	r9.cores = JobCores{LogGPU: 14, FleetCPU: 8, FleetGPU: 14}
	if e := r9.CoreEvidence(); !e.CoreConflict {
		t.Fatalf("genuine sold SKU disagreement (8/14 fleet vs 10/14 report) must conflict: %+v", e)
	}

	// Genuine SKU mismatch on j414s (10/16 fleet vs 12-core report) MUST conflict.
	r9mix := coreRun(t, "j414s", 12, 0)
	r9mix.LabJob = "job-j414s-sku-mismatch"
	r9mix.cores = JobCores{FleetCPU: 10, FleetGPU: 16}
	if e := r9mix.CoreEvidence(); !e.CoreConflict {
		t.Fatalf("10/16 fleet vs 12-core j414s report must conflict: %+v", e)
	}

	// An intermediate capped count (9 on j314s) skips against 10 present, but
	// STILL conflicts as a lower bound against an 8-core report (cannot be 8/14).
	r10ok := coreRun(t, "j314s", 10, 14)
	r10ok.LabJob = "job-j314s-capped-9-vs-10"
	r10ok.cores = JobCores{FleetCPU: 9, FleetGPU: 14}
	if e := r10ok.CoreEvidence(); e.CoreConflict || e.CPUCores != 10 || e.GPUCores != 14 {
		t.Fatalf("capped 9-core fleet conflicted with valid 10/14 j314s report: %+v", e)
	}

	r10conflict := coreRun(t, "j314s", 8, 14)
	r10conflict.LabJob = "job-j314s-capped-9-vs-8"
	r10conflict.cores = JobCores{FleetCPU: 9, FleetGPU: 14}
	if e := r10conflict.CoreEvidence(); !e.CoreConflict {
		t.Fatalf("9-core fleet lower bound vs 8/14 j314s report must conflict: %+v", e)
	}

	// Fleet CPU exceeding same-boot present count (10 vs 8) MUST conflict.
	r11 := coreRun(t, "j314s", 8, 14)
	r11.LabJob = "job-fleet-exceeds-present"
	r11.cores = JobCores{LogGPU: 14, FleetCPU: 10, FleetGPU: 14}
	if e := r11.CoreEvidence(); !e.CoreConflict {
		t.Fatalf("fleet CPU exceeding present count must conflict: %+v", e)
	}

	// Unknown board (no catalogue choices) stays conservative and conflicts.
	r12 := coreRun(t, "j999", 12, 30)
	r12.LabJob = "job-unknown-board"
	r12.cores = JobCores{FleetCPU: 10, FleetGPU: 30}
	if e := r12.CoreEvidence(); !e.CoreConflict {
		t.Fatalf("unknown board lower fleet CPU must still conflict: %+v", e)
	}

	// Without a same-boot present reading, a lower FleetCPU still conflicts with LogCPU.
	r13 := coreRun(t, "j314s", 0, 0)
	r13.LabJob = "job-log-fleet-reverse"
	r13.cores = JobCores{LogCPU: 8, LogGPU: 14, FleetCPU: 6, FleetGPU: 14}
	if e := r13.CoreEvidence(); !e.CoreConflict {
		t.Fatalf("disagreeing log vs lower fleet CPU without present count must conflict: %+v", e)
	}
}
