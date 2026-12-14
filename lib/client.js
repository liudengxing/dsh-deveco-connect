/**
 * dsh-deveco-connect — client half.
 *
 * ONE settings page (the composer chip was removed). This plugin owns the whole DevEco
 * story now, so the page merges what used to be two pages:
 *
 *   - the model route (endpoint, live model catalog, enable state),
 *   - the proxy panel (start / stop / restart, Huawei login / logout, watchdog),
 *   - a region / real-name notice (European timezone 451, unverified account),
 *   - a JWT paste sign-in entry for headless / remote-desktop rescue.
 *
 * Everything is fed by one poll of `GET /plugins/dsh-deveco-connect/status`,
 * whose `proxy` field carries the full proxy status (running / auth_state /
 * user / auth_expiry_at / auto_restarts), `region` carries the region hint,
 * and `models` carries the live account model list. Actions POST to the
 * sibling routes.
 *
 * Colors come only from `--dsw-*` theme tokens so light and dark both follow.
 * Every visible string goes through the Client locale service with an inline
 * fallback, so a host without that service still renders.
 *
 * @module dsh-deveco-connect/client
 */

(function () {
  'use strict';

  var NS = 'dsh-deveco-connect';
  var BASE = '/plugins/dsh-deveco-connect';
  var POLL_MS = 10000;
  var POST_TIMEOUT_MS = 60000;

  var DICTS = {
    zh: {
      label: 'DevEco',
      // provider states
      stateReady: '可用',
      stateNoLogin: '未登录',
      stateExpired: '授权已过期',
      stateDown: '代理未运行',
      stateUnknown: '状态未知',
      // settings page
      settingsTitle: 'DevEco Code',
      settingsIntro:
        '把本机 DevEco Code 代理（127.0.0.1:17128）接成 DSH 的 deveco 模型提供方，并在同一页管理代理与华为账号。',
      // account panel
      accountTitle: '华为账号',
      accountHint:
        '使用你自己的华为账号登录；插件不共享凭据、不绕过计费，每次调用都消耗你自己的额度。',
      accountRunning: '已登录',
      accountExpired: '授权已过期 — 请点击「重新登录」再次授权',
      accountLoggedOut: '未登录 — 点击下方按钮在浏览器中完成授权',
      accountStopped: '代理未运行 — 请先启动代理',
      expiryIn: '授权有效期至',
      login: '登录',
      reLogin: '重新登录',
      logout: '登出',
      logoutTip: '清除本机保存的华为凭据并退出登录（代理保持运行）',
      openingLogin: '正在打开登录页…',
      loggingOut: '正在登出…',
      loginOpened: '已打开登录页，完成授权后会自动变为已登录',
      alreadyLoggedIn: '当前账号已登录',
      logoutDone: '已登出，本地凭据已清除',
      logoutFailed: '登出失败，请重试',
      loginFailed: '打开登录页失败',
      // region / real-name hints (P0)
      regionNotice: '地区 / 实名提示',
      // jwt import (P1)
      importJwtTitle: '粘贴 JWT 登录（无浏览器 / 远程桌面）',
      importJwtHint:
        '在无法打开浏览器完成华为授权的环境（远程桌面、无浏览器、127.0.0.1 打不开），可粘贴 DevEco JWT 直接登录。',
      importJwtPlaceholder: '粘贴 JWT（纯 token，或 JWT.json 字符串）',
      importJwtButton: '粘贴 JWT 登录',
      importJwtImporting: '正在导入…',
      importJwtDone: 'JWT 导入成功，已登录',
      importJwtFailed: 'JWT 导入失败',
      importJwtRequired: '请先粘贴 JWT',
      // dynamic model catalog (P1)
      modelsLive: '模型目录（实时，来自账号真实清单）',
      modelsStatic: '模型目录（静态兜底）',
      modelsCacheNote: '模型清单由代理缓存，最长约 1 小时更新一次；登录或登出后会立即刷新。',
      proxyOutdated:
        '检测到 127.0.0.1:17128 上的代理版本与本插件自带的版本不一致（可能是旧版或其它安装），新功能需重启代理后才生效。请点「重启」。',
      contextWindow: '上下文窗口',
      inputModalities: '输入模态',
      copyYml: '复制推荐 llm-pi-ai 配置',
      copied: '已复制配置片段',
      copyFailed: '复制失败，请手动选择文本',
      // controls
      controlsTitle: '代理控制',
      start: '启动',
      stop: '停止',
      restart: '重启',
      starting: '启动中…',
      stopping: '停止中…',
      restarting: '重启中…',
      startTip: '启动本地 DevEco 代理',
      stopTip: '停止本地 DevEco 代理（停止后不会自动重启）',
      restartTip: '停止并重新启动本地 DevEco 代理（解决大部分 503/连接拒绝错误）',
      startDone: '代理已启动',
      stopDone: '代理已停止',
      restartDone: '代理已重启',
      startFailed: '代理启动失败',
      stopFailed: '代理停止失败',
      restartFailed: '代理重启后仍未运行',
      actionFailed: '操作失败，请重试',
      watchdog: '自动守护：代理意外退出时会在 60 秒内自动重启；手动停止后不再自动重启。',
      autoRestarts: '自动重启次数',
      // model route
      modelsTitle: '模型路由',
      fieldEndpoint: '代理端点',
      fieldEnabled: '启用',
      fieldModels: '模型目录',
      refresh: '刷新',
      refreshing: '刷新中…',
      riskTitle: '风险提示',
      riskText:
        '本项目通过非官方接口访问 DevEco 免费模型，上游一旦收紧限制可能失效。请自行评估账号风险；使用华为官方客户端始终是最安全的选择。',
    },
    en: {
      label: 'DevEco',
      stateReady: 'ready',
      stateNoLogin: 'signed out',
      stateExpired: 'authorization expired',
      stateDown: 'proxy stopped',
      stateUnknown: 'unknown',
      settingsTitle: 'DevEco Code',
      settingsIntro:
        'Connect the local DevEco Code proxy (127.0.0.1:17128) as DSH\u2019s deveco model provider, and manage the proxy and Huawei account on this same page.',
      accountTitle: 'Huawei account',
      accountHint:
        'Sign in with your own Huawei account; the plugin shares no credentials and bypasses no billing \u2014 every call consumes your own quota.',
      accountRunning: 'signed in',
      accountExpired: 'authorization expired \u2014 click "Re-login" to authorize again',
      accountLoggedOut: 'not signed in \u2014 use the button below to authorize in your browser',
      accountStopped: 'proxy stopped \u2014 start it first',
      expiryIn: 'Valid until',
      login: 'Log in',
      reLogin: 'Re-login',
      logout: 'Log out',
      logoutTip: 'Clear the stored Huawei credentials and sign out (proxy stays running)',
      openingLogin: 'opening login\u2026',
      loggingOut: 'logging out\u2026',
      loginOpened: 'Login page opened; the chip turns green once you authorize',
      alreadyLoggedIn: 'An account is already signed in',
      logoutDone: 'Signed out; stored credentials cleared',
      logoutFailed: 'Failed to sign out, please retry',
      loginFailed: 'Failed to open the login page',
      regionNotice: 'Region / real-name notice',
      importJwtTitle: 'Sign in by pasting a JWT (no browser / remote desktop)',
      importJwtHint:
        'When you cannot open a browser to complete Huawei authorization (remote desktop, no browser, 127.0.0.1 unreachable), paste a DevEco JWT to sign in directly.',
      importJwtPlaceholder: 'Paste a JWT (raw token, or a JWT.json string)',
      importJwtButton: 'Sign in with JWT',
      importJwtImporting: 'Importing\u2026',
      importJwtDone: 'JWT imported; signed in',
      importJwtFailed: 'JWT import failed',
      importJwtRequired: 'Paste a JWT first',
      modelsLive: 'Model catalog (live, from your account)',
      modelsStatic: 'Model catalog (static fallback)',
      modelsCacheNote: 'The model list is cached by the proxy for up to about 1 hour; it refreshes immediately after login or logout.',
      proxyOutdated:
        'The proxy on 127.0.0.1:17128 reports a different version than the one bundled with this plugin (stale or another install). Restart the proxy to load the bundled version.',
      contextWindow: 'Context window',
      inputModalities: 'Input modalities',
      copyYml: 'Copy recommended llm-pi-ai config',
      copied: 'Config snippet copied',
      copyFailed: 'Copy failed, select the text manually',
      controlsTitle: 'Proxy controls',
      start: 'Start',
      stop: 'Stop',
      restart: 'Restart',
      starting: 'starting\u2026',
      stopping: 'stopping\u2026',
      restarting: 'restarting\u2026',
      startTip: 'Start the local DevEco proxy',
      stopTip: 'Stop the local DevEco proxy (it will not auto-restart)',
      restartTip: 'Stop and relaunch the local DevEco proxy (fixes most 503 / connect-refused errors)',
      startDone: 'Proxy started',
      stopDone: 'Proxy stopped',
      restartDone: 'Proxy restarted',
      startFailed: 'Proxy failed to start',
      stopFailed: 'Proxy failed to stop',
      restartFailed: 'Proxy is still not running after restart',
      actionFailed: 'Action failed, please retry',
      watchdog: 'Watchdog: if the proxy dies on its own it is relaunched within 60 s; after an explicit Stop it stays off.',
      autoRestarts: 'Auto restarts',
      modelsTitle: 'Model route',
      fieldEndpoint: 'Proxy endpoint',
      fieldEnabled: 'Enabled',
      fieldModels: 'Model catalog',
      refresh: 'Refresh',
      refreshing: 'Refreshing\u2026',
      riskTitle: 'Risk notice',
      riskText:
        'This project reaches the DevEco free model through a non-official interface; upstream may tighten limits at any time. Assess your own account risk; the official Huawei client is always the safest choice.',
    },
  };

  window.__ModuleLoader__.load({
    id: 'dsh-deveco-connect',
    factory: function (require) {
      var React = require('react');
      var h = React.createElement;
      var useState = React.useState;
      var useEffect = React.useEffect;
      var useCallback = React.useCallback;
      var useRef = React.useRef;

      var fallbackDict = (function () {
        try {
          var lang = (typeof navigator !== 'undefined' && navigator.language) || 'zh';
          return String(lang).toLowerCase().indexOf('zh') === 0 ? DICTS.zh : DICTS.en;
        } catch (e) {
          return DICTS.zh;
        }
      })();
      var translate = function (key) {
        var v = fallbackDict[key];
        return v === undefined ? String(key) : v;
      };

      /* ---------------------------------------------------------------- */
      /* shared status + action state                                      */
      /* ---------------------------------------------------------------- */

      function useProxy() {
        var statusState = useState(null);
        var status = statusState[0];
        var setStatus = statusState[1];
        var busyState = useState(null); // null | start | stop | restart | login | logout
        var busy = busyState[0];
        var setBusy = busyState[1];
        var noteState = useState('');
        var note = noteState[0];
        var setNote = noteState[1];
        var noteKindRef = useRef(null);
        var aliveRef = useRef(true);
        var fetchingRef = useRef(false);

        var refresh = useCallback(function () {
          if (fetchingRef.current) return Promise.resolve();
          fetchingRef.current = true;
          return fetch(BASE + '/status', {
            credentials: 'same-origin',
            signal: AbortSignal.timeout(8000),
          })
            .then(function (res) {
              if (!res.ok) throw new Error('HTTP ' + res.status);
              return res.json();
            })
            .then(function (data) {
              if (!aliveRef.current) return;
              setStatus(data);
              var p = data && data.proxy;
              if (p && p.logged_in && noteKindRef.current === 'loginOpened') {
                setNote('');
                noteKindRef.current = null;
              }
            })
            .catch(function () {
              if (aliveRef.current) setStatus({ unreachable: true });
            })
            .finally(function () {
              fetchingRef.current = false;
            });
        }, []);

        useEffect(
          function () {
            aliveRef.current = true;
            refresh();
            var timer = setInterval(refresh, POLL_MS);
            return function () {
              aliveRef.current = false;
              clearInterval(timer);
            };
          },
          [refresh],
        );

        var act = useCallback(
          function (kind) {
            if (busy) return;
            setBusy(kind);
            setNote('');
            noteKindRef.current = null;
            var controller = new AbortController();
            var timer = setTimeout(function () {
              controller.abort();
            }, POST_TIMEOUT_MS);
            fetch(BASE + '/' + kind, {
              method: 'POST',
              credentials: 'same-origin',
              signal: controller.signal,
            })
              .then(function (res) {
                if (!res.ok) throw new Error('HTTP ' + res.status);
                return res.json();
              })
              .then(function (data) {
                if (!aliveRef.current) return;
                var ok = !!(data && data.ok);
                var key = null;
                if (kind === 'login') {
                  if (data && data.already_logged_in) key = 'alreadyLoggedIn';
                  else {
                    key = ok ? 'loginOpened' : 'loginFailed';
                    if (ok) noteKindRef.current = 'loginOpened';
                  }
                } else if (kind === 'start') key = ok ? 'startDone' : 'startFailed';
                else if (kind === 'stop') key = ok ? 'stopDone' : 'stopFailed';
                else if (kind === 'restart') key = ok ? 'restartDone' : 'restartFailed';
                else if (kind === 'logout') key = ok ? 'logoutDone' : 'logoutFailed';
                if (key) setNote(translate(key));
                return refresh();
              })
              .catch(function () {
                if (aliveRef.current) setNote(translate('actionFailed'));
              })
              .finally(function () {
                clearTimeout(timer);
                if (aliveRef.current) setBusy(null);
              });
          },
          [busy, refresh],
        );

        var importJwt = useCallback(
          function (text) {
            if (busy) return Promise.resolve(false);
            if (!text || !text.trim()) {
              setNote(translate('importJwtRequired'));
              return Promise.resolve(false);
            }
            setBusy('importJwt');
            setNote('');
            noteKindRef.current = null;
            var controller = new AbortController();
            var timer = setTimeout(function () {
              controller.abort();
            }, POST_TIMEOUT_MS);
            return fetch(BASE + '/import-jwt', {
              method: 'POST',
              credentials: 'same-origin',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ jwt: text.trim() }),
              signal: controller.signal,
            })
              .then(function (res) {
                return res
                  .json()
                  .catch(function () { return null; })
                  .then(function (data) {
                    if (!res.ok) {
                      var detail = data && data.error ? String(data.error) : 'HTTP ' + res.status;
                      throw new Error(detail);
                    }
                    return data;
                  });
              })
              .then(function (data) {
                if (!aliveRef.current) return false;
                var ok = !!(data && data.ok);
                setNote(
                  ok
                    ? translate('importJwtDone')
                    : (data && data.error ? String(data.error) : translate('importJwtFailed')),
                );
                if (ok) noteKindRef.current = 'importJwtDone';
                return refresh().then(function () { return ok; });
              })
              .catch(function (err) {
                if (aliveRef.current) {
                  setNote(err && err.message ? String(err.message) : translate('importJwtFailed'));
                }
                return false;
              })
              .finally(function () {
                clearTimeout(timer);
                if (aliveRef.current) setBusy(null);
              });
          },
          [busy, refresh],
        );

        return { status: status, busy: busy, note: note, act: act, refresh: refresh, importJwt: importJwt };
      }

      /* ---------------------------------------------------------------- */
      /* derived views                                                     */
      /* ---------------------------------------------------------------- */

      /** The proxy part of a status object (host nests it under `proxy`). */
      function proxyOf(status) {
        if (!status || status.unreachable) return { unreachable: true };
        return status.proxy || {};
      }

      function viewOf(status) {
        if (!status || status.unreachable) {
          return { tone: 'dim', text: translate('stateUnknown'), ready: false };
        }
        var p = proxyOf(status);
        if (p.unreachable) return { tone: 'dim', text: translate('stateUnknown'), ready: false };
        var auth = p.auth_state;
        if (!p.running) return { tone: 'error', text: translate('stateDown'), ready: false };
        if (auth === 'expired') return { tone: 'warn', text: translate('stateExpired'), ready: false };
        if (auth === 'logged_out' || p.logged_in === false) {
          return { tone: 'warn', text: translate('stateNoLogin'), ready: false };
        }
        return { tone: 'ok', text: translate('stateReady'), ready: true };
      }

      function toneColor(tone) {
        if (tone === 'ok') return 'var(--dsw-alias-state-success-primary, #30d158)';
        if (tone === 'warn') return 'var(--dsw-alias-state-warning-primary, #ff9f0a)';
        if (tone === 'error') return 'var(--dsw-alias-state-error-primary, #ff453a)';
        return 'var(--dsw-alias-label-dimmed, #8e8e93)';
      }

      function formatExpiry(ms) {
        if (typeof ms !== 'number' || !(ms > 0)) return '';
        try {
          return new Date(ms).toLocaleString();
        } catch (e) {
          return new Date(ms).toString();
        }
      }

      /** Build the recommended llm-pi-ai provider snippet for the live model list. */
      function buildYmlSnippet(models, baseURL, providerId) {
        // The proxy ignores the bearer value; 'deveco-local' is its documented
        // placeholder default. The provider id comes from the host status so a
        // renamed provider still gets a copyable snippet.
        var provider = providerId || 'deveco';
        var lines = [
          '- id: llm-pi-ai',
          "  name: '@deepseek-ai/dsh-llm-pi-ai'",
          '  config:',
          '    providers:',
          '      ' + provider + ':',
          '        displayName: DevEco Code',
          '        api: openai-completions',
          '        baseURL: ' + (baseURL || 'http://127.0.0.1:17128/v2'),
          '        headers:',
          '          authorization: Bearer deveco-local',
          '        models:',
        ];
        (models || []).forEach(function (m) {
          // DSH's llm-pi-ai accepts only `text` and `image`; the proxy may report
          // extra upstream modalities (e.g. `video`), which would make the
          // copied YAML fail schema validation. Keep only what DSH supports.
          var input = (m.inputModalities && m.inputModalities.length
            ? m.inputModalities
            : ['text']
          ).filter(function (x) { return x === 'text' || x === 'image'; });
          if (input.length === 0) input = ['text'];
          input = input.map(function (x) { return "'" + x + "'"; }).join(', ');
          lines.push('          - id: ' + m.id);
          lines.push('            name: ' + JSON.stringify(m.name || m.id));
          if (m.contextWindow) lines.push('            contextWindow: ' + m.contextWindow);
          lines.push('            input: [' + input + ']');
        });
        return lines.join('\n');
      }

      /** Copy text to the clipboard, with a textarea fallback for older hosts. */
      function copyText(text) {
        if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
          return navigator.clipboard.writeText(text);
        }
        return new Promise(function (resolve, reject) {
          try {
            var ta = document.createElement('textarea');
            ta.value = text;
            ta.style.position = 'fixed';
            ta.style.opacity = '0';
            document.body.appendChild(ta);
            ta.select();
            var ok = document.execCommand('copy');
            document.body.removeChild(ta);
            ok ? resolve() : reject(new Error('copy failed'));
          } catch (e) {
            reject(e);
          }
        });
      }

      /* ---------------------------------------------------------------- */
      /* styles                                                            */
      /* ---------------------------------------------------------------- */

      var sectionStyle = {
        display: 'flex',
        flexDirection: 'column',
        gap: '18px',
        padding: '4px 2px 8px',
      };
      var h3Style = {
        margin: '0 0 4px',
        fontSize: '14px',
        fontWeight: 600,
        color: 'var(--dsw-alias-label-primary, inherit)',
      };
      var pStyle = {
        margin: 0,
        fontSize: '12px',
        lineHeight: '1.6',
        color: 'var(--dsw-alias-label-secondary, inherit)',
      };
      var labelStyle = {
        fontSize: '13px',
        color: 'var(--dsw-alias-label-secondary, inherit)',
        minWidth: '96px',
      };
      var valueStyle = {
        fontSize: '13px',
        fontFamily: 'ui-monospace, SFMono-Regular, monospace',
      };
      var rowStyle = { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' };
      var buttonStyle = {
        fontSize: '12px',
        padding: '4px 12px',
        borderRadius: '7px',
        border: '1px solid var(--dsw-alias-border-subtle, rgba(127,127,127,0.24))',
        background: 'var(--dsw-alias-bg-elevated, transparent)',
        color: 'var(--dsw-alias-label-primary, inherit)',
        cursor: 'pointer',
      };
      function btn(disabled) {
        return Object.assign({}, buttonStyle, { cursor: disabled ? 'default' : 'pointer', opacity: disabled ? 0.55 : 1 });
      }
      var panelStyle = {
        border: '1px solid var(--dsw-alias-border-subtle, rgba(127,127,127,0.24))',
        borderRadius: '10px',
        padding: '12px',
        display: 'flex',
        alignItems: 'center',
        gap: '12px',
        background:
          'var(--dsw-alias-fill-l1, var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,0.05)))',
      };
      var dotStyle = { width: '8px', height: '8px', borderRadius: '50%', flex: '0 0 auto' };

      /* ---------------------------------------------------------------- */
      /* settings page (single merged page)                                */
      /* ---------------------------------------------------------------- */

      function DevEcoSettings() {
        var probe = useProxy();
        var status = probe.status;
        var busy = probe.busy;
        var note = probe.note;
        var act = probe.act;
        var importJwt = probe.importJwt;
        var view = viewOf(status);
        var p = proxyOf(status);
        var models = (status && status.models) || [];
        var modelsSource =
          (status && status.modelsSource) ||
          (models.some(function (m) { return m.contextWindow; }) ? 'live' : 'bootstrap');
        var region = (status && status.region) || {};
        var running = !!(p.running && !p.unreachable);
        var auth = p.auth_state || null;
        var jwtState = useState('');
        var jwtText = jwtState[0];
        var setJwtText = jwtState[1];
        var copiedState = useState(false);
        var copied = copiedState[0];
        var setCopied = copiedState[1];

        var accountLine = !status || status.unreachable
          ? translate('stateUnknown')
          : !running
            ? translate('accountStopped')
            : auth === 'expired'
              ? translate('accountExpired')
              : auth === 'logged_out' || p.logged_in === false
                ? translate('accountLoggedOut')
                : (p.user ? String(p.user) + ' · ' : '') + translate('accountRunning');

        var busyText =
          busy === 'start' ? translate('starting')
          : busy === 'stop' ? translate('stopping')
          : busy === 'restart' ? translate('restarting')
          : null;

        return h(
          'div',
          { style: sectionStyle },
          // --- header ---
          h('div', null, h('p', { style: pStyle }, translate('settingsIntro'))),

          // --- Huawei account ---
          h(
            'div',
            null,
            h('h4', { style: h3Style }, translate('accountTitle')),
            h(
              'div',
              { style: panelStyle },
              h('span', { style: Object.assign({}, dotStyle, { width: '10px', height: '10px', background: toneColor(view.tone) }) }),
              h(
                'span',
                { style: { flex: 1, minWidth: 0 } },
                h('div', { style: { fontSize: '13px', color: 'var(--dsw-alias-label-primary, inherit)' } }, accountLine),
                h('div', { style: Object.assign({}, pStyle, { whiteSpace: 'normal' }) }, translate('accountHint')),
                auth === 'valid' && status && formatExpiry(p.auth_expiry_at)
                  ? h('div', { style: pStyle }, translate('expiryIn') + ': ' + formatExpiry(p.auth_expiry_at))
                  : null,
                region.warning
                  ? h(
                      'div',
                      {
                        style: Object.assign({}, pStyle, {
                          color: 'var(--dsw-alias-state-error-primary, #ff453a)',
                          fontWeight: 600,
                          marginTop: '4px',
                        }),
                        role: 'alert',
                      },
                      region.warning,
                    )
                  : null,
              ),
              h(
                'div',
                { style: { display: 'flex', flexDirection: 'column', gap: '6px', flex: 'none' } },
                h(
                  'button',
                  { type: 'button', style: btn(!!busy), disabled: !!busy, onClick: function () { act('login'); } },
                  busy === 'login'
                    ? translate('openingLogin')
                    : auth === 'expired' || auth === 'valid'
                      ? translate('reLogin')
                      : translate('login'),
                ),
                (auth === 'valid' || auth === 'expired') && running
                  ? h(
                      'button',
                      { type: 'button', style: btn(!!busy), disabled: !!busy, title: translate('logoutTip'), onClick: function () { act('logout'); } },
                      busy === 'logout' ? translate('loggingOut') : translate('logout'),
                    )
                  : null,
              ),
            ),
          ),

          // --- JWT import (headless / remote-desktop rescue) ---
          h(
            'div',
            null,
            h('h4', { style: h3Style }, translate('importJwtTitle')),
            h('p', { style: pStyle }, translate('importJwtHint')),
            h('textarea', {
              value: jwtText,
              onChange: function (e) {
                setJwtText(e.target.value);
              },
              placeholder: translate('importJwtPlaceholder'),
              style: {
                width: '100%',
                minHeight: '64px',
                padding: '8px',
                borderRadius: '8px',
                border: '1px solid var(--dsw-alias-border-subtle, rgba(127,127,127,0.24))',
                background: 'var(--dsw-alias-bg-elevated, transparent)',
                color: 'var(--dsw-alias-label-primary, inherit)',
                fontFamily: 'ui-monospace, SFMono-Regular, monospace',
                fontSize: '12px',
                resize: 'vertical',
              },
            }),
            h(
              'div',
              { style: Object.assign({}, rowStyle, { marginTop: '8px' }) },
              h(
                'button',
                {
                  type: 'button',
                  style: btn(!!busy),
                  disabled: !!busy,
                  onClick: function () {
                    importJwt(jwtText).then(function (ok) {
                      if (ok) setJwtText('');
                    });
                  },
                },
                busy === 'importJwt' ? translate('importJwtImporting') : translate('importJwtButton'),
              ),
            ),
          ),

          // --- proxy controls ---
          h(
            'div',
            null,
            h('h4', { style: h3Style }, translate('controlsTitle')),
            h(
              'div',
              { style: rowStyle },
              h('span', { style: Object.assign({}, dotStyle, { background: toneColor(view.tone) }), 'aria-hidden': 'true' }),
              h('span', { style: { fontSize: '13px' } }, view.text),
              h('button', { type: 'button', style: btn(!!busy || running), disabled: !!busy || running, onClick: function () { act('start'); } }, translate('start')),
              h('button', { type: 'button', style: btn(!!busy || !running), disabled: !!busy || !running, onClick: function () { act('stop'); } }, translate('stop')),
              h('button', { type: 'button', style: btn(!!busy), disabled: !!busy, onClick: function () { act('restart'); } }, translate('restart')),
            ),
            busyText ? h('p', { style: Object.assign({}, pStyle, { marginTop: '6px' }) }, busyText) : null,
            h('p', { style: Object.assign({}, pStyle, { marginTop: '6px' }) }, translate('watchdog')),
            status && p && p.proxy_outdated
              ? h(
                  'p',
                  {
                    style: Object.assign({}, pStyle, {
                      color: 'var(--dsw-alias-state-warning-primary, #ff9f0a)',
                      fontWeight: 600,
                      marginTop: '6px',
                    }),
                    role: 'alert',
                  },
                  translate('proxyOutdated'),
                )
              : null,
            status && p && typeof p.auto_restarts === 'number'
              ? h('p', { style: pStyle }, translate('autoRestarts') + ': ' + p.auto_restarts)
              : null,
          ),

          // --- model route ---
          h(
            'div',
            null,
            h('h4', { style: h3Style }, translate('modelsTitle')),
            h(
              'div',
              { style: rowStyle },
              h('span', { style: labelStyle }, translate('fieldEndpoint')),
              h('span', { style: valueStyle }, (status && status.baseURL) || '\u2014'),
              h('button', { type: 'button', style: btn(false), onClick: probe.refresh }, translate('refresh')),
            ),
            h(
              'div',
              { style: rowStyle },
              h('span', { style: labelStyle }, translate('fieldEnabled')),
              h('span', { style: { fontSize: '13px', color: toneColor(view.tone) } }, view.text),
            ),
            h(
              'div',
              { style: rowStyle },
              h('span', { style: labelStyle }, translate('fieldModels')),
              h(
                'span',
                { style: { fontSize: '13px', color: toneColor(view.tone), flex: 1, minWidth: 0 } },
                models.length === 0
                  ? '\u2014'
                  : modelsSource === 'live'
                    ? translate('modelsLive')
                    : translate('modelsStatic'),
              ),
              h(
                'button',
                {
                  type: 'button',
                  style: btn(false),
                  disabled: models.length === 0,
                  onClick: function () {
                    copyText(buildYmlSnippet(models, status && status.baseURL, status && status.provider))
                      .then(function () {
                        setCopied(true);
                        setTimeout(function () { setCopied(false); }, 2000);
                      })
                      .catch(function () { setNote(translate('copyFailed')); });
                  },
                },
                copied ? translate('copied') : translate('copyYml'),
              ),
            ),
            models.length > 0
              ? h(
                  'div',
                  { style: { display: 'flex', flexDirection: 'column', gap: '6px', marginTop: '8px' } },
                  models.map(function (m) {
                    return h(
                      'div',
                      {
                        style: {
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: '8px',
                          flexWrap: 'wrap',
                          padding: '6px 10px',
                          borderRadius: '8px',
                          border: '1px solid var(--dsw-alias-border-subtle, rgba(127,127,127,0.24))',
                          background: 'var(--dsw-alias-fill-l1, var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,0.05)))',
                        },
                      },
                      h(
                        'span',
                        {
                          style: {
                            fontSize: '13px',
                            color: 'var(--dsw-alias-label-primary, inherit)',
                            fontFamily: 'ui-monospace, SFMono-Regular, monospace',
                          },
                        },
                        m.name || m.id,
                      ),
                      h(
                        'span',
                        { style: { fontSize: '11px', color: 'var(--dsw-alias-label-dimmed, #8e8e93)' } },
                        [
                          m.contextWindow ? translate('contextWindow') + ': ' + m.contextWindow : '',
                          m.inputModalities && m.inputModalities.length
                            ? translate('inputModalities') + ': ' + m.inputModalities.join(' / ')
                            : '',
                        ]
                          .filter(Boolean)
                          .join('  \u00b7  '),
                      ),
                    );
                  }),
                )
              : null,
            modelsSource === 'live'
              ? h('p', { style: Object.assign({}, pStyle, { marginTop: '6px' }) }, translate('modelsCacheNote'))
              : null,
          ),

          // --- note ---
          note
            ? h('p', { style: Object.assign({}, pStyle, { color: 'var(--dsw-alias-state-business-primary, #2b6cff)' }), role: 'status', 'aria-live': 'polite' }, note)
            : null,

          // --- risk ---
          h(
            'div',
            {
              style: {
                padding: '10px 12px',
                borderRadius: '9px',
                border: '1px solid var(--dsw-alias-border-subtle, rgba(127,127,127,0.24))',
                fontSize: '12px',
                lineHeight: '18px',
                color: 'var(--dsw-alias-label-dimmed, #8e8e93)',
              },
            },
            h('div', { style: { fontWeight: 600, marginBottom: '4px' } }, translate('riskTitle')),
            h('div', null, translate('riskText')),
          ),
        );
      }

      /* ---------------------------------------------------------------- */
      /* module surface                                                    */
      /* ---------------------------------------------------------------- */

      var inject = ['slots'];

      function apply(ctx) {
        try {
          var locale = ctx.get ? ctx.get('locale') : undefined;
          if (locale && typeof locale.register === 'function') {
            try {
              var disposeDicts = locale.register(NS, DICTS);
              if (typeof disposeDicts === 'function' && typeof ctx.effect === 'function') {
                ctx.effect(function () {
                  return disposeDicts;
                });
              }
            } catch (e) {
              /* keep the inline fallback dictionary */
            }
            if (typeof locale.bind === 'function') {
              var bound = locale.bind(NS);
              if (typeof bound === 'function') {
                translate = function (key) {
                  try {
                    var value = bound(key);
                    if (value) return value;
                  } catch (e) {
                    /* fall through */
                  }
                  var v = fallbackDict[key];
                  return v === undefined ? String(key) : v;
                };
              }
            }
          }

          // ONE settings page + its nav glyph, keyed by the same id.
          ctx.effect(function () {
            var disposers = [];
            disposers.push(
              ctx.slots.inject('settings.section', function () {
                var dispose = ctx.slots.register(
                  {
                    name: 'settings.section',
                    id: NS,
                    order: 36,
                    label: function () {
                      return translate('settingsTitle');
                    },
                    locale: NS,
                  },
                  function () {
                    return h(DevEcoSettings);
                  },
                );
                disposers.push(dispose);
                return dispose;
              }),
            );
            disposers.push(
              ctx.slots.inject('settings.section.icon', function () {
                var dispose = ctx.slots.register(
                  { name: 'settings.section.icon', id: NS, locale: NS },
                  function (iconProps) {
                    var size = (iconProps && iconProps.size) || 16;
                    return h(
                      'svg',
                      {
                        viewBox: '0 0 16 16',
                        width: size,
                        height: size,
                        'aria-hidden': 'true',
                        style: { color: 'var(--dsw-alias-state-business-primary, #2b6cff)' },
                      },
                      h('path', { d: 'M9 1 3 9h4l-1 6 6-8H8z', fill: 'currentColor' }),
                    );
                  },
                );
                disposers.push(dispose);
                return dispose;
              }),
            );
            return function () {
              for (var i = 0; i < disposers.length; i += 1) {
                try {
                  if (typeof disposers[i] === 'function') disposers[i]();
                } catch (e) {
                  /* ignore disposal errors */
                }
              }
            };
          });
        } catch (error) {
          console.error('[dsh-deveco-connect] client failed to load (host provider unaffected):', error);
        }
      }

      return { inject: inject, apply: apply, name: NS + '-client', __test: { buildYmlSnippet: buildYmlSnippet } };
    },
  });
})();
