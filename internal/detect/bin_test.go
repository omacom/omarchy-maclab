package detect

import "testing"

func TestSoldCorePairs(t *testing.T) {
	for _, tc := range []struct {
		board string
		pairs [][2]int
	}{
		{"j314s", [][2]int{{8, 14}, {10, 14}, {10, 16}}},
		{"j414s", [][2]int{{10, 16}, {12, 19}}},
		{"j514m", [][2]int{{14, 30}}},
		{"j514c", [][2]int{{16, 40}}},
		{"j775d", [][2]int{{30, 64}, {36, 80}}},
		{"k114s", [][2]int{{15, 16}, {18, 20}}},
	} {
		variants := Configurations(tc.board)
		if len(variants) != len(tc.pairs) {
			t.Fatalf("%s: %v", tc.board, variants)
		}
		for i, v := range variants {
			if v.CPU != tc.pairs[i][0] || v.GPU != tc.pairs[i][1] {
				t.Errorf("%s: %v", tc.board, v)
			}
			if len(variants) > 1 && (v.Bin == "full") != (i == len(variants)-1) {
				t.Errorf("%s wrong bin %v", tc.board, v)
			}
		}
	}
}

func TestChipBin(t *testing.T) {
	for board, want := range map[string]string{
		"j293": "full", "j313": "mixed", "j514c": "full", "j514m": "binned",
		"j457": "binned", "j456": "full", "j700": "binned", "unknown": "unknown",
	} {
		if got := ChipBin(board); got != want {
			t.Errorf("%s: got %q, want %q", board, got, want)
		}
	}
	for board := range oneConfiguration {
		if bin := ChipBin(board); bin != "full" && bin != "binned" {
			t.Errorf("review the single configuration of %s", board)
		}
	}
}
