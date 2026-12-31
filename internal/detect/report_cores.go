package detect

import (
	"math"
	"regexp"
	"strings"
)

// Some drivers print both the physical masks and per-cluster counts.
// Check every observation for agreement before attributing a report. This
// is separate from the fleet's existing Configuration and Lease decisions.
var reportDiagnostics = regexp.MustCompile(strings.Join([]string{
	reCPUs.String(), reGPUCores.String(), reAuroraCores.String(),
	reAuroraG15Cores.String(), reAuroraG16Cores.String(), reAuroraCoreMasks.String(),
	`(?m)\baurora [0-9a-f]+\.gpu:[ \t]+Active cores: [0-9]+[ \t\r]*$`,
}, "|"))

func ReportCoreCounts(log string) (cpu, gpu int, conflict bool) {
	observe := func(count *int, n int) {
		if n == 0 {
			return
		}
		if n > 256 || (*count != 0 && *count != n) {
			conflict = true
			return
		}
		*count = n
	}
	presentCap, onlineCap := cpuLimitsInLog(log)
	sawCPU := false
	for _, line := range reportDiagnostics.FindAllString(log, -1) {
		// Older aurora and asahi log the same active-core diagnostic.
		if strings.Contains(line, "Active cores:") {
			line = strings.Replace(line, "aurora ", "asahi ", 1)
		}
		c, g := CoreCounts(line)
		if c > 0 {
			sawCPU = true
			if c < onlineCap {
				observe(&cpu, c)
			}
		}
		observe(&gpu, g)
	}
	// If a present-CPU cap was set and no uncapped online CPU count proved the
	// machine sits strictly below it, present CPUs and cpufreq related_cpus may
	// have been capped in this boot.
	if presentCap < math.MaxInt && (!sawCPU || cpu == 0 || cpu >= presentCap) {
		cpu = 0
		conflict = true
	}
	return cpu, gpu, conflict
}
