package repotest

import (
	"strings"
	"testing"
)

// The packages Macs and old links depend on stay independent of labd
// and the retired page layer (ADR 0007), including in their tests.
func TestWhatOutlivesThePageLayerTakesNothingFromIt(t *testing.T) {
	packages := goPackages(t)
	layer := map[string]bool{"internal/web": true, "internal/server": true}
	var reaches func(dir string, seen map[string]bool) string
	reaches = func(dir string, seen map[string]bool) string {
		p := packages[dir]
		if p == nil || seen[dir] {
			return ""
		}
		seen[dir] = true
		for _, imports := range []map[string]bool{p.imports, p.testImports} {
			for name := range imports {
				rest, ok := strings.CutPrefix(name, module+"/")
				if !ok {
					continue
				}
				if layer[rest] {
					return rest
				}
				if through := reaches(rest, seen); through != "" {
					return through
				}
			}
		}
		return ""
	}
	for _, dir := range []string{"internal/roles", "internal/terms", "internal/linkpages"} {
		if packages[dir] == nil {
			t.Errorf("%s is missing", dir)
		} else if through := reaches(dir, map[string]bool{}); through != "" {
			t.Errorf("%s takes from %s, a dependency reserved for labd or the retired page layer", dir, through)
		}
	}
}
