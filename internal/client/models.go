package client

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"time"

	"github.com/omacom/omarchy-maclab/internal/api"
)

// Models reads the same public inventory and published evidence as /models.
// Keep this request anonymous even when lab has a maintainer's token.
func (c *Client) Models(ctx context.Context) (*api.ModelsData, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.URL+"/api/models", nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Accept", "application/json")
	resp, err := c.http.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("GET /api/models: %s", resp.Status)
	}
	var data api.ModelsData
	if err := json.NewDecoder(resp.Body).Decode(&data); err != nil {
		return nil, fmt.Errorf("reading Models data: %w", err)
	}
	if data.Today == "" || data.Support == nil {
		return nil, errors.New("this labd does not yet export Models support data")
	}
	return &data, nil
}
