package client

import (
	"context"
	"net/http"

	"github.com/omacom/omarchy-maclab/internal/api"
)

// CoverageQueue needs a Lab token because it includes available Mac names.
func (c *Client) CoverageQueue(ctx context.Context) (api.CoverageQueue, error) {
	var out api.CoverageQueue
	err := c.do(ctx, http.MethodGet, "/api/coverage-queue", nil, &out)
	return out, err
}
