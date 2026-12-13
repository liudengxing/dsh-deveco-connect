/**
 * dsh-deveco-connect — host half.
 *
 * Manages the local opencode-deveco proxy (127.0.0.1:17128) that backs the
 * `deveco` LLM provider inside DSH:
 *
 *   Loopback-gated HTTP routes under /plugins/dsh-deveco-connect/*:
 *     GET  /status  → plugin + proxy status
 *     POST /start   → launch the proxy
 *     POST /stop    → stop the proxy (pauses the watchdog until next start)
 *     POST /restart → stop + relaunch, wait until it listens
 *     POST /login   → open the Huawei OAuth page in the default browser
 *     POST /logout  → clear stored credentials via the proxy's /v2/logout
 *
 *   One agent tool `deveco_proxy`
 *   (action: status|start|stop|restart|login|logout) calling the same services.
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

export const name = 'dsh-deveco-connect';
export const inject = ['webServer', 'tools'];

/** This plugin's own directory — the WMI stop script and stop marker live here. */
const PLUGIN_DIR = path.dirname(fileURLToPath(import.meta.url));

const DEFAULT_BASE_URL = 'http://127.0.0.1:17128/v2';
const DEFAULT_API_KEY = 'deveco-local';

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
    const rejected = (req, res) => {
      let rejection;
      try {
        rejection = webCtx.connection.requestRejection(req);
      } catch {
        res.statusCode = 403;
        res.end();
        return true;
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

    const loopbackGate = (req) => {
      const remote = req.socket?.remoteAddress ?? '';
      if (remote !== '127.0.0.1' && remote !== '::1' && remote !== '::ffff:127.0.0.1') return false;
      const hostname = String(req.headers?.host ?? '').replace(/:\d+$/, '').toLowerCase();
      if (!['127.0.0.1', 'localhost', '::1', '[::1]'].includes(hostname)) return false;
      return true;
    };

    const route = (suffix, method, handler) =>
      webCtx.webServer.register({
        kind: 'exact',
        path: `/plugins/dsh-deveco-connect${suffix}`,
        method,
        handler: async (req, res) => {
          if (rejected(req, res)) return;
          if (!loopbackGate(req)) return sendJson(res, 403, { error: 'loopback only' });
          try {
            sendJson(res, 200, await handler());
          } catch (err) {
            sendJson(res, 500, { error: String((err && err.message) || err) });
          }
        },
      });

    webCtx.effect(() => {
      const disposers = [
        route('/status', 'GET', async () => {
          const value = state.config;
          return {
            enabled: enabled(value),
            provider: configValue(value, 'provider', 'deveco'),
            baseURL: configValue(value, 'baseURL', DEFAULT_BASE_URL),
            apiKey: configValue(value, 'apiKey', DEFAULT_API_KEY),
            models: catalogRows(value).map((row) => ({ id: row.id, name: row.name })),
            proxy: await proxy.fetchStatus(),
          };
        }),
        route('/start', 'POST', () => proxy.perform('start')),
        route('/stop', 'POST', () => proxy.perform('stop')),
        route('/restart', 'POST', () => proxy.perform('restart')),
        // UI login is an explicit re-authorize intent → always force the browser.
        route('/login', 'POST', () => proxy.perform('login', { force: true })),
        route('/logout', 'POST', () => proxy.perform('logout')),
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
