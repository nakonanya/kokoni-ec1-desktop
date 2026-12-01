package main

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"os"
	"path/filepath"
	stdruntime "runtime"
	"strings"
	"sync"
	"time"

	"github.com/wailsapp/wails/v2/pkg/runtime"
)

// App struct
type App struct {
	ctx context.Context

	setupMu     sync.Mutex
	setupCancel context.CancelFunc
	runningMu   sync.Mutex
}

// SelectedGcode represents a selected .gcode file and its parent directory
type SelectedGcode struct {
	Path string `json:"path"`
	Name string `json:"name"`
	Dir  string `json:"dir"`
}

// NewApp creates a new App application struct
func NewApp() *App {
	return &App{}
}

// startup is called when the app starts.
func (a *App) startup(ctx context.Context) {
	a.ctx = ctx
}

// shutdown cancels any ongoing setup process when closing the app.
func (a *App) shutdown(_ context.Context) {
	a.CancelSetup()
}

// GetConfig loads the saved AppConfig (or defaults if not yet saved).
func (a *App) GetConfig() (ConfigResponse, error) {
	cfg, exists, path, err := loadAppConfig()
	resp := ConfigResponse{
		Config:                cfg,
		ConfigPath:            path,
		APIBase:               effectiveAPIBase(cfg),
		Platform:              stdruntime.GOOS,
		Configured:            exists,
		EmbeddedServerVersion: embeddedServerVersion,
	}
	return resp, err
}

// SaveConfig validates and saves AppConfig to disk.
func (a *App) SaveConfig(cfg AppConfig) (ConfigResponse, error) {
	saved, path, err := saveAppConfig(cfg)
	resp := ConfigResponse{
		Config:                saved,
		ConfigPath:            path,
		APIBase:               effectiveAPIBase(saved),
		Platform:              stdruntime.GOOS,
		Configured:            err == nil,
		EmbeddedServerVersion: embeddedServerVersion,
	}
	return resp, err
}

func (a *App) executeSetup(opts connectOptions) SetupResult {
	if !a.runningMu.TryLock() {
		return SetupResult{
			Success: false,
			Message: "Connection setup is already in progress.",
		}
	}
	defer a.runningMu.Unlock()

	cfg, _, _, err := loadAppConfig()
	if err != nil {
		return SetupResult{
			Success: false,
			Message: fmt.Sprintf("Failed to load config: %v", err),
		}
	}

	parent := a.ctx
	if parent == nil {
		parent = context.Background()
	}
	runCtx, cancel := context.WithCancel(parent)

	a.setupMu.Lock()
	a.setupCancel = cancel
	a.setupMu.Unlock()

	defer func() {
		cancel()
		a.setupMu.Lock()
		a.setupCancel = nil
		a.setupMu.Unlock()
	}()

	return a.runConnectSequence(runCtx, cfg, opts)
}

// ConnectAndPrepare runs ADB connect + auto-install/upgrade server if needed + start + port-forward + readiness check.
func (a *App) ConnectAndPrepare(forceRestart bool) SetupResult {
	return a.executeSetup(connectOptions{ForceRestart: forceRestart})
}

// ReinstallServer forces pushing and reinstalling the embedded server binaries onto the printer.
func (a *App) ReinstallServer() SetupResult {
	return a.executeSetup(connectOptions{
		ForceRestart:   true,
		ForceReinstall: true,
	})
}

// CancelSetup aborts an ongoing ConnectAndPrepare call.
func (a *App) CancelSetup() {
	a.setupMu.Lock()
	cancel := a.setupCancel
	a.setupMu.Unlock()
	if cancel != nil {
		cancel()
	}
}

// resolveValidDir returns defaultDir if it exists and is a directory, otherwise empty string
func resolveValidDir(dir string) string {
	dir = strings.TrimSpace(dir)
	if dir == "" {
		return ""
	}
	info, err := os.Stat(dir)
	if err == nil && info.IsDir() {
		return dir
	}
	return ""
}

// SelectGcodeFile opens a native file dialog starting at defaultDir
func (a *App) SelectGcodeFile(defaultDir string) (*SelectedGcode, error) {
	opts := runtime.OpenDialogOptions{
		Title:            "Select G-code File",
		DefaultDirectory: resolveValidDir(defaultDir),
		Filters: []runtime.FileFilter{
			{
				DisplayName: "G-code Files (*.gcode)",
				Pattern:     "*.gcode",
			},
		},
	}

	path, err := runtime.OpenFileDialog(a.ctx, opts)
	if err != nil {
		return nil, err
	}
	if path == "" {
		return nil, nil
	}

	return &SelectedGcode{
		Path: path,
		Name: filepath.Base(path),
		Dir:  filepath.Dir(path),
	}, nil
}

// SelectGcodeDirectory opens a native directory dialog for choosing the default G-code folder
func (a *App) SelectGcodeDirectory(defaultDir string) (string, error) {
	opts := runtime.OpenDialogOptions{
		Title:            "Select Default G-code Folder",
		DefaultDirectory: resolveValidDir(defaultDir),
	}
	return runtime.OpenDirectoryDialog(a.ctx, opts)
}

// SelectADBExecutable opens a native file dialog for picking the adb / adb.exe binary
func (a *App) SelectADBExecutable(currentPath string) (string, error) {
	dir := ""
	currentPath = strings.TrimSpace(currentPath)
	if currentPath != "" && currentPath != "adb" && currentPath != "adb.exe" {
		dir = resolveValidDir(filepath.Dir(currentPath))
	}

	opts := runtime.OpenDialogOptions{
		Title:            "Select ADB Executable",
		DefaultDirectory: dir,
	}
	if stdruntime.GOOS == "windows" {
		opts.Filters = []runtime.FileFilter{
			{
				DisplayName: "Executable (*.exe)",
				Pattern:     "*.exe",
			},
		}
	}
	return runtime.OpenFileDialog(a.ctx, opts)
}

// UploadGcodePath uploads a local .gcode file from disk directly to the agent API
func (a *App) UploadGcodePath(apiBase string, filePath string) (string, error) {
	if !strings.HasSuffix(strings.ToLower(filePath), ".gcode") {
		return "", fmt.Errorf("only .gcode files are allowed")
	}

	f, err := os.Open(filePath)
	if err != nil {
		return "", err
	}
	defer f.Close()

	var body bytes.Buffer
	writer := multipart.NewWriter(&body)
	part, err := writer.CreateFormFile("gcode", filepath.Base(filePath))
	if err != nil {
		return "", err
	}
	if _, err := io.Copy(part, f); err != nil {
		return "", err
	}
	if err := writer.Close(); err != nil {
		return "", err
	}

	url := strings.TrimRight(strings.TrimSpace(apiBase), "/") + "/api/job/upload"
	req, err := http.NewRequestWithContext(a.ctx, http.MethodPost, url, &body)
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", writer.FormDataContentType())

	client := &http.Client{Timeout: 120 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()

	respBytes, err := io.ReadAll(resp.Body)
	if err != nil {
		return "", err
	}

	respText := string(respBytes)
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return "", fmt.Errorf("%s", respText)
	}

	return respText, nil
}
