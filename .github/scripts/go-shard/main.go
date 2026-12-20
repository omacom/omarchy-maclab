// go-shard runs one shard of a lane's Go tests.
//
//	go run ./.github/scripts/go-shard [-n] I/N [go test flags] -- PACKAGE...
//
// The packages .github/go-test-times marks split are shared out among the N
// shards test by test, each shard running its tests with -run '^(...)$'; the
// other packages go whole to one shard each. Both are balanced by the times
// that file gives, so that the shards end together. A test or package it
// does not list weighs what defaultWeight says.
//
// The tests of a split package are what go test -list says, with the go test
// flags given, on this runner: every Test, Fuzz and Example function the go
// command would run lands in exactly one shard, whatever its build tags.
// internal/repotest checks that.
//
// A draft pull request's run tests only what its change affects (see
// .github/scripts/go-affected): with GO_AFFECTED naming packages, an empty
// list is nothing to run; otherwise it is an error.
//
// The shard's go test commands run side by side; each one's output is
// printed when it ends. Exit status 1 when any failed. -n prints the
// commands, one per line, and runs nothing.
package main

import (
	"bufio"
	"bytes"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"sort"
	"strconv"
	"strings"
	"sync"
)

const (
	timesFile = ".github/go-test-times"
	// Most tests take a fraction of a second; the file lists those that take
	// one or more.
	defaultWeight = 0.2
)

func main() {
	args := os.Args[1:]
	dry := len(args) > 0 && args[0] == "-n"
	if dry {
		args = args[1:]
	}
	if len(args) == 0 {
		usage()
	}
	shard, shards, ok := parseShard(args[0])
	if !ok {
		usage()
	}
	flags, pkgs, ok := cut(args[1:])
	if !ok {
		usage()
	}
	if len(pkgs) == 0 {
		// A draft's run names the packages its change affects, perhaps none
		// of this lane's. With every package to test, none is a mistake.
		if a := os.Getenv("GO_AFFECTED"); a != "" && a != "all" {
			fmt.Fprintf(os.Stderr, "go-shard %d/%d: the change affects no package of this lane\n", shard, shards)
			return
		}
		fail(fmt.Errorf("no packages to test"))
	}
	root, module := moduleRoot()
	pkgs = importPaths(pkgs)
	times, err := readTimes(filepath.Join(root, timesFile))
	if err != nil {
		fail(err)
	}
	cmds, said, err := plan(root, module, times, flags, pkgs, shard, shards)
	if err != nil {
		fail(err)
	}
	if len(said) == 0 {
		said = []string{"nothing to run"}
	}
	for _, line := range said {
		fmt.Fprintf(os.Stderr, "go-shard %d/%d: %s\n", shard, shards, line)
	}
	if dry {
		for _, c := range cmds {
			fmt.Println(strings.Join(append([]string{"go"}, c...), " "))
		}
		return
	}
	os.Exit(run(cmds))
}

func usage() {
	fmt.Fprintln(os.Stderr, "usage: go run ./.github/scripts/go-shard [-n] I/N [go test flags] -- PACKAGE...")
	os.Exit(2)
}

func fail(err error) {
	fmt.Fprintln(os.Stderr, "go-shard:", err)
	os.Exit(2)
}

func parseShard(s string) (shard, shards int, ok bool) {
	a, b, found := strings.Cut(s, "/")
	i, err1 := strconv.Atoi(a)
	n, err2 := strconv.Atoi(b)
	if !found || err1 != nil || err2 != nil || n < 1 || i < 1 || i > n {
		return 0, 0, false
	}
	return i, n, true
}

func cut(args []string) (flags, pkgs []string, ok bool) {
	for i, a := range args {
		if a == "--" {
			return args[:i], args[i+1:], true
		}
	}
	return nil, nil, false
}

func moduleRoot() (root, module string) {
	out, err := exec.Command("go", "list", "-m", "-f", "{{.Path}}\t{{.Dir}}").Output()
	if err != nil {
		fail(fmt.Errorf("go list -m: %v", err))
	}
	module, root, _ = strings.Cut(strings.TrimRight(string(out), "\n"), "\t")
	return root, module
}

// importPaths is the packages as the go command names them, so that
// ./internal/server is split as its import path is.
func importPaths(pkgs []string) []string {
	out, err := exec.Command("go", append([]string{"list", "--"}, pkgs...)...).Output()
	if err != nil {
		fail(fmt.Errorf("go list: %v", err))
	}
	return strings.Fields(string(out))
}

// times is what .github/go-test-times says: the packages split by test, and
// the weight of each package or test, in seconds.
type times struct {
	split  map[string]bool
	weight map[string]float64 // "pkg" or "pkg Test"
}

func readTimes(path string) (times, error) {
	t := times{split: map[string]bool{}, weight: map[string]float64{}}
	f, err := os.Open(path)
	if err != nil {
		return t, err
	}
	defer f.Close()
	s := bufio.NewScanner(f)
	for n := 1; s.Scan(); n++ {
		line := strings.TrimSpace(s.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		fields := strings.Fields(line)
		if fields[0] == "split" && len(fields) == 2 {
			t.split[fields[1]] = true
			continue
		}
		w, err := strconv.ParseFloat(fields[0], 64)
		if err != nil || len(fields) < 2 || len(fields) > 3 {
			return t, fmt.Errorf("%s:%d: want \"split PACKAGE\" or \"SECONDS PACKAGE [TEST]\"", path, n)
		}
		t.weight[strings.Join(fields[1:], " ")] = w
	}
	return t, s.Err()
}

func (t times) of(key string) float64 {
	if w, ok := t.weight[key]; ok {
		return w
	}
	return defaultWeight
}

// plan returns the go test commands of one shard, each as its arguments,
// and a line on each that says what it runs.
func plan(root, module string, t times, flags, pkgs []string, shard, shards int) (cmds [][]string, said []string, err error) {
	var whole, split []string
	for _, pkg := range pkgs {
		rel := strings.TrimPrefix(strings.TrimPrefix(pkg, module), "/")
		if !t.split[rel] || shards == 1 {
			whole = append(whole, pkg)
		} else {
			split = append(split, pkg)
		}
	}
	tests, err := list(root, flags, split)
	if err != nil {
		return nil, nil, err
	}
	for _, pkg := range split {
		rel := strings.TrimPrefix(strings.TrimPrefix(pkg, module), "/")
		names := tests[pkg]
		if len(names) == 0 {
			return nil, nil, fmt.Errorf("go test -list found no tests in %s", pkg)
		}
		var mine []string
		var weight float64
		for _, i := range share(names, func(n string) float64 { return t.of(rel + " " + n) }, shards)[shard-1] {
			mine = append(mine, names[i])
			weight += t.of(rel + " " + names[i])
		}
		if len(mine) > 0 {
			said = append(said, fmt.Sprintf("%d of the %d tests of %s, %.0fs as measured", len(mine), len(names), rel, weight))
			sort.Strings(mine)
			cmds = append(cmds, append(append(append([]string{"test"}, flags...), "-run", "^("+strings.Join(mine, "|")+")$"), pkg))
		}
	}
	var mine []string
	var weight float64
	pkgWeight := func(p string) float64 { return t.of(strings.TrimPrefix(strings.TrimPrefix(p, module), "/")) }
	for _, i := range share(whole, pkgWeight, shards)[shard-1] {
		mine = append(mine, whole[i])
		weight += pkgWeight(whole[i])
	}
	if len(mine) > 0 {
		sort.Strings(mine)
		said = append(said, fmt.Sprintf("%d of the %d whole packages, %.0fs as measured", len(mine), len(whole), weight))
		cmds = append(cmds, append(append([]string{"test"}, flags...), mine...))
	}
	return cmds, said, nil
}

// share hands the items to n shards, heaviest first, each to the shard with
// the least so far (the first of those on a tie), and returns each shard's
// items by index.
func share(items []string, weight func(string) float64, n int) [][]int {
	order := make([]int, len(items))
	for i := range order {
		order[i] = i
	}
	sort.SliceStable(order, func(a, b int) bool {
		wa, wb := weight(items[order[a]]), weight(items[order[b]])
		if wa != wb {
			return wa > wb
		}
		return items[order[a]] < items[order[b]]
	})
	load := make([]float64, n)
	out := make([][]int, n)
	for _, i := range order {
		least := 0
		for s := 1; s < n; s++ {
			if load[s] < load[least] {
				least = s
			}
		}
		load[least] += weight(items[i])
		out[least] = append(out[least], i)
	}
	return out
}

// list returns the Test, Fuzz and Example functions go test -list finds in
// each package, built with the flags given. -run, the shards' own, is left
// out of them.
func list(root string, flags, pkgs []string) (map[string][]string, error) {
	tests := map[string][]string{}
	if len(pkgs) == 0 {
		return tests, nil
	}
	var args []string
	for i := 0; i < len(flags); i++ {
		switch f := flags[i]; {
		case f == "-run" || f == "-list":
			i++
		case strings.HasPrefix(f, "-run=") || strings.HasPrefix(f, "-list="):
		default:
			args = append(args, f)
		}
	}
	cmd := exec.Command("go", append(append(append([]string{"test"}, args...), "-list", "^(Test|Fuzz|Example)"), pkgs...)...)
	cmd.Dir = root
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	out, err := cmd.Output()
	if err != nil {
		return nil, fmt.Errorf("go test -list: %v\n%s%s", err, out, stderr.Bytes())
	}
	// Each package's names come before the line that ends it: ok, the
	// package's path, its time.
	var names []string
	for _, line := range strings.Split(string(out), "\n") {
		f := strings.Fields(line)
		switch {
		case len(f) == 0:
		case f[0] == "ok" && len(f) >= 2:
			tests[f[1]] = names
			names = nil
		case len(f) == 1 && (strings.HasPrefix(line, "Test") || strings.HasPrefix(line, "Fuzz") || strings.HasPrefix(line, "Example")):
			// A package's own tests and its _test package's may share a
			// name; -run runs both, so the name goes to one shard once.
			if !slices.Contains(names, line) {
				names = append(names, line)
			}
		default:
			return nil, fmt.Errorf("go test -list said %q", line)
		}
	}
	return tests, nil
}

func run(cmds [][]string) int {
	var (
		wg     sync.WaitGroup
		mu     sync.Mutex
		status int
	)
	for _, args := range cmds {
		wg.Add(1)
		go func() {
			defer wg.Done()
			var out bytes.Buffer
			cmd := exec.Command("go", args...)
			cmd.Stdout, cmd.Stderr = &out, &out
			err := cmd.Run()
			mu.Lock()
			defer mu.Unlock()
			os.Stdout.Write(out.Bytes())
			if err != nil {
				status = 1
			}
		}()
	}
	wg.Wait()
	return status
}
