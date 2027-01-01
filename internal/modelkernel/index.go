package modelkernel

import (
	"archive/tar"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/klauspost/compress/zstd"

	"github.com/omacom/omarchy-maclab/internal/api"
)

type ChannelKernel = api.ChannelKernel

// Index is read by requests. Only Watch fetches packages. Published slices
// and the board files they refer to are immutable.
type Index struct {
	mu       sync.RWMutex
	channels []ChannelKernel
}

func (i *Index) Channels() []ChannelKernel {
	i.mu.RLock()
	defer i.mu.RUnlock()
	return i.channels
}

func (i *Index) put(channels []ChannelKernel) {
	i.mu.Lock()
	i.channels = channels
	i.mu.Unlock()
}

const repository = "https://pkgs.omarchy.org/"

type cacheKey struct {
	sha256      string
	aura, uboot string
	startup     bool
}

func treeCacheKey(c ChannelKernel) cacheKey {
	return cacheKey{sha256: c.SHA256, aura: c.Aura, uboot: c.UBoot, startup: c.StartupRules}
}

// Invalidate predictions on disk even when the only change is to the list
// of reviewed versions or archive digests.
func profileID() string {
	return fmt.Sprintf("%x", sha256.Sum256(fmt.Appendf(nil, "%#v", auditedProfiles)))
}

type diskCache struct {
	Rules    string          `json:"rules"`
	Revision int             `json:"revision"`
	Channels []ChannelKernel `json:"channels"`
	Checksum string          `json:"checksum"`
}

func channelChecksum(channels []ChannelKernel) string {
	data, _ := json.Marshal(channels)
	return fmt.Sprintf("%x", sha256.Sum256(data))
}

func loadDiskCache(file string) ([]ChannelKernel, bool) {
	data, err := os.ReadFile(file)
	if err != nil {
		return nil, false
	}
	var saved diskCache
	if json.Unmarshal(data, &saved) != nil || saved.Rules != profileID() || saved.Revision != startupRulesRevision || saved.Checksum != channelChecksum(saved.Channels) {
		return nil, false
	}
	for k := range saved.Channels {
		saved.Channels[k].Stale = true
		saved.Channels[k].Defaults = nil
	}
	return saved.Channels, true
}

func saveDiskCache(file string, channels []ChannelKernel) error {
	data, err := json.Marshal(diskCache{
		Rules:    profileID(),
		Revision: startupRulesRevision,
		Channels: channels,
		Checksum: channelChecksum(channels),
	})
	if err != nil {
		return err
	}
	if err := os.WriteFile(file+".tmp", data, 0600); err != nil {
		return err
	}
	return os.Rename(file+".tmp", file)
}

// Watch keeps the last successful inspection on disk for quick restarts.
// Failed refreshes leave a dated, visibly stale entry. There is no invented
// channel for a custom kernel, or when a channel has never been seen.
func (i *Index) Watch(ctx context.Context, dir string, logger *log.Logger, refreshed func()) {
	i.watch(ctx, dir, logger, repository, refreshed)
}

func (i *Index) watch(ctx context.Context, dir string, logger *log.Logger, base string, refreshed func()) {
	file := filepath.Join(dir, "model-kernels.json")
	if saved, ok := loadDiskCache(file); ok {
		i.put(saved)
	}
	client := &http.Client{Timeout: 2 * time.Minute}
	tick := time.NewTicker(4 * time.Hour)
	defer tick.Stop()
	for {
		next := i.refresh(ctx, client, base, logger)
		if ctx.Err() != nil {
			return
		}
		i.put(next)
		if refreshed != nil {
			refreshed()
		}
		if err := saveDiskCache(file, next); err != nil {
			logger.Printf("Models kernel cache: %v", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		}
	}
}

func (i *Index) refresh(ctx context.Context, client *http.Client, base string, logger *log.Logger) []ChannelKernel {
	old := map[string]ChannelKernel{}
	byHash := map[cacheKey]ChannelKernel{}
	for _, c := range i.Channels() {
		old[c.Channel] = c
		// Disk entries are for stale display only. A successful refresh must
		// inspect the verified archive before promoting a saved prediction.
		if !c.Stale {
			byHash[treeCacheKey(c)] = c
		}
	}
	var out []ChannelKernel
	for _, channel := range []string{"stable", "rc", "edge"} {
		if ctx.Err() != nil {
			break
		}
		release, err := readChannel(ctx, client, base+channel+"/aarch64/", byHash)
		if err != nil {
			logger.Printf("Models kernel %s: %v", channel, err)
			prev := old[channel]
			if prev.Kernel == "" {
				continue
			}
			prev.Stale = true
			prev.Defaults = nil
			out = append(out, prev)
		} else {
			if !release.StartupRules {
				logger.Printf("Models kernel %s: unaudited kernel %s, aura %q, U-Boot %q or archive hash. Showing packaged settings only", channel, release.Version, release.Aura, release.UBoot)
			}
			release.Channel = channel
			release.Stale = false
			release.Checked = time.Now().UTC().Format(time.RFC3339)
			byHash[treeCacheKey(release)] = release
			// Recheck even on a tree cache hit. The installer and policy
			// package can ship independently of the kernel and loaders.
			if reviewedPackages(release) {
				catalog, err := fetchBytes(ctx, client, edgeCatalog, 1<<20)
				if err != nil {
					logger.Printf("Models installer catalog: %v", err)
				} else {
					release.Defaults = installDefaults(release, fmt.Sprintf("%x", sha256.Sum256(catalog)))
					if release.Defaults == nil {
						logger.Print("Models installer catalog changed, defaults need review")
					}
				}
			}
			out = append(out, release)
		}
	}
	return out
}

var (
	versionPattern = regexp.MustCompile("^[a-zA-Z0-9.+_-]+$")
	treePattern    = regexp.MustCompile("^usr/lib/modules/([A-Za-z0-9.+_-]+)/dtbs/(t[0-9]+)-([a-z][a-z0-9]+)[.]dtb$")
)

func fetchBytes(ctx context.Context, client *http.Client, name string, limit int64) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, name, nil)
	if err != nil {
		return nil, err
	}
	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return nil, fmt.Errorf("%s: %s", name, resp.Status)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, limit+1))
	if int64(len(data)) > limit {
		return nil, fmt.Errorf("%s too large", name)
	}
	return data, err
}

// Never unpack files on the host or run package scripts. The archive must
// match the repository digest. Both input and decompression are bounded.
func readChannel(ctx context.Context, client *http.Client, base string, cached map[cacheKey]ChannelKernel) (ChannelKernel, error) {
	var c ChannelKernel
	db, err := fetchBytes(ctx, client, base+"omarchy.db", 4<<20)
	if err != nil {
		return c, err
	}
	c, profile, err := channelPackages(db)
	if err != nil {
		return c, err
	}
	if prev, ok := cached[treeCacheKey(c)]; ok && prev.Version == c.Version && prev.Kernel != "" && len(prev.Trees) > 0 && prev.Trees[0].Model != "" {
		c.Kernel, c.Trees = prev.Kernel, prev.Trees
		return c, nil
	}
	pkg, err := fetchBytes(ctx, client, base+"linux-aurora-"+c.Version+"-aarch64.pkg.tar.zst", 128<<20)
	if err != nil {
		return c, err
	}
	return inspectPackage(c, profile, pkg, nil)
}

func channelPackages(db []byte) (ChannelKernel, startupProfile, error) {
	var c ChannelKernel
	var filename, auraSHA, ubootSHA string
	seen := map[string]bool{}
	err := members(db, 32<<20, func(name string, r io.Reader) error {
		if (!strings.HasPrefix(name, "linux-aurora-") && !strings.HasPrefix(name, "aura-") && !strings.HasPrefix(name, "uboot-aurora-") && !strings.HasPrefix(name, "omarchy-mac-")) || !strings.HasSuffix(name, "/desc") {
			return nil
		}
		data, err := io.ReadAll(io.LimitReader(r, 64<<10))
		if err != nil {
			return err
		}
		fields := map[string]string{}
		for field := range strings.SplitSeq(string(data), "\n\n") {
			k, v, _ := strings.Cut(field, "\n")
			fields[k] = strings.TrimSpace(v)
		}
		pkgName := fields["%NAME%"]
		switch pkgName {
		case "linux-aurora", "aura", "uboot-aurora", "omarchy-mac-boot", "omarchy-mac":
		default:
			return nil
		}
		if seen[pkgName] {
			return fmt.Errorf("ambiguous package entry %s", pkgName)
		}
		seen[pkgName] = true
		switch pkgName {
		case "linux-aurora":
			c.Version, c.SHA256, filename = fields["%VERSION%"], fields["%SHA256SUM%"], fields["%FILENAME%"]
		case "aura":
			c.Aura, auraSHA = fields["%VERSION%"], fields["%SHA256SUM%"]
		case "uboot-aurora":
			c.UBoot, ubootSHA = fields["%VERSION%"], fields["%SHA256SUM%"]
		case "omarchy-mac-boot":
			c.BootPackage, c.BootSHA256 = fields["%VERSION%"], fields["%SHA256SUM%"]
		case "omarchy-mac":
			c.PolicyPackage, c.PolicySHA256 = fields["%VERSION%"], fields["%SHA256SUM%"]
		}
		return nil
	})
	if err != nil {
		return c, startupProfile{}, err
	}
	if !versionPattern.MatchString(c.Version) || filename != "linux-aurora-"+c.Version+"-aarch64.pkg.tar.zst" || len(c.SHA256) != 64 {
		return c, startupProfile{}, errors.New("no valid linux-aurora entry")
	}
	profile := startupProfile{kernel: c.Version, aura: c.Aura, uboot: c.UBoot, kernelSHA: c.SHA256, auraSHA: auraSHA, ubootSHA: ubootSHA}
	c.StartupRules = profile.audited()
	return c, profile, nil
}

func inspectPackage(c ChannelKernel, profile startupProfile, pkg []byte, review *Review) (ChannelKernel, error) {
	if fmt.Sprintf("%x", sha256.Sum256(pkg)) != c.SHA256 {
		return c, errors.New("package checksum mismatch")
	}
	var auditedAura string
	if c.StartupRules {
		auditedAura = c.Aura
	}
	err := members(pkg, 512<<20, func(name string, r io.Reader) error {
		if review != nil && name == ".BUILDINFO" {
			return review.readBuild(r)
		}
		pattern := treePattern
		if review != nil {
			pattern = reviewTreePattern
		}
		m := pattern.FindStringSubmatch(name)
		if m == nil {
			return nil
		}
		if c.Kernel != "" && m[1] != c.Kernel {
			return errors.New("ambiguous kernel version")
		}
		c.Kernel = m[1]
		data, err := io.ReadAll(io.LimitReader(r, 2<<20))
		if err != nil {
			return err
		}
		f := BoardFile{Board: m[3], SoC: m[2]}
		if review != nil {
			if err := review.compare(data, &f); err != nil {
				return fmt.Errorf("%s: %w", name, err)
			}
			if strings.Contains(f.Board, "-") {
				// Alternative firmware images must never become separate Models rows.
				return nil
			}
		} else if err := inspect(data, &f, auditedAura); err != nil {
			return fmt.Errorf("%s: %w", name, err)
		}
		if profile.kernelAudited() {
			applyKnownGaps(&f, c.Version)
		}
		c.Trees = append(c.Trees, f)
		return nil
	})
	if err == nil && len(c.Trees) == 0 {
		err = errors.New("no Apple device trees in package")
	}
	return c, err
}

func members(data []byte, limit int64, visit func(string, io.Reader) error) error {
	decoder, err := zstd.NewReader(bytes.NewReader(data), zstd.WithDecoderMaxMemory(64<<20), zstd.WithDecoderConcurrency(1))
	if err != nil {
		return err
	}
	defer decoder.Close()
	src := &io.LimitedReader{R: decoder, N: limit}
	ar := tar.NewReader(src)
	for {
		h, err := ar.Next()
		if src.N == 0 {
			return errors.New("archive exceeds size limit")
		}
		if err == io.EOF {
			return nil
		}
		if err != nil {
			return err
		}
		if h.Typeflag == tar.TypeReg {
			if err := visit(h.Name, ar); err != nil {
				return err
			}
		}
	}
}
