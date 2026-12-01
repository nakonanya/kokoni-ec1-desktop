# kokoni-ec1-desktop

KOKONI EC1 3DプリンターをPCから操作するためのデスクトップGUIアプリケーションです。
本アプリはWailsベースのデスクトップアプリケーションで、プリンターのMCUへ直接接続するのではなく、Android側HTTPエージェント(`kokoni-ec1-server`)へアクセスして操作を行います。先に導入しておくことをおすすめします。https://github.com/nakonanya/kokoni-ec1-server

PC側からプリンターへ接続し、.gcodeのアップロード、印刷の開始などが可能です。必要であればPCを切断しても印刷は継続されるため、後でPCから再接続して監視・操作することもできます。

## ダウンロードと導入（ビルド済みバイナリ）

ソースからビルドしなくても、GitHub の **Releases** ページから各OS向けの実行ファイルをダウンロードしてすぐに利用できます。

### Windows の場合
1. Releases から `kokoni-ec1-desktop.exe` をダウンロードし、任意のフォルダに配置します。
2. ADB を用意します（以下のいずれか）：
   - PowerShell で `winget install Google.PlatformTools` を実行する
   - または環境変数を変更したくない場合は、[Android SDK Platform-Tools (公式ZIP)](https://developer.android.com/tools/releases/platform-tools) を解凍し、`kokoni-ec1-desktop.exe` と同じフォルダ内に `platform-tools` フォルダごと置く（自動認識されます）
3. `kokoni-ec1-desktop.exe` を起動します。
   - ※初回起動時に「WindowsによってPCが保護されました」と表示された場合は、**「詳細情報」→「実行」** をクリックしてください。

### Linux / WSL (Ubuntu 24.04 等) の場合
1. 実行に必要なランタイムパッケージと ADB を導入します：
   ```bash
   sudo apt update
   sudo apt install -y android-tools-adb libgtk-3-0t64 libwebkit2gtk-4.1-0
   ```
   （※Ubuntu 22.04 以前などで `libwebkit2gtk-4.1-0` がない場合は、後述の手順でソースからビルドしてください）
2. Releases から Linux バイナリをダウンロードし、実行権限を付与して起動します：
   ```bash
   chmod +x kokoni-ec1-desktop
   ./kokoni-ec1-desktop
   ```

## 前提条件

以下の条件を満たしている必要があります。

1. KOKONI EC1実機側で `kokoni_web` / `kokoni_launcher` (`kokoni-ec1-server`) が導入済みであること
2. PC側に `adb` (Android SDK Platform Tools) がインストールされていること

また、gcodeも `kokoni-ec1-server` リポジトリのconfigに記載のプロファイルを用いてUltimaker Curaでスライスすることを前提としています。

### 起動と初期設定

アプリ本体（`kokoni-ec1-desktop` / `kokoni-ec1-desktop.exe`）をそのまま起動するだけで、GUI上から接続準備まで一括で行えます。

1. 初回起動時、画面上部の **Printer Connection** パネルにプリンターのIPアドレス（例: `192.168.1.50` または `192.168.1.50:5555`。`:5555` は省略しても自動補完されます）を入力し、**Connect & Prepare** をクリックします。
   - **USBケーブルで直接接続して使う場合**は、入力欄を**空欄**のまま **Connect & Prepare** をクリックしてください。
2. アプリがバックグラウンドで以下の処理を自動実行します：
   - **Wi-Fi / USB ADB接続の確立** (`adb connect <IP>:5555`)
   - **稼働中エージェントへの非破壊再接続チェック**（造形中にPCを再接続した場合など、エージェント再起動やログ消去を行わずそのまま再接続）
   - **未起動時のエージェント初期化・起動** (`adb root`, `kokoni_launcher start`)
   - **ポート転送の設定** (`adb forward tcp:18080 tcp:8080`)
   - **プリンター準備完了待機** (`/api/status` が `ready` になるまで待機・失敗時は診断ログを表示)
3. 設定はOS標準の設定ディレクトリに保存され、次回以降はアプリを開くだけで自動的に接続・準備が実行されます。
   - Linux / WSL: `~/.config/kokoni-ec1-desktop/config.json`
   - Windows: `%AppData%\kokoni-ec1-desktop\config.json`

#### よくある設定の確認・変更方法

- **プリンターのIPアドレスが分からない場合**:
  - ご自宅のWi-Fiルーターの管理画面（接続端末一覧）から確認するか、プリンターをPCにUSB接続した状態で `adb shell ip -4 addr show wlan0` を実行すると確認できます。
  - ルーター側でプリンターのIPアドレスを固定（DHCP固定割当）しておくと、ルーター再起動後もIPが変わらず快適です。
- **後からIPアドレスやG-codeの保存先フォルダを変更したい場合**:
  - 画面右上の **Settings** ボタン（または画面下部の `Diagnostics & Configuration` → `Connection & Environment Settings`）を開き、値を書き換えて **Save & Connect**（または **Save Settings**）を押してください。
- **Windows等で `adb command not found` と表示される場合（環境変数の変更不要）**:
  - [Android SDK Platform-Tools (公式ZIP)](https://developer.android.com/tools/releases/platform-tools) をダウンロードして解凍し、以下のいずれかを行えばシステム環境変数（PATH）を汚さずにそのまま動作します：
    1. `kokoni-ec1-desktop.exe` と同じフォルダ内に解凍した `platform-tools` フォルダをそのまま置く（自動認識されます）
    2. アプリ右上の **Settings** → `ADB Executable Path` の **Browse** ボタンから、解凍先の `adb.exe` を直接選択して保存する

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

# Linux向けビルド
wails build # (Ubuntu 24.04では wails build -tags webkit2_41)
./build/bin/kokoni-ec1-desktop

# WSL / Linux 上から Windows 向け (.exe) をクロスビルドする場合（Windows側への開発ツール導入不要）
wails build -platform windows/amd64
```

### Windows
```powershell
# 開発モード
wails dev

# ビルド
wails build
.\build\bin\kokoni-ec1-desktop.exe
```
