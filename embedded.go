package main

import (
	"bytes"
	"compress/gzip"
	"embed"
	"fmt"
	"io"
	"os"
	"path/filepath"
)

const embeddedServerVersion = "v0.2.0"

//go:embed embedded/kokoni_web.gz embedded/kokoni_launcher.gz
var embeddedServerFS embed.FS

type extractedServerBinaries struct {
	Dir          string
	WebPath      string
	LauncherPath string
}

func (e *extractedServerBinaries) Cleanup() {
	if e != nil && e.Dir != "" {
		_ = os.RemoveAll(e.Dir)
	}
}

func decompressEmbeddedFile(srcName, dstPath string) error {
	compressed, err := embeddedServerFS.ReadFile(srcName)
	if err != nil {
		return fmt.Errorf("read embedded %s: %w", srcName, err)
	}

	gz, err := gzip.NewReader(bytes.NewReader(compressed))
	if err != nil {
		return fmt.Errorf("gunzip %s: %w", srcName, err)
	}
	defer gz.Close()

	data, err := io.ReadAll(gz)
	if err != nil {
		return fmt.Errorf("decompress %s: %w", srcName, err)
	}
	if len(data) < 4 || string(data[:4]) != "\x7fELF" {
		return fmt.Errorf("embedded %s is not a valid ELF binary", srcName)
	}

	if err := os.WriteFile(dstPath, data, 0o755); err != nil {
		return fmt.Errorf("write temp binary %s: %w", dstPath, err)
	}
	return nil
}

func extractEmbeddedServer() (*extractedServerBinaries, error) {
	tmpDir, err := os.MkdirTemp("", "kokoni-server-embed-*")
	if err != nil {
		return nil, fmt.Errorf("create temp dir: %w", err)
	}

	res := &extractedServerBinaries{
		Dir:          tmpDir,
		WebPath:      filepath.Join(tmpDir, "kokoni_web"),
		LauncherPath: filepath.Join(tmpDir, "kokoni_launcher"),
	}

	if err := decompressEmbeddedFile("embedded/kokoni_web.gz", res.WebPath); err != nil {
		res.Cleanup()
		return nil, err
	}
	if err := decompressEmbeddedFile("embedded/kokoni_launcher.gz", res.LauncherPath); err != nil {
		res.Cleanup()
		return nil, err
	}

	return res, nil
}
