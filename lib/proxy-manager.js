/**
 * dsh-connect-deveco-local — proxy management half.
 *
 * Ported from dsh-connect-deveco so this plugin can be the SINGLE owner of the
 * local opencode-deveco proxy (127.0.0.1:17128). The original plugin is meant
 * to be disabled once this one takes over; everything that used to keep the
 * proxy alive lives here now, unchanged in behaviour:
 *
 *   - start / stop / restart via the vendored PowerShell scripts
 *     (stop finishes with a WMI Terminate fallback that crosses the
 *      integrity boundary when the proxy runs elevated)
 *   - Huawei OAuth login / logout through the proxy's /v2/* endpoints
 *   - a 60 s watchdog that relaunches the proxy if it dies on its own, while
 *     an explicit STOP (durable marker + in-memory flag) keeps it off
 *   - truthful auth_state derived from the local jwt `exp` claim, because the
 *     proxy's /status cannot tell an expired jwt from a valid one
 *
 * The proxy root defaults to the opencode-deveco tree that shipped with the
 * original plugin (`<profile>/node_modules/dsh-connect-deveco/vendor/...`),
 * overridable by DEVECO_PROXY_ROOT or this plugin's `proxyRoot` config.
 *
 * @module dsh-connect-deveco-local/proxy-manager
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PROXY_PORT = 17128;
const STATUS_URL = `http://127.0.0.1:${PROXY_PORT}/v2/status`;
const LOGIN_URL = `http://127.0.0.1:${PROXY_PORT}/v2/login`;
const LOGOUT_URL = `http://127.0.0.1:${PROXY_PORT}/v2/logout`;
const MODELS_URL = `http://127.0.0.1:${PROXY_PORT}/v2/models`;
const IMPORT_JWT_URL = `http://127.0.0.1:${PROXY_PORT}/v2/import-jwt`;
const WATCHDOG_MS = 60000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Derive the truthful auth state from the local jwt exp claim and the proxy's
 * own login flag. Pure so it can be unit-tested.
 */
export function deriveAuthState({ jwtFound, expMs, proxyLoggedIn, now = Date.now() }) {
  if (!jwtFound && !proxyLoggedIn) return 'logged_out';
  if (!jwtFound) return 'unknown';
  if (expMs && expMs <= now) return 'expired';
  if (proxyLoggedIn || expMs) return 'valid';
  return 'unknown';
}

/** Normalize the proxy /v2/models payload into the client-facing row shape. */
export function normalizeModelRows(data) {
  const rows = Array.isArray(data?.data) ? data.data : [];
  return rows
    .filter((row) => row && typeof row.id === 'string' && row.id !== '')
    .map((row) => ({
      id: row.id,
      name: typeof row.name === 'string' && row.name !== '' ? row.name : row.id,
      contextWindow: typeof row.context_length === 'number' ? row.context_length : null,
      inputModalities: Array.isArray(row.input_modalities) ? row.input_modalities : ['text'],
    }));
}

/**
 * Resolve an absolute node executable independent of the host process PATH.
 * `Start-Process -FilePath "node"` failed when DSH was launched from a
 * shortcut whose PATH did not include node, so pass the absolute path down.
 * Order: explicit override → DSH bundled node → node `process.execPath` →
 * the Electron host (run with ELECTRON_RUN_AS_NODE=1) → null (script falls
 * back to PATH).
 */
export function resolveNodeExecutable({
  env = process.env,
  execPath = process.execPath,
  exists = fs.existsSync,
  pathImpl = path,
} = {}) {
  const candidates = [];
  if (env?.DEVECO_NODE_EXE) candidates.push(env.DEVECO_NODE_EXE);
  const dshHost = env?.DSH_NODE_EXECUTABLE;
  if (dshHost) {
    candidates.push(
      pathImpl.join(
        pathImpl.dirname(dshHost),
        'resources',
        'runtime',
        'primary-runtime',
        'dependencies',
        'node',
        'bin',
        'node.exe',
      ),
    );
  }
  if (execPath) {
    const exeDir = pathImpl.dirname(execPath);
    candidates.push(
      pathImpl.join(exeDir, 'resources', 'runtime', 'primary-runtime', 'dependencies', 'node', 'bin', 'node.exe'),
    );
    if (/^node(\.exe)?$/i.test(pathImpl.basename(execPath))) candidates.push(execPath);
  }
  for (const candidate of candidates) {
    try {
      if (candidate && exists(candidate)) return candidate;
    } catch {
      /* ignore unreadable candidate */
    }
  }
  if (dshHost) {
    try {
      if (exists(dshHost)) return dshHost;
    } catch {
      /* ignore */
    }
  }
  return null;
}

/** Read the vendored proxy's version (used to detect a stale proxy process). */
function readVendorProxyVersion(pluginRoot) {
  try {
    const file = path.join(pluginRoot, 'vendor', 'opencode-deveco', 'package.json');
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return typeof parsed.version === 'string' ? parsed.version : null;
  } catch {
    return null;
  }
}

function defaultProxyRoot(pluginDir) {
  if (process.env.DEVECO_PROXY_ROOT) return process.env.DEVECO_PROXY_ROOT;
  // This package's own vendored proxy tree (ships at <root>/vendor/opencode-deveco).
  const ownVendor = path.join(pluginDir, '..', 'vendor', 'opencode-deveco');
  if (fs.existsSync(ownVendor)) return ownVendor;
  // Reuse the vendored proxy the original plugin already installed beside us.
  return path.join(
    pluginDir,
    '..',
    'dsh-connect-deveco',
    'vendor',
    'opencode-deveco',
  );
}

/**
 * Build the proxy manager bound to one plugin instance.
 *
 * @param {object} opts
 * @param {string} opts.pluginDir  Directory of THIS plugin (for the WMI script + stop marker).
 * @param {() => object} opts.getConfig  Reads the live plugin config (proxyRoot may change).
 */
export function createProxyManager({ pluginDir, getConfig }) {
  // The WMI script and stop marker live at the plugin ROOT, not inside lib/.
  const pluginRoot =
    path.basename(pluginDir) === 'lib' ? path.dirname(pluginDir) : pluginDir;
  const stopMarker = path.join(pluginRoot, '.deveco-stopped');
  const wmiScript = path.join(pluginRoot, 'stop-proxy-wmi.ps1');
  const vendorVersion = readVendorProxyVersion(pluginRoot);

  const stoppedByUser = () => {
    try {
      return fs.existsSync(stopMarker);
    } catch {
      return false;
    }
  };
  const markStoppedByUser = () => {
    try {
      fs.writeFileSync(stopMarker, String(Date.now()));
    } catch {
      /* best effort */
    }
  };
  const clearStoppedByUser = () => {
    try {
      fs.rmSync(stopMarker, { force: true });
    } catch {
      /* best effort */
    }
  };

  let autoRestarts = 0;
  let watchdogPaused = stoppedByUser();
  let pendingOps = 0;
  let opChain = Promise.resolve();

  /** Serialize every proxy operation on one queue (start/stop/restart never interleave). */
  function serialize(task) {
    pendingOps += 1;
    const run = opChain.then(task, task).finally(() => {
      pendingOps -= 1;
    });
    opChain = run.then(
      () => {},
      () => {},
    );
    return run;
  }

  const proxyRoot = () => {
    const configured = getConfig()?.proxyRoot;
    if (typeof configured === 'string' && configured.trim()) return configured.trim();
    return defaultProxyRoot(pluginDir);
  };
  const scriptPath = (name) => path.join(proxyRoot(), 'scripts', name);

  /** Read the local jwt's `exp` claim only — never the token itself. */
  function readJwtExpiry() {
    const base = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
    const dir = process.env.OPENCODE_CONFIG_DIR || path.join(base, 'opencode');
    const candidates = [
      path.join(dir, 'opencode-deveco', 'jwt.json'),
      path.join(base, 'opencode-deveco', 'jwt.json'),
    ];
    let picked = null;
    let savedAt = -1;
    for (const file of candidates) {
      try {
        if (!fs.existsSync(file)) continue;
        const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
        const stamp = typeof parsed.savedAt === 'number' ? parsed.savedAt : 0;
        if (stamp >= savedAt && typeof parsed.jwt === 'string' && parsed.jwt.split('.').length === 3) {
          picked = parsed.jwt;
          savedAt = stamp;
        }
      } catch {
        /* skip unreadable / malformed */
      }
    }
    if (!picked) return { expMs: null, found: false };
    try {
      const payload = JSON.parse(Buffer.from(picked.split('.')[1], 'base64url').toString('utf8'));
      return { expMs: typeof payload.exp === 'number' ? payload.exp * 1000 : null, found: true };
    } catch {
      return { expMs: null, found: true };
    }
  }

  /** valid | expired | logged_out | unknown — the jwt exp is the only truth. */
  function authStateOf(proxyLoggedIn) {
    const jwt = readJwtExpiry();
    return deriveAuthState({ jwtFound: jwt.found, expMs: jwt.expMs, proxyLoggedIn });
  }

  function runPowerShellFile(scriptFile, args, timeoutMs, cwd) {
    const nodeExe = resolveNodeExecutable();
    const env = nodeExe ? { ...process.env, DEVECO_NODE_EXE: nodeExe } : process.env;
    return new Promise((resolve) => {
      let child;
      try {
        child = spawn(
          'powershell.exe',
          ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptFile, ...args],
          { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], cwd, env },
        );
      } catch (err) {
        resolve({ ok: false, code: null, stdout: '', stderr: '', error: String(err.message || err) });
        return;
      }
      let stdout = '';
      let stderr = '';
      let settled = false;
      const finish = (result) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(result);
        // start-windows.ps1 launches a long-lived daemon which inherits
        // PowerShell's stdout/stderr pipes on Windows. Waiting for the pipes to
        // close (as execFile does) would stall the whole operation until the
        // timeout, so settle on process exit and release our read ends.
        try { child.stdout?.destroy(); } catch { /* ignore */ }
        try { child.stderr?.destroy(); } catch { /* ignore */ }
      };
      const timer = setTimeout(() => {
        try { child.kill(); } catch { /* ignore */ }
        finish({
          ok: false,
          code: null,
          stdout: stdout.trim(),
          stderr: stderr.trim(),
          error: `powershell timed out after ${timeoutMs}ms`,
        });
      }, timeoutMs);
      child.stdout?.on('data', (chunk) => { stdout += String(chunk); });
      child.stderr?.on('data', (chunk) => { stderr += String(chunk); });
      child.on('error', (err) => {
        finish({ ok: false, code: null, stdout: stdout.trim(), stderr: stderr.trim(), error: String(err.message || err) });
      });
      child.on('exit', (code, signal) => {
        // Give buffered stdio a short tick to arrive after PowerShell exits,
        // then settle without waiting for the inherited pipe handles to close.
        setTimeout(() => {
          finish({
            ok: code === 0,
            code: code ?? null,
            stdout: stdout.trim(),
            stderr: stderr.trim(),
            error: code === 0 ? null : signal ? `killed by signal ${signal}` : `exit code ${code}`,
          });
        }, 150);
      });
    });
  }

  const runPowerShell = (scriptName, timeoutMs) =>
    runPowerShellFile(scriptPath(scriptName), [], timeoutMs, proxyRoot());

  /** Probe the proxy; never throws. Down proxy → running:false. */
  async function fetchStatus(timeoutMs = 4000) {
    let base;
    try {
      const res = await fetch(STATUS_URL, { signal: AbortSignal.timeout(timeoutMs) });
      if (!res.ok) {
        base = { running: true, logged_in: null, error: `HTTP ${res.status}` };
      } else {
        const data = await res.json();
        base = {
          running: true,
          logged_in: Boolean(data.logged_in),
          user: data.user ?? null,
          real_name: data.real_name ?? null,
          expires_in_ms: data.expires_in_ms ?? null,
          proxy_version: typeof data.proxy_version === 'string' && data.proxy_version !== '' ? data.proxy_version : null,
        };
      }
    } catch (err) {
      const msg = String((err && err.message) || err);
      const timedOut =
        !!(err && (err.name === 'TimeoutError' || err.name === 'AbortError')) ||
        /timeout|abort/i.test(msg);
      // A timeout while inference is busy is not proof the proxy stopped.
      base = { running: false, unreachable: timedOut, logged_in: null, error: msg };
    }
    const jwt = readJwtExpiry();
    base.auth_state = authStateOf(base.logged_in);
    base.auth_expiry_at = jwt.expMs;
    const reportedVersion = typeof base.proxy_version === 'string' ? base.proxy_version : null;
    return {
      ...base,
      proxy_version: reportedVersion,
      expected_proxy_version: vendorVersion,
      proxy_outdated: base.running === true && (reportedVersion === null || reportedVersion !== vendorVersion),
      auto_restarts: autoRestarts,
      watchdog_paused: watchdogPaused,
    };
  }

  /** Stop; finish with a WMI Terminate so an elevated proxy still dies. */
  async function stopProxy() {
    const normal = await runPowerShell('stop-windows.ps1', 30000);
    let status = await fetchStatus(1500);
    // Give a supervisor that was just killed time to release the port; a quick
    // probe can otherwise catch the old child before it goes away and skip the
    // WMI fallback while the port is still held.
    const stopDeadline = Date.now() + 3000;
    while (status.running && Date.now() < stopDeadline) {
      await sleep(300);
      status = await fetchStatus(1500);
    }
    if (status.running) {
      const wmi = await runPowerShellFile(wmiScript, ['-Port', String(PROXY_PORT)], 30000, pluginDir);
      for (let i = 0; i < 10; i += 1) {
        status = await fetchStatus(1500);
        if (!status.running) break;
        await sleep(400);
      }
      return {
        ok: !status.running,
        stdout: [normal.stdout, wmi.stdout].filter(Boolean).join('\n'),
        stderr: [normal.stderr, wmi.stderr].filter(Boolean).join('\n'),
        error: wmi.error || normal.error,
      };
    }
    return normal;
  }

  const startProxy = () => runPowerShell('start-windows.ps1', 30000);

  // The port may be held by a foreign / stale proxy (for example a supervisor
  // left over from another vendor tree). A listener alone is not proof that the
  // proxy we just launched is the one serving it, so wait for our own version.
  const isOwnProxyRunning = (status) =>
    status.running === true && status.proxy_version === vendorVersion;

  async function waitForRunning(waitMs = 30000, accept = (status) => status.running) {
    const deadline = Date.now() + waitMs;
    let status = await fetchStatus(3000);
    while (!accept(status) && Date.now() < deadline) {
      await sleep(800);
      status = await fetchStatus(3000);
    }
    return status;
  }

  async function doStart() {
    clearStoppedByUser();
    watchdogPaused = false;
    const start = await startProxy();
    const status = await waitForRunning(30000, isOwnProxyRunning);
    return {
      ok: isOwnProxyRunning(status),
      ...status,
      start_output: start.stdout || start.stderr || null,
    };
  }

  async function doStop() {
    markStoppedByUser();
    watchdogPaused = true;
    const stop = await stopProxy();
    const status = await fetchStatus();
    return { ok: !status.running, ...status, stop_output: stop.stdout || stop.stderr || null };
  }

  async function doRestart() {
    clearStoppedByUser();
    watchdogPaused = false;
    const stop = await stopProxy();
    const start = await startProxy();
    const status = await waitForRunning(30000, isOwnProxyRunning);
    return {
      ok: isOwnProxyRunning(status),
      ...status,
      stop_output: stop.stdout || stop.stderr || null,
      start_output: start.stdout || start.stderr || null,
    };
  }

  const restartProxy = () => serialize(doRestart);
  const startProxySafe = () => serialize(doStart);
  const stopProxySafe = () => serialize(doStop);

  function findBrowserExecutable() {
    const candidates = [
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
      'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    ];
    for (const candidate of candidates) {
      try {
        if (fs.existsSync(candidate)) return candidate;
      } catch {
        /* ignore */
      }
    }
    return null;
  }

  function openDefaultBrowser(url) {
    return new Promise((resolve, reject) => {
      const exe = findBrowserExecutable() || 'explorer.exe';
      const child = spawn(exe, [url], { detached: true, stdio: 'ignore', windowsHide: true });
      let settled = false;
      child.on('error', (err) => {
        if (!settled) {
          settled = true;
          reject(err);
        }
      });
      child.on('spawn', () => {
        if (!settled) {
          settled = true;
          resolve();
        }
      });
    });
  }

  async function loginFlow(force) {
    let status = await fetchStatus();
    if (!status.running) status = await startProxySafe();
    if (!status.running) return { ok: false, error: 'proxy failed to start', status };
    if (status.logged_in && !force) {
      return { ok: true, already_logged_in: true, user: status.user };
    }
    let loginUrl = null;
    try {
      const res = await fetch(LOGIN_URL, { redirect: 'manual', signal: AbortSignal.timeout(8000) });
      loginUrl = res.headers.get('location');
    } catch (err) {
      return { ok: false, error: `login endpoint unreachable: ${String((err && err.message) || err)}` };
    }
    if (!loginUrl) return { ok: false, error: 'no login redirect returned by proxy' };
    try {
      await openDefaultBrowser(loginUrl);
    } catch (err) {
      return { ok: false, error: `failed to open browser: ${String((err && err.message) || err)}`, loginUrl };
    }
    return { ok: true, loginUrl };
  }

  async function logoutFlow() {
    let status = await fetchStatus();
    if (!status.running) return { ok: false, error: 'proxy is not running; start it first', status };
    try {
      const res = await fetch(LOGOUT_URL, { method: 'POST', signal: AbortSignal.timeout(8000) });
      if (!res.ok) return { ok: false, error: `logout endpoint HTTP ${res.status}` };
    } catch (err) {
      return { ok: false, error: `logout endpoint unreachable: ${String((err && err.message) || err)}` };
    }
    status = await fetchStatus();
    return { ok: status.auth_state === 'logged_out', status };
  }

  /**
   * Fetch the account's real model list from the proxy's /v2/models.
   * Never throws: a down proxy or a logged-out account yields null so the
   * /status route can fall back to the static bootstrap catalog.
   */
  async function fetchModels(timeoutMs = 4000) {
    try {
      const res = await fetch(MODELS_URL, { signal: AbortSignal.timeout(timeoutMs) });
      if (!res.ok) return null;
      const data = await res.json();
      return normalizeModelRows(data);
    } catch {
      return null;
    }
  }

  /**
   * Import a pasted JWT into the proxy (headless / remote-desktop rescue).
   * Starts the proxy if needed, then forwards to /v2/import-jwt which validates
   * the token and persists it.
   */
  async function importJwt(jwt, timeoutMs = 15000) {
    let status = await fetchStatus();
    if (!status.running) status = await startProxySafe();
    if (!status.running) return { ok: false, error: 'proxy failed to start', status };
    try {
      const res = await fetch(IMPORT_JWT_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jwt }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      const data = await res.json().catch(() => ({}));
      return { ok: res.ok && data?.ok === true, http_status: res.status, ...data };
    } catch (err) {
      return { ok: false, error: `import-jwt endpoint unreachable: ${String((err && err.message) || err)}` };
    }
  }

  const ACTIONS = ['status', 'start', 'stop', 'restart', 'login', 'logout', 'import_jwt'];

  async function perform(action, { force = false, jwt = null } = {}) {
    switch (action) {
      case 'status':
        return fetchStatus();
      case 'start':
        return startProxySafe();
      case 'stop':
        return stopProxySafe();
      case 'restart':
        return restartProxy();
      case 'login':
        return loginFlow(force);
      case 'logout':
        return logoutFlow();
      case 'import_jwt':
        return importJwt(jwt);
      default:
        throw new Error(`invalid action: ${action}`);
    }
  }

  /**
   * Arm the 60 s watchdog. Returns a disposer.
   * A timeout is treated as "busy inference" at first, but that must not be a
   * permanent free pass for a truly hung proxy: after a few consecutive
   * timeouts the proxy is restarted like any other outage.
   */
  const WATCHDOG_TIMEOUT_STREAK = 3;
  function startWatchdog() {
    let timeoutStreak = 0;
    const timer = setInterval(() => {
      if (watchdogPaused || stoppedByUser() || pendingOps > 0) return;
      fetchStatus(3000)
        .then((status) => {
          if (status.running) {
            timeoutStreak = 0;
            return;
          }
          if (status.unreachable) {
            timeoutStreak += 1;
            if (timeoutStreak < WATCHDOG_TIMEOUT_STREAK) return;
          } else {
            timeoutStreak = 0;
          }
          if (watchdogPaused || stoppedByUser() || pendingOps > 0) return;
          timeoutStreak = 0;
          autoRestarts += 1;
          restartProxy().catch(() => {});
        })
        .catch(() => {});
    }, WATCHDOG_MS);
    return () => clearInterval(timer);
  }

  const tool = {
    name: 'deveco_proxy',
    description:
      'Manage the local DevEco Code proxy (opencode-deveco on 127.0.0.1:17128) that backs the deveco model provider. ' +
      'action=status: report whether the proxy is running and logged in. ' +
      'action=start: launch the proxy. action=stop: stop the proxy (keeps it off until restarted). ' +
      'action=restart: stop and relaunch — fixes most 503 / connect-refused errors. ' +
      'action=login: open the Huawei OAuth login page in the browser. ' +
      'action=logout: sign out, clearing the stored Huawei credentials (proxy stays running). ' +
      'action=import_jwt: sign in headlessly by pasting a JWT (pass it in jwt) when no browser is available. ' +
      'status also reports auth_state (valid|expired|logged_out|unknown) and auth_expiry_at.',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ACTIONS, description: 'Operation to perform on the DevEco proxy.' },
        jwt: { type: 'string', description: 'JWT token, required only for action=import_jwt.' },
      },
      required: ['action'],
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    timeoutMs: 150000,
    async execute(args) {
      const action = args && args.action;
      if (!ACTIONS.includes(action)) {
        throw new Error(`invalid arguments: action must be one of ${ACTIONS.join('|')}`);
      }
      if (action === 'import_jwt' && !(args && args.jwt)) {
        throw new Error('invalid arguments: import_jwt requires a jwt');
      }
      return JSON.stringify(await perform(action, { jwt: args?.jwt }), null, 2);
    },
    presentCall: (args) => ({
      card: 'generic',
      title: `DevEco proxy · ${args.action}`,
      kind: args.action === 'status' ? 'read' : 'other',
      rawInput: args,
    }),
  };

  return { fetchStatus, fetchModels, importJwt, perform, startWatchdog, tool, ACTIONS, PROXY_PORT };
}
