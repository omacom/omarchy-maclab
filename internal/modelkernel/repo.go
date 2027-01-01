package modelkernel

// The packages of a channel, for the Performance runs of a Channel snapshot
// (spec section 22): labd reads the channel's package database, keeps what
// it says of each package, and later downloads the files a Mac needs. A
// Mac's lab-agent installs labd's files as they come, so labd checks here
// what pacman checks: each file's sha256 and its signature by Omarchy's
// package key.

import (
	"archive/tar"
	"bytes"
	"context"
	_ "embed"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"maps"
	"net/http"
	"os"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/ProtonMail/go-crypto/openpgp"
	"github.com/klauspost/compress/zstd"
)

// Channels are the channels of Omarchy's package repository.
var Channels = []string{"stable", "rc", "edge"}

// omarchyKeys are Omarchy's package signing keys, as omarchy-keyring ships
// them for pacman.
//
//go:embed omarchy.asc
var omarchyKeys []byte

var (
	rePackageName = regexp.MustCompile(`^[a-z0-9@_+][a-z0-9@._+-]*$`)
	rePackageVer  = regexp.MustCompile(`^[A-Za-z0-9.:+_~]+-[0-9.]+$`)
	rePackageSHA  = regexp.MustCompile(`^[0-9a-f]{64}$`)
)

// Package is one package as a channel's database has it. Its Signature is ""
// for one the database has no signature of: the repository then serves it in
// a file of its own, as pacman expects.
type Package struct {
	Name      string `json:"name"`
	Version   string `json:"version"`
	File      string `json:"file"`
	SHA256    string `json:"sha256"`
	Signature string `json:"signature"`
}

// Repository is Omarchy's package repository. The zero value is the real
// one; tests name their own address and keys.
type Repository struct {
	Base string
	Keys []byte
}

func (r Repository) get(ctx context.Context, channel, file string) (io.ReadCloser, error) {
	if !slices.Contains(Channels, channel) {
		return nil, fmt.Errorf("no channel %q: %s", channel, strings.Join(Channels, ", "))
	}
	base := r.Base
	if base == "" {
		base = repository
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, base+channel+"/aarch64/"+file, nil)
	if err != nil {
		return nil, err
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil, err
	}
	if resp.StatusCode != http.StatusOK {
		resp.Body.Close()
		return nil, fmt.Errorf("%s's %s: %s", channel, file, resp.Status)
	}
	return resp.Body, nil
}

// Packages are the channel's packages whose names are wanted, by name.
func (r Repository) Packages(ctx context.Context, channel string, wanted func(name string) bool) ([]Package, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	body, err := r.get(ctx, channel, "omarchy.db")
	if err != nil {
		return nil, err
	}
	defer body.Close()
	db, err := io.ReadAll(io.LimitReader(body, 4<<20+1))
	if err != nil {
		return nil, err
	}
	if len(db) > 4<<20 {
		return nil, errors.New("omarchy.db too large")
	}
	found := map[string]Package{}
	err = members(db, 32<<20, func(name string, rd io.Reader) error {
		if !strings.HasSuffix(name, "/desc") {
			return nil
		}
		data, err := io.ReadAll(io.LimitReader(rd, 64<<10))
		if err != nil {
			return err
		}
		f := map[string]string{}
		for field := range strings.SplitSeq(string(data), "\n\n") {
			k, v, _ := strings.Cut(strings.TrimLeft(field, "\n"), "\n")
			f[k] = strings.TrimSpace(v)
		}
		p := Package{Name: f["%NAME%"], Version: f["%VERSION%"], File: f["%FILENAME%"], SHA256: f["%SHA256SUM%"], Signature: f["%PGPSIG%"]}
		if !wanted(p.Name) {
			return nil
		}
		if _, twice := found[p.Name]; twice {
			return fmt.Errorf("%s is in %s twice", p.Name, channel)
		}
		if err := p.check(); err != nil {
			return err
		}
		found[p.Name] = p
		return nil
	})
	if err != nil {
		return nil, err
	}
	return slices.SortedFunc(maps.Values(found), func(a, b Package) int { return strings.Compare(a.Name, b.Name) }), nil
}

// check is why the database's entry will not do.
func (p Package) check() error {
	rest, named := strings.CutPrefix(p.File, p.Name+"-"+p.Version+"-")
	arch, zst := strings.CutSuffix(rest, ".pkg.tar.zst")
	switch {
	case !rePackageName.MatchString(p.Name) || !rePackageVer.MatchString(p.Version):
		return fmt.Errorf("the channel names a package %q %q", p.Name, p.Version)
	case !named || !zst || arch != "aarch64" && arch != "any":
		return fmt.Errorf("%s %s: its file is named %q", p.Name, p.Version, p.File)
	case !rePackageSHA.MatchString(p.SHA256):
		return fmt.Errorf("%s %s has no sha256", p.Name, p.Version)
	}
	return nil
}

// Open is the package's file as the channel serves it. It is nothing to
// install until its sha256 is the package's and Verify has passed it.
func (r Repository) Open(ctx context.Context, channel string, p Package) (io.ReadCloser, error) {
	return r.get(ctx, channel, p.File)
}

// Signed is the package with its signature, which it reads from the file
// beside the package's when the channel's database has none: a channel that
// moves on takes that file away with the package's.
func (r Repository) Signed(ctx context.Context, channel string, p Package) (Package, error) {
	sig, err := r.signature(ctx, channel, p)
	if err == nil {
		p.Signature = base64.StdEncoding.EncodeToString(sig)
	}
	return p, err
}

// signature is the package's signature, from the channel's database or from
// the file beside the package's.
func (r Repository) signature(ctx context.Context, channel string, p Package) ([]byte, error) {
	if p.Signature != "" {
		sig, err := base64.StdEncoding.DecodeString(p.Signature)
		if err != nil {
			return nil, fmt.Errorf("%s: its signature cannot be read: %w", p.File, err)
		}
		return sig, nil
	}
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	body, err := r.get(ctx, channel, p.File+".sig")
	if err != nil {
		return nil, fmt.Errorf("%s: its signature: %w", p.File, err)
	}
	defer body.Close()
	sig, err := io.ReadAll(io.LimitReader(body, 16<<10))
	if err != nil {
		return nil, fmt.Errorf("%s: its signature: %w", p.File, err)
	}
	return sig, nil
}

// Verify is why the file is not the channel's package as Omarchy signed it:
// its signature, and the name, version and architecture it says it has,
// which are what pacman installs.
func (r Repository) Verify(ctx context.Context, channel string, p Package, file io.ReadSeeker) error {
	keys := r.Keys
	if keys == nil {
		keys = omarchyKeys
	}
	ring, err := openpgp.ReadArmoredKeyRing(bytes.NewReader(keys))
	if err != nil {
		return fmt.Errorf("Omarchy's package keys: %w", err)
	}
	sig, err := r.signature(ctx, channel, p)
	if err != nil {
		return err
	}
	if _, err := openpgp.CheckDetachedSignature(ring, file, bytes.NewReader(sig), nil); err != nil {
		return fmt.Errorf("%s: not signed by Omarchy's package key: %w", p.File, err)
	}
	if _, err := file.Seek(0, io.SeekStart); err != nil {
		return err
	}
	is, err := nameInside(file)
	if err != nil {
		return fmt.Errorf("%s: %w", p.File, err)
	}
	if is != p.File {
		return fmt.Errorf("%s: the package inside is %s", p.File, is)
	}
	return nil
}

// nameInside is the file name a package has by its own .PKGINFO.
func nameInside(file io.Reader) (string, error) {
	z, err := zstd.NewReader(file, zstd.WithDecoderMaxMemory(256<<20), zstd.WithDecoderConcurrency(1))
	if err != nil {
		return "", err
	}
	defer z.Close()
	ar := tar.NewReader(z)
	for {
		h, err := ar.Next()
		if err != nil {
			return "", fmt.Errorf("reading its .PKGINFO: %w", err)
		}
		if h.Name != ".PKGINFO" {
			continue
		}
		info, err := io.ReadAll(io.LimitReader(ar, 1<<20))
		if err != nil {
			return "", err
		}
		f := map[string]string{}
		for line := range strings.Lines(string(info)) {
			if k, v, ok := strings.Cut(line, "="); ok {
				f[strings.TrimSpace(k)] = strings.TrimSpace(v)
			}
		}
		return f["pkgname"] + "-" + f["pkgver"] + "-" + f["arch"] + ".pkg.tar.zst", nil
	}
}

// KernelOf is what a linux-aurora package file boots: its kernel release and
// the boards it has a device tree for, j504 and so on.
func KernelOf(path string) (release string, boards []string, err error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return "", nil, err
	}
	err = members(data, 512<<20, func(name string, _ io.Reader) error {
		m := treePattern.FindStringSubmatch(name)
		if m == nil {
			return nil
		}
		if release != "" && release != m[1] {
			return errors.New("the package holds two kernels")
		}
		release = m[1]
		boards = append(boards, m[3])
		return nil
	})
	if err == nil && release == "" {
		err = errors.New("the package holds no Apple device tree")
	}
	return release, boards, err
}
