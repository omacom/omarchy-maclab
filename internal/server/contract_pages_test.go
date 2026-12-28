package server

import (
	"fmt"
	"strings"

	"github.com/omacom/omarchy-maclab/internal/contract"
)

// Outside /api/ only health and the scripts are for programs. Every other
// registration, including a form submission, belongs in x-lab-pages.
func isPageRoute(pattern string) bool {
	switch pattern {
	case "GET /healthz", "GET /install", "GET /install/lab", "GET /join":
		return false
	}
	_, path, _ := strings.Cut(pattern, " ")
	return !strings.HasPrefix(path, "/api/")
}

func (l labdSays) pagesList() (*contract.Node, error) {
	pages := contract.List()
	for _, rt := range l.routes {
		if !isPageRoute(rt.pattern) {
			continue
		}
		if rt.reach != anyone {
			return nil, fmt.Errorf("page route %s is not public", rt.pattern)
		}
		pages.Add(contract.Map("route", rt.pattern, "access", "Anyone"))
	}
	return pages, nil
}

// These JSON routes are for a person at the web alone. Keep that rule
// independent of the page addresses and the Lab token allowlist.
var webPassOnly = []string{
	"POST /api/reports/{id}/hide",
	"POST /api/reports/{id}/show",
	"POST /api/reports/{id}/delete",
	"GET /api/sign-in/mac/{id}",
	"POST /api/sign-in/mac/{id}/approve",
	"GET /api/me/account",
	"POST /api/me/tokens",
	"POST /api/me/tokens/{token}/renew",
	"POST /api/me/tokens/{token}/revoke",
	"POST /api/me/macs/{signin}/sign-out",
	"POST /api/me/sign-out-everywhere",
	"POST /api/me/end-all-access",
	"POST /api/me/forget",
	"POST /api/lend/request",
	"POST /api/lend/request/withdraw",
	"GET /api/lend/confirm",
	"POST /api/lend/confirm",
	"POST /api/lend/confirm/approve",
	"POST /api/lend/confirm/cancel",
	"POST /api/my-macs/accept-terms",
	"GET /api/my-macs",
	"POST /api/me/globe",
	"POST /api/macs/{name}/boot",
	"POST /api/macs/{name}/globe",
	"POST /api/my-macs/{name}/window",
	"POST /api/my-macs/{name}/pause",
	"POST /api/my-macs/{name}/resume",
	"POST /api/my-macs/{name}/limit",
	"POST /api/my-macs/{name}/remove-limit",
	"POST /api/my-macs/{name}/leave",
	"POST /api/my-macs/{name}/macos",
	"POST /api/my-macs/{name}/reports/{id}/delete",
	"GET /api/macs",
	"POST /api/macs/{name}/hard-reset",
	"GET /api/people",
	"GET /api/people/{id}",
	"POST /api/people/mark",
	"POST /api/people/{id}/m-team",
	"POST /api/people/{id}/m-team/remove",
	"POST /api/people/{id}/maintainer",
	"POST /api/people/{id}/maintainer/remove",
	"POST /api/people/{id}/request/approve",
	"POST /api/people/{id}/request/decline",
	"POST /api/people/{id}/cap",
	"POST /api/people/{id}/block",
	"POST /api/people/{id}/unblock",
	"POST /api/people/{id}/forget",
	"POST /api/people/{account}/end-all-access",
	"POST /api/people/{account}/tokens/{token}/revoke",
	"POST /api/people/{id}/macs/{signin}/sign-out",
	"POST /api/people/{id}/leases/{mac}/end",
	"POST /api/people/{id}/enrollments/{mac}/end",
}
