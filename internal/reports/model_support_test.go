package reports

import (
	"encoding/json"
	"testing"
)

func TestModelStartupFirmware(t *testing.T) {
	const stub = "stub firmware (not running sepOS): "
	for _, tc := range []struct {
		evidence []string
		want     string
	}{
		{[]string{"system firmware (sepOS proxy): 27.2", stub + "26.6.2"}, "26.6.2"},
		{[]string{"system firmware (sepOS proxy): 27.2"}, ""},
		{[]string{stub + "13.5", stub + "27.2"}, ""},
		{[]string{stub + "unavailable"}, ""},
		{[]string{stub + "27.2 extra data"}, ""},
	} {
		body, err := json.Marshal(map[string]any{"checks": []any{map[string]any{"id": "sep.attach", "kind": "automatic", "evidence": tc.evidence}}})
		if err != nil {
			t.Fatal(err)
		}
		r := Report{Body: body}
		run := Run{Report: &r, doc: r.Document()}
		if got := run.ModelStartupFirmware(); got != tc.want {
			t.Errorf("%q: got %q", tc.evidence, got)
		}
	}
}
