//go:build linux

package main

import (
	"bytes"
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

func shouldRegisterDesktopEntry(exePath string) bool {
	if exePath == "" || strings.ContainsAny(exePath, "\n\r") {
		return false
	}

	tempDir := filepath.Clean(os.TempDir())
	cleanExe := filepath.Clean(exePath)
	if strings.HasPrefix(cleanExe, tempDir+string(filepath.Separator)) {
		return false
	}

	base := filepath.Base(cleanExe)
	if strings.HasSuffix(base, "-dev") || strings.HasSuffix(base, ".test") {
		return false
	}

	// Respect system-wide packaging (e.g. AUR / .deb) if already installed under /usr.
	if strings.HasPrefix(cleanExe, "/usr/") {
		if _, err := os.Stat("/usr/share/applications/kokoni-ec1.desktop"); err == nil {
			return false
		}
	}

	return true
}

func quoteDesktopExec(exePath string) string {
	const special = " \t\"'\\><~|&;$*?#()`"
	if !strings.ContainsAny(exePath, special) {
		return exePath
	}
	replacer := strings.NewReplacer(
		`\`, `\\`,
		`"`, `\"`,
		"$", `\$`,
		"`", "\\`",
	)
	return `"` + replacer.Replace(exePath) + `"`
}

func writeFileIfChanged(path string, data []byte, perm os.FileMode) error {
	if existing, err := os.ReadFile(path); err == nil && bytes.Equal(existing, data) {
		return nil
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	tmpPath := path + ".tmp"
	if err := os.WriteFile(tmpPath, data, perm); err != nil {
		return err
	}
	return os.Rename(tmpPath, path)
}

// ensureLinuxDesktopIntegration installs user-local XDG icon and .desktop files
// before GTK/Wayland window initialization so Wayland compositors (KDE Plasma,
// GNOME, Sway, Hyprland, etc.) resolve app_id="kokoni-ec1" to the app icon even
// when running a standalone binary downloaded from GitHub Releases.
func ensureLinuxDesktopIntegration(iconData []byte) {
	if len(iconData) == 0 {
		return
	}

	exePath, err := os.Executable()
	if err != nil || exePath == "" {
		return
	}
	if resolved, err := filepath.EvalSymlinks(exePath); err == nil && resolved != "" {
		exePath = resolved
	}
	if !shouldRegisterDesktopEntry(exePath) {
		return
	}

	dataHome := strings.TrimSpace(os.Getenv("XDG_DATA_HOME"))
	if dataHome == "" {
		home, err := os.UserHomeDir()
		if err != nil || home == "" {
			return
		}
		dataHome = filepath.Join(home, ".local", "share")
	}

	iconPath := filepath.Join(dataHome, "icons", "kokoni-ec1.png")
	hicolorIconPath := filepath.Join(dataHome, "icons", "hicolor", "512x512", "apps", "kokoni-ec1.png")
	_ = writeFileIfChanged(iconPath, iconData, 0o644)
	_ = writeFileIfChanged(hicolorIconPath, iconData, 0o644)

	var b strings.Builder
	b.WriteString("[Desktop Entry]\n")
	b.WriteString("Type=Application\n")
	b.WriteString("Name=KOKONI EC1 Controller\n")
	b.WriteString("Comment=Desktop GUI controller for KOKONI EC1 3D printer\n")
	fmt.Fprintf(&b, "Exec=%s\n", quoteDesktopExec(exePath))
	if !strings.ContainsAny(exePath, " \t") {
		fmt.Fprintf(&b, "TryExec=%s\n", exePath)
	}
	fmt.Fprintf(&b, "Icon=%s\n", iconPath)
	b.WriteString("Terminal=false\n")
	b.WriteString("Categories=Utility;Engineering;\n")
	b.WriteString("StartupWMClass=kokoni-ec1\n")
	b.WriteString("StartupNotify=true\n")

	desktopPath := filepath.Join(dataHome, "applications", "kokoni-ec1.desktop")
	_ = writeFileIfChanged(desktopPath, []byte(b.String()), 0o644)
}
