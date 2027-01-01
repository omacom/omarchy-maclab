package modelkernel

import (
	"bufio"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"regexp"
	"slices"
	"strings"
)

// Review is offline evidence. Projected paths never enter the server index.
// A new loader build cannot borrow rules from a version string alone.
type Review struct {
	Channel                      ChannelKernel
	AuraSHA, UBootSHA, RecipeSHA string
	KnownLoaders                 bool
	Raw, Projected               []BoardFile
	Compiled                     map[string]declarations
}

var digest = regexp.MustCompile("^[a-f0-9]{64}$")

// ReviewPackage accepts the same repository database and archive as labd.
// Omit the archive to resolve the download and its expected digest first.
func ReviewPackage(db, pkg []byte) (Review, error) {
	c, p, err := channelPackages(db)
	if err != nil {
		return Review{}, err
	}
	if !digest.MatchString(c.SHA256) || !digest.MatchString(p.auraSHA) || !digest.MatchString(p.ubootSHA) ||
		!versionPattern.MatchString(p.aura) || !versionPattern.MatchString(p.uboot) || !versionPattern.MatchString(c.BootPackage) {
		return Review{}, errors.New("missing or malformed review package identity")
	}
	r := Review{Channel: c, AuraSHA: p.auraSHA, UBootSHA: p.ubootSHA}
	for _, prior := range auditedProfiles {
		if prior.aura == p.aura && prior.auraSHA == p.auraSHA && prior.uboot == p.uboot && prior.ubootSHA == p.ubootSHA {
			r.KnownLoaders = true
			break
		}
	}
	if pkg == nil {
		return r, nil
	}
	c, err = inspectPackage(c, p, pkg, &r)
	if err != nil {
		return Review{}, err
	}
	if !digest.MatchString(r.RecipeSHA) {
		return Review{}, errors.New("missing kernel recipe hash")
	}
	r.Channel = c
	return r, nil
}

func (r *Review) readBuild(src io.Reader) error {
	scan := bufio.NewScanner(io.LimitReader(src, 1<<20))
	for scan.Scan() {
		if value, ok := strings.CutPrefix(scan.Text(), "pkgbuild_sha256sum = "); ok {
			if r.RecipeSHA != "" || !digest.MatchString(value) {
				return errors.New("ambiguous or invalid recipe hash")
			}
			r.RecipeSHA = value
		}
	}
	return scan.Err()
}

func (r *Review) compare(data []byte, f *BoardFile) error {
	if r.Compiled == nil {
		r.Compiled = make(map[string]declarations)
	}
	if _, exists := r.Compiled[f.Board]; exists || len(r.Compiled) >= 512 {
		return errors.New("ambiguous or excessive board trees")
	}
	props := declarations{"SoC": {f.SoC}}
	facts, err := inspectTree(data, f, props)
	if err != nil {
		return err
	}
	for _, values := range props {
		slices.Sort(values)
	}
	r.Compiled[f.Board] = props
	if strings.Contains(f.Board, "-") {
		for key, value := range map[string]string{"GPU": f.GPU, "Display": f.Display,
			"DisplayEndpoint": f.DisplayEndpoint, "WiFi": f.WiFi, "Sleep": f.Sleep} {
			if value != "" {
				props[key] = []string{value}
			}
		}
		return nil
	}
	r.Raw = append(r.Raw, *f)
	if r.KnownLoaders {
		projected := *f
		applyStartup(&projected, facts, r.Channel.Aura)
		r.Projected = append(r.Projected, projected)
		if r.Channel.StartupRules {
			*f = projected
		}
	}
	return nil
}

// A variant belongs to its own evidence set. Do not apply base startup rules.
var reviewTreePattern = regexp.MustCompile("^usr/lib/modules/([A-Za-z0-9.+_-]+)/dtbs/(t[0-9]+)-([a-z][a-z0-9]+(?:-[A-Za-z0-9_]+)*)[.]dtb$")

// Keep exact locations, effective node status and argument bytes. Equal counts
// alone would miss a flag moving from one port to another.
type declarations map[string][]string

func trackedProperty(node, key string) bool {
	switch key {
	case "mboxes":
		return strings.HasPrefix(node, "sep@")
	case "phandle":
		kind, _, _ := strings.Cut(node, "@")
		return kind == "mailbox" || kind == "mbox" || kind == "iommu" || kind == "dart"
	case "apple,sleep-tested", "apple,sleep-default-s2idle", "apple,sleep-ssps",
		"apple,sleep-ssps-rules", "apple,cable-change-ssps", "apple,irq-status-update",
		"apple,charger-lost-in-deep-sleep", "aspm-no-l1", "apple,sleep-power-args",
		"apple,sleep-a500-args", "apple,sleep-display-power-args", "apple,sleep-display-stage-args",
		"apple,sleep-restore", "apple,sleep-restore-late", "apple,sep-dart",
		"apple,panel-video-open-delay-us", "apple,panel-hdcp-open-arg":
		return true
	}
	return false
}

func propertyValue(data []byte) string {
	if len(data) > 128 {
		return fmt.Sprintf("sha256:%x", sha256.Sum256(data))
	}
	return fmt.Sprintf("%x", data)
}

func (d declarations) record(path string, disabled bool, props, references map[string]string) error {
	if strings.HasPrefix(path[strings.LastIndex(path, "/")+1:], "sep@") {
		if props == nil {
			props = make(map[string]string)
		}
		props["SEP"] = ""
	}
	if disabled {
		path += " [disabled]"
	}
	for key, value := range props {
		if key == "phandle" {
			if len(value) != 8 || references[value] != "" || len(references) >= 1024 {
				return invalidTree
			}
			references[value] = path
			continue
		}
		if key == "mboxes" {
			key = "SEP-mailbox"
		}
		if len(d[key]) >= 128 {
			return invalidTree
		}
		entry := path
		if value != "" {
			entry += "=" + value
		}
		d[key] = append(d[key], entry)
	}
	return nil
}

// Phandles may be renumbered between builds. Compare the referenced node.
func (d declarations) resolve(references map[string]string) {
	for _, key := range []string{"apple,sep-dart", "SEP-mailbox"} {
		for i, entry := range d[key] {
			path, id, _ := strings.Cut(entry, "=")
			target := references[id]
			if target == "" {
				target = "unresolved:" + id
			}
			d[key][i] = path + "=" + target
		}
	}
}
