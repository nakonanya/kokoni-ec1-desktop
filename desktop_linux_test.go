//go:build linux

package main

import (
	"os"
	"path/filepath"
	"testing"
)

func TestDesktopEntryHelpers(t *testing.T) {
	if got := quoteDesktopExec("/home/user/bin/kokoni-ec1-desktop"); got != "/home/user/bin/kokoni-ec1-desktop" {
		t.Errorf("unexpected plain path quote: %s", got)
	}
	if got := quoteDesktopExec("/home/user/My Apps/kokoni-ec1-desktop"); got != `"/home/user/My Apps/kokoni-ec1-desktop"` {
		t.Errorf("unexpected space path quote: %s", got)
	}

	tmpBin := filepath.Join(os.TempDir(), "go-build123", "kokoni-ec1-desktop")
	if shouldRegisterDesktopEntry(tmpBin) {
		t.Errorf("temp binary %s should not register desktop entry", tmpBin)
	}
	if shouldRegisterDesktopEntry("/home/user/dev/build/bin/kokoni-ec1-desktop-dev") {
		t.Errorf("wails dev binary should not register desktop entry")
	}
	if !shouldRegisterDesktopEntry("/home/user/Applications/kokoni-ec1-desktop") {
		t.Errorf("standalone release binary should register desktop entry")
	}
}
