/**
 * dsh-deveco-connect — host half.
 *
 * Manages the local opencode-deveco proxy (127.0.0.1:17128) that backs the
 * `deveco` LLM provider inside DSH:
 *
 *   Loopback-gated HTTP routes under /plugins/dsh-deveco-connect/*:
 *     GET  /status      → plugin + proxy status, real-time model list, region hint
 *     POST /start       → launch the proxy
 *     POST /stop        → stop the proxy (pauses the watchdog until next start)
 *     POST /restart     → stop + relaunch, wait until it listens
 *     POST /login       → open the Huawei OAuth page in the default browser
 *     POST /logout      → clear stored credentials via the proxy's /v2/logout
 *     POST /import-jwt  → headless rescue: forward a pasted JWT to the proxy
 *                         (/v2/import-jwt) to sign in without a browser
 *
 *   One agent tool `deveco_proxy`
 *   (action: status|start|stop|restart|login|logout|import_jwt) calling the
 *   same services.
 *
 *   A 60 s watchdog that silently re-launches the proxy if it dies on its own.
 *   An explicit STOP pauses the watchdog so the proxy stays off until the user
 *   starts it again.
 *
 * The provider itself is NOT registered here. It lives in the profile's
 * llm-pi-ai config (config.providers.deveco) and is applied by the profile's
 * cordis.patch.yml — that layer is the final word on providers and cannot be
 * overridden by a bundle patch. This plugin is only the management layer on
 * top of it.
 *
 * Zero non-builtin imports: the host half uses only node: builtins and the
 * local proxy-manager.js, so it loads regardless of how DSH resolves the
 * plugin's module path.
 *
 * @module dsh-deveco-connect
 */

import { fileURLToPath } from 'node:url';
import path from 'node:path';

import { createProxyManager } from './proxy-manager.js';
import { buildRegion } from './region.mjs';

export const name = 'dsh-deveco-connect';
export const inject = ['webServer', 'tools'];

/** This plugin's own directory — the WMI stop script and stop marker live here. */
const PLUGIN_DIR = path.dirname(fileURLToPath(import.meta.url));

const DEFAULT_BASE_URL = 'http://127.0.0.1:17128/v2';

/**
 * Bootstrap catalog, served to the status route so the client can render the
 * model list before a live probe answers. Mirrors what the upstream proxy
 * reports on `/v2/models`.
 */
const BOOTSTRAP_MODELS = [
  { id: 'GLM-5.3-DevEco', name: 'GLM-5.3 (DevEco)' },
  { id: 'DeepSeek-V4.1-Flash-1017', name: 'DeepSeek V4.1 Flash 1017 (DevEco)' },
];

/** Read one config field with a fallback, tolerating undefined / empty. */
function configValue(config, key, fallback) {
  const value = config?.[key];
  return value === undefined || value === null || value === '' ? fallback : value;
}

/**
 * Extract a JWT from a pasted body. Accepts either a bare token string or a
 * JSON object with a `jwt` field (what a client sends). Returns null when the
 * value is not a three-part JWT. Shared by the /import-jwt route and its test.
 */
export function extractJwtToken(raw) {
  const text = String(raw ?? '').trim();
  if (!text) return null;
  // Try to unwrap a JSON { jwt } object first. A parsed object that is not a
  // { jwt } shape is not a token — do not fall through to the dot-count check,
  // which would accept JSON whose content happens to contain two dots.
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === 'object' && typeof parsed.jwt === 'string') {
      const jwt = parsed.jwt.trim();
      return jwt.split('.').length === 3 ? jwt : null;
    }
    return null;
  } catch {
    // Not JSON — treat the whole body as a bare token.
  }
  return text.split('.').length === 3 ? text : null;
}

/** Live model rows: an explicit `models` list wins, otherwise the bootstrap pair. */
function catalogRows(config) {
  const rows = Array.isArray(config?.models)
    ? config.models.filter((row) => row && typeof row.id === 'string' && row.id !== '')
    : [];
  if (rows.length > 0) {
    return rows.map((row) => ({
      id: row.id,
      name: typeof row.name === 'string' && row.name !== '' ? row.name : row.id,
    }));
  }
  return BOOTSTRAP_MODELS;
}

/**
 * True only when the request comes from loopback and its Host header names
 * loopback too. DNS-rebinding protection for the plugin's local routes.
 * Exported so the gate can be unit-tested without a DSH host.
 */
export function isLoopbackRequest(req) {
  const remote = req?.socket?.remoteAddress ?? '';
  if (remote !== '127.0.0.1' && remote !== '::1' && remote !== '::ffff:127.0.0.1') return false;
  const hostname = String(req?.headers?.host ?? '')
    .replace(/:\d+$/, '')
    .toLowerCase();
  return ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(hostname);
}

export function apply(ctx, config) {
  const state = { config };

  const enabled = (value) => value?.enabled !== false;

  const proxy = createProxyManager({ pluginDir: PLUGIN_DIR, getConfig: () => state.config });

  ctx.effect(() => proxy.startWatchdog(), 'dsh-deveco-connect: proxy watchdog');

  ctx.inject(['tools'], (toolsCtx) => {
    toolsCtx.effect(() => {
      const registered = toolsCtx.tools.register(proxy.tool);
      return typeof registered === 'function' ? registered : () => {};
    }, 'dsh-deveco-connect: deveco_proxy tool');
  });

  // Loopback-gated HTTP routes under /plugins/dsh-deveco-connect/*.
  // /status carries the plugin + proxy status so the client renders one page
  // from a single poll; /start|/stop|/restart|/login|/logout drive the proxy.
  ctx.inject(['connection', 'webServer'], (webCtx) => {
    // DSH >= #8266 resolves connection.admit() through a context that injected
    // `connection.authentication`. Keep the older webCtx fallback so hosts
    // without that sub-service (requestRejection era) still load.
    let authCtx = webCtx;
    if (typeof webCtx.inject === 'function') {
      webCtx.inject(['connection.authentication'], (actx) => {
        authCtx = actx;
        actx.effect(() => () => {
          if (authCtx === actx) authCtx = webCtx;
        }, 'dsh-deveco-connect: route auth context');
      });
    }

    const rejected = (req, res) => {
      let rejection;
      try {
        const connection = (typeof authCtx.get === 'function' ? authCtx.get('connection') : undefined) ?? webCtx.connection;
        // Newer DSH exposes admit(request) returning { rejection } or { peer };
        // older DSH exposed requestRejection(request). Keep both supported.
        if (typeof connection.admit === 'function') {
          const admission = connection.admit(req);
          if (admission && typeof admission === 'object' && 'rejection' in admission) rejection = admission.rejection;
          else if (admission && typeof admission === 'object' && 'peer' in admission) rejection = undefined;
          else rejection = 503;
        } else if (typeof connection.requestRejection === 'function') {
          rejection = connection.requestRejection(req);
        } else {
          rejection = 503;
        }
      } catch {
        rejection = 503;
      }
      if (rejection === undefined) return false;
      res.statusCode = rejection;
      res.end();
      return true;
    };

    const sendJson = (res, statusCode, body) => {
      const payload = JSON.stringify(body);
      res.writeHead(statusCode, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': Buffer.byteLength(payload),
      });
      res.end(payload);
    };

    /** Read a POST body as a string, capped so a runaway client cannot exhaust memory. */
    const readRequestBody = (req) =>
      new Promise((resolve, reject) => {
        const chunks = [];
        let size = 0;
        const MAX_BODY_BYTES = 64 * 1024;
        req.on('data', (c) => {
          size += c.length;
          if (size > MAX_BODY_BYTES) {
            reject(new Error(`request body exceeds ${MAX_BODY_BYTES} bytes`));
            req.destroy();
            return;
          }
          chunks.push(c);
        });
        req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8').trim()));
        req.on('error', reject);
      });

    const loopbackGate = (req) => isLoopbackRequest(req);

    const route = (suffix, method, handler) =>
      webCtx.webServer.register({
        kind: 'exact',
        path: `/plugins/dsh-deveco-connect${suffix}`,
        method,
        handler: async (req, res) => {
          if (rejected(req, res)) return;
          if (!loopbackGate(req)) return sendJson(res, 403, { error: 'loopback only' });
          try {
            sendJson(res, 200, await handler(req, res));
          } catch (err) {
            sendJson(res, 500, { error: String((err && err.message) || err) });
          }
        },
      });

    webCtx.effect(() => {
      const disposers = [
        route('/status', 'GET', async () => {
          const value = state.config;
          // Run both probes in parallel: a hung proxy used to cost 4 s + 4 s.
          const [proxyStatus, dynamicModels] = await Promise.all([
            proxy.fetchStatus(),
            proxy.fetchModels(),
          ]);
          // Real-time model list: the proxy pulls /codeGenie/modelConfig with
          // the live account token. When that fails (proxy down, logged out,
          // upstream refusing) fall back to the static bootstrap catalog so the
          // page never renders empty. Tell the client which source won instead
          // of letting it guess from the presence of contextWindow.
          const live = Array.isArray(dynamicModels) && dynamicModels.length > 0;
          return {
            enabled: enabled(value),
            provider: configValue(value, 'provider', 'deveco'),
            baseURL: configValue(value, 'baseURL', DEFAULT_BASE_URL),
            modelsSource: live ? 'live' : 'bootstrap',
            models: live
              ? dynamicModels
              : catalogRows(value).map((row) => ({ id: row.id, name: row.name })),
            region: buildRegion({ realName: proxyStatus.real_name }),
            proxy: proxyStatus,
          };
        }),
        route('/start', 'POST', () => proxy.perform('start')),
        route('/stop', 'POST', () => proxy.perform('stop')),
        route('/restart', 'POST', () => proxy.perform('restart')),
        // UI login is an explicit re-authorize intent → always force the browser.
        route('/login', 'POST', () => proxy.perform('login', { force: true })),
        route('/logout', 'POST', () => proxy.perform('logout')),
        // Headless / remote-desktop rescue: paste a JWT instead of using the
        // browser OAuth flow. Forwarded to the proxy's /v2/import-jwt.
        route('/import-jwt', 'POST', async (req) => {
          const raw = await readRequestBody(req);
          const jwt = extractJwtToken(raw);
          if (!jwt) {
            throw new Error('invalid jwt: expected a JWT with three dot-separated parts');
          }
          return proxy.perform('import_jwt', { jwt });
        }),
      ];
      return () => {
        for (const dispose of disposers) {
          try {
            dispose?.();
          } catch {
            /* ignore disposal errors */
          }
        }
      };
    });
  });
}
