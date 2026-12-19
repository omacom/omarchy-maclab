package linkpages

import (
	"crypto/sha256"
	"encoding/base64"
	"net/http/httptest"
	"regexp"
	"strings"
	"testing"
)

func asked(t *testing.T, d Deletion) (string, *httptest.ResponseRecorder) {
	t.Helper()
	w := httptest.NewRecorder()
	if err := Ask(w, d); err != nil {
		t.Fatal(err)
	}
	return w.Body.String(), w
}

var lab = Lab{Home: "/maclab/", Terms: "/maclab/terms"}

var report = Deletion{Lab: lab, Action: "/maclab/reports/8c1f02ab/deletion", Model: "Apple MacBook Pro (16-inch, M2 Max, 2023)",
	Uploaded: "2026-09-26 03:04 UTC", Token: "q7Jx2mVtY0-deletion-secret_4Zk"}

func TestTheQuestionSendsTheSecretInItsFormAndNowhereElse(t *testing.T) {
	body, w := asked(t, report)
	for _, want := range []string{
		`<a href="/maclab/">Omarchy Mac Lab</a>`,
		"<h1>Delete this report?</h1>",
		"<p>This permanently removes the Apple MacBook Pro (16-inch, M2 Max, 2023) report uploaded 2026-09-26 03:04 UTC, with all its evidence. It can't be undone.</p>",
		`<form method="post" action="/maclab/reports/8c1f02ab/deletion">`,
		`<input type="hidden" name="token" value="q7Jx2mVtY0-deletion-secret_4Zk">`,
	} {
		if !strings.Contains(body, want) {
			t.Errorf("the page lacks %q:\n%s", want, body)
		}
	}
	if strings.Count(body, report.Token) != 1 || strings.Contains(body, "csrf_token") {
		t.Errorf("the secret is on the page more than once, or a signed-out visitor's form carries a session's token:\n%s", body)
	}
	for name, values := range w.Header() {
		if strings.Contains(strings.Join(values, "\n"), report.Token) {
			t.Errorf("the header %s carries the secret", name)
		}
	}
	signedIn := report
	signedIn.CSRF = "the-session-token"
	if body, _ := asked(t, signedIn); !strings.Contains(body, `<input type="hidden" name="csrf_token" value="the-session-token">`) {
		t.Errorf("a signed-in viewer's form lacks their session's token:\n%s", body)
	}
}

// Each page is whole in one answer: it is never kept, sends no referrer,
// loads nothing and runs nothing, and the one style it carries is the one
// its policy allows.
func TestThePagesLoadNothingAndAreNeverKept(t *testing.T) {
	done := httptest.NewRecorder()
	if err := Deleted(done, lab); err != nil {
		t.Fatal(err)
	}
	if body := done.Body.String(); !strings.Contains(body, "<h1>Report deleted</h1>\n<p>The report and its evidence have been removed.</p>") || strings.Contains(body, "<form") {
		t.Errorf("the page after the deletion:\n%s", body)
	}
	_, question := asked(t, report)
	for name, w := range map[string]*httptest.ResponseRecorder{"the question": question, "the page after the deletion": done} {
		body := w.Body.String()
		for header, want := range map[string]string{"Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "Content-Type": "text/html; charset=utf-8"} {
			if got := w.Header().Get(header); got != want {
				t.Errorf("%s: %s %q, want %q", name, header, got, want)
			}
		}
		styles := regexp.MustCompile(`(?s)<style>(.*?)</style>`).FindAllStringSubmatch(body, -1)
		if len(styles) != 1 {
			t.Fatalf("%s: %d style elements", name, len(styles))
		}
		sum := sha256.Sum256([]byte(styles[0][1]))
		if got, want := w.Header().Get("Content-Security-Policy"), "default-src 'none'; style-src 'sha256-"+base64.StdEncoding.EncodeToString(sum[:])+"'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"; got != want {
			t.Errorf("%s: Content-Security-Policy %q, want %q", name, got, want)
		}
		for _, never := range []string{"<script", "<link", "<img", "<iframe", " src=", " style=", "url(", "@import", "//"} {
			if strings.Contains(body, never) {
				t.Errorf("%s has %q:\n%s", name, never, body)
			}
		}
		if !strings.Contains(body, `<meta name="referrer" content="no-referrer">`) || !strings.Contains(body, `<a href="/maclab/">Omarchy Mac Lab</a>`) {
			t.Errorf("%s does not say it sends no referrer, or lacks the way home:\n%s", name, body)
		}
		// The footer of every page of the lab links its terms.
		if !strings.Contains(body, `<footer><a href="/maclab/terms">Terms</a></footer>`) || strings.Count(body, " href=") != 2 {
			t.Errorf("%s: its footer does not link the terms, or the page links more than home and the terms:\n%s", name, body)
		}
		if !strings.Contains(body, `<meta name="robots" content="noindex">`) {
			t.Errorf("%s does not keep itself out of a search engine's index:\n%s", name, body)
		}
		// The design's canvas, card and destructive colours.
		for _, colour := range []string{"#09090B", "#111214", "#FF7885"} {
			if !strings.Contains(styles[0][1], colour) {
				t.Errorf("%s: its style lacks %s", name, colour)
			}
		}
	}
}

// What a report says of its Mac is the uploader's to write: none of it is
// markup on the page.
func TestWhatAReportSaysIsNeverMarkup(t *testing.T) {
	hostile := report
	hostile.Model = `</p><script>alert(1)</script><img src=x onerror=alert(1)>`
	hostile.Uploaded = `"><script>alert(2)</script>`
	hostile.Token = `"><script>alert(3)</script>`
	hostile.CSRF = `"><script>alert(4)</script>`
	body, _ := asked(t, hostile)
	if strings.Contains(body, "<script") || strings.Contains(body, "<img") || strings.Count(body, "<input ") != 2 || strings.Count(body, "</p>") != 1 {
		t.Errorf("a report's words became markup:\n%s", body)
	}
}
