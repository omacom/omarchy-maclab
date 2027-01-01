// Package modelkernel reads the device trees shipped with linux-aurora.
// These are declarations before boot, plus audited startup enablement rules
// for nodes switched on by the boot loader (or its early kernel display gate);
// they are never evidence that a feature works on real hardware.
package modelkernel

import (
	"bytes"
	"encoding/binary"
	"errors"
	"slices"
	"strings"

	"github.com/omacom/omarchy-maclab/internal/api"
)

type BoardFile = api.BoardFile

var invalidTree = errors.New("invalid device tree")

type treeFacts struct {
	minimalBoot                 bool
	chassisType                 string
	hasPanel                    bool
	hasDCPAlias                 bool
	hasDisp0Alias               bool
	hasDisp0PiodmaAlias         bool
	disabledDisplaySubsystem    bool
	singleDisplaySubsystemIOMMU bool
	hasGPUAlias                 bool
	gpuReserved                 uint8
	gpuCompat                   []string
	panelDisplayCompat          []string
	extDisplayCompat            []string
	wifiDisabledByPort0         bool
}

func gpuReservedBit(name string) uint8 {
	switch name {
	case "uat-ttbs":
		return 1 << 0
	case "uat-pagetables":
		return 1 << 1
	case "uat-l2-pagetables":
		return 1 << 2
	case "uat-handoff":
		return 1 << 3
	case "gpu-fw-text":
		return 1 << 4
	case "gpu-fw-data":
		return 1 << 5
	default:
		return 0
	}
}

func inspect(data []byte, file *BoardFile, auraVersion string) error {
	facts, err := inspectRaw(data, file)
	if err != nil {
		return err
	}
	if auraVersion == startupRulesAuraVersion || auraVersion == legacyAuraVersion {
		applyStartup(file, facts, auraVersion)
	}
	return nil
}

// Only the structure and strings blocks are needed. Read v17 DTBs in
// structure order (Devicetree Specification §5). Properties precede children,
// so a disabled parent applies to all of them. Some Macs have several DCPs;
// when any dcp@ node has a panel child (including all shipped M3, M4, M4 Pro,
// M4 Max, M5, and M6 laptops, whether the dcp@ node sits at root or under
// /soc), built-in display status comes from those panel-bearing nodes rather
// than external-only dcpext nodes. Panel-less desktops fall through to
// anyDisplay.
func inspectRaw(data []byte, file *BoardFile) (treeFacts, error) {
	return inspectTree(data, file, nil)
}

func inspectTree(data []byte, file *BoardFile, compiled declarations) (treeFacts, error) {
	var facts treeFacts
	word := binary.BigEndian.Uint32
	if len(data) < 40 || word(data) != 0xd00dfeed || int(word(data[4:])) != len(data) || word(data[20:]) < 17 {
		return facts, invalidTree
	}
	block := func(off, size int) []byte {
		a, n := int(word(data[off:])), int(word(data[size:]))
		if a < 40 || a > len(data) || n > len(data)-a {
			return nil
		}
		return data[a : a+n]
	}
	b, names := block(8, 36), block(12, 32)
	type node struct {
		name                                       string
		disabled, ownDisabled                      bool
		sleep, hasPanel                            bool
		displaySubsystem, validIOMMUs, singleIOMMU bool
		compat                                     []string
		properties                                 map[string]string
	}
	var references map[string]string
	if compiled != nil {
		references = make(map[string]string)
	}
	var path []node
	var root bool
	var panelDisplay, anyDisplay, endpoint string
	for len(b) >= 4 {
		token := word(b)
		b = b[4:]
		switch token {
		case 1: // FDT_BEGIN_NODE
			end := bytes.IndexByte(b, 0)
			if end < 0 || (end+4)&^3 > len(b) || len(path) >= 128 || (len(path) == 0 && root) {
				return facts, invalidTree
			}
			root = true
			name := string(b[:end])
			if len(path) == 2 && path[1].name == "reserved-memory" {
				facts.gpuReserved |= gpuReservedBit(name)
			}
			if len(path) > 0 && strings.HasPrefix(path[len(path)-1].name, "dcp@") &&
				(name == "panel" || strings.HasPrefix(name, "panel@")) {
				path[len(path)-1].hasPanel = true
			}
			path = append(path, node{name: name, disabled: len(path) > 0 && path[len(path)-1].disabled})
			b = b[(end+4)&^3:]
		case 2: // FDT_END_NODE
			if len(path) == 0 {
				return facts, invalidTree
			}
			n := path[len(path)-1]
			if compiled != nil && (len(n.properties) > 0 || strings.HasPrefix(n.name, "sep@")) {
				var name strings.Builder
				for _, parent := range path[1:] {
					name.WriteByte('/')
					name.WriteString(parent.name)
					if name.Len() > 1024 {
						return facts, invalidTree
					}
				}
				if err := compiled.record(name.String(), n.disabled, n.properties, references); err != nil {
					return facts, err
				}
			}
			path = path[:len(path)-1]
			switch {
			case strings.HasPrefix(n.name, "gpu@"):
				if !n.disabled {
					file.GPU = "listed"
				} else if file.GPU == "" {
					file.GPU = "disabled"
				}
				if n.disabled {
					facts.gpuCompat = append(facts.gpuCompat, n.compat...)
				}
			case strings.HasPrefix(n.name, "dcp@") ||
				(strings.HasPrefix(n.name, "display@") && hasAny(n.compat, "apple,t8152-dcp-iboot")):
				if n.hasPanel {
					facts.hasPanel = true
					if !n.disabled {
						panelDisplay = "listed"
					} else if panelDisplay == "" {
						panelDisplay = "disabled"
					}
					if n.disabled {
						facts.panelDisplayCompat = append(facts.panelDisplayCompat, n.compat...)
					}
				} else if n.disabled {
					facts.extDisplayCompat = append(facts.extDisplayCompat, n.compat...)
				}
				// Keep the endpoint with the controller supplying the mark.
				// Do not let an off external engine relabel a live DCP.
				kind := "dcp"
				switch {
				case hasAny(n.compat, "apple,t8152-dcp-iboot"):
					kind = "iboot"
				case hasAny(n.compat, "apple,dcpext") || slices.ContainsFunc(n.compat, func(s string) bool { return strings.HasSuffix(s, "-dcpext") }):
					kind = "external"
				}
				state := "listed"
				if n.disabled {
					state = "disabled"
				}
				switch {
				case anyDisplay == "" || anyDisplay == "disabled" && state == "listed":
					anyDisplay, endpoint = state, kind
				case anyDisplay == state && endpoint != kind:
					endpoint = "multiple"
				}
			case strings.HasPrefix(n.name, "wifi@"):
				if !n.disabled {
					file.WiFi = "listed"
				} else if file.WiFi == "" {
					file.WiFi = "disabled"
				}
				if n.disabled && !n.ownDisabled && len(path) >= 2 &&
					path[len(path)-1].name == "pci@0,0" && path[len(path)-1].ownDisabled &&
					!path[len(path)-2].disabled {
					facts.wifiDisabledByPort0 = true
				}
			case n.sleep:
				if !n.disabled {
					file.Sleep = "listed"
				} else if file.Sleep == "" {
					file.Sleep = "disabled"
				}
			}
			if n.displaySubsystem && n.disabled && n.validIOMMUs {
				facts.disabledDisplaySubsystem = true
				if n.singleIOMMU {
					facts.singleDisplaySubsystemIOMMU = true
				}
			}
		case 3: // FDT_PROP
			if len(path) == 0 || len(b) < 8 {
				return facts, invalidTree
			}
			size, key := int(word(b)), int(word(b[4:]))
			b = b[8:]
			if key >= len(names) || (size+3)&^3 > len(b) {
				return facts, invalidTree
			}
			end := bytes.IndexByte(names[key:], 0)
			if end < 0 {
				return facts, invalidTree
			}
			n := &path[len(path)-1]
			property := string(names[key : key+end])
			if compiled != nil && trackedProperty(n.name, property) {
				if n.properties == nil {
					n.properties = make(map[string]string)
				}
				if _, exists := n.properties[property]; exists {
					return facts, invalidTree
				}
				n.properties[property] = propertyValue(b[:size])
			}
			switch property {
			case "model":
				if len(path) == 1 && size < 180 {
					file.Model = strings.TrimPrefix(strings.TrimRight(string(b[:size]), "\x00"), "Apple ")
				}
			case "chassis-type":
				if len(path) == 1 && size < 64 {
					facts.chassisType = strings.TrimRight(string(b[:size]), "\x00")
				}
			case "aurora,minimal-boot":
				if len(path) == 1 {
					facts.minimalBoot = true
				}
			case "gpu":
				if len(path) == 2 && path[1].name == "aliases" && strings.TrimRight(string(b[:size]), "\x00") != "" {
					facts.hasGPUAlias = true
				}
			case "dcp":
				if len(path) == 2 && path[1].name == "aliases" && strings.TrimRight(string(b[:size]), "\x00") != "" {
					facts.hasDCPAlias = true
				}
			case "disp0":
				if len(path) == 2 && path[1].name == "aliases" && strings.TrimRight(string(b[:size]), "\x00") != "" {
					facts.hasDisp0Alias = true
				}
			case "disp0-piodma", "disp0_piodma":
				if len(path) == 2 && path[1].name == "aliases" && strings.TrimRight(string(b[:size]), "\x00") != "" {
					facts.hasDisp0PiodmaAlias = true
				}
			case "status":
				status := strings.TrimRight(string(b[:size]), "\x00")
				if status != "okay" && status != "ok" {
					n.ownDisabled = true
					n.disabled = true
				}
			case "iommus":
				if size >= 8 && size%8 == 0 {
					n.validIOMMUs = true
					if size == 8 && word(b[4:]) == 0 {
						n.singleIOMMU = true
					}
				}
			case "compatible":
				keepCompat := strings.HasPrefix(n.name, "gpu@") ||
					strings.HasPrefix(n.name, "dcp@") ||
					strings.HasPrefix(n.name, "display@")
				for s := range strings.SplitSeq(string(b[:size]), "\x00") {
					if s == "" {
						continue
					}
					if keepCompat {
						n.compat = append(n.compat, s)
					}
					if s == "apple,display-subsystem" {
						n.displaySubsystem = true
					}
					if strings.HasPrefix(s, "apple,") && strings.HasSuffix(s, "-sleep") {
						n.sleep = true
					}
				}
			}
			b = b[(size+3)&^3:]
		case 4: // FDT_NOP
		case 9: // FDT_END
			if root && len(path) == 0 {
				compiled.resolve(references)
				if panelDisplay != "" {
					file.Display, file.DisplayEndpoint = panelDisplay, "panel"
				} else {
					file.Display, file.DisplayEndpoint = anyDisplay, endpoint
				}
				return facts, nil
			}
			return facts, invalidTree
		default:
			return facts, invalidTree
		}
	}
	return facts, invalidTree
}
