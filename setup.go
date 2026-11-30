package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os/exec"
	"strings"
	"time"

	"github.com/wailsapp/wails/v2/pkg/runtime"
)

// SetupProgress is emitted as "setup:progress" Wails events during connection setup.
type SetupProgress struct {
	Step    string `json:"step"`
	Message string `json:"message"`
	Detail  string `json:"detail"`
}

// SetupResult is returned when ConnectAndPrepare completes or fails.
type SetupResult struct {
	Success     bool   `json:"success"`
	Cancelled   bool   `json:"cancelled"`
	Message     string `json:"message"`
	Diagnostics string `json:"diagnostics"`
	APIBase     string `json:"api_base"`
}

type agentStatusPayload struct {
	Agent         string `json:"agent"`
	State         string `json:"state"`
	Printer       string `json:"printer"`
	UARTConnected bool   `json:"uart_connected"`
}

func validateRemotePath(p string) error {
	if p == "" {
		return fmt.Errorf("remote path cannot be empty")
	}
	if strings.ContainsAny(p, "'\"`$;|&\n\r") {
		return fmt.Errorf("remote path contains invalid characters: %s", p)
	}
	return nil
}

func runADBGlobal(ctx context.Context, adbBin string, timeout time.Duration, args ...string) (string, error) {
	cctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()

	cmd := exec.CommandContext(cctx, adbBin, args...)
	configureCmdPlatform(cmd)
	out, err := cmd.CombinedOutput()
	return strings.TrimSpace(string(out)), err
}

func runADBTarget(ctx context.Context, adbBin string, target string, timeout time.Duration, args ...string) (string, error) {
	fullArgs := make([]string, 0, len(args)+2)
	if target != "" {
		fullArgs = append(fullArgs, "-s", target)
	}
	fullArgs = append(fullArgs, args...)
	return runADBGlobal(ctx, adbBin, timeout, fullArgs...)
}

func probeAgentStatus(ctx context.Context, apiBase string, timeout time.Duration) (*agentStatusPayload, string, error) {
	cctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()

	url := strings.TrimRight(apiBase, "/") + "/api/status"
	req, err := http.NewRequestWithContext(cctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, "", err
	}

	client := &http.Client{Timeout: timeout}
	resp, err := client.Do(req)
	if err != nil {
		return nil, "", err
	}
	defer resp.Body.Close()

	bodyBytes, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, "", err
	}
	raw := strings.TrimSpace(string(bodyBytes))
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, raw, fmt.Errorf("HTTP %d: %s", resp.StatusCode, raw)
	}

	var parsed agentStatusPayload
	if err := json.Unmarshal(bodyBytes, &parsed); err != nil {
		return nil, raw, err
	}
	return &parsed, raw, nil
}

func isPrinterReady(st *agentStatusPayload) bool {
	if st == nil {
		return false
	}
	if st.Agent != "running" || !st.UARTConnected {
		return false
	}
	// Accept "ready" as well as active states (e.g. reconnecting during an ongoing print)
	return st.Printer == "ready" || st.Printer != ""
}

func sleepWithContext(ctx context.Context, d time.Duration) error {
	timer := time.NewTimer(d)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-timer.C:
		return nil
	}
}

func (a *App) emitSetupProgress(step, message, detail string) {
	if a.ctx == nil {
		return
	}
	runtime.EventsEmit(a.ctx, "setup:progress", SetupProgress{
		Step:    step,
		Message: message,
		Detail:  detail,
	})
}

func collectDiagnostics(ctx context.Context, adbBin string, cfg AppConfig, apiBase string) string {
	var b strings.Builder

	b.WriteString("=== /api/status ===\n")
	if _, raw, err := probeAgentStatus(ctx, apiBase, 2*time.Second); err == nil {
		b.WriteString(raw + "\n")
	} else {
		b.WriteString(fmt.Sprintf("request failed: %v\n", err))
	}

	b.WriteString("\n=== launcher status ===\n")
	if out, err := runADBTarget(ctx, adbBin, cfg.ADBTarget, 5*time.Second, "shell", fmt.Sprintf("su -c '%s status'", cfg.LauncherPath)); out != "" {
		b.WriteString(out + "\n")
	} else if err != nil {
		b.WriteString(err.Error() + "\n")
	}

	b.WriteString("\n=== ps (kokoni) ===\n")
	if out, err := runADBTarget(ctx, adbBin, cfg.ADBTarget, 5*time.Second, "shell", "ps | grep kokoni || true"); out != "" {
		b.WriteString(out + "\n")
	} else if err != nil {
		b.WriteString(err.Error() + "\n")
	}

	b.WriteString("\n=== adb forward --list ===\n")
	if out, err := runADBTarget(ctx, adbBin, cfg.ADBTarget, 5*time.Second, "forward", "--list"); out != "" {
		b.WriteString(out + "\n")
	} else if err != nil {
		b.WriteString(err.Error() + "\n")
	}

	return strings.TrimSpace(b.String())
}

func (a *App) runConnectSequence(ctx context.Context, cfg AppConfig, forceRestart bool) SetupResult {
	cfg = normalizeConfig(cfg)
	apiBase := effectiveAPIBase(cfg)

	if err := validateRemotePath(cfg.LauncherPath); err != nil {
		return SetupResult{Success: false, Message: err.Error(), APIBase: apiBase}
	}
	if err := validateRemotePath(cfg.AgentDir); err != nil {
		return SetupResult{Success: false, Message: err.Error(), APIBase: apiBase}
	}

	// 0. Quick check: if already reachable and ready (and not forcing restart), finish immediately.
	if !forceRestart {
		a.emitSetupProgress("check", "Checking existing agent connection...", "")
		if st, _, err := probeAgentStatus(ctx, apiBase, 1500*time.Millisecond); err == nil && isPrinterReady(st) {
			msg := "Printer is already connected and ready."
			a.emitSetupProgress("done", msg, "")
			return SetupResult{Success: true, Message: msg, APIBase: apiBase}
		}
	}

	// If CustomAPIBase points to a direct remote host (not 127.0.0.1 / localhost), ADB is not needed unless forced.
	if cfg.CustomAPIBase != "" && !strings.Contains(cfg.CustomAPIBase, "127.0.0.1") && !strings.Contains(cfg.CustomAPIBase, "localhost") && cfg.ADBTarget == "" {
		return SetupResult{
			Success: false,
			Message: fmt.Sprintf("Agent not reachable at %s", apiBase),
			APIBase: apiBase,
		}
	}

	// 1. Resolve ADB executable.
	adbBin, err := resolveADBExecutable(cfg.ADBPath)
	if err != nil {
		return SetupResult{Success: false, Message: err.Error(), APIBase: apiBase}
	}

	// 2. Connect ADB (Wi-Fi or USB).
	target := cfg.ADBTarget
	isWifi := strings.Contains(target, ":")

	if isWifi {
		for i := 1; i <= 20; i++ {
			if ctx.Err() != nil {
				return SetupResult{Cancelled: true, Message: "Connection setup cancelled.", APIBase: apiBase}
			}
			a.emitSetupProgress("adb", fmt.Sprintf("Connecting Wi-Fi ADB: %s (%d/20)...", target, i), "")
			connOut, _ := runADBGlobal(ctx, adbBin, 5*time.Second, "connect", target)
			state, stateErr := runADBTarget(ctx, adbBin, target, 4*time.Second, "get-state")
			if stateErr == nil && state == "device" {
				break
			}
			if i == 20 {
				detail := connOut
				if stateErr != nil && detail == "" {
					detail = stateErr.Error()
				}
				return SetupResult{
					Success:     false,
					Message:     fmt.Sprintf("Wi-Fi ADB not ready: %s", target),
					Diagnostics: detail,
					APIBase:     apiBase,
				}
			}
			if err := sleepWithContext(ctx, time.Second); err != nil {
				return SetupResult{Cancelled: true, Message: "Connection setup cancelled.", APIBase: apiBase}
			}
		}
	} else {
		for i := 1; i <= 10; i++ {
			if ctx.Err() != nil {
				return SetupResult{Cancelled: true, Message: "Connection setup cancelled.", APIBase: apiBase}
			}
			label := "USB ADB device"
			if target != "" {
				label = target
			}
			a.emitSetupProgress("adb", fmt.Sprintf("Checking %s (%d/10)...", label, i), "")
			state, stateErr := runADBTarget(ctx, adbBin, target, 4*time.Second, "get-state")
			if stateErr == nil && state == "device" {
				break
			}
			if i == 10 {
				detail := ""
				if stateErr != nil {
					detail = stateErr.Error()
				}
				return SetupResult{
					Success:     false,
					Message:     "ADB device not found. Set Printer IP (e.g. 192.168.1.50:5555) or connect USB.",
					Diagnostics: detail,
					APIBase:     apiBase,
				}
			}
			if err := sleepWithContext(ctx, time.Second); err != nil {
				return SetupResult{Cancelled: true, Message: "Connection setup cancelled.", APIBase: apiBase}
			}
		}
	}

	localSpec := fmt.Sprintf("tcp:%d", cfg.LocalPort)
	remoteSpec := fmt.Sprintf("tcp:%d", cfg.RemotePort)

	// 3. Non-disruptive reconnect check: forward port first and check if kokoni_agent is already running.
	// This avoids restarting the agent or truncating logs if reconnecting mid-print.
	if !forceRestart {
		a.emitSetupProgress("forward", fmt.Sprintf("Checking existing agent via port forward (%d -> %d)...", cfg.LocalPort, cfg.RemotePort), "")
		if _, ferr := runADBTarget(ctx, adbBin, target, 5*time.Second, "forward", localSpec, remoteSpec); ferr == nil {
			if st, _, serr := probeAgentStatus(ctx, apiBase, 2*time.Second); serr == nil && isPrinterReady(st) {
				msg := "Reconnected to running KOKONI agent."
				a.emitSetupProgress("done", msg, "")
				return SetupResult{Success: true, Message: msg, APIBase: apiBase}
			}
		}
	}

	// 4. Full startup sequence (matches kokoni-ec1-server/scripts/run.sh).
	if ctx.Err() != nil {
		return SetupResult{Cancelled: true, Message: "Connection setup cancelled.", APIBase: apiBase}
	}

	a.emitSetupProgress("root", "Preparing ADB root & SELinux...", "")
	_, _ = runADBTarget(ctx, adbBin, target, 8*time.Second, "root")

	// adb root may restart adbd and momentarily drop Wi-Fi ADB; ensure device is back online.
	for i := 1; i <= 8; i++ {
		if ctx.Err() != nil {
			return SetupResult{Cancelled: true, Message: "Connection setup cancelled.", APIBase: apiBase}
		}
		if isWifi {
			_, _ = runADBGlobal(ctx, adbBin, 4*time.Second, "connect", target)
		}
		if state, serr := runADBTarget(ctx, adbBin, target, 4*time.Second, "get-state"); serr == nil && state == "device" {
			break
		}
		_ = sleepWithContext(ctx, time.Second)
	}

	_, _ = runADBTarget(ctx, adbBin, target, 5*time.Second, "shell", "setenforce 0")

	a.emitSetupProgress("prepare", "Preparing agent workspace & cleaning log...", "")
	prepCmds := []string{
		fmt.Sprintf("su -c 'mkdir -p %s/jobs/uploaded'", cfg.AgentDir),
		fmt.Sprintf("su -c 'chmod -R 777 %s'", cfg.AgentDir),
		fmt.Sprintf("su -c ': > %s/current.log'", cfg.AgentDir),
		fmt.Sprintf("su -c 'chmod 666 %s/current.log'", cfg.AgentDir),
	}
	for _, c := range prepCmds {
		if ctx.Err() != nil {
			return SetupResult{Cancelled: true, Message: "Connection setup cancelled.", APIBase: apiBase}
		}
		_, _ = runADBTarget(ctx, adbBin, target, 8*time.Second, "shell", c)
	}

	a.emitSetupProgress("launcher", "Starting kokoni_launcher on printer...", "")
	startCmd := fmt.Sprintf("su -c '%s start'", cfg.LauncherPath)
	if out, lerr := runADBTarget(ctx, adbBin, target, 15*time.Second, "shell", startCmd); lerr != nil {
		diagCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		return SetupResult{
			Success:     false,
			Message:     fmt.Sprintf("Failed to start kokoni_launcher: %v", lerr),
			Diagnostics: out + "\n\n" + collectDiagnostics(diagCtx, adbBin, cfg, apiBase),
			APIBase:     apiBase,
		}
	}

	a.emitSetupProgress("forward", fmt.Sprintf("Setting port forward (%d -> %d)...", cfg.LocalPort, cfg.RemotePort), "")
	_, _ = runADBTarget(ctx, adbBin, target, 5*time.Second, "forward", "--remove", localSpec)
	if out, ferr := runADBTarget(ctx, adbBin, target, 5*time.Second, "forward", localSpec, remoteSpec); ferr != nil {
		return SetupResult{
			Success:     false,
			Message:     fmt.Sprintf("ADB port forward failed (%s -> %s): %v", localSpec, remoteSpec, ferr),
			Diagnostics: out,
			APIBase:     apiBase,
		}
	}

	// 5. Wait up to 60 seconds for agent=="running", printer=="ready", uart_connected==true.
	for i := 1; i <= 60; i++ {
		if ctx.Err() != nil {
			return SetupResult{Cancelled: true, Message: "Connection setup cancelled.", APIBase: apiBase}
		}
		st, raw, serr := probeAgentStatus(ctx, apiBase, 2*time.Second)
		if serr == nil && st.Agent == "running" && st.Printer == "ready" && st.UARTConnected {
			msg := "KOKONI printer is ready."
			a.emitSetupProgress("done", msg, "")
			return SetupResult{Success: true, Message: msg, APIBase: apiBase}
		}
		a.emitSetupProgress("wait", fmt.Sprintf("Waiting for printer ready... (%d/60)", i), raw)
		if err := sleepWithContext(ctx, time.Second); err != nil {
			return SetupResult{Cancelled: true, Message: "Connection setup cancelled.", APIBase: apiBase}
		}
	}

	// 6. Timeout diagnostics.
	diagCtx, cancel := context.WithTimeout(context.Background(), 12*time.Second)
	defer cancel()
	return SetupResult{
		Success:     false,
		Message:     "KOKONI printer did not become ready within 60 seconds.",
		Diagnostics: collectDiagnostics(diagCtx, adbBin, cfg, apiBase),
		APIBase:     apiBase,
	}
}
