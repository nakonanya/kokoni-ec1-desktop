[English](README.md) | [日本語](README.ja.md)

# kokoni-ec1-desktop

<img width="2160" height="1440" alt="kokoni-ec1-desktop GUI screenshot" src="https://github.com/user-attachments/assets/a3ff8e84-37cf-4d8f-84c6-495479e640a4" />

A desktop GUI application for controlling the **KOKONI EC1** 3D printer locally from your PC.
This application bundles the on-printer HTTP control agent ([`kokoni-ec1-server`](https://github.com/nakonanya/kokoni-ec1-server)), which runs directly on the printer's Android board. Everything from automatic server installation and updates on the printer to everyday printing operations can be completed from this single desktop app—no cloud app required.

After uploading a `.gcode` file and starting a print from your PC, you can disconnect your PC if needed and the printer will continue printing autonomously. You can reconnect later to monitor progress, pause/resume, or control the chamber light.

## Download & Installation (Prebuilt Binaries)

You can download prebuilt executables for your OS directly from the GitHub [**Releases**](https://github.com/nakonanya/kokoni-ec1-desktop/releases) page without building from source.

### Windows
1. Download `kokoni-ec1-desktop.exe` from Releases and place it in any folder.
2. Prepare **ADB** using either of the following methods:
   - Run `winget install Google.PlatformTools` in PowerShell
   - Or, if you prefer not to modify your system `PATH`, download and extract the [Android SDK Platform-Tools (official ZIP)](https://developer.android.com/tools/releases/platform-tools) and place the extracted `platform-tools` folder in the same directory as `kokoni-ec1-desktop.exe` (it will be detected automatically).
3. Launch `kokoni-ec1-desktop.exe`.
   - *Note:* If Windows SmartScreen displays "Windows protected your PC" on first launch, click **More info** → **Run anyway**.

### Linux / WSL (Ubuntu 24.04, Arch Linux, etc.)
1. Install the required runtime packages and ADB:
   ```bash
   # Ubuntu 24.04+
   sudo apt update
   sudo apt install -y android-tools-adb libgtk-3-0t64 libwebkit2gtk-4.1-0

   # Arch Linux
   sudo pacman -S --needed android-tools gtk3 webkit2gtk-4.1
   ```
   *(If `libwebkit2gtk-4.1-0` is not available on your distribution, such as Ubuntu 22.04 or earlier, please build from source using the instructions below.)*
2. Download the Linux binary from Releases, place it in any folder (e.g., `~/Tools`), grant execute permission, and run it:
   ```bash
   chmod +x kokoni-ec1-desktop
   ./kokoni-ec1-desktop
   ```
   *Note:* On first launch, the app automatically registers `~/.local/share/applications/kokoni-ec1.desktop` and its icon (`~/.local/share/icons/kokoni-ec1.png`) so the app icon appears properly on Wayland (KDE Plasma, GNOME, etc.) and in your desktop launcher. If you later move the binary to another folder, simply launch it once from the new location to update the launcher entry automatically.

## Prerequisites

The following requirements must be met:

1. ADB access (over Wi-Fi or USB) to your KOKONI EC1 printer *(the app automatically deploys `kokoni_web` and `kokoni_launcher` to the printer on first connection)*.
2. `adb` (Android SDK Platform-Tools) available on your PC.

G-code files are expected to be sliced with **Ultimaker Cura** using the profiles provided in [`kokoni-ec1-server`'s `configs/` directory](https://github.com/nakonanya/kokoni-ec1-server/tree/main/configs).

### Getting Started & Initial Setup

Simply launch the application (`kokoni-ec1-desktop` / `kokoni-ec1-desktop.exe`) to perform server deployment and connection setup directly from the GUI.

1. On first launch, enter your printer's IP address in the **Printer Connection** panel at the top (e.g., `192.168.1.50` or `192.168.1.50:5555`; `:5555` is automatically appended if omitted) and click **Connect & Prepare**.
   - **If connecting directly via a USB cable**, leave the input field **blank** and click **Connect & Prepare**.
2. The app automatically performs the following steps in the background:
   - **Establish Wi-Fi / USB ADB connection** (`adb connect <IP>:5555`)
   - **Non-destructive reconnect check for an active agent** (reconnecting mid-print will not restart the agent or clear logs)
   - **Automatic printer-side server install/update** (if missing or outdated, disables the conflicting stock cloud app `com.dq.printer` and deploys the bundled `kokoni_web` / `kokoni_launcher` binaries to `/system/bin/`)
   - **Initialize and start the agent if not running** (`adb root`, `kokoni_launcher start`)
   - **Configure port forwarding** (`adb forward tcp:18080 tcp:8080`)
   - **Wait until the printer is ready** (waits for `/api/status` to return `ready`; displays diagnostic logs on failure)
3. Settings are saved to your OS's standard configuration directory, so subsequent launches will connect and prepare automatically:
   - **Linux / WSL:** `~/.config/kokoni-ec1-desktop/config.json`
   - **Windows:** `%AppData%\kokoni-ec1-desktop\config.json`

#### Configuration & Troubleshooting

- **Finding the printer's IP address**:
  - Check the connected devices list in your Wi-Fi router's admin panel, or connect the printer via USB and run `adb shell ip -4 addr show wlan0`.
  - Assigning a static IP (DHCP reservation) to the printer on your router is recommended so the IP does not change after printer or router reboots.
- **Changing the IP address or G-code folder later**:
  - Click the **Settings** button in the top-right corner (or open `Diagnostics & Configuration` → `Connection & Environment Settings` at the bottom), update the values, and click **Save & Connect** (or **Save Settings**).
- **Manually reinstalling the built-in server or restarting the agent**:
  - Open **Settings** in the top-right corner and click **Reinstall Built-in Server** (redeploys binaries into `/system/bin` and restarts the agent) or **Force Restart Agent** (clears logs and restarts the agent).
  - Because the process automatically restarts the agent, refreshes port forwarding, and verifies UART readiness, **you do not need to reboot the printer or restart the desktop app afterwards** (these buttons are locked while a print job is active).
- **ADB stuck on `offline` or `already connected` (multiple ADB connection conflict)**:
  - The printer's Android 5.1 `adbd` can **only maintain one Wi-Fi ADB connection (`:5555`) at a time**.
  - Connecting simultaneously from **both Windows (`adb.exe`) and WSL (Ubuntu `adb`)** on the same PC, or from multiple PCs, causes conflicts and puts the device in an `offline` state. Run `adb disconnect` or `adb kill-server` on the unused environment to release the connection.
  - If your local ADB daemon becomes unstable, running `adb kill-server` in a terminal (or PowerShell) will usually resolve it.
- **Unable to reconnect after rebooting the printer**:
  - If you see `no response`: Check whether DHCP assigned a different IP address to the printer and ensure your PC is on the same Wi-Fi network.
  - If you see `connection refused`: Wi-Fi ADB (port 5555) is closed on the printer. Connect via USB and run `adb tcpip 5555` once.
- **`adb command not found` on Windows (without modifying `PATH`)**:
  - Download and extract the [Android SDK Platform-Tools (official ZIP)](https://developer.android.com/tools/releases/platform-tools), then do either of the following to run without altering your system `PATH`:
    1. Place the extracted `platform-tools` folder in the same directory as `kokoni-ec1-desktop.exe` (auto-detected).
    2. Click **Settings** in the top-right corner → click **Browse** next to `ADB Executable Path`, select the extracted `adb.exe`, and save.

## Key Features

- **Built-in Server Auto-Deploy**: Bundles `kokoni-ec1-server` for initial installation, version updates, and manual reinstallation entirely through the GUI.
- **Print Task**: Start, pause, resume, and cancel prints with progress percentage, executed line count, estimated time, and layer readout.
- **G-code File**: Drag-and-drop `.gcode` selection, remembered/pinned directory support, and streaming uploads.
- **Extruder & Filament**: Real-time nozzle temperature monitoring, preheat (200 °C) / cooldown, 340 mm load/unload, and ±20 mm micro-adjustments (with safety locks during printing or cold extrusion).
- **Bed Leveling & Auto-Park**: Automatic and manual standby parking at top-right-front (`Z58 · X100 Y0`) after print completion/cancellation, plus a safety-locked Home (`G28`) and 2D bed pad to prevent accidental collisions with finished prints.
- **Device & Lighting**: Automatic ADB connection/reconnection, UART initialization, and safe chamber light ON/OFF control even during printing.
- **Agent Log**: Auto-tailing agent log viewer with scroll-position preservation.
- **Color Universal Design (CUD)**: High-visibility light theme with combined color and shape/line-style status indicators.

## Uninstallation (Restoring the Official KOKONI App)

To remove this tool's control server from the printer and restore the stock KOKONI smartphone app (`com.dq.printer`), close this desktop app and follow the steps below.

### 1. Restore the Printer
Run the following ADB commands from your PC's terminal (PowerShell or Command Prompt on Windows).
*(If you placed the `platform-tools` folder locally without adding it to `PATH`, open your terminal inside that folder, and replace `adb` with `.\adb` if using PowerShell.)*

```bash
# For Wi-Fi connection (skip if connected directly via USB cable)
adb connect <PRINTER_IP>:5555

# 1. Enable ADB root and stop the agent (reconnect Wi-Fi ADB if adbd restarts)
adb root
adb connect <PRINTER_IP>:5555
adb shell "setenforce 0 2>/dev/null || true; su -c '/system/bin/kokoni_launcher stop 2>/dev/null || killall kokoni_web 2>/dev/null || pkill kokoni_web 2>/dev/null || true'"

# 2. Remove the server binaries installed in /system/bin
adb shell "su -c '(mount -o rw,remount /system 2>/dev/null || mount -o rw,remount /system /system) && rm -f /system/bin/kokoni_web /system/bin/kokoni_launcher && (mount -o ro,remount /system 2>/dev/null || mount -o ro,remount /system /system || true)'"

# 3. Remove working directories (uploaded G-code, logs, etc.)
adb shell "su -c 'rm -rf /data/local/kokoni_agent /data/local/tmp/kokoni_web /data/local/tmp/kokoni_launcher'"

# 4. Re-enable the official app and sync storage
adb shell "su -c 'pm enable com.dq.printer && sync'"
```

After running the commands above, **turn off the printer, unplug the power cord (and USB cable, if connected), toggle the power button on and off to discharge residual power, then plug it back in and power it on**.
Once booted, both the control board and motor board will be reset, and the official `com.dq.printer` app will launch automatically as normal.

### 2. Remove Files from Your PC
Since no installer is used, simply delete the following:
- The downloaded executable (`kokoni-ec1-desktop.exe` / `kokoni-ec1-desktop`)
- The configuration folder:
  - **Windows:** `%AppData%\kokoni-ec1-desktop`
  - **Linux / WSL:** `~/.config/kokoni-ec1-desktop`
- *(Linux only)* Auto-registered desktop entry and icons:
  - `~/.local/share/applications/kokoni-ec1.desktop`
  - `~/.local/share/icons/kokoni-ec1.png`, `~/.local/share/icons/hicolor/512x512/apps/kokoni-ec1.png`

## Development & Building

Supports Linux (including WSL) and Windows.

### Requirements
- Go 1.23.0
- Node.js / npm
- Wails CLI v2.12.0
- ADB (Android SDK Platform-Tools)
- *(Linux only)* GTK / WebKitGTK development packages
- *(Windows only)* WebView2 Runtime

### Setup on Linux / WSL (Ubuntu / Arch Linux example)
```bash
# Ubuntu
sudo apt update
sudo apt install -y build-essential pkg-config libgtk-3-dev libwebkit2gtk-4.0-dev nodejs npm android-tools-adb
# Use libwebkit2gtk-4.1-dev on Ubuntu 24.04+

# Arch Linux
sudo pacman -S --needed base-devel pkgconf gtk3 webkit2gtk-4.1 go nodejs npm android-tools
```

Install Wails CLI and frontend dependencies:
```bash
go install github.com/wailsapp/wails/v2/cmd/wails@v2.12.0
cd frontend
npm install
```

### Setup on Windows
```powershell
winget install GoLang.Go
winget install OpenJS.NodeJS.LTS
winget install Google.PlatformTools
go install github.com/wailsapp/wails/v2/cmd/wails@v2.12.0
```

## Build & Run

### Linux / WSL
```bash
# Development mode
wails dev # (On Ubuntu 24.04+ / Arch Linux, use: wails dev -tags webkit2_41)

# Build for Linux
wails build # (On Ubuntu 24.04+ / Arch Linux, use: wails build -tags webkit2_41)
./build/bin/kokoni-ec1-desktop

# Cross-build for Windows (.exe) from WSL / Linux (no Windows dev tools required)
wails build -platform windows/amd64
```

### Windows
```powershell
# Development mode
wails dev

# Build
wails build
.\build\bin\kokoni-ec1-desktop.exe
```

### Updating the Embedded Server & Publishing Releases

When [`kokoni-ec1-server`](https://github.com/nakonanya/kokoni-ec1-server) is updated, build its 32-bit ARM binaries (`kokoni_web` and `kokoni_launcher`) and run the sync script:

```bash
./scripts/sync-embedded-server.sh ../kokoni-ec1-server v0.2.0
```

This verifies the 32-bit ARM ELF headers and embedded version string, updates `embedded/*.gz`, and syncs `embeddedServerVersion` in `embedded.go` along with the SHA-256 checksums in `embedded_test.go`.

GitHub Releases are built automatically by GitHub Actions (`.github/workflows/release.yml`). Pushing a `v*` tag tests and builds both the Linux (`webkit2_41`) binary and the Windows `.exe` (with embedded icon and manifest) and attaches them to the Release:

```bash
git tag v0.3.1
git push origin v0.3.1
```

## Feedback & Support

Issues and pull requests are welcome in English or Japanese.
