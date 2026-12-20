package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"strings"

	"github.com/omacom/omarchy-maclab/internal/client"
)

// docsCmd is lab docs sync: labd fetches the docs pages of main as GitHub
// has it now and publishes them for the web, as the docs hook does when a
// change merges. An Admin's.
func docsCmd(ctx context.Context, c *client.Client, args []string, out io.Writer) error {
	if len(args) != 1 || args[0] != "sync" {
		return errors.New("usage: lab docs sync")
	}
	said, err := c.DocsSync(ctx)
	if err != nil {
		return err
	}
	_, err = fmt.Fprintln(out, strings.TrimSpace(said))
	return err
}
