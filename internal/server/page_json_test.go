package server

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"github.com/omacom/omarchy-maclab/internal/api"
	"github.com/omacom/omarchy-maclab/internal/roles"
)

// The JSON of each page answers whom its page answers: builds and package
// sets Maintainers only, Releases the M team and up, candidates anyone; a
// person the page keeps out is told it is not there, as the page tells
// them. A page of a person's asks for a Web pass; a Lab token is refused.
func TestEachPagesJSONAnswersWhomItsPageDoes(t *testing.T) {
	l := newMeLab(t)
	maintainers := map[roles.Kind]bool{roles.Maintainer: true, roles.Admin: true}
	team := map[roles.Kind]bool{roles.MTeam: true, roles.Maintainer: true, roles.Admin: true}
	everyone := map[roles.Kind]bool{roles.SignedOut: true, roles.NoRole: true, roles.External: true, roles.MTeam: true, roles.Maintainer: true, roles.Admin: true}
	for _, c := range []struct {
		target string
		page   string
		opens  map[roles.Kind]bool
	}{
		{"/api/builds", "/builds", maintainers},
		{"/api/sets", "/builds/sets", maintainers},
		{"/api/compares", "/compares", maintainers},
		{"/api/releases", "/releases", team},
		{"/api/boot", "/boot", team},
		{"/api/macs/lab-mac", "/macs/lab-mac", team},
		{"/api/candidates", "/candidates", everyone},
		{"/api/home", "/", everyone},
		{"/api/matrix", "/matrix", everyone},
		{"/api/performance", "/performance", everyone},
	} {
		for _, kind := range roles.Kinds {
			var code int
			if kind == roles.SignedOut {
				code = l.withToken("", "GET", c.target, "").Code
			} else {
				code = l.withPass(l.key, l.id[kind], "GET", c.target, "").Code
			}
			page := http.StatusOK
			if b := l.as[kind]; b != nil {
				page = b.do("GET", c.page, "").Code
			} else if !c.opens[kind] {
				page = http.StatusForbidden
			}
			switch {
			case c.opens[kind] && (code != http.StatusOK || page != http.StatusOK):
				t.Errorf("%s: %s is answered %d and its page %d", c.target, kind, code, page)
			case !c.opens[kind] && code != http.StatusUnauthorized && code != http.StatusForbidden && code != http.StatusNotFound:
				t.Errorf("%s answers %s, whom %s keeps out (%d)", c.target, kind, c.page, page)
			}
		}
	}
	token := l.as[roles.Maintainer].makeToken("laptop", "90")
	for _, target := range []string{"/api/releases", "/api/boot", "/api/compares", "/api/macs/lab-mac"} {
		if w := l.withToken(token, "GET", target, ""); w.Code != http.StatusForbidden || !strings.Contains(w.Body.String(), personsOnly) {
			t.Errorf("%s with a Lab token: %d %s", target, w.Code, w.Body)
		}
	}
}

// A Mac's JSON holds what its page shows the person and no more: the
// Availability window's editor, with the Mac's enrollment, is the Admin's
// alone, and no answer carries the Mac's hostname.
func TestAMacsJSONIsWhatItsPageShowsThePerson(t *testing.T) {
	l := newMeLab(t)
	v := l.s.dev("lent-mac")
	v.mu.Lock()
	v.d.Facts.Hostname = "lent-mac-host"
	v.mu.Unlock()
	for _, kind := range []roles.Kind{roles.External, roles.MTeam, roles.Maintainer, roles.Admin} {
		w := l.withPass(l.key, l.id[kind], "GET", "/api/macs/lent-mac", "")
		if w.Code != http.StatusOK {
			t.Fatalf("%s: %d %s", kind, w.Code, w.Body)
		}
		var mac macPageData
		if err := json.Unmarshal(w.Body.Bytes(), &mac); err != nil {
			t.Fatal(err)
		}
		if mac.Mac.Name != "lent-mac" || mac.Admin != (kind == roles.Admin) {
			t.Errorf("%s is told of %q, Admin %v", kind, mac.Mac.Name, mac.Admin)
		}
		if editor := mac.Facts.DeviceID != "" || mac.Facts.Availability != nil; editor != (kind == roles.Admin) {
			t.Errorf("%s is given the window's editor: %v", kind, editor)
		}
		if strings.Contains(w.Body.String(), "lent-mac-host") {
			t.Errorf("%s is told the Mac's hostname", kind)
		}
	}
}

// A person cancels a build over JSON as on its page: the first ask changes
// nothing and answers the sentence to confirm, the second cancels. Only a
// Maintainer may; a Lab token cancels at once, as it always has.
func TestABuildsCancelAsksTwiceAsItsPageDoes(t *testing.T) {
	l := newMeLab(t)
	now := l.s.now()
	for _, id := range []string{"b-first", "b-token"} {
		if err := l.s.store.saveBuild(&api.Build{ID: id, Key: id, State: api.BuildQueued, Device: "lab-mac", Release: "7.2.0-lab1", AskedBy: "ravi", Created: now, Updated: now}); err != nil {
			t.Fatal(err)
		}
	}
	state := func(id string) api.BuildState {
		b, err := l.s.getBuild(id)
		if err != nil {
			t.Fatal(err)
		}
		return b.State
	}
	if w := l.withPass(l.key, lrGrace, "POST", "/api/builds/b-first/cancel", `{"confirm":true}`); w.Code != http.StatusForbidden {
		t.Errorf("an M team member canceling a build: %d %s", w.Code, w.Body)
	}
	w := l.withPass(l.key, maintainerID, "POST", "/api/builds/b-first/cancel", "")
	if w.Code != http.StatusOK || !strings.Contains(w.Body.String(), `"confirm":"Cancel: build b-first stops`) || state("b-first") != api.BuildQueued {
		t.Fatalf("the first Cancel: %d %s, the build %s", w.Code, w.Body, state("b-first"))
	}
	w = l.withPass(l.key, maintainerID, "POST", "/api/builds/b-first/cancel", `{"confirm":true}`)
	if w.Code != http.StatusOK || w.Body.String() != "{\"done\":true}\n" || state("b-first") != api.BuildCanceled {
		t.Fatalf("the second Cancel: %d %s, the build %s", w.Code, w.Body, state("b-first"))
	}
	token := l.as[roles.Maintainer].makeToken("laptop", "90")
	if w := l.withToken(token, "POST", "/api/builds/b-token/cancel", ""); w.Code != http.StatusOK || state("b-token") != api.BuildCanceled {
		t.Errorf("a Lab token's cancel: %d %s, the build %s", w.Code, w.Body, state("b-token"))
	}
}

// The Admin's change of a Mac's window over JSON is the Mac's page form:
// it names the enrollment the page showed, and a change without it, or for
// an enrollment that has ended, is refused as the form refuses it.
func TestAWindowChangeForAnEndedEnrollmentIsRefused(t *testing.T) {
	l := newMeLab(t)
	for _, body := range []string{`{"mode":"always"}`, `{"mode":"always","device_id":"d-before"}`} {
		w := l.withPass(l.key, ownerID, "POST", "/api/macs/lent-mac/window", body)
		if w.Code != http.StatusConflict || !strings.Contains(w.Body.String(), "This Mac's enrollment changed; reload the page and try again.") {
			t.Errorf("%s: %d %s", body, w.Code, w.Body)
		}
	}
	w := l.withPass(l.key, ownerID, "POST", "/api/macs/lent-mac/window", `{"mode":"always","device_id":"d-lent-mac"}`)
	if w.Code != http.StatusOK || w.Body.String() != "{\"done\":true}\n" {
		t.Errorf("a change for the Mac's own enrollment: %d %s", w.Code, w.Body)
	}
	if w := l.withPass(l.key, maintainerID, "POST", "/api/macs/lent-mac/window", `{"mode":"always","device_id":"d-lent-mac"}`); w.Code != http.StatusForbidden {
		t.Errorf("a Maintainer's change: %d %s", w.Code, w.Body)
	}
}
