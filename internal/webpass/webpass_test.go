package webpass

import (
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"strings"
	"testing"
	"time"
)

func newKey(t *testing.T) ed25519.PrivateKey {
	t.Helper()
	_, key, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	return key
}

func good(now time.Time) Pass {
	return Pass{ID: "p-1", Account: 1001, Session: "s-1", SessionBegan: now.Add(-time.Hour).Truncate(time.Second),
		Method: "GET", Path: "/api/devices?x=1", Made: now.Truncate(time.Second), Expires: now.Truncate(time.Second).Add(30 * time.Second)}
}

func enc(s string) string { return base64.RawURLEncoding.EncodeToString([]byte(s)) }

// A pass the web mints is read back as it was made, by the key that signed
// it and no other.
func TestAMintedPassReadsBack(t *testing.T) {
	key, other := newKey(t), newKey(t)
	now := time.Now()
	p := good(now)
	got, err := Parse(Mint(key, p), []ed25519.PublicKey{other.Public().(ed25519.PublicKey), key.Public().(ed25519.PublicKey)})
	if err != nil {
		t.Fatal(err)
	}
	if got.ID != p.ID || got.Account != p.Account || got.Session != p.Session || !got.SessionBegan.Equal(p.SessionBegan) ||
		got.Method != p.Method || got.Path != p.Path || !got.Made.Equal(p.Made) || !got.Expires.Equal(p.Expires) {
		t.Errorf("read back %+v, made %+v", got, p)
	}
	if _, err := Parse(Mint(key, p), []ed25519.PublicKey{other.Public().(ed25519.PublicKey)}); err == nil {
		t.Error("a pass signed by a key the file does not hold was read")
	}
	if _, err := Parse(Mint(key, p), nil); err == nil {
		t.Error("a pass was read with no key at all")
	}
}

// Only the exact form is read: EdDSA, the pass's own type, its header and
// claims and nothing else, in strict base64url and strict JSON.
func TestOnlyTheExactFormIsRead(t *testing.T) {
	key := newKey(t)
	keys := []ed25519.PublicKey{key.Public().(ed25519.PublicKey)}
	now := time.Now()
	claims := string(claimsJSON(good(now)))
	hdr := `{"alg":"EdDSA","typ":"` + Type + `"}`
	if _, err := Parse(Sign(key, []byte(hdr), []byte(claims)), keys); err != nil {
		t.Fatalf("the plain form: %v", err)
	}
	with := func(member string) string { return strings.Replace(claims, `{`, `{`+member+`,`, 1) }
	without := func(name string) string {
		i := strings.Index(claims, `"`+name+`":`)
		j := strings.IndexAny(claims[i:], ",}")
		return strings.Replace(claims[:i]+claims[i+j+1:], ",}", "}", 1)
	}
	signed := Sign(key, []byte(hdr), []byte(claims))
	parts := strings.Split(signed, ".")
	for _, c := range []struct{ name, token string }{
		{"alg none", enc(`{"alg":"none","typ":"`+Type+`"}`) + "." + enc(claims) + "."},
		{"alg none, signed", Sign(key, []byte(`{"alg":"none","typ":"`+Type+`"}`), []byte(claims))},
		{"alg HS256", Sign(key, []byte(`{"alg":"HS256","typ":"`+Type+`"}`), []byte(claims))},
		{"alg Ed25519", Sign(key, []byte(`{"alg":"Ed25519","typ":"`+Type+`"}`), []byte(claims))},
		{"typ JWT", Sign(key, []byte(`{"alg":"EdDSA","typ":"JWT"}`), []byte(claims))},
		{"no typ", Sign(key, []byte(`{"alg":"EdDSA"}`), []byte(claims))},
		{"crit", Sign(key, []byte(`{"alg":"EdDSA","typ":"`+Type+`","crit":["exp"]}`), []byte(claims))},
		{"kid", Sign(key, []byte(`{"alg":"EdDSA","typ":"`+Type+`","kid":"a"}`), []byte(claims))},
		{"alg twice", Sign(key, []byte(`{"alg":"none","alg":"EdDSA","typ":"`+Type+`"}`), []byte(claims))},
		{"sub twice", Sign(key, []byte(hdr), []byte(with(`"sub":"1"`)))},
		{"an unknown claim", Sign(key, []byte(hdr), []byte(with(`"admin":"yes"`)))},
		{"no jti", Sign(key, []byte(hdr), []byte(without("jti")))},
		{"no method", Sign(key, []byte(hdr), []byte(without("method")))},
		{"aud as a list", Sign(key, []byte(hdr), []byte(strings.Replace(claims, `"aud":"labd"`, `"aud":["labd"]`, 1)))},
		{"another aud", Sign(key, []byte(hdr), []byte(strings.Replace(claims, `"aud":"labd"`, `"aud":"lab"`, 1)))},
		{"another iss", Sign(key, []byte(hdr), []byte(strings.Replace(claims, `"iss":"web"`, `"iss":"someone"`, 1)))},
		{"sub not digits", Sign(key, []byte(hdr), []byte(strings.Replace(claims, `"sub":"1001"`, `"sub":"01001"`, 1)))},
		{"sub a number", Sign(key, []byte(hdr), []byte(strings.Replace(claims, `"sub":"1001"`, `"sub":1001`, 1)))},
		{"iat a string", Sign(key, []byte(hdr), []byte(strings.Replace(claims, `"iat":`, `"iat":"1",  "x":`, 1)))},
		{"trailing data", Sign(key, []byte(hdr), []byte(claims+"{}"))},
		{"padded base64", parts[0] + "=." + parts[1] + "." + parts[2]},
		{"standard base64", strings.NewReplacer("-", "+", "_", "/").Replace(parts[0]+"."+parts[1]) + "." + parts[2] + "+"},
		{"a space", parts[0] + ". " + parts[1] + "." + parts[2]},
		{"four parts", signed + ".e30"},
		{"two parts", parts[0] + "." + parts[1]},
		{"a short signature", parts[0] + "." + parts[1] + "." + parts[2][:20]},
		{"another payload", parts[0] + "." + enc(strings.Replace(claims, `"sub":"1001"`, `"sub":"1002"`, 1)) + "." + parts[2]},
		{"a long session id", Sign(key, []byte(hdr), []byte(strings.Replace(claims, `"sid":"s-1"`, `"sid":"`+strings.Repeat("s", 129)+`"`, 1)))},
		{"a long pass id", Sign(key, []byte(hdr), []byte(strings.Replace(claims, `"jti":"p-1"`, `"jti":"`+strings.Repeat("p", 129)+`"`, 1)))},
		{"too long", Sign(key, []byte(hdr), []byte(strings.Replace(claims, `"path":"`, `"path":"`+strings.Repeat("a", 5000), 1)))},
	} {
		if p, err := Parse(c.token, keys); err == nil {
			t.Errorf("%s: read as %+v", c.name, p)
		}
	}
}

// A pass's times: made after labd started and less than 60 s ago, not
// expired, good for at most 60 s.
func TestAPassIsGoodForUnderAMinuteAfterLabdStarted(t *testing.T) {
	now := time.Now()
	started := now.Add(-time.Hour)
	p := good(now)
	if err := p.Check(now, started); err != nil {
		t.Fatalf("a fresh pass: %v", err)
	}
	for _, c := range []struct {
		name   string
		change func(*Pass)
	}{
		{"expired", func(p *Pass) { p.Made, p.Expires = now.Add(-50*time.Second), now.Add(-time.Second) }},
		{"made 60 s ago", func(p *Pass) { p.Made, p.Expires = now.Add(-60*time.Second), now.Add(time.Second) }},
		{"good for longer than 60 s", func(p *Pass) { p.Expires = p.Made.Add(61 * time.Second) }},
		{"expires before it was made", func(p *Pass) { p.Expires = p.Made.Add(-time.Second) }},
		{"made in the future", func(p *Pass) { p.Made, p.Expires = now.Add(time.Minute), now.Add(time.Minute+time.Second) }},
		{"made before labd started", func(p *Pass) { started = p.Made.Add(time.Second) }},
	} {
		q := good(now)
		started = now.Add(-time.Hour)
		c.change(&q)
		if err := q.Check(now, started); err == nil {
			t.Errorf("%s: good", c.name)
		}
	}
}

// The key file holds one or two public keys as PEM, the form Node's crypto
// writes; anything else in it is no key file.
func TestTheKeyFileHoldsOneOrTwoKeys(t *testing.T) {
	a, b, c := newKey(t), newKey(t), newKey(t)
	pem := func(k ed25519.PrivateKey) string { return string(MarshalPublicKey(k.Public().(ed25519.PublicKey))) }
	for _, ok := range []string{pem(a), pem(a) + pem(b), "\n" + pem(a) + "\n\n" + pem(b) + "\n"} {
		if keys, err := ParsePublicKeys([]byte(ok)); err != nil || len(keys) == 0 {
			t.Errorf("%q: %v", ok, err)
		}
	}
	for _, bad := range []string{"", "\n", pem(a) + pem(b) + pem(c), "note\n" + pem(a), pem(a) + "x", string(MarshalPrivateKey(a)),
		strings.Replace(pem(a), "PUBLIC KEY", "RSA PUBLIC KEY", 2)} {
		if keys, err := ParsePublicKeys([]byte(bad)); err == nil {
			t.Errorf("%q: read %d keys", bad, len(keys))
		}
	}
	back, err := ParsePrivateKey(MarshalPrivateKey(a))
	if err != nil || !back.Equal(a) {
		t.Errorf("the private key read back: %v", err)
	}
}

// The web's own pass names no person: it reads back as the web's own, and
// a pass of either type with the other's members is not read.
func TestTheWebsOwnPassNamesNoPerson(t *testing.T) {
	key := newKey(t)
	keys := []ed25519.PublicKey{key.Public().(ed25519.PublicKey)}
	now := time.Now()
	p := good(now)
	own := Pass{Own: true, ID: p.ID, Method: "GET", Path: "/api/web/cuts", Made: p.Made, Expires: p.Expires}
	got, err := Parse(Mint(key, own), keys)
	if err != nil {
		t.Fatal(err)
	}
	if !got.Own || got.Account != 0 || got.Session != "" || !got.SessionBegan.IsZero() || got.ID != own.ID || got.Method != own.Method || got.Path != own.Path || !got.Made.Equal(own.Made) || !got.Expires.Equal(own.Expires) {
		t.Errorf("read back %+v, made %+v", got, own)
	}
	if got, err := Parse(Mint(key, p), keys); err != nil || got.Own {
		t.Errorf("a person's pass read as the web's own: %+v %v", got, err)
	}
	ownHdr, hdr := `{"alg":"EdDSA","typ":"`+OwnType+`"}`, `{"alg":"EdDSA","typ":"`+Type+`"}`
	ownClaims, claims := string(ownClaimsJSON(own)), string(claimsJSON(p))
	for _, c := range []struct{ name, token string }{
		{"the web's own type with a person's claims", Sign(key, []byte(ownHdr), []byte(claims))},
		{"a person's type with the web's own claims", Sign(key, []byte(hdr), []byte(ownClaims))},
		{"the web's own pass naming an account", Sign(key, []byte(ownHdr), []byte(strings.Replace(ownClaims, `"sub":"web"`, `"sub":"1001"`, 1)))},
		{"the web's own pass with a session", Sign(key, []byte(ownHdr), []byte(strings.Replace(ownClaims, `{`, `{"sid":"s-1",`, 1)))},
		{"a person's pass naming the web", Sign(key, []byte(hdr), []byte(strings.Replace(claims, `"sub":"1001"`, `"sub":"web"`, 1)))},
	} {
		if got, err := Parse(c.token, keys); err == nil {
			t.Errorf("%s was read: %+v", c.name, got)
		}
	}
}
