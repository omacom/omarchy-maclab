package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"mvdan.cc/sh/v3/expand"
	"mvdan.cc/sh/v3/interp"
	"mvdan.cc/sh/v3/syntax"

	"github.com/omacom/omarchy-maclab/internal/client"
)

const (
	recipeReadTimeout = 10 * time.Second
	// recipeReadLimit is for each file read. Parsing can't be interrupted, so
	// this is what bounds it; our largest PKGBUILD is under a quarter of it.
	recipeReadLimit = 1 << 20
)

// uploadRecipe tars a PKGBUILD directory, with only the files makepkg needs
// from it (PKGBUILD, local sources, install and changelog files), and uploads it.
func uploadRecipe(ctx context.Context, c *client.Client, dir string) (string, []string, error) {
	names, err := recipeFiles(ctx, dir)
	if err != nil {
		return "", nil, err
	}
	tmp, err := os.CreateTemp("", "lab-recipe-*.tar")
	if err != nil {
		return "", nil, err
	}
	tmp.Close()
	defer os.Remove(tmp.Name())
	tarArgs := append([]string{"-C", dir, "--owner=0", "--group=0", "-cf", tmp.Name(), "--"}, names...)
	if o, err := exec.Command("tar", tarArgs...).CombinedOutput(); err != nil {
		return "", nil, fmt.Errorf("tar: %v: %s", err, o)
	}
	sha, err := c.Upload(ctx, tmp.Name())
	return sha, names, err
}

// recipeFiles lists the recipe's own files. A recipe may come from a pull
// request nobody has read yet, so reading it runs none of its commands, and
// every file it lists must be a regular file inside dir.
func recipeFiles(ctx context.Context, dir string) ([]string, error) {
	dir, err := filepath.Abs(dir)
	if err != nil {
		return nil, err
	}
	root, err := os.OpenRoot(dir)
	if err != nil {
		return nil, err
	}
	defer root.Close()
	if _, err := root.Stat("PKGBUILD"); errors.Is(err, fs.ErrNotExist) {
		return nil, fmt.Errorf("%s has no PKGBUILD", dir)
	}
	if err := recipeFile(root, "PKGBUILD"); err != nil {
		return nil, err
	}
	sources, read, refused, err := readRecipe(ctx, root, dir)
	if err != nil {
		return nil, fmt.Errorf("reading %s/PKGBUILD: %w", dir, err)
	}
	names := []string{"PKGBUILD"}
	seen := map[string]bool{"PKGBUILD": true}
	for _, l := range sources {
		name, loc := "", strings.TrimSpace(l)
		if i := strings.Index(loc, "::"); i >= 0 {
			name, loc = loc[:i], loc[i+2:]
		}
		if loc == "" || strings.Contains(loc, "://") {
			continue // downloaded by makepkg
		}
		if name == "" {
			name = filepath.Base(loc)
		}
		if seen[name] {
			continue
		}
		if err := recipeFile(root, loc); err != nil {
			if len(refused) > 0 {
				err = fmt.Errorf("%w (reading a recipe runs no commands, and this one asked for: %s)", err, strings.Join(refused, ", "))
			}
			return nil, err
		}
		seen[name] = true
		names = append(names, loc)
	}
	// The Builder reads the PKGBUILD again, so what it read here it needs there.
	for _, name := range read {
		if slices.ContainsFunc(names, func(n string) bool { return filepath.Clean(n) == name }) {
			continue
		}
		if err := recipeFile(root, name); err != nil {
			return nil, err
		}
		names = append(names, name)
	}
	return names, nil
}

// recipeFile refuses what may not leave this computer with a recipe: anything
// but a regular file inside the recipe's directory, links out of it included.
func recipeFile(root *os.Root, name string) error {
	// tar takes these for an option or, on macOS, for an archive to copy from.
	if strings.HasPrefix(name, "-") || strings.HasPrefix(name, "@") {
		return fmt.Errorf("the PKGBUILD lists %q: a recipe's file may not start with - or @", name)
	}
	info, err := root.Stat(name)
	if errors.Is(err, fs.ErrNotExist) {
		return fmt.Errorf("the PKGBUILD lists %s, which is not in %s", name, root.Name())
	}
	if err != nil {
		return fmt.Errorf("a recipe's files must be inside its directory: %w", err)
	}
	if !info.Mode().IsRegular() {
		return fmt.Errorf("the PKGBUILD lists %s, which is not a regular file", name)
	}
	return nil
}

// readRecipe evaluates the PKGBUILD's variables in this process, with no
// program, no environment and no file outside its directory. It returns the
// source, install and changelog entries, the files the PKGBUILD read and the
// commands it was refused.
func readRecipe(ctx context.Context, root *os.Root, dir string) (entries, read, refused []string, err error) {
	ctx, cancel := context.WithTimeout(ctx, recipeReadTimeout)
	defer cancel()
	if info, err := root.Stat("PKGBUILD"); err != nil {
		return nil, nil, nil, err
	} else if info.Size() > recipeReadLimit {
		return nil, nil, nil, tooLarge("PKGBUILD")
	}
	f, err := root.Open("PKGBUILD")
	if err != nil {
		return nil, nil, nil, err
	}
	defer f.Close()
	prog, err := syntax.NewParser(syntax.Variant(syntax.LangBash)).Parse(f, "PKGBUILD")
	if err != nil {
		return nil, nil, nil, err
	}

	inside := func(path string) (string, error) {
		rel, err := filepath.Rel(dir, path)
		if err != nil || !filepath.IsLocal(rel) {
			return "", &fs.PathError{Op: "read", Path: path, Err: fs.ErrPermission}
		}
		return rel, nil
	}
	var mu sync.Mutex // a recipe may background a command
	r, err := interp.New(
		interp.Dir(dir),
		interp.Env(expand.ListEnviron("HOME=/nonexistent", "PATH=/nonexistent")),
		interp.StdIO(nil, io.Discard, io.Discard),
		interp.ExecHandlers(func(interp.ExecHandlerFunc) interp.ExecHandlerFunc {
			return func(_ context.Context, args []string) error {
				mu.Lock()
				defer mu.Unlock()
				if !slices.Contains(refused, args[0]) {
					refused = append(refused, args[0])
				}
				return interp.ExitStatus(127)
			}
		}),
		interp.OpenHandler(func(ctx context.Context, path string, flag int, _ os.FileMode) (io.ReadWriteCloser, error) {
			if path == os.DevNull {
				return devNull{}, nil
			}
			if !filepath.IsAbs(path) { // a redirect's path comes as it was written
				path = filepath.Join(interp.HandlerCtx(ctx).Dir, path)
			}
			rel, err := inside(path)
			if err != nil {
				return nil, err
			}
			if flag != os.O_RDONLY {
				return nil, &fs.PathError{Op: "write", Path: path, Err: fs.ErrPermission}
			}
			if info, err := root.Stat(rel); err != nil {
				return nil, err
			} else if !info.Mode().IsRegular() {
				return nil, &fs.PathError{Op: "read", Path: path, Err: fs.ErrPermission}
			} else if info.Size() > recipeReadLimit {
				return nil, tooLarge(rel) // no PathError, so it ends the read
			}
			f, err := root.Open(rel)
			if err != nil {
				return nil, err
			}
			mu.Lock()
			defer mu.Unlock()
			if !slices.Contains(read, rel) {
				read = append(read, rel)
			}
			return f, nil
		}),
		interp.ReadDirHandler2(func(_ context.Context, path string) ([]fs.DirEntry, error) {
			rel, err := inside(path)
			if err != nil {
				return nil, err
			}
			return fs.ReadDir(root.FS(), filepath.ToSlash(rel))
		}),
		interp.StatHandler(func(_ context.Context, path string, follow bool) (fs.FileInfo, error) {
			rel, err := inside(path)
			if err != nil {
				return nil, err
			}
			if follow {
				return root.Stat(rel)
			}
			return root.Lstat(rel)
		}),
		interp.AccessHandler(func(_ context.Context, path string, mode interp.AccessMode) error {
			rel, err := inside(path)
			if err != nil {
				return err
			}
			if mode&interp.AccessWrite != 0 {
				return fs.ErrPermission
			}
			_, err = root.Stat(rel)
			return err
		}),
		interp.ProcSubstHandler(func(context.Context, syntax.ProcOperator) (*interp.ProcSubstFile, error) {
			return nil, errors.New("a recipe read here may not use process substitution")
		}),
	)
	if err != nil {
		return nil, nil, nil, err
	}
	err = r.Run(ctx, prog)
	if ctx.Err() != nil {
		return nil, nil, nil, fmt.Errorf("gave up: %w", ctx.Err())
	}
	// Like makepkg's own `source`, a command that failed on the way is no error.
	if _, isExit := interp.IsExitStatus(err); err != nil && !isExit {
		return nil, nil, nil, err
	}

	for _, name := range []string{"source", "source_aarch64", "install", "changelog"} {
		v := r.Vars[name]
		if v.Kind == expand.Indexed {
			entries = append(entries, v.List...)
		} else if v.Kind == expand.String {
			entries = append(entries, v.Str)
		}
	}
	mu.Lock()
	defer mu.Unlock()
	return entries, slices.Clone(read), slices.Clone(refused), nil
}

func tooLarge(name string) error {
	return fmt.Errorf("%s is larger than %d KiB, too large for a recipe", name, recipeReadLimit>>10)
}

type devNull struct{}

func (devNull) Read([]byte) (int, error)    { return 0, io.EOF }
func (devNull) Write(p []byte) (int, error) { return len(p), nil }
func (devNull) Close() error                { return nil }
