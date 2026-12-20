// Package webpass is the Web pass: the token the lab's web signs for each
// call it makes to labd for a signed-in person (ADR 0007; the plan's "Who a
// person is, and what they may do"). It is a compact JWS, signed with the
// web's Ed25519 key, of exactly this form:
//
//	header  {"alg":"EdDSA","typ":"lab-web-pass+jwt"}, and no other member
//	claims  iss "web", aud "labd", sub the GitHub account id (decimal, as a
//	        string), sid the web's session id, auth_time when that session
//	        began, jti the pass's own id, iat and exp (NumericDate, seconds,
//	        a fraction allowed), method and path of the one request it is
//	        for (path as the request target is sent: with its query)
//
// The web's own pass, for its own calls to labd (telling it of a sign-in or
// of a session that ended, asking for cuts), names no person: its type is
// OwnType, its sub is "web", and it has no sid or auth_time.
//
// Nothing else is read: no other algorithm or type, no member that is not
// listed (crit included), no member twice, no padding or other alphabet of
// base64. labd's public half of the key is PEM ("PUBLIC KEY", SPKI), the
// form Node's crypto writes; a file of them holds one or two, for a change
// of key.
package webpass

import (
	"bytes"
	"crypto/ed25519"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"errors"
	"fmt"
	"io"
	"math"
	"slices"
	"strconv"
	"strings"
	"time"
)

const (
	// Header is the request header a pass travels in.
	Header = "X-Lab-Web-Pass"
	// Type is the pass's own JOSE type.
	Type = "lab-web-pass+jwt"
	// OwnType is the JOSE type of the web's own pass, and OwnSubject its
	// sub.
	OwnType    = "lab-web-own-pass+jwt"
	OwnSubject = "web"
	Issuer     = "web"
	Audience   = "labd"
	// MaxLife is the longest a pass is good for, and how long after it was
	// made labd still takes it.
	MaxLife = 60 * time.Second
	// skew is how far ahead of labd's clock a pass may say it was made:
	// the web and labd read the same machine's clock.
	skew = 5 * time.Second
	// MaxLen bounds a pass as sent.
	MaxLen = 4096
	// MaxKeys is how many keys the file may hold: the web's, and its next.
	MaxKeys = 2
	// MaxID bounds a pass's own id and its session's, which labd keeps
	// and logs whole.
	MaxID = 128
)

// Pass is what a good pass says. The web's own pass names no person: it has
// Own set, and no Account, Session or SessionBegan.
type Pass struct {
	Own          bool
	ID           string // jti
	Account      int64  // sub: the person's GitHub account id
	Session      string // sid: the web's session
	SessionBegan time.Time
	Method, Path string
	Made         time.Time // iat
	Expires      time.Time // exp
}

var b64 = base64.RawURLEncoding.Strict()

func numericDate(t time.Time) json.Number {
	return json.Number(strconv.FormatFloat(float64(t.UnixNano())/1e9, 'f', -1, 64))
}

func claimsJSON(p Pass) []byte {
	b, _ := json.Marshal(struct {
		Iss      string      `json:"iss"`
		Aud      string      `json:"aud"`
		Sub      string      `json:"sub"`
		Sid      string      `json:"sid"`
		AuthTime json.Number `json:"auth_time"`
		Jti      string      `json:"jti"`
		Iat      json.Number `json:"iat"`
		Exp      json.Number `json:"exp"`
		Method   string      `json:"method"`
		Path     string      `json:"path"`
	}{Issuer, Audience, strconv.FormatInt(p.Account, 10), p.Session, numericDate(p.SessionBegan), p.ID,
		numericDate(p.Made), numericDate(p.Expires), p.Method, p.Path})
	return b
}

func ownClaimsJSON(p Pass) []byte {
	b, _ := json.Marshal(struct {
		Iss    string      `json:"iss"`
		Aud    string      `json:"aud"`
		Sub    string      `json:"sub"`
		Jti    string      `json:"jti"`
		Iat    json.Number `json:"iat"`
		Exp    json.Number `json:"exp"`
		Method string      `json:"method"`
		Path   string      `json:"path"`
	}{Issuer, Audience, OwnSubject, p.ID, numericDate(p.Made), numericDate(p.Expires), p.Method, p.Path})
	return b
}

// Mint is p signed with key, as the web makes it: the web's own pass when p
// is Own.
func Mint(key ed25519.PrivateKey, p Pass) string {
	if p.Own {
		return Sign(key, []byte(`{"alg":"EdDSA","typ":"`+OwnType+`"}`), ownClaimsJSON(p))
	}
	return Sign(key, []byte(`{"alg":"EdDSA","typ":"`+Type+`"}`), claimsJSON(p))
}

// Sign is a compact JWS of these header and claims bytes, as they are,
// signed with key: for a test that needs a pass of another form.
func Sign(key ed25519.PrivateKey, header, claims []byte) string {
	in := b64.EncodeToString(header) + "." + b64.EncodeToString(claims)
	return in + "." + b64.EncodeToString(ed25519.Sign(key, []byte(in)))
}

// Parse reads a pass signed by one of keys, in the exact form above. Its
// times are not judged here (see Check). An error says why, for labd's own
// log: never for the caller.
func Parse(token string, keys []ed25519.PublicKey) (Pass, error) {
	var p Pass
	if len(token) > MaxLen {
		return p, errors.New("longer than a pass is")
	}
	parts := strings.Split(token, ".")
	if len(parts) != 3 {
		return p, errors.New("not three parts")
	}
	hb, err := b64.DecodeString(parts[0])
	if err != nil {
		return p, errors.New("its header is not base64url")
	}
	hdr, err := members(hb, "alg", "typ")
	if err != nil {
		return p, fmt.Errorf("its header: %w", err)
	}
	if hdr["alg"] != "EdDSA" || (hdr["typ"] != Type && hdr["typ"] != OwnType) {
		return p, fmt.Errorf("alg %q and typ %q: only EdDSA and %s or %s", hdr["alg"], hdr["typ"], Type, OwnType)
	}
	p.Own = hdr["typ"] == OwnType
	sig, err := b64.DecodeString(parts[2])
	if err != nil || len(sig) != ed25519.SignatureSize {
		return p, errors.New("its signature is not one")
	}
	if len(keys) == 0 {
		return p, errors.New("labd has no key of the web's")
	}
	signed := false
	for _, k := range keys {
		if ed25519.Verify(k, []byte(parts[0]+"."+parts[1]), sig) {
			signed = true
			break
		}
	}
	if !signed {
		return p, errors.New("signed by no key in the file")
	}
	cb, err := b64.DecodeString(parts[1])
	if err != nil {
		return p, errors.New("its claims are not base64url")
	}
	texts, times := []string{"iss", "aud", "sub", "sid", "jti", "method", "path"}, map[string]*time.Time{"iat": &p.Made, "exp": &p.Expires, "auth_time": &p.SessionBegan}
	if p.Own {
		texts = []string{"iss", "aud", "sub", "jti", "method", "path"}
		delete(times, "auth_time")
	}
	names := append(slices.Clone(texts), "iat", "exp")
	if !p.Own {
		names = append(names, "auth_time")
	}
	c, err := members(cb, names...)
	if err != nil {
		return p, fmt.Errorf("its claims: %w", err)
	}
	if c["iss"] != Issuer || c["aud"] != Audience {
		return p, fmt.Errorf("iss %q, aud %q", c["iss"], c["aud"])
	}
	for _, name := range texts {
		if _, ok := c[name].(string); !ok || c[name] == "" {
			return p, fmt.Errorf("%s is no string, or empty", name)
		}
	}
	sub := c["sub"].(string)
	switch {
	case p.Own && sub != OwnSubject:
		return p, fmt.Errorf("sub %q in the web's own pass", sub)
	case p.Own:
	default:
		if p.Account, err = strconv.ParseInt(sub, 10, 64); err != nil || p.Account <= 0 || strconv.FormatInt(p.Account, 10) != sub {
			return p, fmt.Errorf("sub %q is no GitHub account id", sub)
		}
	}
	for name, at := range times {
		n, ok := c[name].(json.Number)
		if !ok {
			return p, fmt.Errorf("%s is no number", name)
		}
		f, err := n.Float64()
		if err != nil || f < 0 || math.IsInf(f, 0) || f > 1e11 {
			return p, fmt.Errorf("%s is no time", name)
		}
		*at = time.Unix(0, int64(f*1e9))
	}
	p.ID, p.Method, p.Path = c["jti"].(string), c["method"].(string), c["path"].(string)
	if !p.Own {
		p.Session = c["sid"].(string)
	}
	if len(p.ID) > MaxID || len(p.Session) > MaxID {
		return p, fmt.Errorf("jti or sid is longer than %d bytes", MaxID)
	}
	return p, nil
}

// members reads b as one JSON object whose members are exactly names, each
// once, each a string or a number.
func members(b []byte, names ...string) (map[string]any, error) {
	d := json.NewDecoder(bytes.NewReader(b))
	d.UseNumber()
	if t, err := d.Token(); err != nil || t != json.Delim('{') {
		return nil, errors.New("not a JSON object")
	}
	out := map[string]any{}
	for d.More() {
		t, err := d.Token()
		if err != nil {
			return nil, errors.New("not JSON")
		}
		name := t.(string)
		v, err := d.Token()
		if err != nil {
			return nil, errors.New("not JSON")
		}
		switch v.(type) {
		case string, json.Number:
		default:
			return nil, fmt.Errorf("%s is neither a string nor a number", name)
		}
		if _, twice := out[name]; twice {
			return nil, fmt.Errorf("%s is there twice", name)
		}
		if !contains(names, name) {
			return nil, fmt.Errorf("%s is no member of a pass", name)
		}
		out[name] = v
	}
	if t, err := d.Token(); err != nil || t != json.Delim('}') {
		return nil, errors.New("not a JSON object")
	}
	if _, err := d.Token(); err != io.EOF {
		return nil, errors.New("more follows the object")
	}
	for _, name := range names {
		if _, ok := out[name]; !ok {
			return nil, fmt.Errorf("%s is missing", name)
		}
	}
	return out, nil
}

func contains(list []string, s string) bool {
	for _, x := range list {
		if x == s {
			return true
		}
	}
	return false
}

// Check judges p's times at now, for a labd that started at started: made
// after labd started and less than MaxLife ago, not expired, and good for
// at most MaxLife.
func (p Pass) Check(now, started time.Time) error {
	switch {
	case p.Made.Before(started):
		return errors.New("made before labd started")
	case p.Made.After(now.Add(skew)):
		return errors.New("made in the future")
	case now.Sub(p.Made) >= MaxLife:
		return errors.New("made a minute ago or more")
	case !p.Expires.After(p.Made) || p.Expires.Sub(p.Made) > MaxLife:
		return errors.New("good for longer than a minute, or for no time")
	case !now.Before(p.Expires):
		return errors.New("expired")
	}
	return nil
}

// ParsePublicKeys reads a key file: one or two Ed25519 public keys as PEM
// blocks of type PUBLIC KEY, and nothing else but blank space.
func ParsePublicKeys(b []byte) ([]ed25519.PublicKey, error) {
	var keys []ed25519.PublicKey
	rest := b
	for {
		at := bytes.Index(rest, []byte("-----BEGIN "))
		if at < 0 {
			break
		}
		if len(bytes.TrimSpace(rest[:at])) != 0 {
			return nil, errors.New("something that is no key stands before a key")
		}
		block, more := pem.Decode(rest[at:])
		if block == nil {
			return nil, errors.New("a PEM block that does not end")
		}
		if block.Type != "PUBLIC KEY" || len(block.Headers) != 0 {
			return nil, fmt.Errorf("a %s block: only PUBLIC KEY", block.Type)
		}
		k, err := x509.ParsePKIXPublicKey(block.Bytes)
		if err != nil {
			return nil, err
		}
		pub, ok := k.(ed25519.PublicKey)
		if !ok {
			return nil, errors.New("a key that is not Ed25519")
		}
		keys = append(keys, pub)
		rest = more
	}
	switch {
	case len(bytes.TrimSpace(rest)) != 0:
		return nil, errors.New("something that is no key follows the keys")
	case len(keys) == 0:
		return nil, errors.New("no key")
	case len(keys) > MaxKeys:
		return nil, fmt.Errorf("%d keys: the file holds one, or two for a change of key", len(keys))
	}
	return keys, nil
}

// MarshalPublicKey is pub as the key file holds it.
func MarshalPublicKey(pub ed25519.PublicKey) []byte {
	der, _ := x509.MarshalPKIXPublicKey(pub)
	return pem.EncodeToMemory(&pem.Block{Type: "PUBLIC KEY", Bytes: der})
}

// MarshalPrivateKey is key as PKCS #8 PEM, the form the web's key is kept in.
func MarshalPrivateKey(key ed25519.PrivateKey) []byte {
	der, _ := x509.MarshalPKCS8PrivateKey(key)
	return pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: der})
}

// ParsePrivateKey reads a key MarshalPrivateKey wrote.
func ParsePrivateKey(b []byte) (ed25519.PrivateKey, error) {
	block, rest := pem.Decode(b)
	if block == nil || block.Type != "PRIVATE KEY" || len(bytes.TrimSpace(rest)) != 0 {
		return nil, errors.New("not one PRIVATE KEY in PEM")
	}
	k, err := x509.ParsePKCS8PrivateKey(block.Bytes)
	if err != nil {
		return nil, err
	}
	key, ok := k.(ed25519.PrivateKey)
	if !ok {
		return nil, errors.New("not an Ed25519 key")
	}
	return key, nil
}
