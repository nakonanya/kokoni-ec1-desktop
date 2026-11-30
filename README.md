# kokoni-ec1-desktop

KOKONI EC1 3DプリンターをPCから操作するためのデスクトップGUIアプリケーションです。
本アプリはWailsベースのデスクトップアプリケーションで、プリンターのMCUへ直接接続するのではなく、Android側HTTPエージェント(`kokoni-ec1-server`)へアクセスして操作を行います。先に導入しておくことをおすすめします。https://github.com/nakonanya/kokoni-ec1-server

PC側からプリンターへ接続し、.gcodeのアップロード、印刷の開始などが可能です。必要であればPCを切断しても印刷は継続されるため、後でPCから再接続して監視・操作することもできます。

## 前提条件

以下の条件を満たしている必要があります。

1. KOKONI EC1実機側で `kokoni_web` / `kokoni_launcher` (`kokoni-ec1-server`) が導入済みであること
2. PC側に `adb` (Android SDK Platform Tools) がインストールされていること

また、gcodeも `kokoni-ec1-server` リポジトリのconfigに記載のプロファイルを用いてUltimaker Curaでスライスすることを前提としています。

### 起動と接続に関して（外部スクリプト不要）

アプリ本体（`kokoni-ec1-desktop` / `kokoni-ec1-desktop.exe`）をそのまま起動するだけで、GUI上から接続準備まで一括で行えます。

1. 初回起動時、画面上部の **Printer Connection** パネルにプリンターのIPアドレス（例: `192.168.1.50:5555`、USB接続の場合は空欄）を入力し、**Connect & Prepare** をクリックします。
2. アプリがバックグラウンドで以下の処理を自動実行します：
   - **Wi-Fi / USB ADB接続の確立** (`adb connect <IP>:5555`)
   - **稼働中エージェントへの非破壊再接続チェック**（造形中にPCを再接続した場合など、エージェント再起動やログ消去を行わずそのまま再接続）
   - **未起動時のエージェント初期化・起動** (`adb root`, `kokoni_launcher start`)
   - **ポート転送の設定** (`adb forward tcp:18080 tcp:8080`)
   - **プリンター準備完了待機** (`/api/status` が `ready` になるまで待機・失敗時は診断ログを表示)
3. 設定はOS標準の設定ディレクトリに保存され、**次回以降はアプリを開くだけで自動的に接続・準備が実行されます**。
   - Linux / WSL: `~/.config/kokoni-ec1-desktop/config.json`
   - Windows: `%AppData%\kokoni-ec1-desktop\config.json`

ADB実行パス・ポート番号・G-codeのデフォルト参照フォルダなどの環境依存設定は、画面右上の **Settings**（または下部の `Diagnostics & Configuration` → `Connection & Environment Settings`）からいつでも変更できます。

## 主な機能

- **Print Task**: 造形開始・一時停止・再開・キャンセル、進捗率および実行行数のリアルタイム表示
- **G-code File**: `.gcode` ファイルのドラッグ＆ドロップ選択、参照フォルダ記憶／固定フォルダ設定、ストリーミングアップロード
- **Extruder & Filament**: ノズル加熱 (200℃)・冷却、340mm ロード／アンロード、±20mm 微調整（造形中・冷間時の誤操作防止ロック付き）
- **Bed Leveling**: 原点復帰 (`G28`)、実機ベッド配置に対応した2Dパッドでの四隅・中央移動
- **Device & Lighting**: ADB自動接続・再接続、UART初期化、庫内ライト ON/OFF
- **Agent Log**: エージェントログの自動テール表示（スクロール位置保持対応）
- **Color Universal Design (CUD)**: 色覚特性や照明環境を問わず視認しやすいライトテーマ配色・形状／線種併用インジケーター

## 開発・ビルド環境

Linux(WSL含む)およびWindowsに対応しています。

### 必須要件
- Go 1.23.0
- Node.js / npm
- Wails CLI v2.12.0
- ADB (Android SDK Platform Tools)
- (Linuxのみ) GTK / WebKitGTK 開発用パッケージ
- (Windowsのみ) WebView2 Runtime

### Linux / WSL での環境構築 (Ubuntuの例)
```bash
sudo apt update
sudo apt install -y build-essential pkg-config libgtk-3-dev libwebkit2gtk-4.0-dev nodejs npm android-tools-adb
# Ubuntu 24.04などでは libwebkit2gtk-4.1-dev を使用
```

Wails CLIのインストールとフロントエンド依存関係の解決:
```bash
go install github.com/wailsapp/wails/v2/cmd/wails@v2.12.0
cd frontend
npm install
```

### Windows での環境構築
```powershell
winget install GoLang.Go
winget install OpenJS.NodeJS.LTS
winget install Google.PlatformTools
go install github.com/wailsapp/wails/v2/cmd/wails@v2.12.0
```

## ビルド・起動

### Linux / WSL
```bash
# 開発モード
wails dev # (Ubuntu 24.04では wails dev -tags webkit2_41)

# ビルド
wails build # (Ubuntu 24.04では wails build -tags webkit2_41)
./build/bin/kokoni-ec1-desktop
```

### Windows
```powershell
# 開発モード
wails dev

# ビルド
wails build
.\build\bin\kokoni-ec1-desktop.exe
```
