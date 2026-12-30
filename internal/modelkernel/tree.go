// Package modelkernel reads the device trees shipped with linux-aurora.
// These are declarations before boot, never evidence that a feature works.
package modelkernel

import (
	"bytes"
	"encoding/binary"
	"errors"
	"strings"

	"github.com/omacom/omarchy-maclab/internal/api"
)

type BoardFile = api.BoardFile

var invalidTree = errors.New("invalid device tree")

// Only the structure and strings blocks are needed. Read v17 DTBs in
// structure order (Devicetree Specification §5). Properties precede children,
// so a disabled parent applies to all of them. Some Macs have several DCPs.
func inspect(data []byte, file *BoardFile) error {
	word := binary.BigEndian.Uint32
	if len(data) < 40 || word(data) != 0xd00dfeed || int(word(data[4:])) != len(data) || word(data[20:]) < 17 {
		return invalidTree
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
		name            string
		disabled, sleep bool
	}
	var path []node
	var root bool
	for len(b) >= 4 {
		token := word(b)
		b = b[4:]
		switch token {
		case 1: // FDT_BEGIN_NODE
			end := bytes.IndexByte(b, 0)
			if end < 0 || (end+4)&^3 > len(b) || len(path) >= 128 || (len(path) == 0 && root) {
				return invalidTree
			}
			root = true
			path = append(path, node{name: string(b[:end]), disabled: len(path) > 0 && path[len(path)-1].disabled})
			b = b[(end+4)&^3:]
		case 2: // FDT_END_NODE
			if len(path) == 0 {
				return invalidTree
			}
			n := path[len(path)-1]
			path = path[:len(path)-1]
			var state *string
			switch {
			case strings.HasPrefix(n.name, "gpu@"):
				state = &file.GPU
			case strings.HasPrefix(n.name, "dcp@"):
				state = &file.Display
			case strings.HasPrefix(n.name, "wifi@"):
				state = &file.WiFi
			case n.sleep:
				state = &file.Sleep
			default:
				continue
			}
			if !n.disabled {
				*state = "listed"
			} else if *state == "" {
				*state = "disabled"
			}
		case 3: // FDT_PROP
			if len(path) == 0 || len(b) < 8 {
				return invalidTree
			}
			size, key := int(word(b)), int(word(b[4:]))
			b = b[8:]
			if key >= len(names) || (size+3)&^3 > len(b) {
				return invalidTree
			}
			end := bytes.IndexByte(names[key:], 0)
			if end < 0 {
				return invalidTree
			}
			n := &path[len(path)-1]
			switch string(names[key : key+end]) {
			case "model":
				if len(path) == 1 && size < 180 {
					file.Model = strings.TrimPrefix(strings.TrimRight(string(b[:size]), "\x00"), "Apple ")
				}
			case "status":
				status := strings.TrimRight(string(b[:size]), "\x00")
				n.disabled = n.disabled || (status != "okay" && status != "ok")
			case "compatible":
				for s := range strings.SplitSeq(string(b[:size]), "\x00") {
					if strings.HasPrefix(s, "apple,") && strings.HasSuffix(s, "-sleep") {
						n.sleep = true
					}
				}
			}
			b = b[(size+3)&^3:]
		case 4: // FDT_NOP
		case 9: // FDT_END
			if root && len(path) == 0 {
				return nil
			}
			return invalidTree
		default:
			return invalidTree
		}
	}
	return invalidTree
}
