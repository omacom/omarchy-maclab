package server

import (
	"context"
	"io"
	"net/http"
	"sync/atomic"
	"time"
)

const formMax = 1 << 20

var formWait = 30 * time.Second

// liveBody is the body of a request that changes something and is no
// browser's form, sent by a signed-in browser or with a Lab token. A read
// answers only while live says the credential is there and its person has
// the role they had when the request was let in; otherwise it answers why
// not, and keeps it for answerCuts. What comes after a cut is not read, so
// the request does nothing with it.
type liveBody struct {
	io.ReadCloser
	live func() *bodyCut
	cut  atomic.Pointer[bodyCut]
}

func (b *liveBody) Read(p []byte) (int, error) {
	n, err := b.ReadCloser.Read(p)
	if why := b.live(); why != nil {
		b.cut.Store(why)
		return 0, why
	}
	return n, err
}

// bodyCut is why a body was cut on its way, and its answer. pass is what
// the web can do about a cut of a Web pass's body (webpass.go).
type bodyCut struct {
	code int
	why  string
	pass passRefusal
}

func (c *bodyCut) Error() string { return c.why }

type liveKey struct{}

// liveCheck is what tells whether the credential a change came with still
// stands as it was let in, and the body it cuts (liveBody), if any.
type liveCheck struct {
	live func() *bodyCut
	body *liveBody
}

// withLive is r carrying live (credentialCut), and its body read through it
// if it has one.
func withLive(r *http.Request, live func() *bodyCut) *http.Request {
	c := &liveCheck{live: live}
	if r.Body != nil && r.Body != http.NoBody {
		c.body = &liveBody{ReadCloser: r.Body, live: live}
		r.Body = c.body
	}
	return r.WithContext(context.WithValue(r.Context(), liveKey{}, c))
}

// credentialCut is why the credential the change r came with no longer
// stands as it was let in, read now, or nil, answered as its body would be
// cut (liveBody). A request that changes nothing, or none (nil), is not
// read again.
func credentialCut(r *http.Request) error {
	if r == nil {
		return nil
	}
	c, _ := r.Context().Value(liveKey{}).(*liveCheck)
	if c == nil {
		return nil
	}
	why := c.live()
	switch {
	case why == nil:
		return nil
	case c.body != nil:
		// answerCuts answers it, as a cut on the body's way.
		c.body.cut.Store(why)
		return why
	}
	return refuse(why.code, "%s", why.why)
}

// answerCuts answers a request whose body was cut on its way (see liveBody)
// with the cut's own answer, through refuse, whatever its handler makes of
// the failed read: a Block with the Blocked sentence, a revoked or ended
// credential with 401, a role lost with 403.
func (s *Server) answerCuts(h http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if b, ok := r.Body.(*liveBody); ok {
			w = &cutAnswer{ResponseWriter: w, s: s, r: r, body: b}
		}
		h.ServeHTTP(w, r)
	})
}

// cutAnswer is the writer of a request with a liveBody. Its first header
// written is the cut's answer once the body was cut; what the handler writes
// then is dropped.
type cutAnswer struct {
	http.ResponseWriter
	s           *Server
	r           *http.Request
	body        *liveBody
	wrote, drop bool
}

func (c *cutAnswer) WriteHeader(code int) {
	if c.wrote {
		return
	}
	c.wrote = true
	if why := c.body.cut.Load(); why != nil {
		c.drop = true
		if why.pass != "" {
			c.ResponseWriter.Header().Set(passRefusedHeader, string(why.pass))
		}
		c.s.refuse(c.ResponseWriter, c.r, why.code, "%s", why.why)
		return
	}
	c.ResponseWriter.WriteHeader(code)
}

func (c *cutAnswer) Write(p []byte) (int, error) {
	if !c.wrote {
		c.WriteHeader(http.StatusOK)
	}
	if c.drop {
		return len(p), nil
	}
	return c.ResponseWriter.Write(p)
}

// Flush flushes, for the handlers that ask the writer itself.
func (c *cutAnswer) Flush() {
	if !c.wrote {
		c.WriteHeader(http.StatusOK)
	}
	if c.drop {
		return
	}
	if f, ok := c.ResponseWriter.(http.Flusher); ok {
		f.Flush()
	}
}

// Unwrap lets http.ResponseController reach the writer below.
func (c *cutAnswer) Unwrap() http.ResponseWriter { return c.ResponseWriter }
