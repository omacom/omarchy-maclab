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

func (i *Index) put(c []ChannelKernel) {
	i.mu.Lock()
	i.channels = c
	i.mu.Unlock()
}

const repository = "https://pkgs.omarchy.org/"

type diskCache struct {
	Rules    string          `json:"rules"`
	Channels []ChannelKernel `json:"channels"`
}

// Watch keeps the last successful inspection on disk for quick restarts.
// Failed refreshes leave a dated, visibly stale entry. There is no invented
// channel for a custom kernel, or when a channel has never been seen.
func (i *Index) Watch(ctx context.Context, dir string, logger *log.Logger) {
	file := filepath.Join(dir, "model-kernels.json")
	var saved diskCache
	if data, err := os.ReadFile(file); err == nil && json.Unmarshal(data, &saved) == nil && saved.Rules == startupRulesAuraVersion {
		for k := range saved.Channels {
			saved.Channels[k].Stale = true
		}
		i.put(saved.Channels)
	}
	client := &http.Client{Timeout: 2 * time.Minute}
	tick := time.NewTicker(4 * time.Hour)
	defer tick.Stop()
	for {
		next := i.refresh(ctx, client, repository, logger)
		if ctx.Err() != nil {
			return
		}
		i.put(next)
		data, err := json.Marshal(diskCache{Rules: startupRulesAuraVersion, Channels: next})
		if err == nil {
			err = os.WriteFile(file+".tmp", data, 0600)
		}
		if err == nil {
			err = os.Rename(file+".tmp", file)
		}
		if err != nil {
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
	byHash := map[string]ChannelKernel{}
	for _, c := range i.Channels() {
		old[c.Channel] = c
		byHash[c.SHA256] = c
	}
	var out []ChannelKernel
	for _, channel := range []string{"stable", "rc", "edge"} {
		if ctx.Err() != nil {
			break
		}
		release, auraVersion, err := readChannel(ctx, client, base+channel+"/aarch64/", byHash)
		if err != nil {
			logger.Printf("Models kernel %s: %v", channel, err)
			release = old[channel]
			if release.Kernel == "" {
				continue
			}
			release.Stale = true
		} else {
			if auraVersion != "" && auraVersion != startupRulesAuraVersion {
				logger.Printf("Models kernel %s: aura %s differs from audited startup rules %s", channel, auraVersion, startupRulesAuraVersion)
			}
			release.Channel = channel
			release.Stale = false
			release.Checked = time.Now().UTC().Format(time.RFC3339)
			byHash[release.SHA256] = release
		}
		out = append(out, release)
	}
	return out
}

var (
	versionPattern = regexp.MustCompile("^[a-zA-Z0-9.+_-]+$")
	treePattern    = regexp.MustCompile("^usr/lib/modules/([A-Za-z0-9.+_-]+)/dtbs/(t[0-9]+)-([a-z][a-z0-9]+)[.]dtb$")
)

// Never unpack files on the host or run package scripts. The archive must
// match the repository digest. Both input and decompression are bounded.
func readChannel(ctx context.Context, client *http.Client, base string, cached map[string]ChannelKernel) (ChannelKernel, string, error) {
	var c ChannelKernel
	var auraVersion string
	get := func(name string, limit int64) ([]byte, error) {
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, base+name, nil)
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
	db, err := get("omarchy.db", 4<<20)
	if err != nil {
		return c, "", err
	}
	var filename string
	err = members(db, 32<<20, func(name string, r io.Reader) error {
		if (!strings.HasPrefix(name, "linux-aurora-") && !strings.HasPrefix(name, "aura-")) || !strings.HasSuffix(name, "/desc") {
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
		switch fields["%NAME%"] {
		case "linux-aurora":
			c.Version, c.SHA256, filename = fields["%VERSION%"], fields["%SHA256SUM%"], fields["%FILENAME%"]
		case "aura":
			auraVersion = fields["%VERSION%"]
		}
		return nil
	})
	if err != nil {
		return c, auraVersion, err
	}
	if !versionPattern.MatchString(c.Version) || filename != "linux-aurora-"+c.Version+"-aarch64.pkg.tar.zst" || len(c.SHA256) != 64 {
		return c, auraVersion, errors.New("no valid linux-aurora entry")
	}
	if prev, ok := cached[c.SHA256]; ok && prev.Version == c.Version && prev.Kernel != "" && len(prev.Trees) > 0 && prev.Trees[0].Model != "" {
		return prev, auraVersion, nil
	}
	pkg, err := get(filename, 128<<20)
	if err != nil {
		return c, auraVersion, err
	}
	if fmt.Sprintf("%x", sha256.Sum256(pkg)) != c.SHA256 {
		return c, auraVersion, errors.New("package checksum mismatch")
	}
	err = members(pkg, 512<<20, func(name string, r io.Reader) error {
		m := treePattern.FindStringSubmatch(name)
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
		if err := inspect(data, &f); err != nil {
			return fmt.Errorf("%s: %w", name, err)
		}
		c.Trees = append(c.Trees, f)
		return nil
	})
	if err == nil && len(c.Trees) == 0 {
		err = errors.New("no Apple device trees in package")
	}
	return c, auraVersion, err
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
