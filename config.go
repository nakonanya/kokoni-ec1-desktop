package main

import (
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
)

const (
	defaultLocalPort    = 18080
	defaultRemotePort   = 8080
	defaultLauncherPath = "/system/bin/kokoni_launcher"
	defaultAgentDir     = "/data/local/kokoni_agent"
)

var bareIPv4Pattern = regexp.MustCompile(`^\d{1,3}(\.\d{1,3}){3}$`)

// AppConfig stores environment-specific settings in the OS user config directory.
type AppConfig struct {
	ADBTarget       string `json:"adb_target"`
	ADBPath         string `json:"adb_path"`
	LocalPort       int    `json:"local_port"`
	RemotePort      int    `json:"remote_port"`
	LauncherPath    string `json:"launcher_path"`
	AgentDir        string `json:"agent_dir"`
	AutoConnect     bool   `json:"auto_connect"`
	GcodeDefaultDir string `json:"gcode_default_dir"`
	CustomAPIBase   string `json:"custom_api_base"`
}

// ConfigResponse bundles AppConfig with metadata useful for the frontend UI.
type ConfigResponse struct {
	Config                AppConfig `json:"config"`
	ConfigPath            string    `json:"config_path"`
	APIBase               string    `json:"api_base"`
	Platform              string    `json:"platform"`
	Configured            bool      `json:"configured"`
	EmbeddedServerVersion string    `json:"embedded_server_version"`
}

func defaultAppConfig() AppConfig {
	return AppConfig{
		ADBTarget:       "",
		ADBPath:         "adb",
		LocalPort:       defaultLocalPort,
		RemotePort:      defaultRemotePort,
		LauncherPath:    defaultLauncherPath,
		AgentDir:        defaultAgentDir,
		AutoConnect:     true,
		GcodeDefaultDir: "",
		CustomAPIBase:   "",
	}
}

func normalizeConfig(cfg AppConfig) AppConfig {
	cfg.ADBTarget = strings.TrimSpace(cfg.ADBTarget)
	if bareIPv4Pattern.MatchString(cfg.ADBTarget) {
		cfg.ADBTarget += ":5555"
	}

	cfg.ADBPath = strings.TrimSpace(cfg.ADBPath)
	if cfg.ADBPath == "" {
		cfg.ADBPath = "adb"
	}

	if cfg.LocalPort <= 0 || cfg.LocalPort > 65535 {
		cfg.LocalPort = defaultLocalPort
	}
	if cfg.RemotePort <= 0 || cfg.RemotePort > 65535 {
		cfg.RemotePort = defaultRemotePort
	}

	cfg.LauncherPath = strings.TrimSpace(cfg.LauncherPath)
	if cfg.LauncherPath == "" {
		cfg.LauncherPath = defaultLauncherPath
	}

	cfg.AgentDir = strings.TrimRight(strings.TrimSpace(cfg.AgentDir), "/")
	if cfg.AgentDir == "" {
		cfg.AgentDir = defaultAgentDir
	}

	cfg.GcodeDefaultDir = strings.TrimSpace(cfg.GcodeDefaultDir)
	cfg.CustomAPIBase = strings.TrimRight(strings.TrimSpace(cfg.CustomAPIBase), "/")

	return cfg
}

func effectiveAPIBase(cfg AppConfig) string {
	if cfg.CustomAPIBase != "" {
		return cfg.CustomAPIBase
	}
	port := cfg.LocalPort
	if port <= 0 || port > 65535 {
		port = defaultLocalPort
	}
	return fmt.Sprintf("http://127.0.0.1:%d", port)
}

func configFilePath() (string, error) {
	base, err := os.UserConfigDir()
	if err != nil || base == "" {
		home, herr := os.UserHomeDir()
		if herr != nil {
			return "", fmt.Errorf("cannot determine config directory: %w", err)
		}
		base = filepath.Join(home, ".config")
	}
	return filepath.Join(base, "kokoni-ec1-desktop", "config.json"), nil
}

func loadAppConfig() (AppConfig, bool, string, error) {
	cfg := defaultAppConfig()
	path, err := configFilePath()
	if err != nil {
		return cfg, false, "", err
	}

	data, err := os.ReadFile(path)
	if err != nil {
		if os.IsNotExist(err) {
			return cfg, false, path, nil
		}
		return cfg, false, path, err
	}

	if err := json.Unmarshal(data, &cfg); err != nil {
		return defaultAppConfig(), false, path, err
	}

	return normalizeConfig(cfg), true, path, nil
}

func saveAppConfig(cfg AppConfig) (AppConfig, string, error) {
	cfg = normalizeConfig(cfg)
	path, err := configFilePath()
	if err != nil {
		return cfg, "", err
	}

	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return cfg, path, err
	}

	data, err := json.MarshalIndent(cfg, "", "  ")
	if err != nil {
		return cfg, path, err
	}
	data = append(data, '\n')

	if err := os.WriteFile(path, data, 0o644); err != nil {
		return cfg, path, err
	}

	return cfg, path, nil
}

func resolveADBExecutable(configured string) (string, error) {
	configured = strings.TrimSpace(configured)
	if configured != "" && configured != "adb" && configured != "adb.exe" {
		if p, err := exec.LookPath(configured); err == nil {
			return p, nil
		}
		if info, err := os.Stat(configured); err == nil && !info.IsDir() {
			return configured, nil
		}
		return "", fmt.Errorf("configured ADB binary not found: %s", configured)
	}

	if p, err := exec.LookPath("adb"); err == nil {
		return p, nil
	}

	var candidates []string
	if exePath, err := os.Executable(); err == nil && exePath != "" {
		exeDir := filepath.Dir(exePath)
		if runtime.GOOS == "windows" {
			candidates = append(candidates,
				filepath.Join(exeDir, "adb.exe"),
				filepath.Join(exeDir, "platform-tools", "adb.exe"),
			)
		} else {
			candidates = append(candidates,
				filepath.Join(exeDir, "adb"),
				filepath.Join(exeDir, "platform-tools", "adb"),
			)
		}
	}

	if runtime.GOOS == "windows" {
		if localAppData := os.Getenv("LOCALAPPDATA"); localAppData != "" {
			candidates = append(candidates,
				filepath.Join(localAppData, "Android", "Sdk", "platform-tools", "adb.exe"),
				filepath.Join(localAppData, "Microsoft", "WinGet", "Links", "adb.exe"),
			)
		}
		candidates = append(candidates, `C:\platform-tools\adb.exe`)
	} else {
		if home, err := os.UserHomeDir(); err == nil && home != "" {
			candidates = append(candidates, filepath.Join(home, "Android", "Sdk", "platform-tools", "adb"))
		}
		candidates = append(candidates, "/usr/bin/adb", "/usr/local/bin/adb")
	}

	for _, c := range candidates {
		if info, err := os.Stat(c); err == nil && !info.IsDir() {
			return c, nil
		}
	}

	return "", fmt.Errorf("adb command not found in PATH (install Android Platform Tools or set ADB Path in Settings)")
}
