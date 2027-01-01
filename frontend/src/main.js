import './style.css';

const API_DEFAULT = 'http://127.0.0.1:18080';

let appConfig = {
  adb_target: '',
  adb_path: 'adb',
  local_port: 18080,
  remote_port: 8080,
  launcher_path: '/system/bin/kokoni_launcher',
  agent_dir: '/data/local/kokoni_agent',
  auto_connect: true,
  gcode_default_dir: '',
  custom_api_base: '',
};

let configFilePath = '';
let embeddedServerVersion = '';
let remoteServerVersion = '';
let currentNozzleTemp = null;
let currentTargetTemp = null;
let apiBase = API_DEFAULT;
let lastGcodeDir = localStorage.getItem('kokoni_gcode_last_dir') || '';

let selectedFile = null;
let selectedFilePath = '';
let selectedFileName = '';
let filamentHot = false;
let levelingUnlocked = false;
let currentJobState = 'unknown';
let isOnline = false;
let uartConnected = false;
let printerZHomed = false;
let isBusy = false;
let setupRunning = false;
let setupMirrorToSettings = false;
let setupLastError = '';

document.querySelector('#app').innerHTML = `
  <main class="app">
    <header class="topbar">
      <div class="brand">
        <span class="brand-mark"></span>
        <h1>KOKONI EC1</h1>
        <span class="brand-tag">Device Controller</span>
      </div>
      <div class="topbar-right">
        <button id="headerSettingsBtn" class="btn-subtle" title="Open Environment Settings">Settings</button>
        <div class="status-pill" id="connPill">
          <span class="status-dot"></span>
          <span id="connLabel">CHECKING</span>
        </div>
      </div>
    </header>

    <section class="panel setup-card" id="setupCard">
      <div class="panel-head">
        <h2>Printer Connection</h2>
        <span class="panel-meta" id="setupModeHint">Built-in Server · ADB Auto-Setup</span>
      </div>

      <div class="row setup-row">
        <input
          id="quickAdbTarget"
          class="input mono"
          placeholder="Printer IP:Port (e.g. 192.168.1.50:5555, empty = USB)"
        />
        <button id="quickConnectBtn" class="primary">Connect &amp; Prepare</button>
        <button id="cancelSetupBtn" class="danger" hidden>Cancel</button>
      </div>

      <div id="setupStatusText" class="readout-line">Enter Printer IP (or leave empty for USB) and click Connect &amp; Prepare.</div>
      <div id="setupStatusDetail" class="setup-detail" hidden></div>

      <details id="setupDiagDetails" hidden>
        <summary>Diagnostics Output</summary>
        <pre id="setupDiagBox"></pre>
      </details>
    </section>

    <div class="workspace-grid">
      <div class="col-main">
        <section class="panel">
          <div class="panel-head">
            <h2>Print Task</h2>
            <span class="panel-meta">Job Status</span>
          </div>

          <div id="jobHuman" class="job-human">loading...</div>

          <div class="transport-bar">
            <button id="start" class="primary">Start Print</button>
            <button id="pause">Pause</button>
            <button id="resume">Resume</button>
            <button id="cancel" class="danger">Cancel</button>
          </div>
          <div id="actionResult" class="status-bar">Ready</div>
        </section>

        <section class="panel">
          <div class="panel-head">
            <h2>G-code File</h2>
            <span class="panel-meta">Upload</span>
          </div>

          <input id="fileInput" type="file" accept=".gcode" hidden />
          <div id="dropZone" class="drop-zone">
            <div id="dropZoneText" class="drop-zone-text">Drop <code>.gcode</code> file here or click to browse</div>
            <div id="dropZoneSub" class="drop-zone-sub mono"></div>
          </div>

          <div class="row upload-bar">
            <button id="chooseFile">Browse...</button>
            <button id="upload" class="primary">Upload to Printer</button>
            <span id="uploadResult" class="upload-status mono"></span>
          </div>
        </section>

        <section class="panel log-panel">
          <div class="panel-head">
            <h2>Agent Log</h2>
            <span class="panel-meta">Latest 30 lines</span>
          </div>
          <pre id="logBox">no logs</pre>
        </section>
      </div>

      <div class="col-side">
        <section class="panel">
          <div class="panel-head">
            <h2>Extruder &amp; Filament</h2>
            <span id="filamentBadge" class="thermal-tag">○ COLD</span>
          </div>

          <div id="filamentState" class="readout-line">Cold: heat first before extrude/retract.</div>

          <div class="control-group">
            <div class="control-row">
              <span class="control-label">Thermal</span>
              <div class="btn-pair">
                <button id="filamentHeat">Heat 200°C</button>
                <button id="filamentCooldown">Cooldown</button>
              </div>
            </div>

            <div class="control-row">
              <span class="control-label">Preset</span>
              <div class="btn-pair">
                <button id="filamentLoad340">Load 340mm</button>
                <button id="filamentUnload340" class="danger">Unload 340mm</button>
              </div>
            </div>

            <div class="control-row">
              <span class="control-label">Fine Jog</span>
              <div class="btn-pair">
                <button id="extrude20">+20mm</button>
                <button id="retract20">-20mm</button>
              </div>
            </div>
          </div>
        </section>

        <section class="panel">
          <div class="panel-head">
            <h2>Bed Leveling</h2>
            <button id="toggleLevelLock" class="btn-compact" type="button">Unlock</button>
          </div>

          <div class="park-standby-row">
            <button id="parkTopRight" type="button">Park Top-Right (Z58 · X100 Y0)</button>
          </div>

          <div id="levelLockState" class="readout-line level-lock-note">Locked: confirm build plate is empty before unlocking.</div>

          <div class="level-home-row">
            <button id="levelHome" type="button">Home All Axes (G28)</button>
          </div>

          <div class="bed-pad">
            <button id="levelBackLeft" class="pad-btn">
              <span class="pad-title">Left Back</span>
              <span class="pad-coord">X0 Y100</span>
            </button>
            <button id="levelBackRight" class="pad-btn">
              <span class="pad-title">Right Back</span>
              <span class="pad-coord">X100 Y100</span>
            </button>

            <button id="levelCenter" class="pad-btn pad-center">
              <span class="pad-title">Center</span>
              <span class="pad-coord">X50 Y50 · Z45</span>
            </button>

            <button id="levelFrontLeft" class="pad-btn">
              <span class="pad-title">Left Front</span>
              <span class="pad-coord">X0 Y0</span>
            </button>
            <button id="levelFrontRight" class="pad-btn">
              <span class="pad-title">Right Front</span>
              <span class="pad-coord">X100 Y0</span>
            </button>
          </div>
        </section>

        <section class="panel">
          <div class="panel-head">
            <h2>Device &amp; Lighting</h2>
            <span class="panel-meta">Control</span>
          </div>
          <div class="hw-grid">
            <button id="lightOn">Light ON</button>
            <button id="lightOff">Light OFF</button>
            <button id="initUart">Init UART</button>
            <button id="printerPrepareBtn">Reconnect</button>
          </div>
        </section>
      </div>
    </div>

    <section class="panel inspector-panel">
      <div class="panel-head inspector-head">
        <h2>Diagnostics &amp; Configuration</h2>
      </div>

      <details id="envSettingsDetails">
        <summary>Connection &amp; Environment Settings</summary>
        <div class="settings-panel">
          <div class="settings-grid">
            <label class="field">
              <span>Printer ADB Target (IP:Port or Serial)</span>
              <input id="cfgAdbTarget" class="input mono" placeholder="e.g. 192.168.1.50:5555 (empty = USB)" />
            </label>

            <label class="field">
              <span>ADB Executable Path</span>
              <div class="row field-inline">
                <input id="cfgAdbPath" class="input mono" placeholder="adb" />
                <button id="browseAdbPath" type="button">Browse</button>
              </div>
            </label>

            <label class="field">
              <span>Local Port (PC)</span>
              <input id="cfgLocalPort" class="input mono" type="number" min="1" max="65535" />
            </label>

            <label class="field">
              <span>Remote Port (Printer)</span>
              <input id="cfgRemotePort" class="input mono" type="number" min="1" max="65535" />
            </label>

            <label class="field field-wide">
              <span>Default G-code Folder (leave empty to remember last opened folder)</span>
              <div class="row field-inline">
                <input id="cfgGcodeDir" class="input mono" placeholder="e.g. /mnt/c/Users/.../gcode or C:\\Users\\...\\gcode" />
                <button id="browseGcodeDir" type="button">Browse</button>
              </div>
            </label>

            <label class="field">
              <span>Printer Launcher Path (Built-in Fixed)</span>
              <input id="cfgLauncherPath" class="input mono input-readonly" value="/system/bin/kokoni_launcher" readonly />
            </label>

            <label class="field">
              <span>Printer Agent Directory (Built-in Fixed)</span>
              <input id="cfgAgentDir" class="input mono input-readonly" value="/data/local/kokoni_agent" readonly />
            </label>

            <label class="field field-wide">
              <span>Custom Agent URL Override (optional, leave empty for http://127.0.0.1:&lt;LocalPort&gt;)</span>
              <input id="cfgCustomApiBase" class="input mono" placeholder="http://127.0.0.1:18080" />
            </label>
          </div>

          <label class="checkbox-row">
            <input id="cfgAutoConnect" type="checkbox" checked />
            <span>Automatically connect ADB &amp; prepare printer agent on app launch</span>
          </label>

          <div class="row settings-actions">
            <button id="saveCfgBtn" type="button">Save Settings</button>
            <button id="saveAndConnectBtn" class="primary" type="button">Save &amp; Connect</button>
            <button id="forceRestartAgentBtn" class="danger" type="button">Force Restart Agent</button>
            <button id="reinstallServerBtn" class="danger" type="button">Reinstall Built-in Server</button>
            <button id="refresh" type="button">Refresh Telemetry</button>
          </div>

          <div id="cfgSaveStatus" class="readout-line settings-status"></div>
          <details id="cfgDiagDetails" hidden>
            <summary>Setup Diagnostics Output</summary>
            <pre id="cfgDiagBox"></pre>
          </details>
          <div id="serverVersionNote" class="config-path-note mono"></div>
          <div id="cfgFilePathNote" class="config-path-note mono"></div>
        </div>
      </details>

      <details>
        <summary>Raw Job JSON</summary>
        <pre id="jobBox">loading...</pre>
      </details>

      <details>
        <summary>Raw Status JSON</summary>
        <pre id="statusBox">loading...</pre>
      </details>
    </section>
  </main>
`;

const $ = (id) => document.getElementById(id);

function endpoint(path) {
  return `${apiBase}${path}`;
}

function pretty(value) {
  return JSON.stringify(value, null, 2);
}

function computeApiBaseFromConfig(cfg) {
  if (cfg.custom_api_base && cfg.custom_api_base.trim()) {
    return cfg.custom_api_base.trim().replace(/\/+$/, '');
  }
  const port = Number(cfg.local_port) > 0 ? Number(cfg.local_port) : 18080;
  return `http://127.0.0.1:${port}`;
}

function updateServerVersionNote() {
  const el = $('serverVersionNote');
  if (!el) return;
  const builtin = embeddedServerVersion || 'unknown';
  const remote = isOnline ? (remoteServerVersion || 'unknown') : 'offline';
  el.textContent = `Built-in server: ${builtin} · Printer server: ${remote}`;
}

function setSettingsStatus(kind, message, diagnostics = '') {
  const el = $('cfgSaveStatus');
  if (el) {
    el.textContent = message || '';
    el.className = kind
      ? `readout-line settings-status status-${kind}`
      : 'readout-line settings-status';
  }
  const diagDetails = $('cfgDiagDetails');
  const diagBox = $('cfgDiagBox');
  if (diagDetails && diagBox) {
    if (diagnostics) {
      diagBox.textContent = diagnostics;
      diagDetails.hidden = false;
    } else {
      diagBox.textContent = '';
      diagDetails.hidden = true;
    }
  }
}

function syncFormFromConfig() {
  $('quickAdbTarget').value = appConfig.adb_target || '';
  $('cfgAdbTarget').value = appConfig.adb_target || '';
  $('cfgAdbPath').value = appConfig.adb_path || 'adb';
  $('cfgLocalPort').value = String(appConfig.local_port || 18080);
  $('cfgRemotePort').value = String(appConfig.remote_port || 8080);
  $('cfgGcodeDir').value = appConfig.gcode_default_dir || '';
  $('cfgLauncherPath').value = '/system/bin/kokoni_launcher';
  $('cfgAgentDir').value = '/data/local/kokoni_agent';
  $('cfgCustomApiBase').value = appConfig.custom_api_base || '';
  $('cfgAutoConnect').checked = Boolean(appConfig.auto_connect);

  updateServerVersionNote();
  if (configFilePath) {
    $('cfgFilePathNote').textContent = `Config file: ${configFilePath}`;
  }
}

function readConfigFromForm(overrideAdbTarget = null) {
  const adbTarget = overrideAdbTarget !== null
    ? overrideAdbTarget.trim()
    : $('cfgAdbTarget').value.trim();

  return {
    adb_target: adbTarget,
    adb_path: $('cfgAdbPath').value.trim() || 'adb',
    local_port: Number($('cfgLocalPort').value) || 18080,
    remote_port: Number($('cfgRemotePort').value) || 8080,
    gcode_default_dir: $('cfgGcodeDir').value.trim(),
    launcher_path: $('cfgLauncherPath').value.trim() || '/system/bin/kokoni_launcher',
    agent_dir: $('cfgAgentDir').value.trim() || '/data/local/kokoni_agent',
    custom_api_base: $('cfgCustomApiBase').value.trim(),
    auto_connect: Boolean($('cfgAutoConnect').checked),
  };
}

async function persistConfig(nextCfg) {
  const wailsApp = window.go?.main?.App;
  if (wailsApp?.SaveConfig) {
    const resp = await wailsApp.SaveConfig(nextCfg);
    appConfig = resp.config;
    configFilePath = resp.config_path || configFilePath;
    apiBase = resp.api_base || computeApiBaseFromConfig(appConfig);
  } else {
    appConfig = { ...appConfig, ...nextCfg };
    apiBase = computeApiBaseFromConfig(appConfig);
  }

  syncFormFromConfig();
  updateDropZoneDisplay();
}

async function request(path, options = {}) {
  const { timeoutMs = 8000, ...fetchOptions } = options;
  const controller = new AbortController();
  const timer = timeoutMs > 0 ? setTimeout(() => controller.abort(), timeoutMs) : null;

  try {
    const res = await fetch(endpoint(path), {
      ...fetchOptions,
      signal: controller.signal,
    });
    const text = await res.text();

    let body = text;
    try {
      body = JSON.parse(text);
    } catch (_) {
      // keep plain text
    }

    if (!res.ok) {
      throw new Error(typeof body === 'string' ? body : pretty(body));
    }

    return body;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function setConn(state, text) {
  const pill = $('connPill');
  const label = $('connLabel');
  if (label) {
    label.textContent = String(text).toUpperCase();
  } else {
    pill.textContent = text;
  }
  if (state === 'ok') {
    pill.className = 'status-pill ok';
  } else if (state === 'connecting') {
    pill.className = 'status-pill connecting';
  } else {
    pill.className = 'status-pill ng';
  }
}

function updateSetupCardVisibility() {
  const card = $('setupCard');
  if (!card) return;

  const shouldShow = setupRunning || !isOnline || !uartConnected || Boolean(setupLastError);
  card.hidden = !shouldShow;

  $('quickAdbTarget').disabled = setupRunning;
  $('quickConnectBtn').disabled = setupRunning || isBusy;
  $('cancelSetupBtn').hidden = !setupRunning;
}

function isJobActiveState(state) {
  return state === 'printing' || state === 'paused' || state === 'pausing';
}

function updateJobButtons(job) {
  const state = job?.state || currentJobState || 'unknown';

  const start = $('start');
  const pause = $('pause');
  const resume = $('resume');
  const cancel = $('cancel');

  start.disabled = true;
  pause.disabled = true;
  resume.disabled = true;
  cancel.disabled = true;

  if (!isOnline || !uartConnected || isBusy || setupRunning) {
    return;
  }

  if (['uploaded', 'done', 'cancelled', 'error', 'interrupted'].includes(state)) {
    start.disabled = false;
  }

  if (state === 'printing') {
    pause.disabled = false;
    cancel.disabled = false;
  }

  if (state === 'paused') {
    resume.disabled = false;
    cancel.disabled = false;
  }

  if (state === 'pausing') {
    cancel.disabled = false;
  }
}

function updateUploadButtons() {
  const chooseDisabled = isJobActiveState(currentJobState) || isBusy || setupRunning;
  const hasSelection = Boolean(selectedFile) || Boolean(selectedFilePath);
  const uploadDisabled = !isOnline || chooseDisabled || !hasSelection;

  const fileInput = $('fileInput');
  const chooseFile = $('chooseFile');
  const upload = $('upload');
  const dropZone = $('dropZone');

  if (fileInput) fileInput.disabled = chooseDisabled;
  if (chooseFile) chooseFile.disabled = chooseDisabled;
  if (upload) upload.disabled = uploadDisabled;
  if (dropZone) {
    dropZone.classList.toggle('disabled', chooseDisabled);
  }
}

function updatePrinterButtons() {
  const active = isJobActiveState(currentJobState);
  const prepareBtn = $('printerPrepareBtn');
  const forceRestartBtn = $('forceRestartAgentBtn');
  const reinstallServerBtn = $('reinstallServerBtn');
  const saveAndConnectBtn = $('saveAndConnectBtn');
  const initUart = $('initUart');
  const lightOn = $('lightOn');
  const lightOff = $('lightOff');

  if (prepareBtn) prepareBtn.disabled = active || isBusy || setupRunning;
  if (forceRestartBtn) forceRestartBtn.disabled = active || isBusy || setupRunning;
  if (reinstallServerBtn) reinstallServerBtn.disabled = active || isBusy || setupRunning;
  if (saveAndConnectBtn) saveAndConnectBtn.disabled = active || isBusy || setupRunning;
  if (initUart) initUart.disabled = !isOnline || active || isBusy || setupRunning;
  if (lightOn) lightOn.disabled = !isOnline || !uartConnected || isBusy || setupRunning;
  if (lightOff) lightOff.disabled = !isOnline || !uartConnected || isBusy || setupRunning;
}

function updateAllButtons(job) {
  updateJobButtons(job);
  updateUploadButtons();
  updateFilamentButtons();
  updateLevelingButtons();
  updatePrinterButtons();
  updateSetupCardVisibility();
}

function setBusy(busy) {
  isBusy = busy;
  updateAllButtons({ state: currentJobState });
}

function jobStateSymbol(state) {
  switch (state) {
    case 'printing':
      return '▶ ';
    case 'paused':
    case 'pausing':
      return '❚❚ ';
    case 'done':
      return '✓ ';
    case 'uploaded':
      return '● ';
    case 'cancelled':
    case 'error':
    case 'interrupted':
      return '✕ ';
    default:
      return '○ ';
  }
}

function fmtDurationShort(sec) {
  const n = Number(sec || 0);
  if (!n || n <= 0) return '';
  const h = Math.floor(n / 3600);
  const m = Math.round((n % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m`;
  return `${Math.round(n)}s`;
}

function renderJob(job) {
  const summary = job.summary || {};
  const pct = job.progress_pct || 0;
  const warnings = summary.warnings || [];
  const rawState = job.state || 'unknown';
  const stateClass = `state-${rawState}`;
  const stateLabel = `${jobStateSymbol(rawState)}${String(rawState).toUpperCase()}`;

  const visibleWarnings = warnings.filter((w) => {
    const text = String(w);
    if (text.includes('M140 is present')) return false;
    if (text.includes('M106 is present')) return false;
    return true;
  });

  const warningHtml = visibleWarnings.length
    ? `<div class="warnings">${visibleWarnings.map((w) => `<div><span class="warn-tag">▲ WARN</span>${escapeHtml(w)}</div>`).join('')}</div>`
    : ``;

  const errorHtml = job.error
    ? `<div class="job-error"><span class="err-tag">✕ ERROR</span>${escapeHtml(job.error)}</div>`
    : ``;

  const metaParts = [];
  const est = fmtDurationShort(summary.estimated_time_sec);
  if (est) metaParts.push(`Est. ${est}`);
  if (summary.layer_count > 0) metaParts.push(`${summary.layer_count} layers`);
  if (summary.filament_mm > 0) metaParts.push(`${(summary.filament_mm / 1000).toFixed(2)}m filament`);
  const metaHtml = metaParts.length
    ? `<div class="job-summary-meta mono">${escapeHtml(metaParts.join(' · '))}</div>`
    : ``;

  const curLine = Number(job.current_line || 0).toLocaleString('en-US');
  const totLine = Number(job.total_lines || 0).toLocaleString('en-US');

  return `
    <div class="job-top">
      <span class="job-filename mono">${escapeHtml(job.file_name || 'No G-code loaded')}</span>
      <span class="state ${stateClass}">${escapeHtml(stateLabel)}</span>
    </div>

    ${metaHtml}

    <div class="job-metrics">
      <span class="job-pct mono">${pct}%</span>
      <span class="job-lines mono">${curLine} / ${totLine} LINES</span>
    </div>

    <div class="progress">
      <div class="progress-bar" style="width:${Math.max(0, Math.min(100, pct))}%"></div>
    </div>

    ${errorHtml}
    ${warningHtml}
  `;
}

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

async function refresh() {
  try {
    const status = await request('/api/status');
    const job = await request('/api/job');

    isOnline = true;
    uartConnected = status?.uart_connected !== false;
    printerZHomed = status?.z_homed === true;
    remoteServerVersion = typeof status?.version === 'string' ? status.version : '';
    currentJobState = job?.state || 'unknown';

    const hasNozzle = typeof status?.nozzle_temp === 'number' && status.nozzle_temp > 0;
    currentNozzleTemp = hasNozzle ? status.nozzle_temp : null;
    currentTargetTemp = typeof status?.target_temp === 'number' ? status.target_temp : null;

    if (uartConnected) {
      setupLastError = '';
    }

    if (!uartConnected || isJobActiveState(currentJobState)) {
      filamentHot = false;
      levelingUnlocked = false;
    } else if (currentNozzleTemp !== null) {
      if (currentNozzleTemp >= 180) {
        filamentHot = true;
      } else if (currentNozzleTemp < 170 && (currentTargetTemp === null || currentTargetTemp < 170)) {
        filamentHot = false;
      }
    }

    $('statusBox').textContent = pretty(status);
    $('jobBox').textContent = pretty(job);
    $('jobHuman').innerHTML = renderJob(job);
    updateServerVersionNote();
    updateAllButtons(job);

    if (!setupRunning) {
      if (uartConnected) {
        setConn('ok', 'connected');
      } else {
        setConn('ng', 'uart disconnected');
      }
    }

    return { status, job };
  } catch (err) {
    isOnline = false;
    uartConnected = false;
    printerZHomed = false;
    remoteServerVersion = '';
    currentJobState = 'unknown';
    currentNozzleTemp = null;
    currentTargetTemp = null;
    filamentHot = false;
    levelingUnlocked = false;

    $('statusBox').textContent = String(err.message || err);
    $('jobBox').textContent = 'unavailable';
    $('jobHuman').textContent = 'unavailable';
    updateServerVersionNote();
    updateDropZoneDisplay();
    updateAllButtons({ state: 'unknown' });
    if (!setupRunning) {
      setConn('ng', 'offline');
    }
    return null;
  }
}

async function reloadLogs() {
  if (!isOnline) return;
  try {
    const text = await request('/api/logs?lines=30');
    const logBox = $('logBox');
    const wasAtBottom = logBox.scrollHeight - logBox.scrollTop - logBox.clientHeight <= 24;
    logBox.textContent = typeof text === 'string' ? text : pretty(text);
    if (wasAtBottom) {
      logBox.scrollTop = logBox.scrollHeight;
    }
  } catch (err) {
    $('logBox').textContent = String(err.message || err);
  }
}

async function runSetup(options = false) {
  const forceRestart = typeof options === 'object' ? Boolean(options.forceRestart) : Boolean(options);
  const forceReinstall = typeof options === 'object' ? Boolean(options.forceReinstall) : false;
  const fromSettings = typeof options === 'object' ? Boolean(options.fromSettings) : false;

  const wailsApp = window.go?.main?.App;
  if (!wailsApp?.ConnectAndPrepare) {
    const msg = 'ADB auto-setup requires the Wails desktop runtime.';
    $('setupStatusText').textContent = msg;
    if (fromSettings) setSettingsStatus('error', `✕ ${msg}`);
    await refresh();
    return;
  }
  if (setupRunning) return;

  setupRunning = true;
  setupMirrorToSettings = fromSettings || Boolean($('envSettingsDetails')?.open);
  setupLastError = '';
  $('setupDiagDetails').hidden = true;
  $('setupDiagBox').textContent = '';
  $('setupStatusDetail').hidden = true;
  $('setupStatusDetail').textContent = '';
  let initialMsg = 'Starting connection & server check...';
  if (forceReinstall) {
    initialMsg = 'Reinstalling built-in server onto printer...';
  } else if (forceRestart) {
    initialMsg = 'Restarting printer agent via ADB...';
  }
  $('setupStatusText').textContent = initialMsg;
  if (setupMirrorToSettings) {
    setSettingsStatus('info', `◎ ${initialMsg}`);
  }
  setConn('connecting', 'connecting...');
  updateAllButtons({ state: currentJobState });

  try {
    const res = forceReinstall && wailsApp.ReinstallServer
      ? await wailsApp.ReinstallServer()
      : await wailsApp.ConnectAndPrepare(forceRestart);
    if (res?.api_base) {
      apiBase = res.api_base;
    }

    if (res?.success) {
      setupLastError = '';
      const okMsg = res.message || 'KOKONI printer is ready.';
      $('setupStatusText').textContent = okMsg;
      $('setupStatusDetail').hidden = true;
      if (setupMirrorToSettings) {
        setSettingsStatus('ok', `✓ ${okMsg}`);
      }
    } else if (res?.cancelled) {
      setupLastError = 'cancelled';
      const cancelMsg = res.message || 'Connection setup cancelled.';
      $('setupStatusText').textContent = cancelMsg;
      if (setupMirrorToSettings) {
        setSettingsStatus('error', `▲ ${cancelMsg}`);
      }
    } else {
      setupLastError = res?.message || 'Connection failed.';
      $('setupStatusText').textContent = setupLastError;
      if (res?.diagnostics) {
        $('setupDiagBox').textContent = res.diagnostics;
        $('setupDiagDetails').hidden = false;
      }
      if (setupMirrorToSettings) {
        setSettingsStatus('error', `✕ ${setupLastError}`, res?.diagnostics || '');
      }
    }
  } catch (err) {
    setupLastError = String(err?.message || err);
    $('setupStatusText').textContent = setupLastError;
    if (setupMirrorToSettings) {
      setSettingsStatus('error', `✕ ${setupLastError}`);
    }
  } finally {
    setupRunning = false;
    setupMirrorToSettings = false;
    await refresh();
    await reloadLogs();
    updateAllButtons({ state: currentJobState });
  }
}

if (window.runtime?.EventsOnMultiple) {
  window.runtime.EventsOnMultiple('setup:progress', (progress) => {
    if (!progress) return;
    if (progress.message) {
      $('setupStatusText').textContent = progress.message;
      if (setupMirrorToSettings) {
        setSettingsStatus('info', `◎ ${progress.message}`);
      }
    }
    const detailEl = $('setupStatusDetail');
    if (detailEl) {
      if (progress.detail) {
        detailEl.textContent = progress.detail;
        detailEl.hidden = false;
      } else {
        detailEl.hidden = true;
      }
    }
  }, -1);
}

async function sendManualCommand(cmd) {
  return request(`/api/send?cmd=${encodeURIComponent(cmd)}`, {
    method: 'POST',
    timeoutMs: 180000,
  });
}

async function sendCommandSequence(commands) {
  for (const cmd of commands) {
    await sendManualCommand(cmd);
  }
}

function updateFilamentButtons() {
  const active = isJobActiveState(currentJobState);
  const disabledBase = !isOnline || !uartConnected || active || isBusy || setupRunning;

  const heat = $('filamentHeat');
  const cooldown = $('filamentCooldown');
  const buttons = [
    $('filamentLoad340'), $('filamentUnload340'),
    $('extrude20'), $('retract20'),
  ];

  if (heat) heat.disabled = disabledBase;
  if (cooldown) cooldown.disabled = disabledBase;

  for (const btn of buttons) {
    if (!btn) continue;
    btn.disabled = disabledBase || !filamentHot;
  }

  const badge = $('filamentBadge');
  if (badge) {
    const tempStr = currentNozzleTemp !== null
      ? (currentTargetTemp && currentTargetTemp > 0
          ? `${currentNozzleTemp.toFixed(1)} / ${Math.round(currentTargetTemp)}°C`
          : `${currentNozzleTemp.toFixed(1)}°C`)
      : '';

    if (active) {
      badge.textContent = tempStr ? `■ ${tempStr}` : '■ LOCKED';
      badge.className = 'thermal-tag locked';
    } else if (filamentHot) {
      badge.textContent = tempStr ? `▲ ${tempStr} HOT` : '▲ 200°C HOT';
      badge.className = 'thermal-tag hot';
    } else if (currentTargetTemp && currentTargetTemp >= 180) {
      badge.textContent = tempStr ? `◎ ${tempStr}` : '◎ HEATING';
      badge.className = 'thermal-tag heating';
    } else {
      badge.textContent = tempStr ? `○ ${tempStr}` : '○ COLD';
      badge.className = 'thermal-tag';
    }
  }

  const state = $('filamentState');
  if (state) {
    if (!isOnline) {
      state.textContent = 'Offline: connect to agent first.';
    } else if (!uartConnected) {
      state.textContent = 'UART disconnected: press Init UART or Reconnect.';
    } else if (active) {
      state.textContent = 'Filament controls disabled while job is active.';
    } else if (filamentHot) {
      state.textContent = 'Hot: extrusion controls enabled.';
    } else if (currentNozzleTemp !== null && currentNozzleTemp >= 50) {
      state.textContent = 'Cooling (extrusion locked below 170°C): heat to 200°C first.';
    } else {
      state.textContent = 'Cold: heat first before extrude/retract.';
    }
  }
}

async function heatFilament() {
  if (isBusy || setupRunning) return;
  const ok = confirm('Heat nozzle to 200℃ for filament operation?');
  if (!ok) return;

  setBusy(true);
  try {
    $('actionResult').textContent = 'Heating to 200℃...';
    await sendManualCommand('M109 S200');
    filamentHot = true;
    $('actionResult').textContent = 'Nozzle heated to 200℃.';
    await refresh();
    await reloadLogs();
  } catch (err) {
    filamentHot = false;
    $('actionResult').textContent = String(err.message || err);
  } finally {
    setBusy(false);
  }
}

async function cooldownFilament() {
  if (isBusy || setupRunning) return;
  const ok = confirm('Cooldown nozzle?');
  if (!ok) return;

  setBusy(true);
  try {
    await sendManualCommand('M104 S0');
    filamentHot = false;
    $('actionResult').textContent = 'Cooldown command sent.';
    await refresh();
    await reloadLogs();
  } catch (err) {
    $('actionResult').textContent = String(err.message || err);
  } finally {
    setBusy(false);
  }
}

async function sendLevelingSequence(label, commands) {
  if (isBusy || setupRunning) return;
  if (!levelingUnlocked) {
    alert('Bed Leveling is locked. Click Unlock after confirming the build plate is empty.');
    return;
  }
  if (isJobActiveState(currentJobState)) {
    alert('Leveling controls are disabled while a job is active.');
    return;
  }

  const ok = confirm(`${label}?\n\nMake sure no printed object is left on the build plate.`);
  if (!ok) return;

  setBusy(true);
  try {
    $('actionResult').textContent = `${label}...`;
    await sendCommandSequence(commands);
    $('actionResult').textContent = `${label} done.`;
    await refresh();
    await reloadLogs();
  } catch (err) {
    $('actionResult').textContent = String(err.message || err);
  } finally {
    setBusy(false);
  }
}

function updateLevelingButtons() {
  const baseDisabled = !isOnline || !uartConnected || isJobActiveState(currentJobState) || isBusy || setupRunning;
  const parkBtn = $('parkTopRight');
  const toggleBtn = $('toggleLevelLock');
  const noteEl = $('levelLockState');

  if (parkBtn) {
    parkBtn.disabled = baseDisabled;
  }

  if (toggleBtn) {
    toggleBtn.disabled = baseDisabled;
    toggleBtn.textContent = levelingUnlocked ? '▲ Lock' : 'Unlock';
    toggleBtn.className = levelingUnlocked ? 'btn-compact level-unlocked-btn' : 'btn-compact';
  }

  if (noteEl) {
    if (!isOnline || !uartConnected) {
      noteEl.textContent = 'Offline: connect printer before bed leveling.';
      noteEl.className = 'readout-line level-lock-note';
    } else if (isJobActiveState(currentJobState)) {
      noteEl.textContent = 'Locked while print job is active.';
      noteEl.className = 'readout-line level-lock-note';
    } else if (levelingUnlocked) {
      noteEl.textContent = '▲ Unlocked: ensure build plate is clear before moving axes.';
      noteEl.className = 'readout-line level-lock-note unlocked';
    } else {
      noteEl.textContent = 'Locked: confirm build plate is empty before unlocking.';
      noteEl.className = 'readout-line level-lock-note';
    }
  }

  const moveDisabled = baseDisabled || !levelingUnlocked;
  const ids = [
    'levelHome',
    'levelCenter',
    'levelFrontLeft',
    'levelFrontRight',
    'levelBackLeft',
    'levelBackRight',
  ];

  for (const id of ids) {
    const btn = $(id);
    if (btn) btn.disabled = moveDisabled;
  }
}

async function moveFilament(mm) {
  if (isBusy || setupRunning) return;
  if (!filamentHot) {
    alert('Nozzle is not marked as hot. Press Heat 200℃ first.');
    return;
  }

  if (isJobActiveState(currentJobState)) {
    alert('Filament controls are disabled while a job is active.');
    return;
  }

  const direction = mm > 0 ? 'extrude' : 'retract';
  const ok = confirm(`${direction} ${Math.abs(mm)}mm?\n\nOnly do this when the nozzle is hot and filament movement is expected.`);
  if (!ok) return;

  setBusy(true);
  try {
    $('actionResult').textContent = `${direction} ${Math.abs(mm)}mm...`;
    await sendCommandSequence([
      'G91',
      `G1 E${mm} F300`,
      'G90',
    ]);
    $('actionResult').textContent = `${direction} ${Math.abs(mm)}mm done.`;
    await refresh();
    await reloadLogs();
  } catch (err) {
    $('actionResult').textContent = String(err.message || err);
  } finally {
    setBusy(false);
  }
}

async function post(path) {
  if (isBusy || setupRunning) return;
  setBusy(true);
  try {
    await request(path, { method: 'POST', timeoutMs: 30000 });
    $('actionResult').textContent = 'OK';
    await refresh();
    await reloadLogs();
  } catch (err) {
    $('actionResult').textContent = String(err.message || err);
  } finally {
    setBusy(false);
  }
}

function getEffectiveGcodeDir() {
  return appConfig.gcode_default_dir || lastGcodeDir || '';
}

function updateDropZoneDisplay() {
  const textEl = $('dropZoneText');
  const subEl = $('dropZoneSub');
  if (!textEl || !subEl) return;

  if (selectedFileName) {
    textEl.innerHTML = `Selected: <strong>${escapeHtml(selectedFileName)}</strong>`;
  } else {
    textEl.innerHTML = `Drop <code>.gcode</code> file here or click to browse`;
  }

  const dir = getEffectiveGcodeDir();
  if (selectedFilePath) {
    subEl.textContent = selectedFilePath;
  } else if (dir) {
    const mode = appConfig.gcode_default_dir ? 'Default folder' : 'Last folder';
    subEl.textContent = `${mode}: ${dir}`;
  } else {
    subEl.textContent = '';
  }
}

function setSelectedFileObject(file) {
  if (!file) return;
  if (!file.name.toLowerCase().endsWith('.gcode')) {
    $('uploadResult').textContent = 'Only .gcode files are allowed.';
    return;
  }
  selectedFile = file;
  selectedFilePath = '';
  selectedFileName = file.name;
  $('uploadResult').textContent = `Ready: ${file.name}`;
  updateDropZoneDisplay();
  updateUploadButtons();
}

function setSelectedPath(path, name = '', dir = '') {
  if (!path) return;
  if (!path.toLowerCase().endsWith('.gcode')) {
    $('uploadResult').textContent = 'Only .gcode files are allowed.';
    return;
  }
  const normalized = path.replaceAll('\\', '/');
  const parts = normalized.split('/');
  const resolvedName = name || parts[parts.length - 1] || path;
  const resolvedDir = dir || (parts.length > 1 ? parts.slice(0, -1).join('/') : '');

  selectedFile = null;
  selectedFilePath = path;
  selectedFileName = resolvedName;

  if (resolvedDir) {
    lastGcodeDir = resolvedDir;
    localStorage.setItem('kokoni_gcode_last_dir', lastGcodeDir);
  }

  $('uploadResult').textContent = `Ready: ${resolvedName}`;
  updateDropZoneDisplay();
  updateUploadButtons();
}

async function openFilePicker() {
  if (isJobActiveState(currentJobState) || isBusy || setupRunning) return;

  const wailsApp = window.go?.main?.App;
  if (wailsApp?.SelectGcodeFile) {
    try {
      const picked = await wailsApp.SelectGcodeFile(getEffectiveGcodeDir());
      if (picked && picked.path) {
        setSelectedPath(picked.path, picked.name, picked.dir);
      }
      return;
    } catch (err) {
      $('uploadResult').textContent = String(err?.message || err);
      return;
    }
  }

  $('fileInput')?.click();
}

$('headerSettingsBtn').onclick = () => {
  const details = $('envSettingsDetails');
  if (details) {
    details.open = true;
    details.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
};

$('quickConnectBtn').onclick = async () => {
  try {
    const nextCfg = readConfigFromForm($('quickAdbTarget').value);
    await persistConfig(nextCfg);
    await runSetup(false);
  } catch (err) {
    $('setupStatusText').textContent = String(err?.message || err);
  }
};

$('quickAdbTarget').addEventListener('input', () => {
  if ($('cfgAdbTarget').value !== $('quickAdbTarget').value) {
    $('cfgAdbTarget').value = $('quickAdbTarget').value;
  }
});

$('cfgAdbTarget').addEventListener('input', () => {
  if ($('quickAdbTarget').value !== $('cfgAdbTarget').value) {
    $('quickAdbTarget').value = $('cfgAdbTarget').value;
  }
});

$('quickAdbTarget').addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    $('quickConnectBtn').click();
  }
});

$('cancelSetupBtn').onclick = async () => {
  try {
    await window.go?.main?.App?.CancelSetup?.();
  } catch (_) {
    // ignore
  }
};

$('printerPrepareBtn').onclick = () => runSetup(false);

$('saveCfgBtn').onclick = async () => {
  try {
    await persistConfig(readConfigFromForm());
    setSettingsStatus('ok', '✓ Settings saved.');
    await refresh();
  } catch (err) {
    setSettingsStatus('error', `✕ ${String(err?.message || err)}`);
  }
};

$('saveAndConnectBtn').onclick = async () => {
  try {
    await persistConfig(readConfigFromForm());
    setSettingsStatus('info', '◎ Settings saved. Starting connection...');
    await runSetup({ forceRestart: false, fromSettings: true });
  } catch (err) {
    setSettingsStatus('error', `✕ ${String(err?.message || err)}`);
  }
};

$('forceRestartAgentBtn').onclick = async () => {
  if (isJobActiveState(currentJobState)) {
    alert('Cannot restart agent while a print job is active.');
    return;
  }
  const ok = confirm('Force restart kokoni_launcher on the printer and clear current.log?');
  if (!ok) return;

  try {
    await persistConfig(readConfigFromForm());
    await runSetup({ forceRestart: true, fromSettings: true });
  } catch (err) {
    setSettingsStatus('error', `✕ ${String(err?.message || err)}`);
  }
};

$('reinstallServerBtn').onclick = async () => {
  if (isJobActiveState(currentJobState)) {
    alert('Cannot reinstall server while a print job is active.');
    return;
  }
  const ok = confirm('Push and reinstall built-in server into /system/bin on the printer?');
  if (!ok) return;

  try {
    await persistConfig(readConfigFromForm());
    await runSetup({ forceReinstall: true, fromSettings: true });
  } catch (err) {
    setSettingsStatus('error', `✕ ${String(err?.message || err)}`);
  }
};

$('browseGcodeDir').onclick = async () => {
  const wailsApp = window.go?.main?.App;
  if (!wailsApp?.SelectGcodeDirectory) {
    $('cfgSaveStatus').textContent = 'Folder picker requires Wails desktop runtime.';
    return;
  }
  try {
    const dir = await wailsApp.SelectGcodeDirectory($('cfgGcodeDir').value.trim() || getEffectiveGcodeDir());
    if (dir) {
      $('cfgGcodeDir').value = dir;
    }
  } catch (err) {
    $('cfgSaveStatus').textContent = String(err?.message || err);
  }
};

$('browseAdbPath').onclick = async () => {
  const wailsApp = window.go?.main?.App;
  if (!wailsApp?.SelectADBExecutable) {
    $('cfgSaveStatus').textContent = 'File picker requires Wails desktop runtime.';
    return;
  }
  try {
    const picked = await wailsApp.SelectADBExecutable($('cfgAdbPath').value.trim());
    if (picked) {
      $('cfgAdbPath').value = picked;
    }
  } catch (err) {
    $('cfgSaveStatus').textContent = String(err?.message || err);
  }
};

$('refresh').onclick = async () => {
  await refresh();
  await reloadLogs();
};

$('chooseFile').onclick = openFilePicker;
$('dropZone').onclick = openFilePicker;

$('dropZone').addEventListener('dragover', (event) => {
  event.preventDefault();
  if (isJobActiveState(currentJobState) || isBusy || setupRunning) return;
  $('dropZone').classList.add('dragover');
});

$('dropZone').addEventListener('dragleave', () => {
  $('dropZone').classList.remove('dragover');
});

$('dropZone').addEventListener('drop', (event) => {
  event.preventDefault();
  $('dropZone').classList.remove('dragover');
  if (isJobActiveState(currentJobState) || isBusy || setupRunning) return;

  const file = event.dataTransfer?.files?.[0];
  if (file) {
    setSelectedFileObject(file);
  }
});

if (window.runtime?.OnFileDrop) {
  window.runtime.OnFileDrop((_x, _y, paths) => {
    $('dropZone')?.classList.remove('dragover');
    if (isJobActiveState(currentJobState) || isBusy || setupRunning) return;
    if (Array.isArray(paths) && paths.length > 0) {
      setSelectedPath(paths[0]);
    }
  }, false);
}

$('fileInput').onchange = (event) => {
  const file = event.target.files?.[0] || null;
  if (file) {
    setSelectedFileObject(file);
  }
};

$('upload').onclick = async () => {
  if (isBusy || setupRunning) return;
  if (!selectedFile && !selectedFilePath) {
    $('uploadResult').textContent = 'Select a .gcode file first.';
    return;
  }

  setBusy(true);
  try {
    $('uploadResult').textContent = 'Uploading...';
    let uploadedName = selectedFileName;

    const wailsApp = window.go?.main?.App;
    if (selectedFilePath && wailsApp?.UploadGcodePath) {
      const respText = await wailsApp.UploadGcodePath(apiBase, selectedFilePath);
      try {
        const parsed = JSON.parse(respText);
        uploadedName = parsed.file_name || uploadedName;
      } catch (_) {
        // keep selectedFileName
      }
    } else if (selectedFile) {
      if (!selectedFile.name.toLowerCase().endsWith('.gcode')) {
        $('uploadResult').textContent = 'Only .gcode files are allowed.';
        return;
      }
      const form = new FormData();
      form.append('gcode', selectedFile);
      const data = await request('/api/job/upload', {
        method: 'POST',
        body: form,
        timeoutMs: 120000,
      });
      uploadedName = data.file_name || selectedFile.name;
    }

    $('uploadResult').textContent = `Uploaded: ${uploadedName}`;
    await refresh();
    await reloadLogs();
  } catch (err) {
    $('uploadResult').textContent = String(err.message || err);
  } finally {
    setBusy(false);
  }
};

$('start').onclick = () => {
  const ok = confirm('Start printing the uploaded G-code?\n\nCheck that the printer is ready, the build plate is clear, and filament is loaded.');
  if (!ok) return;
  filamentHot = false;
  levelingUnlocked = false;
  post('/api/job/start');
};

$('pause').onclick = () => post('/api/job/pause');
$('resume').onclick = () => post('/api/job/resume');

$('cancel').onclick = () => {
  const ok = confirm('Cancel the current job?\n\nThe running command may finish before the job stops.');
  if (!ok) return;
  filamentHot = false;
  post('/api/job/cancel');
};

$('filamentHeat').onclick = heatFilament;
$('filamentCooldown').onclick = cooldownFilament;

$('filamentLoad340').onclick = () => moveFilament(340);
$('filamentUnload340').onclick = () => moveFilament(-340);

$('extrude20').onclick = () => moveFilament(20);
$('retract20').onclick = () => moveFilament(-20);

$('parkTopRight').onclick = async () => {
  if (isBusy || setupRunning) return;
  if (isJobActiveState(currentJobState)) {
    alert('Cannot park manually while a job is active.');
    return;
  }
  const msg = printerZHomed
    ? 'Move head to Top-Right-Front standby position (Z58 · X100 Y0)?'
    : 'Move head to Top-Right-Front standby position (Z58 · X100 Y0)?\n\nNote: Z axis has not been homed (G28) since printer power-on. If the head is already at the very top ceiling, Z58 may touch the upper limit. Continue?';
  if (!confirm(msg)) return;

  setBusy(true);
  try {
    $('actionResult').textContent = 'Parking head at Top-Right-Front (Z58 · X100 Y0)...';
    await sendManualCommand('G90\nG1 Z58 F900\nG28 X0 Y0\nM84');
    $('actionResult').textContent = 'Parked at Top-Right-Front (Z58 · X100 Y0).';
    await refresh();
    await reloadLogs();
  } catch (err) {
    $('actionResult').textContent = String(err.message || err);
  } finally {
    setBusy(false);
  }
};

$('toggleLevelLock').onclick = () => {
  if (isBusy || setupRunning || !isOnline || !uartConnected || isJobActiveState(currentJobState)) {
    return;
  }
  if (levelingUnlocked) {
    levelingUnlocked = false;
    updateLevelingButtons();
    return;
  }
  const hasRecentPrint = ['done', 'cancelled', 'interrupted', 'error'].includes(currentJobState);
  const promptMsg = hasRecentPrint
    ? 'Unlock Bed Leveling controls?\n\nWARNING: A print job recently finished or stopped.\nRemove any printed object from the build plate first — homing (G28) or moving axes with an object on the bed will cause a collision!'
    : 'Unlock Bed Leveling controls?\n\nConfirm that the build plate is completely empty before homing or moving axes.';
  if (!confirm(promptMsg)) return;
  levelingUnlocked = true;
  updateLevelingButtons();
};

$('levelHome').onclick = () => sendLevelingSequence('Home (G28)', [
  'G28',
]);

$('levelCenter').onclick = () => sendLevelingSequence('Move to center', [
  'G90',
  'G1 Z45 F900',
  'G1 X50 Y50 F3000',
]);

$('levelFrontLeft').onclick = () => sendLevelingSequence('Move to Left Front', [
  'G90',
  'G1 Z45 F900',
  'G1 X0 Y0 F3000',
]);

$('levelFrontRight').onclick = () => sendLevelingSequence('Move to Right Front', [
  'G90',
  'G1 Z45 F900',
  'G1 X100 Y0 F3000',
]);

$('levelBackLeft').onclick = () => sendLevelingSequence('Move to Left Back', [
  'G90',
  'G1 Z45 F900',
  'G1 X0 Y100 F3000',
]);

$('levelBackRight').onclick = () => sendLevelingSequence('Move to Right Back', [
  'G90',
  'G1 Z45 F900',
  'G1 X100 Y100 F3000',
]);

$('initUart').onclick = () => post('/api/init');
$('lightOn').onclick = () => post('/api/light?value=255');
$('lightOff').onclick = () => post('/api/light?value=0');

async function pollLoop() {
  if (!setupRunning) {
    await refresh();
    await reloadLogs();
  }
  setTimeout(pollLoop, 2000);
}

async function initApp() {
  const wailsApp = window.go?.main?.App;
  let hasSavedConfig = false;

  if (wailsApp?.GetConfig) {
    try {
      const resp = await wailsApp.GetConfig();
      appConfig = resp.config || appConfig;
      configFilePath = resp.config_path || '';
      if (resp.embedded_server_version) {
        embeddedServerVersion = resp.embedded_server_version;
      }
      apiBase = resp.api_base || computeApiBaseFromConfig(appConfig);
      hasSavedConfig = Boolean(resp.configured);
    } catch (_) {
      // Use default config if reading config.json failed
    }
  }

  syncFormFromConfig();
  updateDropZoneDisplay();
  updateAllButtons({ state: 'unknown' });

  // Check if printer agent is already online & up-to-date (never interrupt an active print!)
  const current = await refresh();
  if (
    current &&
    uartConnected &&
    (isJobActiveState(current.job?.state) || !embeddedServerVersion || current.status?.version === embeddedServerVersion)
  ) {
    await reloadLogs();
    setTimeout(pollLoop, 2000);
    return;
  }

  // Run automatic ADB + agent setup when configured
  if (wailsApp?.ConnectAndPrepare && appConfig.auto_connect && (appConfig.adb_target || hasSavedConfig)) {
    await runSetup(false);
  }

  setTimeout(pollLoop, 2000);
}

initApp();
