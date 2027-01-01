package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"os"
	"testing"
)

func verifyPrinterARMELF(t *testing.T, path string, wantSHA string) {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read %s: %v", path, err)
	}

	sum := sha256.Sum256(data)
	if got := hex.EncodeToString(sum[:]); got != wantSHA {
		t.Errorf("%s sha256 = %s, want %s", path, got, wantSHA)
	}

	if len(data) < 20 || string(data[:4]) != "\x7fELF" {
		t.Fatalf("%s is not a valid ELF binary", path)
	}
	// KOKONI EC1 runs 32-bit ARM Android 5.1 (ELFCLASS32=1, ELFDATA2LSB=1, EM_ARM=40).
	if data[4] != 1 || data[5] != 1 || binary.LittleEndian.Uint16(data[18:20]) != 40 {
		t.Errorf("%s is not a 32-bit little-endian ARM ELF (class=%d data=%d machine=%d)",
			path, data[4], data[5], binary.LittleEndian.Uint16(data[18:20]))
	}

	if !bytes.Contains(data, []byte(embeddedServerVersion)) {
		t.Errorf("%s does not contain embeddedServerVersion %q", path, embeddedServerVersion)
	}
}

func TestExtractEmbeddedServer(t *testing.T) {
	extracted, err := extractEmbeddedServer()
	if err != nil {
		t.Fatalf("extractEmbeddedServer failed: %v", err)
	}
	defer extracted.Cleanup()

	const wantWebSHA = "e6e7e09ed839097c125ac38a08415d531b081363ac948f0c8c7ba0e57b8ed676"
	const wantLauncherSHA = "fa10f68ac2b55077986ae49779b392cb86ca8c9a132d49191a5e5fff3ff0a95f"

	verifyPrinterARMELF(t, extracted.WebPath, wantWebSHA)
	verifyPrinterARMELF(t, extracted.LauncherPath, wantLauncherSHA)

	extracted.Cleanup()
	if _, err := os.Stat(extracted.Dir); !os.IsNotExist(err) {
		t.Errorf("temp dir %s still exists after Cleanup()", extracted.Dir)
	}
}
