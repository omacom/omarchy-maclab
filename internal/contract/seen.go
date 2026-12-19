package contract

import (
	"fmt"
	"slices"
	"sort"
)

// Seen is the shape the answers have between them, in the words of JSON
// Schema: the shape of JSON that no Go type tells. An answer is a JSON
// value as encoding/json reads one into an any. A member every answer has
// is required and one that some lack is not, a member may be null where an
// answer had it so, and the members are told in the order of their names.
// A number is a number, whole or not. The shape stays open: an answer may
// hold more than any of these did.
//
// byName are the members that hold one thing per name, as a row of the
// matrix holds a cell per feature: what one of them is, is told for all.
// asCame are the members passed on as they came, told by their kind alone.
// Each is named by its path ("rows.cells"), which passes through a list to
// the members of its items, and through a member of byName to the members
// of what it holds.
//
// What no answer shows cannot be told and is an error: a member that is
// null in every answer, a list or a member of byName that is empty in
// every one, and a path that leads to nothing.
func Seen(answers []any, byName, asCame []string) (*Node, error) {
	if len(answers) == 0 {
		return nil, fmt.Errorf("there is no answer to tell a shape from")
	}
	s := seeing{byName: byName, asCame: asCame, met: map[string]bool{}}
	shape, err := s.shape("", answers, false)
	if err != nil {
		return nil, err
	}
	for _, path := range byName {
		if !s.met[path] {
			return nil, fmt.Errorf("no answer has members at %s", path)
		}
	}
	for _, path := range asCame {
		if !s.met[path] {
			return nil, fmt.Errorf("no answer has anything at %s", path)
		}
	}
	return shape, nil
}

type seeing struct {
	byName, asCame []string
	met            map[string]bool
}

// shape is the shape of the values seen at a path. held are the things a
// member of byName holds, which are at the member's own path.
func (s *seeing) shape(at string, values []any, held bool) (*Node, error) {
	here := at
	if here == "" {
		here = "the answer"
	}
	var null, boolean, number, text, list bool
	var objects []map[string]any
	var items []any
	for _, v := range values {
		switch v := v.(type) {
		case nil:
			null = true
		case bool:
			boolean = true
		case float64:
			number = true
		case string:
			text = true
		case []any:
			list, items = true, append(items, v...)
		case map[string]any:
			objects = append(objects, v)
		default:
			return nil, fmt.Errorf("%s holds a %T, which encoding/json reads no JSON into", here, v)
		}
	}
	var kinds []string
	for _, k := range []struct {
		seen bool
		name string
	}{{len(objects) > 0, "object"}, {list, "array"}, {text, "string"}, {number, "number"}, {boolean, "boolean"}, {null, "null"}} {
		if k.seen {
			kinds = append(kinds, k.name)
		}
	}
	if len(kinds) == 1 && null {
		return nil, fmt.Errorf("%s is null in every answer", here)
	}
	shape := Map()
	if len(kinds) == 1 {
		shape.Set("type", kinds[0])
	} else {
		shape.Set("type", Flow(kinds...))
	}
	if !held && slices.Contains(s.asCame, at) {
		s.met[at] = true
		return shape, nil
	}
	switch {
	case len(objects) == 0:
	case !held && slices.Contains(s.byName, at):
		s.met[at] = true
		var all []any
		for _, o := range objects {
			for _, name := range namesOf(o) {
				all = append(all, o[name])
			}
		}
		if len(all) == 0 {
			return nil, fmt.Errorf("%s is empty in every answer", here)
		}
		one, err := s.shape(at, all, true)
		if err != nil {
			return nil, err
		}
		shape.Set("additionalProperties", one)
	default:
		names := namesOf(objects...)
		if len(names) == 0 {
			return nil, fmt.Errorf("%s has no member in any answer", here)
		}
		members, required := Map(), []string{}
		for _, name := range names {
			var had []any
			for _, o := range objects {
				if v, ok := o[name]; ok {
					had = append(had, v)
				}
			}
			under := name
			if at != "" {
				under = at + "." + name
			}
			member, err := s.shape(under, had, false)
			if err != nil {
				return nil, err
			}
			members.Set(name, member)
			if len(had) == len(objects) {
				required = append(required, name)
			}
		}
		shape.Set("properties", members)
		if len(required) > 0 {
			shape.Set("required", required)
		}
	}
	if list {
		if len(items) == 0 {
			return nil, fmt.Errorf("%s is empty in every answer", here)
		}
		item, err := s.shape(at, items, held)
		if err != nil {
			return nil, err
		}
		shape.Set("items", item)
	}
	return shape, nil
}

// namesOf are the member names the objects have between them, in order.
func namesOf(objects ...map[string]any) []string {
	var names []string
	for _, o := range objects {
		for name := range o {
			if !slices.Contains(names, name) {
				names = append(names, name)
			}
		}
	}
	sort.Strings(names)
	return names
}
