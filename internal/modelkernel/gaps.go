package modelkernel

import "github.com/omacom/omarchy-maclab/internal/api"

// Reviewed hardware gaps for a specific packaged kernel and board.
// Every item cites the packaged kernel tag or an upstream Aurora issue.
// Gaps are scoped to the reviewed kernel package so later kernels do not
// inherit stale caveats, and they never imply that lab tests have run.
type boardGapKey struct {
	kernel, board string
}

var reviewedBoardGaps = map[boardGapKey][]api.BoardGap{
	{kernel: "7.3.0.aurora24-1", board: "j804"}: {
		{
			Area:   "Speakers",
			Detail: "Not supported yet in kernel 24; speaker amplifier nodes, sound card, and speaker protection are absent.",
			Source: "aurora-7.3.0-24 t8152-j804.dts (&i2c3); aurora-silicon/linux#7927",
		},
		{
			Area:   "Headphone jack",
			Detail: "Not supported yet in kernel 24; the CS42L84 jack codec is disabled pending AOP audio support.",
			Source: "aurora-7.3.0-24 t8152-j804.dts (jack_codec); aurora-silicon/linux#7927",
		},
		{
			Area:   "Microphone",
			Detail: "Not supported yet in kernel 24; AOP audio and built-in microphone nodes are absent.",
			Source: "aurora-7.3.0-24 t8152-j804.dts; aurora-silicon/linux#7927",
		},
		{
			Area:   "Camera",
			Detail: "Not supported yet in kernel 24; no ISP camera node or camera indicator is described (isp-secure-proxy stays disabled).",
			Source: "aurora-7.3.0-24 t8152-j804.dts, t8152.dtsi; aurora-silicon/linux#7927",
		},
		{
			Area:   "Built-in HDMI",
			Detail: "Built-in HDMI port stays dark on boot and on hotplug (DPTX link fault 22 on hotplug).",
			Source: "aurora-silicon/linux#8258; aurora-7.3.0-24 t8152-j804-dcpext.dtsi",
		},
	},
}

func applyKnownGaps(file *BoardFile, kernelVersion string) {
	gaps := reviewedBoardGaps[boardGapKey{kernel: kernelVersion, board: file.Board}]
	if len(gaps) == 0 {
		return
	}
	file.KnownGaps = append([]api.BoardGap(nil), gaps...)
}
