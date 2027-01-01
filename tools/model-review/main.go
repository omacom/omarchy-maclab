// Offline companion for the Models release watcher. No network or Lab credentials.
package main

import (
	"encoding/json"
	"errors"
	"io"
	"log"
	"os"

	"github.com/omacom/omarchy-maclab/internal/modelkernel"
)

func read(path string, limit int64) ([]byte, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, limit+1))
	if int64(len(data)) > limit {
		return nil, errors.New("input exceeds limit")
	}
	return data, err
}

func main() {
	if len(os.Args) < 2 || len(os.Args) > 3 {
		log.Fatal("usage: model-review omarchy.db [kernel.pkg.tar.zst]")
	}
	db, err := read(os.Args[1], 4<<20)
	if err != nil {
		log.Fatal(err)
	}
	var pkg []byte
	if len(os.Args) == 3 {
		pkg, err = read(os.Args[2], 128<<20)
		if err != nil {
			log.Fatal(err)
		}
	}
	review, err := modelkernel.ReviewPackage(db, pkg)
	if err != nil {
		log.Fatal(err)
	}
	if err := json.NewEncoder(os.Stdout).Encode(review); err != nil {
		log.Fatal(err)
	}
}
