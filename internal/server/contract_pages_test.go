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
func formJSON(route, page string) pageToday {
	method, path, _ := strings.Cut(route, " ")
	return pageToday{route: route, page: page, calls: []string{method + " /api" + path}, browserOnly: true}
}

// pagesToday is every page route labd serves, each with what takes its
// place: the checklist that nothing is lost when the lab's web serves the
// pages. A page route without a row here fails the contract's test.
var pagesToday = []pageToday{
	// Results, for anyone.
	{route: "GET /{$}", page: "/", calls: []string{"GET /api/home", "GET /api/v1/matrix.json"}},
	{route: "GET /matrix", page: "/results", calls: []string{"GET /api/matrix", "GET /api/v1/matrix.json"}},
	{route: "GET /gaps", page: "/results/gaps", calls: []string{"GET /api/gaps"}},
	{route: "GET /features", page: "/results/features", calls: []string{"GET /api/features"}},
	{route: "GET /features/{id}", page: "/results/features/{id}", calls: []string{"GET /api/features/{id}"}},
	{route: "GET /models", page: "/results/models", calls: []string{"GET /api/models"}},
	{route: "GET /models/{board}", page: "/results/models/{board}", calls: []string{"GET /api/models/{board}"}},
	{route: "GET /aurora", page: "/results/aurora", calls: []string{"GET /api/aurora", "GET /api/v1/aurora.json"}},
	{route: "GET /candidates", page: "/candidates", calls: []string{"GET /api/candidates"}},
	{route: "GET /candidates/{set}", page: "/candidates/{set}", calls: []string{"GET /api/candidates/{set}"}},
	{route: "GET /performance", page: "/performance", calls: []string{"GET /api/performance", "GET /api/v1/performance.json"}},
	{route: "GET /performance/{board}/{cores}", page: "/performance/{board}/{cores}", calls: []string{"GET /api/performance/{board}/{cores}", "GET /api/v1/performance.json"}},
	{route: "GET /benchmarks", page: "/performance", note: "It moved to /performance: the web sends its visitors on."},
	{route: "GET /data", page: "/results/data", calls: []string{"GET /api/data"}},
	{route: "GET /status", calls: []string{"GET /api/status"}, page: "/status"},

	// Reports.
	{route: "GET /reports", page: "/results/reports", calls: []string{"GET /api/results/reports", "GET /api/v1/reports.json", "GET /api/reports"}},
	{route: "GET /reports/{id}", page: "/results/reports/{id}", calls: []string{"GET /api/results/reports/{id}", "GET /api/reports/{id}"}},
	{route: "GET /reports/{id}/deletion", page: "labd keeps the deletion confirmation", note: "labd keeps it: the one browser page it still serves."},
	{route: "POST /reports/{id}/deletion", page: "labd keeps the deletion confirmation", note: "labd keeps it: the deletion page's confirmation."},
	{route: "POST /reports/{id}", page: "labd keeps the deletion confirmation", note: "The confirmation as a deletion page opened before sent it: labd takes it for as long as the report's address is its own to answer."},
	formJSON("POST /reports/{id}/hide", "Results · reports · hide"),
	formJSON("POST /reports/{id}/show", "Results · reports · show"),
	formJSON("POST /reports/{id}/delete", "Results · reports · delete"),

	// Signing in.
	{route: "GET /sign-in", page: "/sign-in", tickets: []int{144}, note: "Sign-in is the web's own."},
	{route: "GET /auth/github/callback", page: "/sign-in", tickets: []int{144}, note: "Sign-in is the web's own."},
	{route: "POST /sign-out", page: "Account menu · Sign out", tickets: []int{144}, note: "Sign-in is the web's own."},
	{route: "GET /sign-in/mac/{id}", page: "/sign-in/mac/{id}", calls: []string{"GET /api/sign-in/mac/{id}", "POST /api/sign-in/mac/{id}/approve"}, tickets: []int{162}, browserOnly: true},

	// A person's own account. Who the person is to the lab is for `lab` and
	// MCP too; the rest is the person's alone.
	{route: "GET /me", page: "/me", calls: []string{"GET /api/me", "GET /api/me/account"}, browserOnly: true, either: []string{"GET /api/me"}},
	formJSON("POST /me/tokens", "My account · Make a Lab token"),
	formJSON("POST /me/tokens/{token}/renew", "My account · tokens/renew"),
	formJSON("POST /me/tokens/{token}/revoke", "My account · tokens/revoke"),
	formJSON("POST /me/macs/{signin}/sign-out", "My account · macs/sign-out"),
	formJSON("POST /me/sign-out-everywhere", "My account · sign-out-everywhere"),
	formJSON("POST /me/end-all-access", "My account · end-all-access"),
	formJSON("POST /me/forget", "My account · Ask to be forgotten"),

	// Lending a Mac, and the terms.
	{route: "GET /terms", page: "/terms", calls: []string{"GET /api/terms"}},
	{route: "GET /lend", page: "/lend", calls: []string{"GET /api/lend"}},
	formJSON("POST /lend/request", "Lend a Mac · request"),
	formJSON("POST /lend/request/withdraw", "Lend a Mac · request/withdraw"),
	formJSON("GET /lend/confirm", "/lend/confirm"),
	formJSON("POST /lend/confirm", "Lend a Mac · confirm"),
	formJSON("POST /lend/confirm/approve", "Lend a Mac · confirm/approve"),
	formJSON("POST /lend/confirm/cancel", "Lend a Mac · confirm/cancel"),
	formJSON("POST /my-macs/accept-terms", "My Macs · accept-terms"),

	// A Volunteer's own Macs, a card each.
	{route: "GET /my-macs", page: "/my-macs, or /fleet?show=mine for Team", calls: []string{"GET /api/my-macs"}, browserOnly: true},
	{route: "GET /my-macs/{name}", page: "My Macs · named card, or Fleet filtered to mine with the Mac anchor", note: "The link of a Notice, which leads to the Mac's card on My Macs: the web sends its visitors on."},
	formJSON("POST /my-macs/{name}/window", "My Macs · window"),
	formJSON("POST /my-macs/{name}/pause", "My Macs · pause"),
	formJSON("POST /my-macs/{name}/resume", "My Macs · resume"),
	formJSON("POST /my-macs/{name}/limit", "My Macs · limit"),
	formJSON("POST /my-macs/{name}/remove-limit", "My Macs · remove-limit"),
	formJSON("POST /my-macs/{name}/leave", "My Macs · leave"),
	formJSON("POST /my-macs/{name}/macos", "My Macs · macos"),
	formJSON("POST /my-macs/{name}/reports/{id}/delete", "My Macs · reports/delete"),
	{route: "POST /macs/{name}/macos/at-mac", page: "Fleet or Mac · at-mac", calls: []string{"POST /api/devices/{name}/macos/at-mac"}},
	{route: "POST /compares/{id}/done", page: "My Macs or job · Done", calls: []string{"POST /api/compares/{id}/done"}},

	// The fleet. With show=mine it is the viewer's own Macs, a card each as
	// on My Macs.
	{route: "GET /macs", page: "/fleet", calls: []string{"GET /api/macs", "GET /api/my-macs"}, browserOnly: true},
	{route: "GET /macs/{name}", page: "/macs/{name}", calls: []string{"GET /api/devices/{name}", "GET /api/devices/{name}/leases", "GET /api/devices/{name}/audit", "GET /api/devices/{name}/execs", "GET /api/devices/{name}/macos-runs", "GET /api/devices/{name}/screens", "GET /api/devices/{name}/screens/{file}", "GET /api/devices/{name}/logs", "POST /api/devices/{name}/screenshot", "GET /api/jobs", "GET /api/stream", "GET /api/macs/{name}", "GET /api/me"}},
	{route: "POST /macs/{name}/lease", page: "Fleet or Mac · lease", calls: []string{"POST /api/devices/{name}/lease"}},
	{route: "POST /macs/{name}/renew", page: "Fleet or Mac · renew", calls: []string{"POST /api/devices/{name}/lease"}},
	{route: "POST /macs/{name}/release", page: "Fleet or Mac · release", calls: []string{"DELETE /api/devices/{name}/lease"}},
	formJSON("POST /macs/{name}/hard-reset", "Fleet or Mac · Hard reset"),
	{route: "POST /macs/{name}/handle", page: "Fleet or Mac · handle", calls: []string{"PATCH /api/devices/{name}"}},
	{route: "POST /macs/{name}/counted", page: "Fleet or Mac · counted", calls: []string{"POST /api/devices/{name}/counted"}},
	{route: "POST /macs/{name}/window", page: "Fleet or Mac · window", calls: []string{"POST /api/macs/{name}/window"}},
	{route: "GET /boot", page: "/boot", calls: []string{"GET /api/boot", "GET /api/devices"}},
	{route: "POST /boot", page: "Boot · submit job", calls: []string{"POST /api/jobs"}},

	// Jobs and Compares.
	{route: "GET /jobs", page: "/jobs", calls: []string{"GET /api/jobs", "GET /api/job-list"}},
	{route: "GET /jobs/{id}", page: "/jobs/{id}", calls: []string{"GET /api/jobs/{id}/view", "GET /api/jobs/{id}/log", "GET /api/jobs/{id}", "GET /api/jobs/{id}/files/{name...}"}},
	{route: "POST /jobs/{id}/cancel", page: "Job · cancel", calls: []string{"POST /api/jobs/{id}/cancel"}},
	{route: "POST /jobs/{id}/retry", page: "Job · retry", calls: []string{"POST /api/jobs/{id}/retry"}},
	{route: "POST /jobs/{id}/publish", page: "Job · publish", calls: []string{"POST /api/jobs/{id}/publish"}},
	{route: "GET /compares", page: "/results/compares", calls: []string{"GET /api/compares", "GET /api/jobs"}},
	{route: "GET /compares/{id}", page: "/results/compares/{id}", calls: []string{"GET /api/compares/{id}", "GET /api/jobs/{id}"}},
	{route: "POST /compares/{id}/publish", page: "Results · compares · publish", calls: []string{"POST /api/compares/{id}/publish"}},

	// Builds and Releases.
	{route: "GET /builds", page: "/builds", calls: []string{"GET /api/builds"}},
	{route: "GET /builds/{id}", page: "/builds/{id}", calls: []string{"GET /api/builds/{id}", "GET /api/builds/{id}/log", "GET /api/builds/{id}/files/{name}", "GET /api/boot"}},
	{route: "POST /builds/{id}/cancel", page: "Build · Cancel", calls: []string{"POST /api/builds/{id}/cancel"}},
	{route: "GET /builds/sets", page: "/builds/sets", calls: []string{"GET /api/sets"}},
	{route: "GET /builds/sets/{name}", page: "/builds/sets/{name}", calls: []string{"GET /api/sets/{name}"}},
	{route: "GET /releases", page: "/releases", calls: []string{"GET /api/releases", "GET /api/installed"}},
	{route: "POST /releases/{release}/verdict", page: "Releases · verdict", calls: []string{"POST /api/installed/{release}/verdict"}},
	{route: "POST /releases/{release}/macs/{mac}/promote", page: "Releases · promote", calls: []string{"POST /api/installed/{release}/promote"}},

	// People and roles.
	{route: "GET /people", page: "/people", calls: []string{"GET /api/people", "GET /api/people/{id}"}, browserOnly: true},
	formJSON("POST /people/mark", "People · Mark as M team or Give an Invite"),
	formJSON("POST /people/{id}/m-team", "People · m-team"),
	formJSON("POST /people/{id}/m-team/remove", "People · m-team/remove"),
	formJSON("POST /people/{id}/maintainer", "People · maintainer"),
	formJSON("POST /people/{id}/maintainer/remove", "People · maintainer/remove"),
	formJSON("POST /people/{id}/request/approve", "People · request/approve"),
	formJSON("POST /people/{id}/request/decline", "People · request/decline"),
	formJSON("POST /people/{id}/cap", "People · cap"),
	formJSON("POST /people/{id}/block", "People · block"),
	formJSON("POST /people/{id}/unblock", "People · unblock"),
	formJSON("POST /people/{id}/forget", "People · forget"),
	formJSON("POST /people/{account}/end-all-access", "People · end-all-access"),
	formJSON("POST /people/{account}/tokens/{token}/revoke", "People · tokens/revoke"),
	formJSON("POST /people/{id}/macs/{signin}/sign-out", "People · macs/sign-out"),
	formJSON("POST /people/{id}/leases/{mac}/end", "People · leases/end"),
	formJSON("POST /people/{id}/enrollments/{mac}/end", "People · enrollments/end"),
}
