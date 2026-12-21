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
	formJSON("POST /reports/{id}/hide", "/results/reports · Hide"),
	formJSON("POST /reports/{id}/show", "/results/reports · Show"),
	formJSON("POST /reports/{id}/delete", "/results/reports · Delete"),

	// Signing in.
	{route: "GET /sign-in", page: "/sign-in", tickets: []int{144}, note: "Sign-in is the web's own."},
	{route: "GET /auth/github/callback", page: "/sign-in", tickets: []int{144}, note: "Sign-in is the web's own."},
	{route: "POST /sign-out", page: "Account menu · Sign out", tickets: []int{144}, note: "Sign-in is the web's own."},
	{route: "GET /sign-in/mac/{id}", page: "/sign-in/mac/{id}", calls: []string{"GET /api/sign-in/mac/{id}", "POST /api/sign-in/mac/{id}/approve"}, tickets: []int{162}, browserOnly: true},

	// A person's own account. Who the person is to the lab is for `lab` and
	// MCP too; the rest is the person's alone.
	{route: "GET /me", page: "/me", calls: []string{"GET /api/me", "GET /api/me/account"}, browserOnly: true, either: []string{"GET /api/me"}},
	formJSON("POST /me/tokens", "/me · Make a Lab token"),
	formJSON("POST /me/tokens/{token}/renew", "/me · Renew"),
	formJSON("POST /me/tokens/{token}/revoke", "/me · Revoke"),
	formJSON("POST /me/macs/{signin}/sign-out", "/me · Sign out"),
	formJSON("POST /me/sign-out-everywhere", "/me · Sign out everywhere"),
	formJSON("POST /me/end-all-access", "/me · End all access"),
	formJSON("POST /me/forget", "/me · Ask to be forgotten"),

	// Lending a Mac, and the terms.
	{route: "GET /terms", page: "/terms", calls: []string{"GET /api/terms"}},
	{route: "GET /lend", page: "/lend", calls: []string{"GET /api/lend"}},
	formJSON("POST /lend/request", "/lend · Send a Request to lend"),
	formJSON("POST /lend/request/withdraw", "/lend · Withdraw"),
	formJSON("GET /lend/confirm", "/lend/confirm"),
	formJSON("POST /lend/confirm", "/lend/confirm · Continue"),
	formJSON("POST /lend/confirm/approve", "/lend/confirm · Accept terms and lend this Mac"),
	formJSON("POST /lend/confirm/cancel", "/lend/confirm · Cancel"),
	formJSON("POST /my-macs/accept-terms", "/my-macs · Accept"),

	// A Volunteer's own Macs, a card each.
	{route: "GET /my-macs", page: "/my-macs, or /fleet?show=mine for Team", calls: []string{"GET /api/my-macs"}, browserOnly: true},
	{route: "GET /my-macs/{name}", page: "My Macs · named card, or Fleet filtered to mine with the Mac anchor", note: "The link of a Notice, which leads to the Mac's card on My Macs: the web sends its visitors on."},
	formJSON("POST /my-macs/{name}/window", "/my-macs · Save"),
	formJSON("POST /my-macs/{name}/pause", "/my-macs · Pause"),
	formJSON("POST /my-macs/{name}/resume", "/my-macs · Resume"),
	formJSON("POST /my-macs/{name}/limit", "/my-macs · Limit to Qualification"),
	formJSON("POST /my-macs/{name}/remove-limit", "/my-macs · Remove limit"),
	formJSON("POST /my-macs/{name}/leave", "/my-macs · Leave"),
	formJSON("POST /my-macs/{name}/macos", "/my-macs · Set up macOS"),
	formJSON("POST /my-macs/{name}/reports/{id}/delete", "/my-macs · Delete"),
	{route: "POST /macs/{name}/macos/at-mac", page: "/my-macs · I am at the Mac", calls: []string{"POST /api/devices/{name}/macos/at-mac"}},
	{route: "POST /compares/{id}/done", page: "/my-macs · Done", calls: []string{"POST /api/compares/{id}/done"}},

	// The fleet. With show=mine it is the viewer's own Macs, a card each as
	// on My Macs.
	{route: "GET /macs", page: "/fleet", calls: []string{"GET /api/macs", "GET /api/my-macs"}, browserOnly: true},
	{route: "GET /macs/{name}", page: "/macs/{name}", calls: []string{"GET /api/devices/{name}", "GET /api/devices/{name}/leases", "GET /api/devices/{name}/audit", "GET /api/devices/{name}/execs", "GET /api/devices/{name}/macos-runs", "GET /api/devices/{name}/screens", "GET /api/devices/{name}/screens/{file}", "GET /api/devices/{name}/logs", "POST /api/devices/{name}/screenshot", "GET /api/jobs", "GET /api/stream", "GET /api/macs/{name}", "GET /api/me"}},
	{route: "POST /macs/{name}/lease", page: "/macs/{name} · Take a Lease", calls: []string{"POST /api/devices/{name}/lease"}},
	{route: "POST /macs/{name}/renew", page: "/macs/{name} · Renew", calls: []string{"POST /api/devices/{name}/lease"}},
	{route: "POST /macs/{name}/release", page: "/macs/{name} · End the Lease", calls: []string{"DELETE /api/devices/{name}/lease"}},
	formJSON("POST /macs/{name}/hard-reset", "/macs/{name} · Hard reset"),
	{route: "POST /macs/{name}/handle", page: "/macs/{name} · Mark {name}'s handle", calls: []string{"PATCH /api/devices/{name}"}},
	{route: "POST /macs/{name}/counted", page: "/macs/{name} · Mark {name} Counted", calls: []string{"POST /api/devices/{name}/counted"}},
	{route: "POST /macs/{name}/window", page: "/macs/{name} · Save", calls: []string{"POST /api/macs/{name}/window"}},
	{route: "GET /boot", page: "/boot", calls: []string{"GET /api/boot", "GET /api/devices"}},
	{route: "POST /boot", page: "/boot · Boot it", calls: []string{"POST /api/jobs"}},

	// Jobs and Compares.
	{route: "GET /jobs", page: "/jobs", calls: []string{"GET /api/jobs", "GET /api/job-list"}},
	{route: "GET /jobs/{id}", page: "/jobs/{id}", calls: []string{"GET /api/jobs/{id}/view", "GET /api/jobs/{id}/log", "GET /api/jobs/{id}", "GET /api/jobs/{id}/files/{name...}"}},
	{route: "POST /jobs/{id}/cancel", page: "/jobs/{id} · Cancel", calls: []string{"POST /api/jobs/{id}/cancel"}},
	{route: "POST /jobs/{id}/retry", page: "/jobs/{id} · Retry", calls: []string{"POST /api/jobs/{id}/retry"}},
	{route: "POST /jobs/{id}/publish", page: "/jobs/{id} · Publish", calls: []string{"POST /api/jobs/{id}/publish"}},
	{route: "GET /compares", page: "/results/compares", calls: []string{"GET /api/compares", "GET /api/jobs"}},
	{route: "GET /compares/{id}", page: "/results/compares/{id}", calls: []string{"GET /api/compares/{id}", "GET /api/jobs/{id}"}},
	{route: "POST /compares/{id}/publish", page: "/results/compares/{id} · Publish", calls: []string{"POST /api/compares/{id}/publish"}},

	// Builds and Releases.
	{route: "GET /builds", page: "/builds", calls: []string{"GET /api/builds"}},
	{route: "GET /builds/{id}", page: "/builds/{id}", calls: []string{"GET /api/builds/{id}", "GET /api/builds/{id}/log", "GET /api/builds/{id}/files/{name}", "GET /api/boot"}},
	{route: "POST /builds/{id}/cancel", page: "/builds/{id} · Cancel", calls: []string{"POST /api/builds/{id}/cancel"}},
	{route: "GET /builds/sets", page: "/builds/sets", calls: []string{"GET /api/sets"}},
	{route: "GET /builds/sets/{name}", page: "/builds/sets/{name}", calls: []string{"GET /api/sets/{name}"}},
	{route: "GET /releases", page: "/releases", calls: []string{"GET /api/releases", "GET /api/installed"}},
	{route: "POST /releases/{release}/verdict", page: "/releases · Record qualified", calls: []string{"POST /api/installed/{release}/verdict"}},
	{route: "POST /releases/{release}/macs/{mac}/promote", page: "/releases · Promote", calls: []string{"POST /api/installed/{release}/promote"}},

	// People and roles.
	{route: "GET /people", page: "/people", calls: []string{"GET /api/people", "GET /api/people/{id}"}, browserOnly: true},
	formJSON("POST /people/mark", "/people · Give an Invite"),
	formJSON("POST /people/{id}/m-team", "/people · Mark as M team"),
	formJSON("POST /people/{id}/m-team/remove", "/people · Remove from M team"),
	formJSON("POST /people/{id}/maintainer", "/people · Make Maintainer"),
	formJSON("POST /people/{id}/maintainer/remove", "/people · Remove Maintainer"),
	formJSON("POST /people/{id}/request/approve", "/people · Approve"),
	formJSON("POST /people/{id}/request/decline", "/people · Decline"),
	formJSON("POST /people/{id}/cap", "/people · Raise cap"),
	formJSON("POST /people/{id}/block", "/people · Block"),
	formJSON("POST /people/{id}/unblock", "/people · Unblock"),
	formJSON("POST /people/{id}/forget", "/people · Forget"),
	formJSON("POST /people/{account}/end-all-access", "/people · End all access"),
	formJSON("POST /people/{account}/tokens/{token}/revoke", "/people · Revoke"),
	formJSON("POST /people/{id}/macs/{signin}/sign-out", "/people · Sign out"),
	formJSON("POST /people/{id}/leases/{mac}/end", "/people · End Lease"),
	formJSON("POST /people/{id}/enrollments/{mac}/end", "/people · End enrollment"),
}
