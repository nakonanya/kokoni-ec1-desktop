package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net"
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

// SetupResult is returned when ConnectAndPrepare or ReinstallServer completes or fails.
type SetupResult struct {
	Success     bool   `json:"success"`
	Cancelled   bool   `json:"cancelled"`
	Message     string `json:"message"`
	Diagnostics string `json:"diagnostics"`
	APIBase     string `json:"api_base"`
}

type connectOptions struct {
	ForceRestart   bool
	ForceReinstall bool
}

type agentStatusPayload struct {
	Agent         string `json:"agent"`
	State         string `json:"state"`
	Printer       string `json:"printer"`
	UARTConnected bool   `json:"uart_connected"`
	Version       string `json:"version"`
	Job           struct {
		State string `json:"state"`
	} `json:"job"`
}

func isJobStateActive(state string) bool {
	return state == "printing" || state == "paused" || state == "pausing"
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

func hasExactLine(output, want string) bool {
	for _, line := range strings.Split(output, "\n") {
		if strings.TrimSpace(line) == want {
			return true
		}
	}
	return false
}

func lastNLines(text string, n int) string {
	text = strings.TrimRight(text, "\r\n")
	if text == "" || n <= 0 {
		return ""
	}
	lines := strings.Split(text, "\n")
	if len(lines) > n {
		lines = lines[len(lines)-n:]
	}
	return strings.Join(lines, "\n")
}

func ensureADBRootAndPermissive(ctx context.Context, adbBin, target string, isWifi bool) {
	for attempt := 0; attempt < 2; attempt++ {
		if ctx.Err() != nil {
			return
		}
		idOut, _ := runADBTarget(ctx, adbBin, target, 4*time.Second, "shell", "id")
		if strings.Contains(idOut, "uid=0") {
			break
		}

		rootOut, _ := runADBTarget(ctx, adbBin, target, 8*time.Second, "root")
		if strings.Contains(strings.ToLower(rootOut), "restarting") {
			_ = sleepWithContext(ctx, 1500*time.Millisecond)
		} else {
			_ = sleepWithContext(ctx, 500*time.Millisecond)
		}

		// adb root restarts adbd and momentarily drops Wi-Fi ADB; wait until back online.
		for i := 1; i <= 10; i++ {
			if ctx.Err() != nil {
				return
			}
			var connOut string
			if isWifi {
				connOut, _ = runADBGlobal(ctx, adbBin, 4*time.Second, "connect", target)
			}
			if ok, _ := checkADBDeviceState(ctx, adbBin, target, 4*time.Second); ok {
				break
			}
			_ = sleepWithContext(ctx, time.Second)
			ok, stateDetail := checkADBDeviceState(ctx, adbBin, target, 4*time.Second)
			if ok {
				break
			}
			if isWifi && (strings.Contains(connOut, "already connected") || strings.Contains(stateDetail, "offline")) {
				_, _ = runADBGlobal(ctx, adbBin, 4*time.Second, "disconnect", target)
				_ = sleepWithContext(ctx, 300*time.Millisecond)
			}
		}
	}

	// Run direct `setenforce 0` first (in adbd's u:r:su:s0 context after `adb root`), because on
	// KOKONI EC1's Android 5.1 `su -c` runs as u:r:init:s0 which SELinux denies from calling setenforce.
	for i := 0; i < 3; i++ {
		if ctx.Err() != nil {
			return
		}
		enfOut, _ := runADBTarget(ctx, adbBin, target, 5*time.Second, "shell",
			"setenforce 0 2>/dev/null || true; su -c 'setenforce 0' 2>/dev/null || true; getenforce 2>/dev/null || true")
		lowerEnf := strings.ToLower(enfOut)
		if strings.Contains(lowerEnf, "permissive") || strings.Contains(lowerEnf, "disabled") {
			break
		}
		_ = sleepWithContext(ctx, 500*time.Millisecond)
	}
}
// checkADBDeviceState runs "adb [-s target] get-state" capturing stdout separately from daemon stderr messages.
func checkADBDeviceState(ctx context.Context, adbBin, target string, timeout time.Duration) (bool, string) {
	cctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()

	args := make([]string, 0, 3)
	if target != "" {
		args = append(args, "-s", target)
	}
	args = append(args, "get-state")

	cmd := exec.CommandContext(cctx, adbBin, args...)
	configureCmdPlatform(cmd)

	var stdout, stderr strings.Builder
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	err := cmd.Run()

	outStr := strings.TrimSpace(stdout.String())
	errStr := strings.TrimSpace(stderr.String())
	if err == nil && hasExactLine(outStr, "device") {
		return true, "device"
	}
	if errStr != "" {
		return false, errStr
	}
	if outStr != "" {
		return false, outStr
	}
	if err != nil {
		return false, err.Error()
	}
	return false, "unknown"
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

func checkInstalledServerUpToDate(ctx context.Context, adbBin, target, launcherPath string) bool {
	checkCmd := fmt.Sprintf("su -c '%s version 2>/dev/null && /system/bin/kokoni_web --version 2>/dev/null'", launcherPath)
	out, err := runADBTarget(ctx, adbBin, target, 6*time.Second, "shell", checkCmd)
	if err != nil {
		return false
	}
	wantLauncher := "kokoni_launcher " + embeddedServerVersion
	wantWeb := "kokoni_web " + embeddedServerVersion
	return strings.Contains(out, wantLauncher) && strings.Contains(out, wantWeb)
}

func (a *App) deployEmbeddedServer(ctx context.Context, adbBin, target string, cfg AppConfig) error {
	a.emitSetupProgress("deploy", "Extracting built-in server...", "")
	extracted, err := extractEmbeddedServer()
	if err != nil {
		return err
	}
	defer extracted.Cleanup()

	if ctx.Err() != nil {
		return ctx.Err()
	}

	// Remove any stale root-owned temp binaries before `adb push` so push never hits permission errors.
	_, _ = runADBTarget(ctx, adbBin, target, 8*time.Second, "shell",
		"su -c 'rm -f /data/local/tmp/kokoni_web /data/local/tmp/kokoni_launcher' >/dev/null 2>&1 || rm -f /data/local/tmp/kokoni_web /data/local/tmp/kokoni_launcher >/dev/null 2>&1 || true")

	a.emitSetupProgress("deploy", "Uploading kokoni_web to printer...", "")
	if out, err := runADBTarget(ctx, adbBin, target, 60*time.Second, "push", extracted.WebPath, "/data/local/tmp/kokoni_web"); err != nil {
		return fmt.Errorf("adb push kokoni_web failed: %v (%s)", err, out)
	}

	a.emitSetupProgress("deploy", "Uploading kokoni_launcher to printer...", "")
	if out, err := runADBTarget(ctx, adbBin, target, 30*time.Second, "push", extracted.LauncherPath, "/data/local/tmp/kokoni_launcher"); err != nil {
		return fmt.Errorf("adb push kokoni_launcher failed: %v (%s)", err, out)
	}

	a.emitSetupProgress("deploy", "Stopping stock app & previous agent...", "")
	_, _ = runADBTarget(ctx, adbBin, target, 10*time.Second, "shell",
		"su -c 'pm disable com.dq.printer >/dev/null 2>&1 || true; am force-stop com.dq.printer >/dev/null 2>&1 || true'")
	// Stop any running kokoni_web using the freshly uploaded launcher first (works even if
	// /system/bin/kokoni_launcher was missing or corrupted), then fall back to installed launcher / killall / pkill.
	stopCmd := fmt.Sprintf(
		"su -c 'chmod 755 /data/local/tmp/kokoni_launcher >/dev/null 2>&1 || true; "+
			"/data/local/tmp/kokoni_launcher stop >/dev/null 2>&1 || true; "+
			"%s stop >/dev/null 2>&1 || true; "+
			"killall kokoni_web >/dev/null 2>&1 || pkill kokoni_web >/dev/null 2>&1 || true'",
		cfg.LauncherPath,
	)
	_, _ = runADBTarget(ctx, adbBin, target, 12*time.Second, "shell", stopCmd)
	if err := sleepWithContext(ctx, time.Second); err != nil {
		return err
	}

	a.emitSetupProgress("deploy", "Installing server binaries into /system/bin...", "")
	// Unlink destination paths (`rm -f`) before writing so Linux allocates fresh inodes
	// and never fails with ETXTBSY ("Text file busy"), then `sync` before remounting /system ro.
	installCmd := fmt.Sprintf(
		"su -c '(mount -o rw,remount /system 2>/dev/null || mount -o rw,remount /system /system) && "+
			"rm -f /system/bin/kokoni_web %s && "+
			"cat /data/local/tmp/kokoni_web > /system/bin/kokoni_web && "+
			"chmod 755 /system/bin/kokoni_web && "+
			"(chcon u:object_r:system_file:s0 /system/bin/kokoni_web 2>/dev/null || true) && "+
			"cat /data/local/tmp/kokoni_launcher > %s && "+
			"chmod 755 %s && "+
			"(chcon u:object_r:system_file:s0 %s 2>/dev/null || true) && "+
			"rm -f /data/local/tmp/kokoni_web /data/local/tmp/kokoni_launcher && "+
			"mkdir -p %s/jobs/uploaded && "+
			"chmod -R 777 %s && "+
			"sync && "+
			"(mount -o ro,remount /system 2>/dev/null || mount -o ro,remount /system /system || true)'",
		cfg.LauncherPath, cfg.LauncherPath, cfg.LauncherPath, cfg.LauncherPath, cfg.AgentDir, cfg.AgentDir,
	)
	if out, err := runADBTarget(ctx, adbBin, target, 30*time.Second, "shell", installCmd); err != nil {
		return fmt.Errorf("install to /system/bin failed: %v (%s)", err, out)
	}

	if !checkInstalledServerUpToDate(ctx, adbBin, target, cfg.LauncherPath) {
		return fmt.Errorf("server binary verification failed after install (expected %s)", embeddedServerVersion)
	}

	return nil
}

func collectDiagnostics(ctx context.Context, adbBin string, cfg AppConfig, apiBase string) string {
	var b strings.Builder

	b.WriteString("=== /api/status ===\n")
	if _, raw, err := probeAgentStatus(ctx, apiBase, 2*time.Second); err == nil {
		b.WriteString(raw + "\n")
	} else {
		b.WriteString(fmt.Sprintf("request failed: %v\n", err))
	}

	b.WriteString("\n=== installed server version ===\n")
	verCmd := fmt.Sprintf("su -c '%s version 2>&1; /system/bin/kokoni_web --version 2>&1'", cfg.LauncherPath)
	if out, err := runADBTarget(ctx, adbBin, cfg.ADBTarget, 5*time.Second, "shell", verCmd); out != "" {
		b.WriteString(out + "\n")
	} else if err != nil {
		b.WriteString(err.Error() + "\n")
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

	b.WriteString("\n=== current.log (latest 25 lines) ===\n")
	logCmd := fmt.Sprintf("su -c 'cat %s/current.log 2>&1'", cfg.AgentDir)
	if out, err := runADBTarget(ctx, adbBin, cfg.ADBTarget, 5*time.Second, "shell", logCmd); out != "" {
		b.WriteString(lastNLines(out, 25) + "\n")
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

func (a *App) runConnectSequence(ctx context.Context, cfg AppConfig, opts connectOptions) SetupResult {
	cfg = normalizeConfig(cfg)
	apiBase := effectiveAPIBase(cfg)

	if err := validateRemotePath(cfg.LauncherPath); err != nil {
		return SetupResult{Success: false, Message: err.Error(), APIBase: apiBase}
	}
	if err := validateRemotePath(cfg.AgentDir); err != nil {
		return SetupResult{Success: false, Message: err.Error(), APIBase: apiBase}
	}

	// 0. Quick check: if already reachable and ready (and not forcing restart/reinstall).
	if !opts.ForceRestart && !opts.ForceReinstall {
		a.emitSetupProgress("check", "Checking existing agent connection...", "")
		if st, _, err := probeAgentStatus(ctx, apiBase, 1500*time.Millisecond); err == nil && isPrinterReady(st) {
			if isJobStateActive(st.Job.State) {
				msg := "Connected to active print session."
				a.emitSetupProgress("done", msg, "")
				return SetupResult{Success: true, Message: msg, APIBase: apiBase}
			}
			if st.Version == embeddedServerVersion {
				msg := "Printer is already connected and ready."
				a.emitSetupProgress("done", msg, "")
				return SetupResult{Success: true, Message: msg, APIBase: apiBase}
			}
		}
	}

	// Safety guard: never allow forced restart/reinstall if an active print job is currently reachable.
	if opts.ForceRestart || opts.ForceReinstall {
		if st, _, err := probeAgentStatus(ctx, apiBase, 1500*time.Millisecond); err == nil && isJobStateActive(st.Job.State) {
			return SetupResult{
				Success: false,
				Message: "Cannot restart or reinstall server while a print job is active.",
				APIBase: apiBase,
			}
		}
	}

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
		const maxAttempts = 30
		for i := 1; i <= maxAttempts; i++ {
			if ctx.Err() != nil {
				return SetupResult{Cancelled: true, Message: "Connection setup cancelled.", APIBase: apiBase}
			}
			a.emitSetupProgress("adb", fmt.Sprintf("Waiting for printer Wi-Fi ADB: %s (%d/%d)...", target, i, maxAttempts), "")

			// Fast 1.2s TCP pre-probe so unreachable IPs during printer boot never freeze `adb connect`.
			dialer := net.Dialer{Timeout: 1200 * time.Millisecond}
			tcpConn, dialErr := dialer.DialContext(ctx, "tcp", target)
			if dialErr != nil {
				if i == maxAttempts {
					errText := dialErr.Error()
					msg := fmt.Sprintf("No response from %s (check printer power / Wi-Fi / IP address)", target)
					if strings.Contains(strings.ToLower(errText), "refused") {
						msg = fmt.Sprintf("Printer at %s refused port 5555 (enable Wi-Fi ADB via USB: adb tcpip 5555)", target)
					}
					return SetupResult{
						Success:     false,
						Message:     msg,
						Diagnostics: fmt.Sprintf("TCP %s: %s", target, errText),
						APIBase:     apiBase,
					}
				}
				if err := sleepWithContext(ctx, 800*time.Millisecond); err != nil {
					return SetupResult{Cancelled: true, Message: "Connection setup cancelled.", APIBase: apiBase}
				}
				continue
			}
			_ = tcpConn.Close()

			// TCP port 5555 is open and reachable; run adb connect.
			connOut, connErr := runADBGlobal(ctx, adbBin, 5*time.Second, "connect", target)
			if connOut == "" && connErr != nil {
				connOut = connErr.Error()
			}

			if ok, _ := checkADBDeviceState(ctx, adbBin, target, 3*time.Second); ok {
				break
			}

			if err := sleepWithContext(ctx, 800*time.Millisecond); err != nil {
				return SetupResult{Cancelled: true, Message: "Connection setup cancelled.", APIBase: apiBase}
			}

			ok, stateDetail := checkADBDeviceState(ctx, adbBin, target, 3*time.Second)
			if ok {
				break
			}

			if strings.Contains(connOut, "already connected") || strings.Contains(stateDetail, "offline") {
				_, _ = runADBGlobal(ctx, adbBin, 3*time.Second, "disconnect", target)
				_ = sleepWithContext(ctx, 300*time.Millisecond)
			}

			if i == maxAttempts {
				devsOut, _ := runADBGlobal(ctx, adbBin, 4*time.Second, "devices", "-l")
				var diagParts []string
				if connOut != "" {
					diagParts = append(diagParts, "connect: "+connOut)
				}
				if stateDetail != "" {
					diagParts = append(diagParts, "get-state: "+stateDetail)
				}
				if devsOut != "" {
					diagParts = append(diagParts, "\n=== adb devices -l ===\n"+devsOut)
				}
				msg := fmt.Sprintf("Wi-Fi ADB offline at %s (if ADB is also running on Windows/WSL simultaneously, run 'adb kill-server' on the other side)", target)
				return SetupResult{
					Success:     false,
					Message:     msg,
					Diagnostics: strings.Join(diagParts, "\n"),
					APIBase:     apiBase,
				}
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
			ok, stateDetail := checkADBDeviceState(ctx, adbBin, target, 4*time.Second)
			if ok {
				break
			}
			if i == 10 {
				return SetupResult{
					Success:     false,
					Message:     "ADB device not found. Set Printer IP (e.g. 192.168.1.50:5555) or connect USB.",
					Diagnostics: stateDetail,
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
	if !opts.ForceRestart && !opts.ForceReinstall {
		a.emitSetupProgress("forward", fmt.Sprintf("Checking existing agent via port forward (%d -> %d)...", cfg.LocalPort, cfg.RemotePort), "")
		if _, ferr := runADBTarget(ctx, adbBin, target, 5*time.Second, "forward", localSpec, remoteSpec); ferr == nil {
			if st, _, serr := probeAgentStatus(ctx, apiBase, 2*time.Second); serr == nil && isPrinterReady(st) {
				if isJobStateActive(st.Job.State) {
					msg := "Reconnected to active print session."
					a.emitSetupProgress("done", msg, "")
					return SetupResult{Success: true, Message: msg, APIBase: apiBase}
				}
				if st.Version == embeddedServerVersion {
					msg := "Reconnected to running KOKONI agent."
					a.emitSetupProgress("done", msg, "")
					return SetupResult{Success: true, Message: msg, APIBase: apiBase}
				}
			}
		}
	} else {
		// Even on force restart/reinstall, double-check via temporary port forward that no print job is active on the printer!
		if _, ferr := runADBTarget(ctx, adbBin, target, 5*time.Second, "forward", localSpec, remoteSpec); ferr == nil {
			if st, _, serr := probeAgentStatus(ctx, apiBase, 1500*time.Millisecond); serr == nil && isJobStateActive(st.Job.State) {
				return SetupResult{
					Success: false,
					Message: "Cannot restart or reinstall server while a print job is active on the printer.",
					APIBase: apiBase,
				}
			}
		}
	}

	// 4. ADB root & SELinux permissive.
	if ctx.Err() != nil {
		return SetupResult{Cancelled: true, Message: "Connection setup cancelled.", APIBase: apiBase}
	}

	a.emitSetupProgress("root", "Preparing ADB root & SELinux...", "")
	ensureADBRootAndPermissive(ctx, adbBin, target, isWifi)

	// 5. Check whether server binaries need to be installed or updated on the printer.
	needsDeploy := opts.ForceReinstall
	if !needsDeploy {
		a.emitSetupProgress("check_server", "Checking printer server installation...", "")
		if !checkInstalledServerUpToDate(ctx, adbBin, target, cfg.LauncherPath) {
			needsDeploy = true
		}
	}

	if needsDeploy {
		if err := a.deployEmbeddedServer(ctx, adbBin, target, cfg); err != nil {
			if ctx.Err() != nil {
				return SetupResult{Cancelled: true, Message: "Connection setup cancelled.", APIBase: apiBase}
			}
			diagCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
			defer cancel()
			return SetupResult{
				Success:     false,
				Message:     fmt.Sprintf("Failed to install server on printer: %v", err),
				Diagnostics: collectDiagnostics(diagCtx, adbBin, cfg, apiBase),
				APIBase:     apiBase,
			}
		}
	} else if opts.ForceRestart {
		a.emitSetupProgress("stop", "Stopping running kokoni_agent...", "")
		_, _ = runADBTarget(ctx, adbBin, target, 10*time.Second, "shell",
			fmt.Sprintf("su -c '%s stop >/dev/null 2>&1 || killall kokoni_web >/dev/null 2>&1 || pkill kokoni_web >/dev/null 2>&1 || true'", cfg.LauncherPath))
		_ = sleepWithContext(ctx, 500*time.Millisecond)
	}

	// 6. Prepare workspace & start launcher.
	a.emitSetupProgress("prepare", "Preparing agent workspace...", "")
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

	// 7. Wait up to 60 seconds for agent=="running", printer=="ready", uart_connected==true.
	// If the printer was still finishing Android boot and reset adbd (dropping port-forward or agent),
	// automatically re-apply root/SELinux, restart the launcher, and restore port forwarding.
	for i := 1; i <= 60; i++ {
		if ctx.Err() != nil {
			return SetupResult{Cancelled: true, Message: "Connection setup cancelled.", APIBase: apiBase}
		}
		st, _, serr := probeAgentStatus(ctx, apiBase, 2*time.Second)
		versionOK := !needsDeploy || st == nil || st.Version == embeddedServerVersion
		if serr == nil && st.Agent == "running" && st.Printer == "ready" && st.UARTConnected && versionOK {
			msg := fmt.Sprintf("KOKONI printer is ready (server %s).", embeddedServerVersion)
			if needsDeploy && opts.ForceReinstall {
				msg = fmt.Sprintf("Built-in server (%s) reinstalled & KOKONI printer is ready.", embeddedServerVersion)
			} else if needsDeploy {
				msg = fmt.Sprintf("Built-in server (%s) installed & KOKONI printer is ready.", embeddedServerVersion)
			} else if opts.ForceRestart {
				msg = fmt.Sprintf("Printer agent (%s) restarted & ready.", embeddedServerVersion)
			}
			a.emitSetupProgress("done", msg, "")
			return SetupResult{Success: true, Message: msg, APIBase: apiBase}
		}

		if serr != nil && i%6 == 0 && i < 55 {
			fwdOut, _ := runADBTarget(ctx, adbBin, target, 4*time.Second, "forward", "--list")
			stOut, _ := runADBTarget(ctx, adbBin, target, 4*time.Second, "shell", fmt.Sprintf("su -c '%s status'", cfg.LauncherPath))
			if !strings.Contains(fwdOut, localSpec) || strings.Contains(stOut, "stopped") {
				a.emitSetupProgress("wait", fmt.Sprintf("Recovering agent & port forward after printer boot... (%d/60)", i), "")
				if isWifi {
					_, _ = runADBGlobal(ctx, adbBin, 4*time.Second, "connect", target)
				}
				ensureADBRootAndPermissive(ctx, adbBin, target, isWifi)
				_, _ = runADBTarget(ctx, adbBin, target, 12*time.Second, "shell", startCmd)
				_, _ = runADBTarget(ctx, adbBin, target, 5*time.Second, "forward", localSpec, remoteSpec)
			}
		}

		a.emitSetupProgress("wait", fmt.Sprintf("Waiting for printer ready... (%d/60)", i), "")
		if err := sleepWithContext(ctx, time.Second); err != nil {
			return SetupResult{Cancelled: true, Message: "Connection setup cancelled.", APIBase: apiBase}
		}
	}

	// 8. Timeout diagnostics.
	diagCtx, cancel := context.WithTimeout(context.Background(), 12*time.Second)
	defer cancel()
	return SetupResult{
		Success:     false,
		Message:     "KOKONI printer did not become ready within 60 seconds.",
		Diagnostics: collectDiagnostics(diagCtx, adbBin, cfg, apiBase),
		APIBase:     apiBase,
	}
}
