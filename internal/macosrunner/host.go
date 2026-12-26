package macosrunner

import (
	"context"
	"errors"
	"fmt"
	"math"
	"os"
	"os/exec"
	"os/user"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"syscall"
	"time"
)

// Host is what a run reads and changes of the Mac, so that the tests can
// play one.
type Host interface {
	Now() time.Time
	Sleep(context.Context, time.Duration)
	// SWVers is sw_vers -productVersion and -buildVersion.
	SWVers(context.Context) (version, build string, err error)
	// Boot is this boot's session id (kern.bootsessionuuid) and when it
	// began (kern.boottime).
	Boot(context.Context) (session string, at time.Time, err error)
	Power(context.Context) (Power, error)
	// CPUBusy is the share of CPU time in use over d, in percent.
	CPUBusy(ctx context.Context, d time.Duration) (float64, error)
	LowPowerMode(ctx context.Context, onAC bool) (bool, error)
	SetLowPowerMode(ctx context.Context, onAC bool, on bool) error
	// Brightness is the built-in display's backlight, 0 to 1, checked on
	// CGMainDisplayID alone (bench-1 to bench-4); ok is false with no built-in
	// main display.
	Brightness(context.Context) (v float64, ok bool, err error)
	SetBrightness(context.Context, float64) error
	// BuiltinBrightness reads and sets the built-in display's backlight by
	// scanning online displays (used from bench-5 so an external main display
	// still sets the built-in panel to half brightness).
	BuiltinBrightness(context.Context) (v float64, ok bool, err error)
	SetBuiltinBrightness(context.Context, float64) error
	// KeepDisplayAwake holds a display-awake assertion (caffeinate -u -d -i on
	// macOS) until release is called, preventing panel sleep during power runs.
	KeepDisplayAwake(context.Context) (release func() error, err error)
	// DisplayState reads whether the built-in display is awake and its current
	// backlight level (0 to 1).
	DisplayState(context.Context) (DisplayInfo, error)
	// BatteryDischargeWatts reads whole-Mac battery discharge power in watts
	// from an independent unprivileged source (AppleSmartBattery via ioreg).
	// ok is false when on AC / not discharging / no battery.
	BatteryDischargeWatts(context.Context) (watts float64, ok bool, err error)
	// Temperature is the hottest sensor in °C; ok is false with none.
	Temperature(context.Context) (c float64, ok bool)
	// Disk is the size of the volume holding path and what is free on it.
	Disk(path string) (total, free uint64, err error)
	// SSD is the size of the internal SSD, in bytes.
	SSD(context.Context) (uint64, error)
	CPUs() int
	// ConsoleUser is who is logged in at the screen, or "".
	ConsoleUser(context.Context) string
}

// Power is where the Mac draws its power from.
type Power struct {
	OnAC, Battery, Charging bool
}

// DisplayInfo is the built-in display's awake state and backlight level.
type DisplayInfo struct {
	HasBuiltin    bool
	Awake         bool
	HasBrightness bool
	Brightness    float64
}

// MacHost reads and changes macOS itself; GUIUser is whose session the
// backlight is changed in. Optional *Path fields are test seams for subprocesses.
type MacHost struct {
	GUIUser        string
	caffeinatePath string
	osascriptPath  string
	ioregPath      string
	pmsetPath      string
}

func (MacHost) Now() time.Time                             { return time.Now() }
func (MacHost) Sleep(ctx context.Context, d time.Duration) { sleep(ctx, d) }
func (MacHost) CPUs() int                                  { return runtime.NumCPU() }

func (MacHost) ConsoleUser(ctx context.Context) string {
	u, err := MacSeat().Console(ctx)
	if err != nil || u == "loginwindow" || u == "root" {
		return ""
	}
	return u
}

func output(ctx context.Context, name string, args ...string) (string, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	out, err := exec.CommandContext(ctx, name, args...).Output()
	return string(out), err
}

var reVersion = regexp.MustCompile(`^[0-9]+(\.[0-9]+){0,3}$`)
var reBuild = regexp.MustCompile(`^[0-9]{2}[A-Z][0-9]{1,5}[a-z]?$`)

func (MacHost) SWVers(ctx context.Context) (string, string, error) {
	v, err := output(ctx, "/usr/bin/sw_vers", "-productVersion")
	if err != nil {
		return "", "", err
	}
	b, err := output(ctx, "/usr/bin/sw_vers", "-buildVersion")
	if err != nil {
		return "", "", err
	}
	return checkSWVers(v, b)
}

// checkSWVers keeps sw_vers's answers only when they are a version and a
// build, so that nothing else is ever reported.
func checkSWVers(v, b string) (string, string, error) {
	v, b = strings.TrimSpace(v), strings.TrimSpace(b)
	if !reVersion.MatchString(v) || !reBuild.MatchString(b) {
		return "", "", errors.New("sw_vers gave no product version and build")
	}
	return v, b, nil
}

func (MacHost) Boot(ctx context.Context) (string, time.Time, error) {
	s, err := output(ctx, "/usr/sbin/sysctl", "-n", "kern.bootsessionuuid")
	if err != nil {
		return "", time.Time{}, err
	}
	bt, err := output(ctx, "/usr/sbin/sysctl", "-n", "kern.boottime")
	if err != nil {
		return "", time.Time{}, err
	}
	at, err := parseBootTime(bt)
	return strings.TrimSpace(s), at, err
}

func (MacHost) Power(ctx context.Context) (Power, error) {
	out, err := output(ctx, "/usr/bin/pmset", "-g", "batt")
	if err != nil {
		return Power{}, err
	}
	return parseBatt(out), nil
}

// parseBatt reads pmset -g batt. A Mac with no battery draws from AC.
func parseBatt(s string) Power {
	p := Power{OnAC: strings.Contains(s, "'AC Power'"), Battery: strings.Contains(s, "InternalBattery")}
	if !p.Battery {
		p.OnAC = true
		return p
	}
	for _, l := range strings.Split(s, "\n") {
		if strings.Contains(l, "InternalBattery") {
			l = strings.ToLower(l)
			p.Charging = strings.Contains(l, "; charging;") || strings.Contains(l, "; finishing charge;")
		}
	}
	return p
}

var reCPUUsage = regexp.MustCompile(`CPU usage: ([0-9.]+)% user, ([0-9.]+)% sys, ([0-9.]+)% idle`)

func (MacHost) CPUBusy(ctx context.Context, d time.Duration) (float64, error) {
	secs := max(int(d.Seconds()), 1)
	out, err := output(ctx, "/usr/bin/top", "-l", "2", "-n", "0", "-s", strconv.Itoa(secs))
	if err != nil {
		return 0, err
	}
	return parseTopBusy(out)
}

// parseTopBusy reads top -l 2's second sample: the first counts from boot.
func parseTopBusy(s string) (float64, error) {
	m := reCPUUsage.FindAllStringSubmatch(s, -1)
	if len(m) == 0 {
		return 0, errors.New("no CPU usage from top")
	}
	idle, _ := strconv.ParseFloat(m[len(m)-1][3], 64)
	return 100 - idle, nil
}

func (h MacHost) LowPowerMode(ctx context.Context, onAC bool) (bool, error) {
	bin := or(h.pmsetPath, "/usr/bin/pmset")
	out, err := output(ctx, bin, "-g", "custom")
	if err != nil {
		return false, err
	}
	return parseLowPowerMode(out, onAC), nil
}

var reLowPower = regexp.MustCompile(`(?m)^\s*lowpowermode\s+(\d+)`)

// parseLowPowerMode reads pmset -g custom's AC Power or Battery Power section
// for the power source in use; a Mac with no sections has only AC settings.
func parseLowPowerMode(s string, onAC bool) bool {
	want, other := "AC Power:", "Battery Power:"
	if !onAC {
		want, other = "Battery Power:", "AC Power:"
	}
	if i := strings.Index(s, want); i >= 0 {
		s = s[i+len(want):]
		if j := strings.Index(s, other); j >= 0 {
			s = s[:j]
		}
	} else if !onAC {
		return false
	}
	m := reLowPower.FindStringSubmatch(s)
	return m != nil && m[1] != "0"
}

func (h MacHost) SetLowPowerMode(ctx context.Context, onAC bool, on bool) error {
	flag := "-c"
	if !onAC {
		flag = "-b"
	}
	v := "0"
	if on {
		v = "1"
	}
	bin := or(h.pmsetPath, "/usr/bin/pmset")
	_, err := output(ctx, bin, flag, "lowpowermode", v)
	return err
}

// The backlight is read and set through DisplayServices, in the logged-in
// user's session, with JavaScript for Automation: macOS has no command for
// it, and this asks for no permission.
const brightnessJXA = `ObjC.import('CoreGraphics');
$.NSBundle.bundleWithPath('/System/Library/PrivateFrameworks/DisplayServices.framework').load;
ObjC.bindFunction('DisplayServicesGetBrightness', ['int', ['unsigned int', 'float *']]);
ObjC.bindFunction('DisplayServicesSetBrightness', ['int', ['unsigned int', 'float']]);
function run(argv) {
  const d = $.CGMainDisplayID();
  if (!$.CGDisplayIsBuiltin(d)) return 'none';
  if (argv.length) { return $.DisplayServicesSetBrightness(d, parseFloat(argv[0])) === 0 ? 'set' : 'failed'; }
  const p = Ref(); return $.DisplayServicesGetBrightness(d, p) === 0 ? String(p[0]) : 'failed';
}`

// builtinBrightnessJXA locates the built-in panel across all online displays
// (like displayStateJXA) so bench-5 still reads and sets the built-in panel's
// backlight when an external monitor is primary.
const builtinBrightnessJXA = `ObjC.import('CoreGraphics');
ObjC.import('Foundation');
$.NSBundle.bundleWithPath('/System/Library/PrivateFrameworks/DisplayServices.framework').load;
ObjC.bindFunction('DisplayServicesGetBrightness', ['int', ['unsigned int', 'float *']]);
ObjC.bindFunction('DisplayServicesSetBrightness', ['int', ['unsigned int', 'float']]);
ObjC.bindFunction('CGGetOnlineDisplayList', ['int', ['unsigned int', 'void *', 'unsigned int *']]);
function decodeU32LE(b64, count) {
  const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const bytes = [];
  let buf = 0, bits = 0;
  for (let i = 0; i < b64.length; i++) {
    const v = abc.indexOf(b64[i]);
    if (v < 0) continue;
    buf = (buf << 6) | v;
    bits += 6;
    if (bits >= 8) { bits -= 8; bytes.push((buf >> bits) & 0xff); }
  }
  const out = [];
  for (let i = 0; i < count && (i + 1) * 4 <= bytes.length; i++) {
    const o = i * 4;
    out.push((bytes[o] | (bytes[o + 1] << 8) | (bytes[o + 2] << 16) | (bytes[o + 3] << 24)) >>> 0);
  }
  return out;
}
function run(argv) {
  const max = 16;
  const data = $.NSMutableData.dataWithLength(max * 4);
  const cnt = Ref();
  let ids = [];
  if ($.CGGetOnlineDisplayList(max, data.mutableBytes, cnt) === 0 && cnt[0] > 0) {
    const n = Math.min(cnt[0], max);
    ids = decodeU32LE(ObjC.unwrap(data.base64EncodedStringWithOptions(0)), n);
  }
  const main = $.CGMainDisplayID();
  if (ids.indexOf(main) < 0) ids.push(main);
  let d = 0;
  for (let i = 0; i < ids.length; i++) {
    if ($.CGDisplayIsBuiltin(ids[i])) { d = ids[i]; break; }
  }
  if (!d) return 'none';
  if (argv && argv.length) { return $.DisplayServicesSetBrightness(d, parseFloat(argv[0])) === 0 ? 'set' : 'failed'; }
  const p = Ref(); return $.DisplayServicesGetBrightness(d, p) === 0 ? String(p[0]) : 'failed';
}`

func (h MacHost) jxaScript(ctx context.Context, script string, args ...string) (string, error) {
	bin := or(h.osascriptPath, "/usr/bin/osascript")
	cmd := append([]string{bin, "-l", "JavaScript", "-e", script}, args...)
	if h.osascriptPath == "" {
		cmd = asUser(or(h.GUIUser, h.ConsoleUser(ctx)), cmd)
	}
	out, err := output(ctx, cmd[0], cmd[1:]...)
	return strings.TrimSpace(out), err
}

func (h MacHost) readBrightness(ctx context.Context, script string) (float64, bool, error) {
	out, err := h.jxaScript(ctx, script)
	switch {
	case err != nil:
		return 0, false, err
	case out == "none":
		return 0, false, nil
	}
	v, err := strconv.ParseFloat(out, 64)
	if err != nil {
		return 0, false, errors.New("no backlight level from DisplayServices")
	}
	return v, true, nil
}

func (h MacHost) writeBrightness(ctx context.Context, script string, v float64) error {
	out, err := h.jxaScript(ctx, script, strconv.FormatFloat(v, 'f', 3, 64))
	if err == nil && out != "set" {
		err = errors.New("DisplayServices did not set the backlight")
	}
	return err
}

func (h MacHost) Brightness(ctx context.Context) (float64, bool, error) {
	return h.readBrightness(ctx, brightnessJXA)
}

func (h MacHost) SetBrightness(ctx context.Context, v float64) error {
	return h.writeBrightness(ctx, brightnessJXA, v)
}

func (h MacHost) BuiltinBrightness(ctx context.Context) (float64, bool, error) {
	return h.readBrightness(ctx, builtinBrightnessJXA)
}

func (h MacHost) SetBuiltinBrightness(ctx context.Context, v float64) error {
	return h.writeBrightness(ctx, builtinBrightnessJXA, v)
}

// KeepDisplayAwake starts caffeinate (-u wakes the display, -d prevents
// display sleep, -i prevents idle sleep, -w <pid> ties lifetime to the runner)
// until release is called. release returns an error if caffeinate exited early.
func (h MacHost) KeepDisplayAwake(ctx context.Context) (func() error, error) {
	bin := or(h.caffeinatePath, "/usr/bin/caffeinate")
	cmd := exec.CommandContext(ctx, bin, "-u", "-d", "-i", "-w", strconv.Itoa(os.Getpid()))
	if err := cmd.Start(); err != nil {
		return nil, err
	}
	done := make(chan error, 1)
	go func() { done <- cmd.Wait() }()
	return func() error {
		select {
		case err := <-done:
			return fmt.Errorf("caffeinate exited before release: %v", err)
		default:
		}
		if cmd.Process != nil {
			_ = cmd.Process.Signal(syscall.SIGTERM)
			select {
			case <-done:
			case <-time.After(2 * time.Second):
				_ = cmd.Process.Kill()
				<-done
			}
		}
		return nil
	}, nil
}

// displayStateJXA scans all online displays (CGGetOnlineDisplayList plus
// CGMainDisplayID) to locate the built-in panel even when an external monitor
// is primary, then reads CGDisplayIsAsleep and DisplayServicesGetBrightness.
const displayStateJXA = `ObjC.import('CoreGraphics');
ObjC.import('Foundation');
$.NSBundle.bundleWithPath('/System/Library/PrivateFrameworks/DisplayServices.framework').load;
ObjC.bindFunction('DisplayServicesGetBrightness', ['int', ['unsigned int', 'float *']]);
ObjC.bindFunction('CGGetOnlineDisplayList', ['int', ['unsigned int', 'void *', 'unsigned int *']]);
function decodeU32LE(b64, count) {
  const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const bytes = [];
  let buf = 0, bits = 0;
  for (let i = 0; i < b64.length; i++) {
    const v = abc.indexOf(b64[i]);
    if (v < 0) continue;
    buf = (buf << 6) | v;
    bits += 6;
    if (bits >= 8) { bits -= 8; bytes.push((buf >> bits) & 0xff); }
  }
  const out = [];
  for (let i = 0; i < count && (i + 1) * 4 <= bytes.length; i++) {
    const o = i * 4;
    out.push((bytes[o] | (bytes[o + 1] << 8) | (bytes[o + 2] << 16) | (bytes[o + 3] << 24)) >>> 0);
  }
  return out;
}
function run() {
  const max = 16;
  const data = $.NSMutableData.dataWithLength(max * 4);
  const cnt = Ref();
  let ids = [];
  if ($.CGGetOnlineDisplayList(max, data.mutableBytes, cnt) === 0 && cnt[0] > 0) {
    const n = Math.min(cnt[0], max);
    ids = decodeU32LE(ObjC.unwrap(data.base64EncodedStringWithOptions(0)), n);
  }
  const main = $.CGMainDisplayID();
  if (ids.indexOf(main) < 0) ids.push(main);
  let builtin = 0;
  for (let i = 0; i < ids.length; i++) {
    if ($.CGDisplayIsBuiltin(ids[i])) { builtin = ids[i]; break; }
  }
  if (!builtin) return 'none';
  const asleep = $.CGDisplayIsAsleep(builtin) ? 1 : 0;
  const p = Ref();
  const ok = $.DisplayServicesGetBrightness(builtin, p) === 0;
  return (asleep ? 'asleep' : 'awake') + ' ' + (ok ? String(p[0]) : 'unknown');
}`

func (h MacHost) DisplayState(ctx context.Context) (DisplayInfo, error) {
	bin := or(h.osascriptPath, "/usr/bin/osascript")
	cmd := []string{bin, "-l", "JavaScript", "-e", displayStateJXA}
	if h.osascriptPath == "" {
		cmd = asUser(or(h.GUIUser, h.ConsoleUser(ctx)), cmd)
	}
	out, err := output(ctx, cmd[0], cmd[1:]...)
	if err != nil {
		return DisplayInfo{}, err
	}
	return parseDisplayState(out)
}

func parseDisplayState(out string) (DisplayInfo, error) {
	s := strings.TrimSpace(out)
	if s == "none" {
		return DisplayInfo{HasBuiltin: false}, nil
	}
	fields := strings.Fields(s)
	if len(fields) != 2 || (fields[0] != "awake" && fields[0] != "asleep") {
		return DisplayInfo{}, fmt.Errorf("unexpected display state %q", s)
	}
	info := DisplayInfo{HasBuiltin: true, Awake: fields[0] == "awake"}
	if fields[1] != "unknown" {
		v, err := strconv.ParseFloat(fields[1], 64)
		if err != nil {
			return DisplayInfo{}, fmt.Errorf("invalid display brightness %q", fields[1])
		}
		info.HasBrightness = true
		info.Brightness = v
	}
	return info, nil
}

var (
	reIORegExternal = regexp.MustCompile(`"ExternalConnected"\s*=\s*(Yes|No)`)
	reIORegCharging = regexp.MustCompile(`"IsCharging"\s*=\s*(Yes|No)`)
	reIORegVoltage  = regexp.MustCompile(`"Voltage"\s*=\s*(\d+)`)
	reIORegInstAmp  = regexp.MustCompile(`"InstantAmperage"\s*=\s*(-?\d+)`)
	reIORegAmp      = regexp.MustCompile(`"Amperage"\s*=\s*(-?\d+)`)
)

// BatteryDischargeWatts reads whole-Mac battery discharge power from
// AppleSmartBattery via ioreg (unprivileged). Returns ok=false on AC or when
// not discharging.
func (h MacHost) BatteryDischargeWatts(ctx context.Context) (float64, bool, error) {
	bin := or(h.ioregPath, "/usr/sbin/ioreg")
	out, err := output(ctx, bin, "-rn", "AppleSmartBattery")
	if err != nil {
		return 0, false, err
	}
	return parseSmartBatteryDischarge(out)
}

// parseSignedInt64 parses either a signed integer ("-500") or the unsigned
// 64-bit two's-complement form ioreg emits for negative values
// (e.g. "18446744073709551116" for -500 mA).
func parseSignedInt64(s string) (int64, error) {
	if strings.HasPrefix(s, "-") {
		return strconv.ParseInt(s, 10, 64)
	}
	u, err := strconv.ParseUint(s, 10, 64)
	if err != nil {
		return 0, err
	}
	return int64(u), nil
}

func parseSmartBatteryDischarge(out string) (float64, bool, error) {
	if !strings.Contains(out, "AppleSmartBattery") {
		return 0, false, nil
	}
	if m := reIORegExternal.FindStringSubmatch(out); m != nil && m[1] == "Yes" {
		return 0, false, nil
	}
	if m := reIORegCharging.FindStringSubmatch(out); m != nil && m[1] == "Yes" {
		return 0, false, nil
	}
	vm := reIORegVoltage.FindStringSubmatch(out)
	am := reIORegInstAmp.FindStringSubmatch(out)
	if am == nil {
		am = reIORegAmp.FindStringSubmatch(out)
	}
	if vm == nil || am == nil {
		return 0, false, nil
	}
	mv, err1 := strconv.ParseInt(vm[1], 10, 64)
	ma, err2 := parseSignedInt64(am[1])
	if err1 != nil || err2 != nil || mv <= 0 || ma >= 0 || ma == math.MinInt64 {
		return 0, false, nil
	}
	// Voltage is in mV, InstantAmperage is negative mA when discharging.
	w := float64(mv) * float64(-ma) / 1e6
	if w <= 0 || w >= 1000 {
		return 0, false, nil
	}
	return w, true, nil
}

// Temperature: macOS gives its sensors to no command without powermetrics,
// which is not used, so the cool-down is the fixed one.
func (MacHost) Temperature(context.Context) (float64, bool) { return 0, false }

func (MacHost) Disk(path string) (uint64, uint64, error) {
	var st syscall.Statfs_t
	if err := syscall.Statfs(path, &st); err != nil {
		return 0, 0, err
	}
	bs := uint64(st.Bsize)
	return st.Blocks * bs, st.Bavail * bs, nil
}

var reDiskSize = regexp.MustCompile(`<key>(?:TotalSize|Size)</key>\s*<integer>(\d+)</integer>`)

// SSD is the whole internal disk's size from diskutil, the disk Apple
// Silicon boots from.
func (MacHost) SSD(ctx context.Context) (uint64, error) {
	out, err := output(ctx, "/usr/sbin/diskutil", "info", "-plist", "disk0")
	if err != nil {
		return 0, err
	}
	m := reDiskSize.FindStringSubmatch(out)
	if m == nil {
		return 0, errors.New("no disk size from diskutil")
	}
	return strconv.ParseUint(m[1], 10, 64)
}

// asUser runs cmd in user's desktop session when the runner is root (the
// LaunchDaemon): a browser or the backlight needs the window server.
func asUser(name string, cmd []string) []string {
	if name == "" || os.Geteuid() != 0 {
		return cmd
	}
	u, err := user.Lookup(name)
	if err != nil {
		return cmd
	}
	return append([]string{"/bin/launchctl", "asuser", u.Uid, "/usr/bin/sudo", "-H", "-u", name}, cmd...)
}

// chownTo gives path to user, when the runner is root.
func chownTo(name, path string) error {
	if name == "" || os.Geteuid() != 0 {
		return nil
	}
	u, err := user.Lookup(name)
	if err != nil {
		return fmt.Errorf("the user the browser runs as: %w", err)
	}
	uid, _ := strconv.Atoi(u.Uid)
	gid, _ := strconv.Atoi(u.Gid)
	return os.Chown(path, uid, gid)
}
