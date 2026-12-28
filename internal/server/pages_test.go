package server

import (
	"testing"
)

const (
	nobodyID     = 2002
	maintainerID = 3003
)

func pagesLab(t *testing.T, config func(*Config)) *signInLab {
	t.Helper()
	l := newSignInLab(t, config)
	l.gh.AddUser(nobodyID, "nobody-yet")
	l.gh.AddUser(maintainerID, "ravi")
	return l
}

func (l *signInLab) signedIn(id int64) *browser {
	l.t.Helper()
	b := l.browser()
	b.mustSignIn(id)
	return b
}

func (s *Server) pendingRequests() int {
	return s.requestsToLendWaiting() + s.forgetRequestsWaiting()
}
