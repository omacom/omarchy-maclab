package reports

import (
	"testing"

	"github.com/omacom/omarchy-maclab/catalogue"
)

func loaded(t *testing.T) *Catalogue {
	t.Helper()
	c, err := LoadCatalogue(catalogue.JSON)
	if err != nil {
		t.Fatal(err)
	}
	return c
}

func TestBoardChip(t *testing.T) {
	c := loaded(t)
	for board, want := range map[string]Chip{
		"j313":  {Generation: "M1", Name: "M1", Rank: 0, Row: "M1"},
		"j314s": {Generation: "M1", Name: "M1 Pro", Rank: 1, Row: "M1"},
		"j316c": {Generation: "M1", Name: "M1 Max", Rank: 2, Row: "M1"},
		"j375d": {Generation: "M1", Name: "M1 Ultra", Rank: 3, Row: "M1"},
		"j180d": {Generation: "M2", Name: "M2 Ultra", Rank: 3, Row: "M2"},
		"j514m": {Generation: "M3", Name: "M3 Max", Rank: 2, Row: "M3"},
		"j575d": {Generation: "M3", Name: "M3 Ultra", Rank: 3, Row: "M3"},
		"j614c": {Generation: "M4", Name: "M4 Max", Rank: 2, Row: "M4"},
		"j714s": {Generation: "M5", Name: "M5 Pro", Rank: 1, Row: "M5"},
		"j714c": {Generation: "M5", Name: "M5 Max", Rank: 2, Row: "M5"},
		"j716c": {Generation: "M5", Name: "M5 Max", Rank: 2, Row: "M5"},
		"j775c": {Generation: "M5", Name: "M5 Max", Rank: 2, Row: "M5"},
		"j775d": {Generation: "M5", Name: "M5 Ultra", Rank: 3, Row: "M5"},
		"j873g": {Generation: "M6", Name: "M6", Rank: 0, Row: "M6"},
		"j700":  {Generation: "A18", Name: "A18 Pro", Rank: 1, Row: "Neo (A18 Pro)"},
	} {
		got, ok := c.BoardChip(board)
		if !ok || got != want {
			t.Errorf("BoardChip(%q) = %+v, %v; want %+v", board, got, ok, want)
		}
	}
	if _, ok := c.BoardChip("j999"); ok {
		t.Error("a board the catalogue lacks has a Chip")
	}
	if _, ok := c.BoardChip(""); ok {
		t.Error("no board has a Chip")
	}
}

// Every board of the catalogue has a Chip and a picture, so none drops out
// of Macs when a Mac of it joins.
func TestEveryBoardHasChipAndPicture(t *testing.T) {
	c := loaded(t)
	boards := c.Boards()
	if boards == nil || len(boards.keys) == 0 {
		t.Fatal("the catalogue has no boards")
	}
	for _, board := range boards.keys {
		chip, ok := c.BoardChip(board)
		if !ok || chip.Name == "" || chip.Row == "" || chip.Rank < 0 || chip.Rank > 3 {
			t.Errorf("%s: Chip %+v, %v", board, chip, ok)
		}
		if p := c.BoardPicture(board); !validPicture(p) || p == "unknown" {
			t.Errorf("%s: picture %q", board, p)
		}
	}
}

func validPicture(p string) bool {
	for _, known := range Pictures {
		if p == known {
			return true
		}
	}
	return false
}

func TestBoardPicture(t *testing.T) {
	c := loaded(t)
	for board, want := range map[string]string{
		"j313":  "air-m1",
		"j413":  "air-13",
		"j415":  "air-15",
		"j615":  "air-15",
		"j293":  "pro-13",
		"j493":  "pro-13",
		"j504":  "pro-14",
		"j314s": "pro-14",
		"j316c": "pro-16",
		"j700":  "neo",
		"j274":  "mini-flat",
		"j474s": "mini-flat",
		"j773g": "mini-cube",
		"j873g": "mini-cube",
		"j375d": "studio",
		"j180d": "pro-tower",
		"j456":  "imac",
		"j999":  "unknown",
		"":      "unknown",
	} {
		if got := c.BoardPicture(board); got != want {
			t.Errorf("BoardPicture(%q) = %q, want %q", board, got, want)
		}
	}
}

func TestChipRows(t *testing.T) {
	c := loaded(t)
	rows := c.ChipRows()
	var names []string
	for _, r := range rows {
		names = append(names, r.Row)
	}
	want := []string{"M1", "M2", "M3", "M4", "M5", "M6", "Neo (A18 Pro)"}
	if len(names) != len(want) {
		t.Fatalf("rows %v, want %v", names, want)
	}
	for i := range want {
		if names[i] != want[i] {
			t.Fatalf("rows %v, want %v", names, want)
		}
	}
	m4 := rows[3]
	if !m4.M || m4.Slots != [4]string{"M4", "M4 Pro", "M4 Max", "M4 Ultra"} || m4.Made != [4]bool{true, true, true, false} {
		t.Errorf("M4 row %+v", m4)
	}
	m5 := rows[4]
	if !m5.M || m5.Slots != [4]string{"M5", "M5 Pro", "M5 Max", "M5 Ultra"} || m5.Made != [4]bool{true, true, true, true} {
		t.Errorf("M5 row %+v", m5)
	}
	if neo := rows[6]; neo.M || neo.Slots[1] != "A18 Pro" || !neo.Made[1] {
		t.Errorf("Neo row %+v", neo)
	}
}

func TestChipForBoardAndAuroraT6050Separation(t *testing.T) {
	c := loaded(t)
	for _, tc := range []struct {
		board, soc, want string
	}{
		{"j714s", "t6050", "m5-pro-max"},
		{"j714c", "t6050", "m5-pro-max"},
		{"j716c", "t6050", "m5-pro-max"},
		{"j775c", "t6050", "m5-pro-max"},
		{"j714c", "t6051", "m5-pro-max"},
		{"j775d", "t6050", "m5-ultra"},
		{"j775d", "t6052", "m5-ultra"},
		{"j775d", "", ""},
		{"j416c", "t9999", ""},
		{"j999", "t6050", "m5-pro-max"},
	} {
		if got := c.ChipForBoard(tc.board, tc.soc); got != tc.want {
			t.Errorf("ChipForBoard(%q, %q) = %q, want %q", tc.board, tc.soc, got, tc.want)
		}
	}

	s := newShelf(t)
	m5Max := goldenWith(t, "m2-max-image2")
	m5Max.members["machine"].(*Object).set("board", "j714c").set("soc", "t6050").set("chip", "M5 Max").set("model", "Apple MacBook Pro (14-inch, M5 Max, 2026)")
	s.add(m5Max, "verified:max")

	m5Ultra := goldenWith(t, "m2-max-image2")
	m5Ultra.members["machine"].(*Object).set("board", "j775d").set("soc", "t6050").set("chip", "M5 Ultra").set("model", "Apple Mac Studio (M5 Ultra, 2026)")
	s.add(m5Ultra, "verified:ultra")

	aurora := s.published().Aurora()
	var keys []string
	for _, chip := range aurora.Chips() {
		keys = append(keys, chip.Key)
	}
	if len(keys) != 2 || keys[0] != "m5-pro-max" || keys[1] != "m5-ultra" {
		t.Fatalf("Aurora().Chips() = %v, want [m5-pro-max m5-ultra]", keys)
	}
	for _, chip := range aurora.Chips() {
		if chip.Key == "m5-pro-max" && (len(chip.Runs) != 1 || chip.Runs[0].Board() != "j714c") {
			t.Errorf("m5-pro-max runs = %d, want 1 j714c run", len(chip.Runs))
		}
		if chip.Key == "m5-ultra" && (len(chip.Runs) != 1 || chip.Runs[0].Board() != "j775d") {
			t.Errorf("m5-ultra runs = %d, want 1 j775d run", len(chip.Runs))
		}
	}
}
