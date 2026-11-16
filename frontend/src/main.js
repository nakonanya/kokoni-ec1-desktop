import './style.css';

const API_DEFAULT = 'http://127.0.0.1:18080';
const GCODE_DIR_DEFAULT = '/mnt/c/Users/ny/Documents/3D_printer/gcode';

let apiBase = localStorage.getItem('kokoni_api_base') || API_DEFAULT;
const savedDefaultDir = localStorage.getItem('kokoni_gcode_default_dir');
let defaultGcodeDir = savedDefaultDir !== null ? savedDefaultDir : GCODE_DIR_DEFAULT;
let lastGcodeDir = localStorage.getItem('kokoni_gcode_last_dir') || '';
let selectedFile = null;
let selectedFilePath = '';
let selectedFileName = '';
let filamentHot = false;
let currentJobState = 'unknown';
let isOnline = false;
let uartConnected = false;
let isBusy = false;

document.querySelector('#app').innerHTML = `
  <main class="app">
    <header class="header">
      <div>
        <h1>KOKONI EC1 Controller</h1>
        <p class="sub">Desktop UI for kokoni_agent</p>
      </div>
      <div class="status-pill" id="connPill">checking</div>
    </header>

    <section class="card">
      <h2>Job</h2>
      <div id="jobHuman" class="job-human">loading...</div>

      <div class="row job-actions">
        <button id="start" class="danger">Start</button>
        <button id="pause">Pause</button>
        <button id="resume">Resume</button>
        <button id="cancel" class="danger">Cancel</button>
      </div>
      <div id="actionResult" class="message small-message"></div>


    </section>

    <section class="card">
      <h2>G-code Upload</h2>
      <input id="fileInput" type="file" accept=".gcode" hidden />
      <div id="dropZone" class="drop-zone">
        <div id="dropZoneText" class="drop-zone-text">Drag &amp; drop a <code>.gcode</code> file here, or click to select</div>
        <div id="dropZoneSub" class="drop-zone-sub"></div>
      </div>
      <div class="row">
        <button id="chooseFile">Choose File</button>
        <button id="upload">Upload</button>
      </div>
      <div id="uploadResult" class="message"></div>
    </section>

    <section class="card">
      <h2>Logs</h2>
      <pre id="logBox">no logs</pre>
    </section>

    <section class="card">
      <h2>Filament</h2>
      <div id="filamentState" class="message small-message">Cold: heat first before extrude/retract.</div>

      <div class="row filament-row">
        <button id="filamentHeat">Heat 200℃</button>
        <button id="filamentCooldown">Cooldown</button>
      </div>

      <div class="row filament-row">
        <span class="control-label">Preset</span>
        <button id="filamentLoad340">Load 340mm</button>
        <button id="filamentUnload340" class="danger">Unload 340mm</button>
      </div>

      <div class="row filament-row">
        <span class="control-label">Fine</span>
        <button id="extrude20">+20mm</button>
        <button id="retract20">-20mm</button>
      </div>
    </section>

    <section class="card">
      <h2>Leveling</h2>

      <div class="row leveling-row">
        <button id="levelHome">Home</button>
        <button id="levelCenter">Center</button>
      </div>

      <div class="row leveling-row">
        <button id="levelXY1010">Left Front</button>
        <button id="levelXY9010">Right Front</button>
        <button id="levelXY1090">Left Back</button>
        <button id="levelXY9090">Right Back</button>
      </div>
    </section>

    <section class="card">
      <h2>Printer</h2>
      <div class="row">
        <button id="initUart">Connect Printer</button>
        <button id="lightOn">Light ON</button>
        <button id="lightOff">Light OFF</button>
      </div>
    </section>

    <section class="card compact-card advanced-card">
      <h2>Advanced</h2>

      <details>
        <summary>Raw Job JSON</summary>
        <pre id="jobBox">loading...</pre>
      </details>

      <details>
        <summary>Raw Status JSON</summary>
        <pre id="statusBox">loading...</pre>
      </details>

      <details>
        <summary>G-code Folder</summary>
        <div class="row agent-url-row">
          <input id="gcodeDirInput" class="input" placeholder="Leave empty to remember last opened folder" value="${defaultGcodeDir}" />
          <button id="browseGcodeDir">Browse</button>
          <button id="saveGcodeDir">Save</button>
        </div>
        <div id="gcodeDirStatus" class="message small-message"></div>
      </details>

      <details>
        <summary>Agent URL</summary>
        <div class="row agent-url-row">
          <input id="apiBase" class="input" value="${apiBase}" />
          <button id="saveApi">Save</button>
          <button id="refresh">Refresh</button>
        </div>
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

function setConn(ok, text) {
  const pill = $('connPill');
  pill.textContent = text;
  pill.className = ok ? 'status-pill ok' : 'status-pill ng';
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

  if (!isOnline || !uartConnected || isBusy) {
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
  const chooseDisabled = isJobActiveState(currentJobState) || isBusy;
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
  const initUart = $('initUart');
  const lightOn = $('lightOn');
  const lightOff = $('lightOff');

  if (initUart) initUart.disabled = !isOnline || active || isBusy;
  if (lightOn) lightOn.disabled = !isOnline || !uartConnected || isBusy;
  if (lightOff) lightOff.disabled = !isOnline || !uartConnected || isBusy;
}

function updateAllButtons(job) {
  updateJobButtons(job);
  updateUploadButtons();
  updateFilamentButtons();
  updateLevelingButtons();
  updatePrinterButtons();
}

function setBusy(busy) {
  isBusy = busy;
  updateAllButtons({ state: currentJobState });
}

function renderJob(job) {
  const summary = job.summary || {};
  const pct = job.progress_pct || 0;
  const warnings = summary.warnings || [];

  const stateClass = `state-${job.state || 'unknown'}`;

  const visibleWarnings = warnings.filter(w => {
    const text = String(w);
    if (text.includes('M140 is present')) return false;
    if (text.includes('M106 is present')) return false;
    return true;
  });

  const warningHtml = visibleWarnings.length
    ? `<div class="warnings">${visibleWarnings.map(w => `<div>⚠ ${escapeHtml(w)}</div>`).join('')}</div>`
    : ``;

  return `
    <div class="job-top">
      <span class="state ${stateClass}">${escapeHtml(job.state || 'unknown')}</span>
      <span class="muted">${escapeHtml(job.file_name || 'no file')}</span>
    </div>

    <div class="progress">
      <div class="progress-bar" style="width:${Math.max(0, Math.min(100, pct))}%"></div>
    </div>

    <div class="job-line">
      <strong>${pct}%</strong>
      <span>${job.current_line || 0} / ${job.total_lines || 0} lines</span>
    </div>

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
    currentJobState = job?.state || 'unknown';

    if (!uartConnected || isJobActiveState(currentJobState)) {
      filamentHot = false;
    }

    $('statusBox').textContent = pretty(status);
    $('jobBox').textContent = pretty(job);
    $('jobHuman').innerHTML = renderJob(job);
    updateAllButtons(job);

    if (uartConnected) {
      setConn(true, 'connected');
    } else {
      setConn(false, 'uart disconnected');
    }

    return { status, job };
  } catch (err) {
    isOnline = false;
    uartConnected = false;
    currentJobState = 'unknown';
    filamentHot = false;

    $('statusBox').textContent = String(err.message || err);
    $('jobBox').textContent = 'unavailable';
    $('jobHuman').textContent = 'unavailable';
    updateDropZoneDisplay();
updateAllButtons({ state: 'unknown' });
    setConn(false, 'offline');
    return null;
  }
}

async function reloadLogs() {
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
  const disabledBase = !isOnline || !uartConnected || active || isBusy;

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

  const state = $('filamentState');
  if (state) {
    if (!isOnline) {
      state.textContent = 'Offline: connect to agent first.';
    } else if (!uartConnected) {
      state.textContent = 'UART disconnected: press Connect Printer first.';
    } else if (active) {
      state.textContent = 'Filament controls disabled while job is active.';
    } else if (filamentHot) {
      state.textContent = 'Hot: extrusion controls enabled.';
    } else {
      state.textContent = 'Cold: heat first before extrude/retract.';
    }
  }
}

async function heatFilament() {
  if (isBusy) return;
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
  if (isBusy) return;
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
  if (isBusy) return;
  if (isJobActiveState(currentJobState)) {
    alert('Leveling controls are disabled while a job is active.');
    return;
  }

  const ok = confirm(`${label}?\n\nMake sure the printer area is clear.`);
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
  const disabled = !isOnline || !uartConnected || isJobActiveState(currentJobState) || isBusy;
  const ids = [
    'levelHome',
    'levelCenter',
    'levelXY1010',
    'levelXY9010',
    'levelXY1090',
    'levelXY9090',
  ];

  for (const id of ids) {
    const btn = $(id);
    if (btn) btn.disabled = disabled;
  }
}

async function moveFilament(mm) {
  if (isBusy) return;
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
  if (isBusy) return;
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
  return defaultGcodeDir || lastGcodeDir || '';
}

function updateDropZoneDisplay() {
  const textEl = $('dropZoneText');
  const subEl = $('dropZoneSub');
  if (!textEl || !subEl) return;

  if (selectedFileName) {
    textEl.innerHTML = `Selected: <strong>${escapeHtml(selectedFileName)}</strong>`;
  } else {
    textEl.innerHTML = `Drag &amp; drop a <code>.gcode</code> file here, or click to select`;
  }

  const dir = getEffectiveGcodeDir();
  if (selectedFilePath) {
    subEl.textContent = selectedFilePath;
  } else if (dir) {
    const mode = defaultGcodeDir ? 'Default folder' : 'Last folder';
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
  if (isJobActiveState(currentJobState) || isBusy) return;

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

$('chooseFile').onclick = openFilePicker;
$('dropZone').onclick = openFilePicker;

$('dropZone').addEventListener('dragover', (event) => {
  event.preventDefault();
  if (isJobActiveState(currentJobState) || isBusy) return;
  $('dropZone').classList.add('dragover');
});

$('dropZone').addEventListener('dragleave', () => {
  $('dropZone').classList.remove('dragover');
});

$('dropZone').addEventListener('drop', (event) => {
  event.preventDefault();
  $('dropZone').classList.remove('dragover');
  if (isJobActiveState(currentJobState) || isBusy) return;

  const file = event.dataTransfer?.files?.[0];
  if (file) {
    setSelectedFileObject(file);
  }
});

if (window.runtime?.OnFileDrop) {
  window.runtime.OnFileDrop((_x, _y, paths) => {
    $('dropZone')?.classList.remove('dragover');
    if (isJobActiveState(currentJobState) || isBusy) return;
    if (Array.isArray(paths) && paths.length > 0) {
      setSelectedPath(paths[0]);
    }
  }, false);
}

$('saveGcodeDir').onclick = () => {
  defaultGcodeDir = $('gcodeDirInput').value.trim();
  localStorage.setItem('kokoni_gcode_default_dir', defaultGcodeDir);
  if (defaultGcodeDir) {
    $('gcodeDirStatus').textContent = `Default folder saved: ${defaultGcodeDir}`;
  } else {
    $('gcodeDirStatus').textContent = 'Cleared fixed folder (will use last opened folder).';
  }
  updateDropZoneDisplay();
};

$('browseGcodeDir').onclick = async () => {
  const wailsApp = window.go?.main?.App;
  if (!wailsApp?.SelectGcodeDirectory) {
    $('gcodeDirStatus').textContent = 'Folder picker requires Wails desktop runtime.';
    return;
  }
  try {
    const dir = await wailsApp.SelectGcodeDirectory(getEffectiveGcodeDir());
    if (dir) {
      defaultGcodeDir = dir;
      $('gcodeDirInput').value = dir;
      localStorage.setItem('kokoni_gcode_default_dir', defaultGcodeDir);
      $('gcodeDirStatus').textContent = `Default folder saved: ${defaultGcodeDir}`;
      updateDropZoneDisplay();
    }
  } catch (err) {
    $('gcodeDirStatus').textContent = String(err?.message || err);
  }
};

$('saveApi').onclick = async () => {
  apiBase = $('apiBase').value.trim() || API_DEFAULT;
  localStorage.setItem('kokoni_api_base', apiBase);
  await refresh();
  await reloadLogs();
};

$('refresh').onclick = async () => {
  await refresh();
  await reloadLogs();
};


$('fileInput').onchange = (event) => {
  const file = event.target.files?.[0] || null;
  if (file) {
    setSelectedFileObject(file);
  }
};

$('upload').onclick = async () => {
  if (isBusy) return;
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


$('levelHome').onclick = () => sendLevelingSequence('Home', [
  'G28',
]);

$('levelCenter').onclick = () => sendLevelingSequence('Move to center', [
  'G90',
  'G1 Z45 F900',
  'G1 X50 Y50 F3000',
]);

$('levelXY1010').onclick = () => sendLevelingSequence('Move to Left Front', [
  'G90',
  'G1 Z45 F900',
  'G1 X0 Y0 F3000',
]);

$('levelXY9010').onclick = () => sendLevelingSequence('Move to Right Front', [
  'G90',
  'G1 Z45 F900',
  'G1 X100 Y0 F3000',
]);

$('levelXY1090').onclick = () => sendLevelingSequence('Move to Left Back', [
  'G90',
  'G1 Z45 F900',
  'G1 X0 Y100 F3000',
]);

$('levelXY9090').onclick = () => sendLevelingSequence('Move to Right Back', [
  'G90',
  'G1 Z45 F900',
  'G1 X100 Y100 F3000',
]);


$('initUart').onclick = () => post('/api/init');
$('lightOn').onclick = () => post('/api/light?value=255');
$('lightOff').onclick = () => post('/api/light?value=0');

updateDropZoneDisplay();
updateAllButtons({ state: 'unknown' });

async function pollLoop() {
  await refresh();
  await reloadLogs();
  setTimeout(pollLoop, 2000);
}

pollLoop();
