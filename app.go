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
	"strings"
	"time"

	"github.com/wailsapp/wails/v2/pkg/runtime"
)

// App struct
type App struct {
	ctx context.Context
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

// startup is called when the app starts. The context is saved
// so we can call the runtime methods
func (a *App) startup(ctx context.Context) {
	a.ctx = ctx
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

// Greet returns a greeting for the given name
func (a *App) Greet(name string) string {
	return fmt.Sprintf("Hello %s, It's show time!", name)
}
