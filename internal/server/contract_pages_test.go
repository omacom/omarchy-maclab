package server

import "strings"

// pageToday is one page route labd serves today, and what takes its place
// when the lab's web serves the pages.
type pageToday struct {
	route   string   // as it is registered
	calls   []string // the JSON routes that exist for it
	tickets []int    // the tickets that bring what they do not give yet
	note    string   // what becomes of a page that needs neither
	page    string   // the page of the web that takes its place
	// browserOnly is a page only a browser session reaches today: the JSON
	// that takes its place is called with a Web pass and never a Lab token,
	// but the routes of either, which `lab` or MCP is to call too.
	browserOnly bool
	either      []string
}

// browserOnly is a page route that has no JSON yet, so that only a browser
// session reaches what it does. The ticket named adds its JSON and writes
// the routes here; the contract's test holds them to the Web pass.
func browserOnly(route string, ticket int, calls ...string) pageToday {
	return pageToday{route: route, calls: calls, tickets: []int{ticket}, browserOnly: true}
}

// formJSON is a page's form that only a browser session reaches today, and
// its JSON route: the form's address under /api.
func formJSON(route string) pageToday {
	method, path, _ := strings.Cut(route, " ")
	return pageToday{route: route, calls: []string{method + " /api" + path}, browserOnly: true}
}

// pagesToday is every page route labd serves, each with what takes its
// place: the checklist that nothing is lost when the lab's web serves the
// pages. A page route without a row here fails the contract's test.
var pagesToday = []pageToday{
	// Results, for anyone.
	{route: "GET /{$}", calls: []string{"GET /api/home", "GET /api/v1/matrix.json"}},
	{route: "GET /matrix", calls: []string{"GET /api/matrix", "GET /api/v1/matrix.json"}},
	{route: "GET /gaps", calls: []string{"GET /api/gaps"}},
	{route: "GET /features", calls: []string{"GET /api/features"}},
	{route: "GET /features/{id}", calls: []string{"GET /api/features/{id}"}},
	{route: "GET /models", calls: []string{"GET /api/models"}},
	{route: "GET /models/{board}", calls: []string{"GET /api/models/{board}"}},
	{route: "GET /aurora", calls: []string{"GET /api/v1/aurora.json"}},
	{route: "GET /candidates", calls: []string{"GET /api/candidates"}},
	{route: "GET /candidates/{set}", calls: []string{"GET /api/candidates/{set}"}},
	{route: "GET /performance", calls: []string{"GET /api/performance", "GET /api/v1/performance.json"}},
	{route: "GET /performance/{board}/{cores}", calls: []string{"GET /api/performance/{board}/{cores}", "GET /api/v1/performance.json"}},
	{route: "GET /benchmarks", note: "It moved to /performance: the web sends its visitors on."},
	{route: "GET /data", calls: []string{"GET /api/data"}},
	{route: "GET /status", calls: []string{"GET /api/status"}, page: "/status"},

	// Reports.
	{route: "GET /reports", calls: []string{"GET /api/v1/reports.json", "GET /api/reports"}},
	{route: "GET /reports/{id}", calls: []string{"GET /api/reports/{id}"}},
	{route: "GET /reports/{id}/deletion", note: "labd keeps it: the one browser page it still serves."},
	{route: "POST /reports/{id}/deletion", note: "labd keeps it: the deletion page's confirmation."},
	{route: "POST /reports/{id}", note: "The confirmation as a deletion page opened before sent it: labd takes it for as long as the report's address is its own to answer."},
	formJSON("POST /reports/{id}/hide"),
	formJSON("POST /reports/{id}/show"),
	formJSON("POST /reports/{id}/delete"),

	// Signing in.
	{route: "GET /sign-in", tickets: []int{144}, note: "Sign-in is the web's own."},
	{route: "GET /auth/github/callback", tickets: []int{144}, note: "Sign-in is the web's own."},
	{route: "POST /sign-out", tickets: []int{144}, note: "Sign-in is the web's own."},
	{route: "GET /sign-in/mac/{id}", calls: []string{"GET /api/sign-in/mac/{id}", "POST /api/sign-in/mac/{id}/approve"}, tickets: []int{162}, browserOnly: true},

	// A person's own account. Who the person is to the lab is for `lab` and
	// MCP too; the rest is the person's alone.
	{route: "GET /me", calls: []string{"GET /api/me"}, tickets: []int{137}, browserOnly: true, either: []string{"GET /api/me"}},
	browserOnly("POST /me/tokens", 137),
	browserOnly("POST /me/tokens/{token}/renew", 137),
	browserOnly("POST /me/tokens/{token}/revoke", 137),
	browserOnly("POST /me/macs/{signin}/sign-out", 137),
	browserOnly("POST /me/sign-out-everywhere", 137),
	browserOnly("POST /me/end-all-access", 137),
	browserOnly("POST /me/forget", 137),

	// Lending a Mac, and the terms.
	{route: "GET /terms", tickets: []int{138}},
	{route: "GET /lend", tickets: []int{138}},
	browserOnly("POST /lend/request", 138),
	browserOnly("POST /lend/request/withdraw", 138),
	browserOnly("GET /lend/confirm", 138),
	browserOnly("POST /lend/confirm", 138),
	browserOnly("POST /lend/confirm/approve", 138),
	browserOnly("POST /lend/confirm/cancel", 138),
	browserOnly("POST /my-macs/accept-terms", 138),

	// A Volunteer's own Macs, a card each.
	{route: "GET /my-macs", calls: []string{"GET /api/my-macs"}, browserOnly: true},
	{route: "GET /my-macs/{name}", note: "The link of a Notice, which leads to the Mac's card on My Macs: the web sends its visitors on."},
	formJSON("POST /my-macs/{name}/window"),
	formJSON("POST /my-macs/{name}/pause"),
	formJSON("POST /my-macs/{name}/resume"),
	formJSON("POST /my-macs/{name}/limit"),
	formJSON("POST /my-macs/{name}/remove-limit"),
	formJSON("POST /my-macs/{name}/leave"),
	formJSON("POST /my-macs/{name}/macos"),
	formJSON("POST /my-macs/{name}/reports/{id}/delete"),
	{route: "POST /macs/{name}/macos/at-mac", calls: []string{"POST /api/devices/{name}/macos/at-mac"}},
	{route: "POST /compares/{id}/done", calls: []string{"POST /api/compares/{id}/done"}},

	// The fleet. With show=mine it is the viewer's own Macs, a card each as
	// on My Macs.
	{route: "GET /macs", calls: []string{"GET /api/macs", "GET /api/my-macs"}, browserOnly: true},
	{route: "GET /macs/{name}", calls: []string{"GET /api/devices/{name}", "GET /api/devices/{name}/leases", "GET /api/devices/{name}/audit", "GET /api/devices/{name}/execs", "GET /api/devices/{name}/macos-runs", "GET /api/devices/{name}/screens", "GET /api/devices/{name}/screens/{file}", "GET /api/devices/{name}/logs", "POST /api/devices/{name}/screenshot", "GET /api/jobs", "GET /api/stream", "GET /api/macs/{name}", "GET /api/me"}},
	{route: "POST /macs/{name}/lease", calls: []string{"POST /api/devices/{name}/lease"}},
	{route: "POST /macs/{name}/renew", calls: []string{"POST /api/devices/{name}/lease"}},
	{route: "POST /macs/{name}/release", calls: []string{"DELETE /api/devices/{name}/lease"}},
	{route: "POST /macs/{name}/hard-reset", calls: []string{"POST /api/devices/{name}/reset"}},
	{route: "POST /macs/{name}/handle", calls: []string{"PATCH /api/devices/{name}"}},
	{route: "POST /macs/{name}/counted", calls: []string{"POST /api/devices/{name}/counted"}},
	{route: "POST /macs/{name}/window", calls: []string{"POST /api/macs/{name}/window"}},
	{route: "GET /boot", calls: []string{"GET /api/boot", "GET /api/devices"}},
	{route: "POST /boot", calls: []string{"POST /api/jobs"}},

	// Jobs and Compares.
	{route: "GET /jobs", calls: []string{"GET /api/jobs"}},
	{route: "GET /jobs/{id}", calls: []string{"GET /api/jobs/{id}", "GET /api/jobs/{id}/files/{name...}"}},
	{route: "POST /jobs/{id}/cancel", calls: []string{"POST /api/jobs/{id}/cancel"}},
	{route: "POST /jobs/{id}/retry", calls: []string{"POST /api/jobs/{id}/retry"}},
	{route: "POST /jobs/{id}/publish", calls: []string{"POST /api/jobs/{id}/publish"}},
	{route: "GET /compares", calls: []string{"GET /api/compares", "GET /api/jobs"}},
	{route: "GET /compares/{id}", calls: []string{"GET /api/compares/{id}", "GET /api/jobs/{id}"}},
	{route: "POST /compares/{id}/publish", calls: []string{"POST /api/compares/{id}/publish"}},

	// Builds and Releases.
	{route: "GET /builds", calls: []string{"GET /api/builds"}},
	{route: "GET /builds/{id}", calls: []string{"GET /api/builds/{id}", "GET /api/builds/{id}/log", "GET /api/builds/{id}/files/{name}"}},
	{route: "POST /builds/{id}/cancel", calls: []string{"POST /api/builds/{id}/cancel"}},
	{route: "GET /builds/sets", calls: []string{"GET /api/sets"}},
	{route: "GET /builds/sets/{name}", calls: []string{"GET /api/sets/{name}"}},
	{route: "GET /releases", calls: []string{"GET /api/releases", "GET /api/installed"}},
	{route: "POST /releases/{release}/verdict", calls: []string{"POST /api/installed/{release}/verdict"}},
	{route: "POST /releases/{release}/macs/{mac}/promote", calls: []string{"POST /api/installed/{release}/promote"}},

	// People and roles.
	{route: "GET /people", calls: []string{"GET /api/people", "GET /api/people/{id}"}, browserOnly: true},
	formJSON("POST /people/mark"),
	formJSON("POST /people/{id}/m-team"),
	formJSON("POST /people/{id}/m-team/remove"),
	formJSON("POST /people/{id}/maintainer"),
	formJSON("POST /people/{id}/maintainer/remove"),
	formJSON("POST /people/{id}/request/approve"),
	formJSON("POST /people/{id}/request/decline"),
	formJSON("POST /people/{id}/cap"),
	formJSON("POST /people/{id}/block"),
	formJSON("POST /people/{id}/unblock"),
	formJSON("POST /people/{id}/forget"),
	formJSON("POST /people/{account}/end-all-access"),
	formJSON("POST /people/{account}/tokens/{token}/revoke"),
	formJSON("POST /people/{id}/macs/{signin}/sign-out"),
	formJSON("POST /people/{id}/leases/{mac}/end"),
	formJSON("POST /people/{id}/enrollments/{mac}/end"),
}
