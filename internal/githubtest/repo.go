package githubtest

// The repository side of the stand-in: the commits of this repository, each
// with the commits it follows and the tarball GitHub serves for it, and its
// branches. It answers what the docs hook asks of GitHub's API: a commit's
// tarball (a redirect to codeload, as GitHub gives), how two commits compare,
// and which commit a branch is at.

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"net/http"
	"regexp"
	"strings"
	"time"
)

// Repository is the one repository the stand-in serves.
const Repository = "omacom/omarchy-maclab"

type commit struct {
	parents []string
	tarball []byte
}

var reSHA = regexp.MustCompile(`^[0-9a-f]{40}$`)

// AddCommit adds a commit of Repository, the tarball GitHub serves for it,
// and the commits it follows.
func (s *Server) AddCommit(sha string, tarball []byte, parents ...string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.commits == nil {
		s.commits, s.branches = map[string]commit{}, map[string]string{}
	}
	s.commits[sha] = commit{parents: parents, tarball: tarball}
}

// SetBranch points a branch of Repository at a commit.
func (s *Server) SetBranch(name, sha string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.branches == nil {
		s.commits, s.branches = map[string]commit{}, map[string]string{}
	}
	s.branches[name] = sha
}

// HoldTarballs holds every download of a tarball from now on until release
// is called, or its caller goes.
func (s *Server) HoldTarballs() (release func()) {
	hold := make(chan struct{})
	s.mu.Lock()
	s.hold = hold
	s.mu.Unlock()
	return func() {
		s.mu.Lock()
		if s.hold == hold {
			s.hold = nil
		}
		s.mu.Unlock()
		close(hold)
	}
}

// Fetched is every commit whose tarball was downloaded, oldest first.
func (s *Server) Fetched() []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]string(nil), s.fetched...)
}

// resolve is the commit a ref names, a branch or a commit's id; "" for none.
func (s *Server) resolve(ref string) string {
	if sha, ok := s.branches[ref]; ok {
		return sha
	}
	if _, ok := s.commits[ref]; ok {
		return ref
	}
	return ""
}

// ancestors is every commit sha follows, itself left out.
func (s *Server) ancestors(sha string) map[string]bool {
	seen := map[string]bool{}
	next := append([]string(nil), s.commits[sha].parents...)
	for len(next) > 0 {
		c := next[0]
		next = next[1:]
		if seen[c] {
			continue
		}
		seen[c] = true
		next = append(next, s.commits[c].parents...)
	}
	return seen
}

// repo answers under /repos/Repository/ and /codeload/Repository/; false
// for any other path.
func (s *Server) repo(w http.ResponseWriter, r *http.Request) bool {
	if r.Method != http.MethodGet {
		return false
	}
	if sha, ok := strings.CutPrefix(r.URL.Path, "/codeload/"+Repository+"/legacy.tar.gz/"); ok {
		s.mu.Lock()
		c, known := s.commits[sha]
		hold := s.hold
		s.mu.Unlock()
		if hold != nil {
			select {
			case <-hold:
			case <-r.Context().Done():
				return true
			}
		}
		if known {
			s.mu.Lock()
			s.fetched = append(s.fetched, sha)
			s.mu.Unlock()
		}
		if !known {
			http.NotFound(w, r)
			return true
		}
		w.Header().Set("Content-Type", "application/x-gzip")
		w.Write(c.tarball)
		return true
	}
	rest, ok := strings.CutPrefix(r.URL.Path, "/repos/"+Repository+"/")
	if !ok {
		return false
	}
	notFound := func() { writeJSON(w, http.StatusNotFound, map[string]string{"message": "Not Found"}) }
	s.mu.Lock()
	defer s.mu.Unlock()
	switch what, ref, _ := strings.Cut(rest, "/"); what {
	case "tarball":
		sha := s.resolve(ref)
		if sha == "" {
			notFound()
			return true
		}
		http.Redirect(w, r, "/codeload/"+Repository+"/legacy.tar.gz/"+sha, http.StatusFound)
	case "commits":
		sha := s.resolve(ref)
		if sha == "" {
			notFound()
			return true
		}
		writeJSON(w, http.StatusOK, map[string]any{"sha": sha})
	case "compare":
		baseRef, headRef, ok := strings.Cut(ref, "...")
		base, head := s.resolve(baseRef), s.resolve(headRef)
		if !ok || base == "" || head == "" {
			notFound()
			return true
		}
		status := "diverged"
		switch {
		case base == head:
			status = "identical"
		case s.ancestors(head)[base]:
			status = "ahead"
		case s.ancestors(base)[head]:
			status = "behind"
		}
		writeJSON(w, http.StatusOK, map[string]any{"status": status, "base_commit": map[string]string{"sha": base}, "files": []any{}})
	default:
		notFound()
	}
	return true
}

// TarEntry is one entry of a tarball Tar makes: a regular file with Body,
// or Size zero bytes when Body is empty, unless Type says otherwise.
type TarEntry struct {
	Name     string
	Body     string
	Size     int64
	Type     byte
	Linkname string
}

// Tar is a gzipped tarball as GitHub serves one for a commit: a pax global
// header naming the commit, then each entry under the one folder top.
func Tar(top, commitSHA string, entries ...TarEntry) []byte {
	var b bytes.Buffer
	zw := gzip.NewWriter(&b)
	tw := tar.NewWriter(zw)
	at := time.Date(2026, 12, 20, 0, 0, 0, 0, time.UTC)
	tw.WriteHeader(&tar.Header{Typeflag: tar.TypeXGlobalHeader, Name: "pax_global_header", PAXRecords: map[string]string{"comment": commitSHA}, Format: tar.FormatPAX})
	tw.WriteHeader(&tar.Header{Typeflag: tar.TypeDir, Name: top + "/", Mode: 0o775, ModTime: at})
	for _, e := range entries {
		h := &tar.Header{Typeflag: e.Type, Name: top + "/" + e.Name, Linkname: e.Linkname, Mode: 0o664, ModTime: at}
		switch {
		case e.Type == 0:
			h.Typeflag, h.Size = tar.TypeReg, int64(len(e.Body))
			if e.Body == "" {
				h.Size = e.Size
			}
		case e.Type == tar.TypeDir:
			h.Mode = 0o775
		}
		tw.WriteHeader(h)
		if h.Typeflag == tar.TypeReg {
			if e.Body != "" {
				tw.Write([]byte(e.Body))
			} else {
				tw.Write(make([]byte, e.Size))
			}
		}
	}
	tw.Close()
	zw.Close()
	return b.Bytes()
}

// IsCommit reports whether sha is a commit's id as GitHub writes one.
func IsCommit(sha string) bool { return reSHA.MatchString(sha) }
