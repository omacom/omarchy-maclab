package main

import (
	"context"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"
)

func TestRecipeFilesListsOnlyLocalSources(t *testing.T) {
	dir := t.TempDir()
	pkgbuild := `pkgname=x
source=(https://example.com/x-${pkgname}.tar.gz
  config
  logo.bin::logo.bin
  "m1n1.tar.gz::https://github.com/a/b/archive/c.tar.gz"
  git+https://github.com/a/b.git)
source_aarch64=(arm.patch)
install=x.install
`
	for name, body := range map[string]string{"PKGBUILD": pkgbuild, "config": "", "logo.bin": "", "arm.patch": "", "x.install": "", "big-download.tar.gz": ""} {
		os.WriteFile(filepath.Join(dir, name), []byte(body), 0o644)
	}
	got, err := recipeFiles(t.Context(), dir)
	if err != nil {
		t.Fatal(err)
	}
	want := []string{"PKGBUILD", "config", "logo.bin", "arm.patch", "x.install"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got %v, want %v", got, want)
	}
	os.Remove(filepath.Join(dir, "config"))
	if _, err := recipeFiles(t.Context(), dir); err == nil {
		t.Fatal("a missing local source should be an error")
	}
}

func TestReadingARecipeRunsNothing(t *testing.T) {
	outside := t.TempDir()
	secret := filepath.Join(outside, "secret")
	os.WriteFile(secret, []byte("s3cret.patch"), 0o600)
	marker := filepath.Join(outside, "marker")
	for name, line := range map[string]string{
		"command":           "/usr/bin/touch " + marker,
		"command in source": "source=($(/usr/bin/touch " + marker + "))",
		"background":        "/usr/bin/touch " + marker + " &",
		"exec":              "exec /usr/bin/touch " + marker,
		"builtin write":     "echo x > " + marker,
		"append":            "echo x >> " + marker,
		"write inside":      "echo x > made-here",
		"process subst":     "cat <(/usr/bin/touch " + marker + ")",
		"trap":              "trap '/usr/bin/touch " + marker + "' EXIT",
	} {
		t.Run(name, func(t *testing.T) {
			dir := t.TempDir()
			os.WriteFile(filepath.Join(dir, "PKGBUILD"), []byte("pkgname=x\n"+line+"\n"), 0o644)
			recipeFiles(t.Context(), dir)
			if _, err := os.Stat(marker); err == nil {
				os.Remove(marker)
				t.Fatal("the recipe wrote a file outside its directory")
			}
			if _, err := os.Stat(filepath.Join(dir, "made-here")); err == nil {
				t.Fatal("the recipe wrote a file")
			}
		})
	}

	t.Run("file outside", func(t *testing.T) {
		dir := t.TempDir()
		rel, err := filepath.Rel(dir, secret)
		if err != nil {
			t.Fatal(err)
		}
		os.Symlink(secret, filepath.Join(dir, "link"))
		for _, path := range []string{secret, rel, "link"} {
			os.WriteFile(filepath.Join(dir, "PKGBUILD"), []byte("source=(\"$(<"+path+")\")\n"), 0o644)
			_, err := recipeFiles(t.Context(), dir)
			if err != nil && strings.Contains(err.Error(), "s3cret") {
				t.Fatalf("the recipe read a file outside its directory: %v", err)
			}
		}
	})
	t.Run("environment", func(t *testing.T) {
		t.Setenv("LAB_TEST_TOKEN", "s3cret")
		dir := t.TempDir()
		os.WriteFile(filepath.Join(dir, "PKGBUILD"), []byte("source=(\"x$LAB_TEST_TOKEN\")\n"), 0o644)
		_, err := recipeFiles(t.Context(), dir)
		if err == nil || strings.Contains(err.Error(), "s3cret") {
			t.Fatalf("the recipe saw the environment: %v", err)
		}
	})
	t.Run("endless loop", func(t *testing.T) {
		dir := t.TempDir()
		os.WriteFile(filepath.Join(dir, "PKGBUILD"), []byte("while :; do :; done\n"), 0o644)
		ctx, cancel := context.WithTimeout(t.Context(), 200*time.Millisecond)
		defer cancel()
		if _, err := recipeFiles(ctx, dir); err == nil {
			t.Fatal("an endless recipe should be given up on")
		}
	})
}

func TestAFileTheRecipeReadsIsSentWithIt(t *testing.T) {
	for line, read := range map[string]string{
		"source=(\"fix-$(<version).patch\")":             "version",
		"read -r v < version; source=(\"fix-$v.patch\")": "version",
		"cd sub; source=(\"fix-$(<../version).patch\")":  "version",
		"source=(\"fix-$(<version).patch\" version)":     "version",
		". ./vars": "vars",
	} {
		dir := t.TempDir()
		os.Mkdir(filepath.Join(dir, "sub"), 0o755)
		for name, body := range map[string]string{"PKGBUILD": line + "\n", "version": "7\n", "vars": "source=(fix-7.patch)\n", "fix-7.patch": ""} {
			os.WriteFile(filepath.Join(dir, name), []byte(body), 0o644)
		}
		got, err := recipeFiles(t.Context(), dir)
		if want := []string{"PKGBUILD", "fix-7.patch", read}; err != nil || !reflect.DeepEqual(got, want) {
			t.Errorf("%s: got %v %v, want %v", line, got, err, want)
		}
	}
}

func TestAHugeRecipeIsRefused(t *testing.T) {
	huge := []byte(strings.Repeat("a=b\n", recipeReadLimit/4) + "\n")
	fits := huge[:recipeReadLimit]
	recipe := func(t *testing.T, pkgbuild, other []byte) string {
		dir := t.TempDir()
		os.WriteFile(filepath.Join(dir, "PKGBUILD"), pkgbuild, 0o644)
		os.WriteFile(filepath.Join(dir, "other"), other, 0o644)
		return dir
	}
	t.Run("at the limit", func(t *testing.T) {
		if _, err := recipeFiles(t.Context(), recipe(t, fits, nil)); err != nil {
			t.Fatal(err)
		}
	})
	t.Run("PKGBUILD", func(t *testing.T) {
		if _, err := recipeFiles(t.Context(), recipe(t, huge, nil)); err == nil || !strings.Contains(err.Error(), "PKGBUILD is larger than") {
			t.Fatalf("want a refusal for its size, got %v", err)
		}
	})
	for name, line := range map[string]string{"sourced": ". ./other", "read": "x=$(<other)", "redirected": "read -r x < other"} {
		t.Run(name, func(t *testing.T) {
			if _, err := recipeFiles(t.Context(), recipe(t, []byte(line+"\n"), huge)); err == nil || !strings.Contains(err.Error(), "other is larger than") {
				t.Fatalf("want a refusal for its size, got %v", err)
			}
		})
	}
}

func TestARecipeSendsOnlyRegularFilesOfItsOwn(t *testing.T) {
	outside := t.TempDir()
	secret := filepath.Join(outside, "secret")
	os.WriteFile(secret, []byte("s"), 0o600)
	recipe := func(t *testing.T, pkgbuild string) string {
		dir := t.TempDir()
		os.WriteFile(filepath.Join(dir, "PKGBUILD"), []byte(pkgbuild), 0o644)
		os.WriteFile(filepath.Join(dir, "fix.patch"), nil, 0o644)
		os.Mkdir(filepath.Join(dir, "sub"), 0o755)
		os.WriteFile(filepath.Join(dir, "@list"), nil, 0o644)
		os.WriteFile(filepath.Join(dir, "-T"), nil, 0o644)
		os.Symlink(secret, filepath.Join(dir, "link"))
		os.Symlink(outside, filepath.Join(dir, "linkdir"))
		return dir
	}
	rel, err := filepath.Rel(t.TempDir(), secret)
	if err != nil {
		t.Fatal(err)
	}
	for name, src := range map[string]string{
		"absolute": secret, "parent": rel, "renamed parent": "fix::" + rel, "link": "link", "through a linked directory": "linkdir/secret",
		"directory": "sub", "archive for bsdtar": "@list", "option for tar": "-T",
	} {
		t.Run(name, func(t *testing.T) {
			for _, field := range []string{"source=('" + src + "')", "source_aarch64=('" + src + "')", "install='" + src + "'"} {
				if got, err := recipeFiles(t.Context(), recipe(t, field+"\n")); err == nil {
					t.Fatalf("%s: want a refusal, got %v", field, got)
				}
			}
		})
	}
	t.Run("the PKGBUILD is a link", func(t *testing.T) {
		dir := t.TempDir()
		os.Symlink(secret, filepath.Join(dir, "PKGBUILD"))
		if got, err := recipeFiles(t.Context(), dir); err == nil {
			t.Fatalf("want a refusal, got %v", got)
		}
	})
}

func TestARecipeThatNeededACommandSaysSo(t *testing.T) {
	dir := t.TempDir()
	os.WriteFile(filepath.Join(dir, "PKGBUILD"), []byte("source=(\"fix-$(date +%Y).patch\")\n"), 0o644)
	_, err := recipeFiles(t.Context(), dir)
	if err == nil || !strings.Contains(err.Error(), "asked for: date") {
		t.Fatalf("the error should name the command: %v", err)
	}
}

func TestSplitAllow(t *testing.T) {
	got := splitAllow("system.failed-units,hardware.drivers:apple,mesa-fingerprint, boot.files")
	want := []string{"system.failed-units", "hardware.drivers:apple,mesa-fingerprint", "boot.files"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got %q", got)
	}
}
