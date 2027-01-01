[English](README.md) | [日本語](README.ja.md)

# kokoni-ec1-desktop

<img width="2160" height="1440" alt="kokoni-ec1-desktop GUI screenshot" src="https://github.com/user-attachments/assets/a3ff8e84-37cf-4d8f-84c6-495479e640a4" />

KOKONI EC1 3DプリンターをPCから操作するためのデスクトップGUIアプリケーションです。
本アプリにはプリンター実機（Android基板）上で動作するHTTP制御エージェント（[`kokoni-ec1-server`](https://github.com/nakonanya/kokoni-ec1-server)）が内蔵されており、このデスクトップアプリ単体で実機へのサーバー自動導入・更新から日常の造形操作まで一括で完結します。

PC側から `.gcode` のアップロード・印刷開始を行った後は、必要であればPCを切断してもプリンター単体で印刷が継続され、後から再接続して進捗の監視や一時停止・ライト操作を行うことも可能です。

## ダウンロードと導入（ビルド済みバイナリ）

ソースからビルドしなくても、GitHub の [**Releases**](https://github.com/nakonanya/kokoni-ec1-desktop/releases) ページから各OS向けの実行ファイルをダウンロードしてすぐに利用できます。

### Windows の場合
1. Releases から `kokoni-ec1-desktop.exe` をダウンロードし、任意のフォルダに配置します。
2. ADB を用意します（以下のいずれか）：
   - PowerShell で `winget install Google.PlatformTools` を実行する
   - または環境変数を変更したくない場合は、[Android SDK Platform-Tools (公式ZIP)](https://developer.android.com/tools/releases/platform-tools) を解凍し、`kokoni-ec1-desktop.exe` と同じフォルダ内に `platform-tools` フォルダごと置く（自動認識されます）
3. `kokoni-ec1-desktop.exe` を起動します。
   - ※初回起動時に「WindowsによってPCが保護されました」と表示された場合は、**「詳細情報」→「実行」** をクリックしてください。

### Linux / WSL (Ubuntu 24.04 / Arch Linux 等) の場合
1. 実行に必要なランタイムパッケージと ADB を導入します：
   ```bash
   # Ubuntu 24.04 等
   sudo apt update
   sudo apt install -y android-tools-adb libgtk-3-0t64 libwebkit2gtk-4.1-0

   # Arch Linux
   sudo pacman -S --needed android-tools gtk3 webkit2gtk-4.1
   ```
   （※Ubuntu 22.04 以前などで `libwebkit2gtk-4.1-0` がない場合は、後述の手順でソースからビルドしてください）
2. Releases から Linux バイナリをダウンロードし、任意のフォルダ（例: `~/Tools`）に配置して実行権限を付与・起動します：
   ```bash
   chmod +x kokoni-ec1-desktop
   ./kokoni-ec1-desktop
   ```
   ※初回起動時に `~/.local/share/applications/kokoni-ec1.desktop` とアイコン（`~/.local/share/icons/kokoni-ec1.png`）が自動登録され、Wayland（KDE Plasma / GNOME 等）のタスクバーやアプリランチャー上でもアプリアイコンが適用されます。バイナリを別のフォルダへ移動した場合も、移動先から一度起動するだけでランチャーの参照パスが自動更新されます。

## 前提条件

以下の条件を満たしている必要があります。

1. KOKONI EC1 実機に対して ADB 接続（Wi-Fi または USB）が可能な状態であること（※実機側への `kokoni_web` / `kokoni_launcher` の設置は本アプリが初回接続時に自動で行います）
2. PC側に `adb` (Android SDK Platform Tools) があること

また、G-codeは [`kokoni-ec1-server` リポジトリの `configs/`](https://github.com/nakonanya/kokoni-ec1-server/tree/main/configs) に記載のプロファイルを用いて Ultimaker Cura でスライスすることを前提としています。

### 起動と初期設定

アプリ本体（`kokoni-ec1-desktop` / `kokoni-ec1-desktop.exe`）をそのまま起動するだけで、GUI上からサーバー導入・接続準備まで一括で行えます。

1. 初回起動時、画面上部の **Printer Connection** パネルにプリンターのIPアドレス（例: `192.168.1.50` または `192.168.1.50:5555`。`:5555` は省略しても自動補完されます）を入力し、**Connect & Prepare** をクリックします。
   - **USBケーブルで直接接続して使う場合**は、入力欄を**空欄**のまま **Connect & Prepare** をクリックしてください。
2. アプリがバックグラウンドで以下の処理を自動実行します：
   - **Wi-Fi / USB ADB接続の確立** (`adb connect <IP>:5555`)
   - **稼働中エージェントへの非破壊再接続チェック**（造形中にPCを再接続した場合など、エージェント再起動やログ消去を行わずそのまま再接続）
   - **実機側サーバーの自動インストール／自動更新**（未導入または旧バージョンの場合、純正クラウドアプリ `com.dq.printer` の競合無効化と内蔵 `kokoni_web` / `kokoni_launcher` の `/system/bin/` への設置を自動実行）
   - **未起動時のエージェント初期化・起動** (`adb root`, `kokoni_launcher start`)
   - **ポート転送の設定** (`adb forward tcp:18080 tcp:8080`)
   - **プリンター準備完了待機** (`/api/status` が `ready` になるまで待機・失敗時は診断ログを表示)
3. 設定はOS標準の設定ディレクトリに保存され、次回以降はアプリを開くだけで自動的に接続・準備が実行されます。
   - Linux / WSL: `~/.config/kokoni-ec1-desktop/config.json`
   - Windows: `%AppData%\kokoni-ec1-desktop\config.json`

#### よくある設定の確認・トラブルシューティング

- **プリンターのIPアドレスが分からない場合**:
  - ご自宅のWi-Fiルーターの管理画面（接続端末一覧）から確認するか、プリンターをPCにUSB接続した状態で `adb shell ip -4 addr show wlan0` を実行すると確認できます。
  - ルーター側でプリンターのIPアドレスを固定（DHCP固定割当）しておくと、プリンターやルーターの再起動後もIPが変わらず快適です。
- **後からIPアドレスやG-codeの保存先フォルダを変更したい場合**:
  - 画面右上の **Settings** ボタン（または画面下部の `Diagnostics & Configuration` → `Connection & Environment Settings`）を開き、値を書き換えて **Save & Connect**（または **Save Settings**）を押してください。
- **内蔵サーバーの手動再インストールやエージェントの再起動を行いたい場合**:
  - 画面右上の **Settings** を開き、**Reinstall Built-in Server**（内蔵サーバーの `/system/bin` への再配置・再起動）または **Force Restart Agent**（ログ初期化・エージェント再起動）を実行してください。
  - 処理完了時に新しいサーバープロセスの起動・ポート転送・UART接続確認まで自動で行われるため、**再インストール後にプリンター本体や本アプリを再起動する必要はありません**（なお、造形中は安全のためボタンがロックされます）。
- **ADB接続が `offline` や `already connected` で止まる場合（ADBの多重接続競合）**:
  - プリンター側（Android 5.1 の `adbd`）は、**同時に1つのADBサーバーとしかWi-Fi接続（`:5555`）を維持できません**。
  - 同一PC内の **Windows側（`adb.exe`）と WSL側（Ubuntuの `adb`）の両方**、または複数のPCから同時に接続していると競合して `offline` になります。使わない側の環境で `adb disconnect` または `adb kill-server` を実行して接続を手放してください。
  - ローカルのADBデーモン自体が不安定になった場合も、一度ターミナル（またはPowerShell）で `adb kill-server` を実行すると解消します。
- **プリンター再起動後に繋がらなくなった場合**:
  - `no response` と表示される場合：DHCPによってプリンターのIPアドレスが変わっていないか、PCが同じWi-Fiネットワークに接続されているか確認してください。
  - `connection refused` と表示される場合：プリンター側でWi-Fi ADB（ポート5555）が閉じているため、USB接続で一度 `adb tcpip 5555` を実行してください。
- **Windows等で `adb command not found` と表示される場合（環境変数の変更不要）**:
  - [Android SDK Platform-Tools (公式ZIP)](https://developer.android.com/tools/releases/platform-tools) をダウンロードして解凍し、以下のいずれかを行えばシステム環境変数（PATH）を汚さずにそのまま動作します：
    1. `kokoni-ec1-desktop.exe` と同じフォルダ内に解凍した `platform-tools` フォルダをそのまま置く（自動認識されます）
    2. アプリ右上の **Settings** → `ADB Executable Path` の **Browse** ボタンから、解凍先の `adb.exe` を直接選択して保存する

## 主な機能

- **Built-in Server Auto-Deploy**: `kokoni-ec1-server` を内蔵し、実機への初回インストール・バージョン更新・手動再インストールをGUIのみで完結
- **Print Task**: 造形開始・一時停止・再開・キャンセル、進捗率・実行行数・推定時間・レイヤー数の表示
- **G-code File**: `.gcode` ファイルのドラッグ＆ドロップ選択、参照フォルダ記憶／固定フォルダ設定、ストリーミングアップロード
- **Extruder & Filament**: 実機ノズル温度のリアルタイム表示連携、加熱 (200℃)・冷却、340mm ロード／アンロード、±20mm 微調整（造形中・冷間時の誤操作防止ロック付き）
- **Bed Leveling & Auto-Park**: 造形完了・キャンセル時の最上部・右手前（`Z58 · X100 Y0`）自動退避＆手動退避ボタン、および印刷後の造形物衝突を防ぐ誤操作防止ロック付きの原点復帰 (`G28`)・四隅／中央2Dパッド
- **Device & Lighting**: ADB自動接続・再接続、UART初期化、造形中も安全な庫内ライト ON/OFF
- **Agent Log**: エージェントログの自動テール表示（スクロール位置保持対応）
- **Color Universal Design (CUD)**: 色覚特性や照明環境を問わず視認しやすいライトテーマ配色・形状／線種併用インジケーター

## アンインストール（公式アプリ環境への復元手順）

プリンター本体から本ツールの制御サーバーを削除し、純正の KOKONI 公式スマホアプリ（`com.dq.printer`）が使える初期状態に戻す場合は、本デスクトップアプリを終了したうえで以下の手順を実行してください。

### 1. プリンター実機側の復元
PCのターミナル（Windows の場合は PowerShell またはコマンドプロンプト）から ADB で以下を実行します。
（※ PATH を通さず `platform-tools` フォルダを置いている場合は、そのフォルダ内で開き、PowerShell では `adb` を `.\adb` に読み替えて実行してください）

```bash
# Wi-Fi接続の場合（USBケーブルで直接接続している場合は不要）
adb connect <プリンターのIPアドレス>:5555

# 1. root権限の有効化とエージェントの停止（adb root 後に Wi-Fi 接続が切れた場合は再度 adb connect を実行）
adb root
adb connect <プリンターのIPアドレス>:5555
adb shell "setenforce 0 2>/dev/null || true; su -c '/system/bin/kokoni_launcher stop 2>/dev/null || killall kokoni_web 2>/dev/null || pkill kokoni_web 2>/dev/null || true'"

# 2. /system/bin に導入したサーバーバイナリの削除
adb shell "su -c '(mount -o rw,remount /system 2>/dev/null || mount -o rw,remount /system /system) && rm -f /system/bin/kokoni_web /system/bin/kokoni_launcher && (mount -o ro,remount /system 2>/dev/null || mount -o ro,remount /system /system || true)'"

# 3. 作業ディレクトリ（アップロード済みG-code・ログ等）の削除
adb shell "su -c 'rm -rf /data/local/kokoni_agent /data/local/tmp/kokoni_web /data/local/tmp/kokoni_launcher'"

# 4. 無効化していた公式アプリの再有効化とディスク同期
adb shell "su -c 'pm enable com.dq.printer && sync'"
```

上記コマンドの実行後、**プリンター本体の電源を落とし、電源プラグ（およびUSB接続している場合はUSBケーブル）を抜いた状態で電源ボタンをオン・オフして放電させてから、再度電源を入れて起動**してください。
起動が完了すると、制御基板・モーター基板ともにリセットされた状態で純正の `com.dq.printer` が通常どおり自動起動し、公式アプリから利用できるようになります。

### 2. PC側の削除
インストーラー等は使用していないため、以下のファイルを削除するだけで完了します。
- ダウンロードした実行ファイル（`kokoni-ec1-desktop.exe` / `kokoni-ec1-desktop`）
- 設定ファイル保存フォルダ：
  - Windows: `%AppData%\kokoni-ec1-desktop`
  - Linux / WSL: `~/.config/kokoni-ec1-desktop`
- （Linuxのみ）自動登録されたデスクトップエントリ・アイコン：
  - `~/.local/share/applications/kokoni-ec1.desktop`
  - `~/.local/share/icons/kokoni-ec1.png`、`~/.local/share/icons/hicolor/512x512/apps/kokoni-ec1.png`

## 開発・ビルド環境

Linux(WSL含む)およびWindowsに対応しています。

### 必須要件
- Go 1.23.0
- Node.js / npm
- Wails CLI v2.12.0
- ADB (Android SDK Platform-Tools)
- (Linuxのみ) GTK / WebKitGTK 開発用パッケージ
- (Windowsのみ) WebView2 Runtime

### Linux / WSL での環境構築 (Ubuntu / Arch Linux の例)
```bash
# Ubuntu
sudo apt update
sudo apt install -y build-essential pkg-config libgtk-3-dev libwebkit2gtk-4.0-dev nodejs npm android-tools-adb
# Ubuntu 24.04以降では libwebkit2gtk-4.1-dev を使用

# Arch Linux
sudo pacman -S --needed base-devel pkgconf gtk3 webkit2gtk-4.1 go nodejs npm android-tools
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
wails dev # (Ubuntu 24.04 / Arch Linux では wails dev -tags webkit2_41)

# Linux向けビルド
wails build # (Ubuntu 24.04 / Arch Linux では wails build -tags webkit2_41)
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

### 内蔵サーバーの更新とリリース作成

別リポジトリの [`kokoni-ec1-server`](https://github.com/nakonanya/kokoni-ec1-server) を更新した場合は、ARM 向けにビルドしたバイナリ（`kokoni_web` / `kokoni_launcher`）があるディレクトリを指定して同期スクリプトを実行します：

```bash
./scripts/sync-embedded-server.sh ../kokoni-ec1-server v0.2.0
```

32-bit ARM ELF 形式とバージョン文字列が検証されたうえで、`embedded/*.gz` の再圧縮、`embedded.go` の `embeddedServerVersion`、`embedded_test.go` の SHA-256 ハッシュが一括更新されます。

GitHub Releases への公開は GitHub Actions（`.github/workflows/release.yml`）で自動化されており、`v*` タグを push すると Linux バイナリ（`webkit2_41`）とアイコン埋め込み済みの Windows `.exe` が自動テスト・ビルドされて Release に添付されます：

```bash
git tag v0.3.1
git push origin v0.3.1
```

## フィードバック・サポート

Issue や Pull Request は日本語・英語のどちらでも歓迎します。
