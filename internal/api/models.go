package api

// ModelsData is the public portion of GET /api/models shared by the web
// and the CLI. The page also returns legacy tables the CLI does not need.
type ModelsData struct {
	Today     string
	Agreement int
	Channels  []ChannelKernel
	Support   []ModelSupport
}

// BoardGap records a reviewed hardware gap in a specific packaged kernel,
// cited from the kernel tag or an upstream Aurora issue. It is package
// context, never a lab test result.
type BoardGap struct {
	Area   string
	Detail string
	Source string `json:",omitempty"`
}

type BoardFile struct {
	Board, SoC, Model         string
	GPU, Display, WiFi, Sleep string
	DisplayEndpoint           string     `json:",omitempty"`
	KnownGaps                 []BoardGap `json:",omitempty"`
}

// ChannelKernel is the last package actually seen on a channel. Its
// SHA256 identifies the archive, including rebuilds with the same version.
// Aura is the channel's aura package version when present, and StartupRules
// reports whether the audited startup rules were applied to Trees.
type ChannelKernel struct {
	Channel, Version, Kernel, SHA256, Checked string
	Aura                                      string           `json:",omitempty"`
	UBoot                                     string           `json:",omitempty"`
	BootPackage                               string           `json:",omitempty"`
	BootSHA256                                string           `json:",omitempty"`
	PolicyPackage                             string           `json:",omitempty"`
	PolicySHA256                              string           `json:",omitempty"`
	Defaults                                  *InstallDefaults `json:",omitempty"`
	StartupRules                              bool
	Stale                                     bool
	Trees                                     []BoardFile
}

// InstallDefaults describes a fresh installation with no manual settings.
// Missing decisions are unknown. These never contribute to test evidence.
type InstallDefaults struct {
	Installer, Image, CatalogSHA256 string
	DeepSleep                       map[string]SleepDefault // board ID to reviewed stock profile
}

type SleepDefault struct {
	SoC, Firmware, State, Reason string
	ByCPU                        map[string]string `json:",omitempty"` // CPU core count to state when the board policy varies.
}

// ModelPoint is the end of one UTC upload day on one board. Retain the
// public IDs that actually contributed, never the machine keys or raw logs.
type ModelPoint struct {
	Day               string
	Reports, Verified int
	Latest            string
	Evidence          []ModelEvidence
}

type ModelEvidence struct {
	Feature, State, Tentative, Measurement string
	Verified                               bool
	Sources                                []string
	// WorkingSources excludes dissenting votes for loader repeat decisions.
	// The public report list still includes all contributing evidence.
	WorkingSources []string `json:"-"`
	// A working sink or biometric service alone cannot confirm playback or unlock.
	HandsOnSources []string `json:"-"`
}

type ModelSupport struct {
	Board, Name, SoC, Bin, ReferenceSince string
	Installer                             string               `json:",omitempty"`
	Configurations                        []ModelConfiguration `json:",omitempty"`
	Runs                                  []ModelRun
	History                               []ModelPoint
	Packages                              []ModelPackage
}

// ModelConfiguration is an exact CPU/GPU pair or an unmatched group for
// reports with incomplete or unrecognized counts. BoardHistory reuses the
// aggregate only if every report belongs to this group.
type ModelConfiguration struct {
	CPUCores     int `json:",omitempty"`
	GPUCores     int `json:",omitempty"`
	Bin          string
	BoardHistory bool `json:",omitempty"`
	History      []ModelPoint
	Packages     []ModelPackage
}

type ModelPackage struct {
	Version, Kernel string
	History         []ModelPoint
}

// CoreEvidence describes the best available count on each axis. A catalogue
// match is inferred, never a measurement in the signed document.
type CoreEvidence struct {
	CPUCores     int    `json:",omitempty"`
	GPUCores     int    `json:",omitempty"`
	CPUSource    string `json:",omitempty"`
	GPUSource    string `json:",omitempty"`
	CoreConflict bool   `json:",omitempty"`
}

type ModelRun struct {
	StartupFirmware string `json:",omitempty"`
	CoreEvidence
	ID, Day, Kernel, Package, Omarchy, Tool string
	Aura                                    string `json:",omitempty"`
	UBoot                                   string `json:",omitempty"`
	BootPackage                             string `json:",omitempty"`
	Verified                                bool
}
