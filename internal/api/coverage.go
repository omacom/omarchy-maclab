package api

// CoverageQueue is a recommendation for a team member, never a reservation.
// Only the published evidence is shared between requests. Device names and
// availability are resolved when that person asks.
type CoverageQueue struct {
	Reconciled  string         `json:"reconciled_at"`
	Checked     string         `json:"fleet_checked_at"`
	Unavailable []string       `json:"unavailable_channels"`
	Items       []CoverageTask `json:"items"`
}

// CoverageTask groups gaps that can be investigated on the same Mac and build.
type CoverageTask struct {
	Channels    []string      `json:"channels"`
	Version     string        `json:"package_version"`
	Kernel      string        `json:"kernel"`
	Aura        string        `json:"aura,omitempty"`
	UBoot       string        `json:"uboot,omitempty"`
	BootPackage string        `json:"boot_package,omitempty"`
	Installer   string        `json:"installer,omitempty"`
	Board       string        `json:"board"`
	Model       string        `json:"model"`
	CPU         int           `json:"cpu_cores,omitempty"`
	GPU         int           `json:"gpu_cores,omitempty"`
	Bin         string        `json:"bin"`
	Reports     int           `json:"reports"`
	Gaps        []CoverageGap `json:"gaps"`
	Devices     []string      `json:"devices"`
	Blocked     string        `json:"blocked,omitempty"`
}

type CoverageGap struct {
	Feature     string   `json:"feature"`
	State       string   `json:"state"`
	Tentative   string   `json:"tentative,omitempty"`
	Condition   string   `json:"condition,omitempty"`
	NeedsPerson bool     `json:"needs_person,omitempty"`
	Sources     []string `json:"sources,omitempty"`
}
