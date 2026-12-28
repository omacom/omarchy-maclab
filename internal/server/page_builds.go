package server

// Builds, for Maintainers: the kernel and package builds of the lab's
// Builder, who asked for each, and a build's own page with the end of its
// log.

import (
	"github.com/omacom/omarchy-maclab/internal/api"
)

func buildOpen(b *api.Build) bool {
	return b.State == api.BuildQueued || b.State == api.BuildRunning
}

func buildCancelSentence(b *api.Build) string {
	return "Cancel: build " + b.ID + " stops, and a job waiting for it fails"
}
