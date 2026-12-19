package contract

import (
	"encoding/json"
	"strings"
	"testing"
)

func answersOf(t *testing.T, texts ...string) []any {
	t.Helper()
	var answers []any
	for _, text := range texts {
		var v any
		if err := json.Unmarshal([]byte(text), &v); err != nil {
			t.Fatal(err)
		}
		answers = append(answers, v)
	}
	return answers
}

// Where no Go type tells a shape, the answers do: a member every answer
// has is required, one that some lack is told and is not, and a member is
// null where one answer had it so. The members are in the order of their
// names, and the shape stays open to what no answer had.
func TestTheShapeSeenIsWhatTheAnswersHaveBetweenThem(t *testing.T) {
	shape, err := Seen(answersOf(t,
		`{"license":{"id":"CC0-1.0"},"runs":2,"rows":[{"model":"a","build":null,"on":true},{"model":"b","build":{"id":"x"},"note":"n"}]}`,
		`{"license":{"id":"CC0-1.0"},"rows":[]}`), nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	same(t, "the shape seen", shape.YAML(), `type: object
properties:
  license:
    type: object
    properties:
      id:
        type: string
    required:
      - id
  rows:
    type: array
    items:
      type: object
      properties:
        build:
          type: [object, "null"]
          properties:
            id:
              type: string
          required:
            - id
        model:
          type: string
        note:
          type: string
        "on":
          type: boolean
      required:
        - build
        - model
  runs:
    type: number
required:
  - license
  - rows
`)
}

// A member that holds one thing per name, as a row holds a cell per
// feature, is told by what one of them is; a member passed on as it came is
// told by its kind alone. Each is named by its path, which passes through
// a list and through what is held per name.
func TestAMemberHeldPerNameAndOneThatIsPassedOnAsItCame(t *testing.T) {
	shape, err := Seen(answersOf(t,
		`{"rows":[{"cells":{"gpu":{"state":"works","machines":{"works":2}},"wifi":{"state":null,"machines":{}}},"report":{"checks":[1]}},
			{"cells":{},"report":{"schema_version":1}}]}`),
		[]string{"rows.cells", "rows.cells.machines"}, []string{"rows.report"})
	if err != nil {
		t.Fatal(err)
	}
	same(t, "the shape seen", shape.YAML(), `type: object
properties:
  rows:
    type: array
    items:
      type: object
      properties:
        cells:
          type: object
          additionalProperties:
            type: object
            properties:
              machines:
                type: object
                additionalProperties:
                  type: number
              state:
                type: [string, "null"]
            required:
              - machines
              - state
        report:
          type: object
      required:
        - cells
        - report
required:
  - rows
`)
}

// What no answer shows is not told: it is an error, which says what the
// answers lack.
func TestWhatNoAnswerShowsIsNotTold(t *testing.T) {
	for _, c := range []struct {
		answers        []string
		byName, asCame []string
		told           string
	}{
		{nil, nil, nil, "there is no answer to tell a shape from"},
		{[]string{`null`}, nil, nil, "the answer is null in every answer"},
		{[]string{`{"a":null}`, `{"a":null,"b":1}`}, nil, nil, "a is null in every answer"},
		{[]string{`{"rows":[{"list":[]}]}`}, nil, nil, "rows.list is empty in every answer"},
		{[]string{`{"sources":{}}`}, nil, nil, "sources has no member in any answer"},
		{[]string{`{"rows":[{"cells":{}}]}`}, []string{"rows.cells"}, nil, "rows.cells is empty in every answer"},
		{[]string{`{"rows":[{"cells":{"gpu":{"machines":{}}}}]}`}, []string{"rows.cells", "rows.cells.machines"}, nil, "rows.cells.machines is empty in every answer"},
		{[]string{`{"rows":[{"model":"a"}]}`}, []string{"rows.cells"}, nil, "no answer has members at rows.cells"},
		{[]string{`{"rows":[{"cells":"none"}]}`}, []string{"rows.cells"}, nil, "no answer has members at rows.cells"},
		{[]string{`{"rows":[{"model":"a"}]}`}, nil, []string{"rows.report"}, "no answer has anything at rows.report"},
	} {
		if _, err := Seen(answersOf(t, c.answers...), c.byName, c.asCame); err == nil || !strings.Contains(err.Error(), c.told) {
			t.Errorf("%s: %v, want %q", c.answers, err, c.told)
		}
	}
}

// The answers a shape was seen in conform to it, and so does one with a
// member none of them had. One that lost a member all of them had, or has
// one of another kind, does not.
func TestTheShapeSeenHoldsAnswersToWhatTheyAllHad(t *testing.T) {
	seen := []string{
		`{"reports":[{"id":"a","build":{"id":"b"},"mac_handle":null}],"filters":{"gen":"m2"}}`,
		`{"reports":[{"id":"c","mac_handle":"ada"}]}`,
	}
	shape, err := Seen(answersOf(t, seen...), []string{"filters"}, nil)
	if err != nil {
		t.Fatal(err)
	}
	for _, c := range []struct{ value, differs string }{
		{seen[0], ""},
		{seen[1], ""},
		{`{"reports":[],"more":true}`, ""},
		{`{"reports":[{"id":"a","mac_handle":null,"new":1}],"filters":{"tool":"0.2.0","kernel":"7.1"}}`, ""},
		{`null`, "is not object"},
		{`{"filters":{}}`, "member reports is missing"},
		{`{"reports":"none"}`, "member reports: none is not array"},
		{`{"reports":[{"mac_handle":null}]}`, "member reports: item 0: member id is missing"},
		{`{"reports":[{"id":"a","mac_handle":7}]}`, "member reports: item 0: member mac_handle: 7 is not string or null"},
		{`{"reports":[{"id":"a","mac_handle":null,"build":null}]}`, "member reports: item 0: member build: <nil> is not object"},
		{`{"reports":[],"filters":{"gen":2}}`, "member filters: member gen: 2 is not string"},
	} {
		err := Conforms(shape, nil, answersOf(t, c.value)[0])
		switch {
		case c.differs == "" && err != nil:
			t.Errorf("%s does not conform: %v", c.value, err)
		case c.differs != "" && (err == nil || !strings.Contains(err.Error(), c.differs)):
			t.Errorf("%s: %v, want %q", c.value, err, c.differs)
		}
	}
}

// A shape seen is told under a name, as a struct type is under its own,
// and a name is one shape's alone.
func TestAShapeSeenIsToldUnderAName(t *testing.T) {
	var shapes Shapes
	seen, err := Seen(answersOf(t, `{"rows":[1]}`), nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	ref, err := shapes.Tell("MatrixExport", seen)
	if err != nil {
		t.Fatal(err)
	}
	same(t, "the reference", ref.YAML(), "$ref: \"#/components/schemas/MatrixExport\"\n")
	same(t, "the shape under its name", shapes.Named().Get("MatrixExport").YAML(), seen.YAML())
	if err := Conforms(ref, shapes.Named(), answersOf(t, `{"rows":"none"}`)[0]); err == nil || !strings.Contains(err.Error(), "MatrixExport: member rows: none is not array") {
		t.Errorf("an answer of another shape: %v", err)
	}

	if _, err := shapes.Tell("MatrixExport", seen); err == nil || !strings.Contains(err.Error(), "two shapes would both be MatrixExport in the contract") {
		t.Errorf("a name told twice: %v", err)
	}
	if _, err := shapes.Of(plain{}); err != nil {
		t.Fatal(err)
	}
	if _, err := shapes.Tell("Plain", seen); err == nil || !strings.Contains(err.Error(), "two shapes would both be Plain in the contract") {
		t.Errorf("the name of a type: %v", err)
	}
	if _, err := shapes.Tell("Inner", seen); err != nil {
		t.Fatal(err)
	}
	if _, err := shapes.Of(inner{}); err == nil || !strings.Contains(err.Error(), "two shapes would both be Inner in the contract") {
		t.Errorf("a type of a name told already: %v", err)
	}
}
