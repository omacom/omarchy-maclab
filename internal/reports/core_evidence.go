package reports

import (
	"regexp"
	"strconv"
	"strings"

	"github.com/omacom/omarchy-maclab/internal/api"
	"github.com/omacom/omarchy-maclab/internal/detect"
)

// cpu.frequency-scaling records each policy's related_cpus, including
// offline CPUs. The collector formats a consecutive list as a range and
// a nonconsecutive list as individual IDs (e.g. 0,5,6,7 on an M3).
var policyCPUs = regexp.MustCompile(`^policy([0-9]{1,3}): CPUs ([0-9]{1,3}(?:-[0-9]{1,3}|(?:,[0-9]{1,3})*)), apple-cpufreq, [0-9]+-[0-9]+ MHz, [a-zA-Z0-9_?-]+$`)

func (r *Run) scalingCPUs() int {
	var scaling *Check
	for _, c := range r.Checks() {
		if c.ID == "cpu.frequency-scaling" {
			if scaling != nil || c.Kind() != "automatic" || c.Status != "pass" || c.AnsweredByDefault {
				return 0
			}
			scaling = c
		}
	}
	if scaling == nil {
		return 0
	}
	lines := scaling.Evidence()
	if len(lines) < 2 || len(lines) > 256 {
		return 0
	}
	var seen [256]bool
	count, highest := 0, -1
	for _, line := range lines {
		m := policyCPUs.FindStringSubmatch(line)
		if m == nil {
			return 0
		}
		policy, _ := strconv.Atoi(m[1])
		last := -1
		for part := range strings.SplitSeq(m[2], ",") {
			first, end, ranged := strings.Cut(part, "-")
			lo, _ := strconv.Atoi(first)
			hi := lo
			if ranged {
				hi, _ = strconv.Atoi(end)
			}
			if lo <= last || hi < lo || hi >= len(seen) || (last == -1 && lo != policy) {
				return 0
			}
			for n := lo; n <= hi; n++ {
				if seen[n] {
					return 0
				}
				seen[n] = true
				count++
			}
			last = hi
			highest = max(highest, hi)
		}
	}
	if count != highest+1 {
		return 0
	}
	return count
}

// CoreEvidence leaves the uploaded document and the original verdict alone.
// No other report, user handle, current Mac name or benchmark is evidence
// for this report. Only an unambiguous catalogue match can fill a missing
// axis. For example, ten CPUs on J314S allow both 14 and 16 GPU cores.
func (r *Run) CoreEvidence() api.CoreEvidence {
	var e api.CoreEvidence
	if r.Hidden {
		return e
	}
	e.CoreConflict = member(r.doc, "machine", "core_conflict") == true
	add := func(value int, source string, count *int, origin *string) {
		if value == 0 {
			return
		}
		if *count == 0 {
			*count, *origin = value, source
		} else if *count != value {
			e.CoreConflict = true
		}
	}
	cpu, gpu := r.CoreCounts()
	scaling := r.scalingCPUs()
	present := max(cpu, scaling)
	add(cpu, "report", &e.CPUCores, &e.CPUSource)
	add(gpu, "report", &e.GPUCores, &e.GPUSource)
	if r.ByLab() {
		e.CoreConflict = e.CoreConflict || r.cores.Conflict
		// smp: Brought up counts online CPUs at boot, which can be lower than
		// present CPUs (e.g. maxcpus=) without contradicting the chip's cores.
		if present == 0 || r.cores.LogCPU >= present {
			add(r.cores.LogCPU, "kernel-log", &e.CPUCores, &e.CPUSource)
		}
		add(r.cores.LogGPU, "kernel-log", &e.GPUCores, &e.GPUSource)
	}
	add(scaling, "frequency-scaling", &e.CPUCores, &e.CPUSource)
	choices := detect.Configurations(r.Board())
	if r.ByLab() {
		// FleetCPU also comes from smp: Brought up (configuration.go). Skip a
		// lower FleetCPU only when it cannot represent any sold configuration
		// of the board (e.g. 10 retained from a maxcpus=10 boot on a j416c),
		// preserving genuine SKU disagreements (such as 8/14 vs 10/14 on j314s)
		// and higher lower bounds (such as 9 vs 8 on j314s).
		if !cappedFleetCPU(r.cores.FleetCPU, r.cores.FleetGPU, present, choices) {
			add(r.cores.FleetCPU, "fleet", &e.CPUCores, &e.CPUSource)
		}
		add(r.cores.FleetGPU, "fleet", &e.GPUCores, &e.GPUSource)
	}
	if e.CoreConflict || len(choices) == 0 {
		return e
	}
	var match detect.ChipConfiguration
	for _, c := range choices {
		if (e.CPUCores == 0 || e.CPUCores == c.CPU) && (e.GPUCores == 0 || e.GPUCores == c.GPU) {
			if match.CPU != 0 {
				return e // At least two possibilities.
			}
			match = c
		}
	}
	if match.CPU == 0 {
		e.CoreConflict = true
		return e
	}
	add(match.CPU, "catalogue", &e.CPUCores, &e.CPUSource)
	add(match.GPU, "catalogue", &e.GPUCores, &e.GPUSource)
	return e
}

// cappedFleetCPU reports whether fleetCPU is strictly below this boot's
// present CPU count and cannot belong to any sold configuration of the board
// (for example, 10 retained from a maxcpus=10 boot on a 12-core-only j416c, or
// 10/19 on a j414s where only 10/16 and 12/19 were sold). Genuine sold SKU
// disagreements (such as 8/14 vs 10/14 on j314s) and higher lower bounds
// (such as 9 vs 8 on j314s) still conflict.
func cappedFleetCPU(fleetCPU, fleetGPU, present int, choices []detect.ChipConfiguration) bool {
	if fleetCPU <= 0 || present <= 0 || fleetCPU >= present || len(choices) == 0 {
		return false
	}
	for _, c := range choices {
		if c.CPU == fleetCPU && (fleetGPU == 0 || c.GPU == fleetGPU) {
			return false
		}
	}
	return true
}
