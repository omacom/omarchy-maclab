package agent

import "testing"

func TestMemoryKiB(t *testing.T) {
	for line, want := range map[string]int64{
		"MemTotal:    16384000 kB\nMemFree: 22 kB": 16384000,
		"MemFree: 34 kB": 0, "MemTotal: 24 MB": 0, "MemTotal: -2 kB": 0, "MemTotal: none kB": 0, "": 0,
	} {
		if got := memoryKiB(line); got != want {
			t.Errorf("memoryKiB(%q) = %d, want %d", line, got, want)
		}
	}
}
