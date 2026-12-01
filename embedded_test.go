package main

import (
	"crypto/sha256"
	"encoding/hex"
	"os"
	"testing"
)

func fileSHA256(t *testing.T, path string) string {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read %s: %v", path, err)
	}
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}

func TestExtractEmbeddedServer(t *testing.T) {
	extracted, err := extractEmbeddedServer()
	if err != nil {
		t.Fatalf("extractEmbeddedServer failed: %v", err)
	}
	defer extracted.Cleanup()

	const wantWebSHA = "e6e7e09ed839097c125ac38a08415d531b081363ac948f0c8c7ba0e57b8ed676"
	const wantLauncherSHA = "fa10f68ac2b55077986ae49779b392cb86ca8c9a132d49191a5e5fff3ff0a95f"

	if got := fileSHA256(t, extracted.WebPath); got != wantWebSHA {
		t.Errorf("kokoni_web sha256 = %s, want %s", got, wantWebSHA)
	}
	if got := fileSHA256(t, extracted.LauncherPath); got != wantLauncherSHA {
		t.Errorf("kokoni_launcher sha256 = %s, want %s", got, wantLauncherSHA)
	}

	extracted.Cleanup()
	if _, err := os.Stat(extracted.Dir); !os.IsNotExist(err) {
		t.Errorf("temp dir %s still exists after Cleanup()", extracted.Dir)
	}
}
