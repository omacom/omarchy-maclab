// go-affected says which Go packages a draft pull request's change can
// break, for the Go jobs of its runs.
//
//	go run ./.github/scripts/go-affected [BASE]
//
// It prints "all", or the import paths of the affected packages on one line,
// space-separated. A package is affected when a file in its folder changed
// (its testdata and embedded files among them), or when it imports one that
// is, in its code or its tests, directly or not. internal/repotest, which
// reads the whole repository, is always among them.
//
// It prints "all" with no BASE, and whenever it cannot tell: go.mod or go.sum
// changed, or a file outside every package's folder did (cli/, docs/ and
// Markdown aside, which no Go job but internal/repotest's reads). A run that
// tests fewer packages than all reports no "CI result": see the result job
// of .github/workflows/tests.yml.
package main

import (
	"bytes"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strings"
)

func main() {
	if len(os.Args) > 2 {
		fmt.Fprintln(os.Stderr, "usage: go run ./.github/scripts/go-affected [BASE]")
		os.Exit(2)
	}
	if len(os.Args) < 2 || os.Args[1] == "" {
		fmt.Println("all")
		return
	}
	affected, err := find(os.Args[1])
	if err != nil {
		fmt.Fprintln(os.Stderr, "go-affected:", err)
		os.Exit(1)
	}
	fmt.Println(affected)
}

type pkg struct {
	path, dir string
	imports   []string
}

func find(base string) (string, error) {
	top, err := output("git", "rev-parse", "--show-toplevel")
	if err != nil {
		return "", err
	}
	if top, err = filepath.EvalSymlinks(strings.TrimSpace(top)); err != nil {
		return "", err
	}
	diff, err := output("git", "diff", "--name-only", "--no-renames", "-z", base+"...HEAD")
	if err != nil {
		return "", err
	}
	module, err := output("go", "list", "-m")
	if err != nil {
		return "", err
	}
	module = strings.TrimSpace(module)
	list, err := output("go", "list", "-e", "-f", "{{.ImportPath}}\t{{.Dir}}\t{{join .Imports \" \"}} {{join .TestImports \" \"}} {{join .XTestImports \" \"}}", "./...")
	if err != nil {
		return "", err
	}
	byDir := map[string]string{}
	var pkgs []pkg
	for _, line := range strings.Split(strings.TrimRight(list, "\n"), "\n") {
		f := strings.SplitN(line, "\t", 3)
		if len(f) != 3 {
			return "", fmt.Errorf("go list said %q", line)
		}
		dir, err := filepath.EvalSymlinks(f[1])
		if err != nil {
			return "", err
		}
		rel, err := filepath.Rel(top, dir)
		if err != nil {
			return "", err
		}
		p := pkg{path: f[0], dir: filepath.ToSlash(rel), imports: strings.Fields(f[2])}
		pkgs = append(pkgs, p)
		byDir[p.dir] = p.path
	}

	changed := map[string]bool{}
	for _, file := range strings.Split(strings.TrimSuffix(diff, "\x00"), "\x00") {
		switch {
		case file == "":
		case file == "go.mod" || file == "go.sum":
			return "all", nil
		case strings.HasPrefix(file, "cli/") || strings.HasPrefix(file, "docs/") || strings.HasSuffix(file, ".md"):
		default:
			owner := ""
			for dir := filepath.ToSlash(filepath.Dir(file)); ; dir = filepath.ToSlash(filepath.Dir(dir)) {
				if p, ok := byDir[dir]; ok {
					owner = p
					break
				}
				if dir == "." || dir == "/" {
					break
				}
			}
			if owner == "" {
				return "all", nil
			}
			changed[owner] = true
		}
	}

	// Whoever imports an affected package is affected, until nothing changes.
	for grew := true; grew; {
		grew = false
		for _, p := range pkgs {
			if changed[p.path] {
				continue
			}
			for _, imp := range p.imports {
				if changed[imp] {
					changed[p.path] = true
					grew = true
					break
				}
			}
		}
	}
	if _, ok := byDir["internal/repotest"]; ok {
		changed[module+"/internal/repotest"] = true
	}
	var out []string
	for p := range changed {
		out = append(out, p)
	}
	sort.Strings(out)
	return strings.Join(out, " "), nil
}

func output(name string, args ...string) (string, error) {
	var stderr bytes.Buffer
	cmd := exec.Command(name, args...)
	cmd.Stderr = &stderr
	out, err := cmd.Output()
	if err != nil {
		return "", fmt.Errorf("%s %s: %v: %s", name, strings.Join(args, " "), err, strings.TrimSpace(stderr.String()))
	}
	return string(out), nil
}
