/**
 * dsh-deveco-connect — client half.
 *
 * ONE settings page and ONE composer chip. This plugin owns the whole DevEco
 * story now, so the page merges what used to be two pages:
 *
 *   - the model route (endpoint, catalog, enable state), and
 *   - the proxy panel (start / stop / restart, Huawei login / logout, watchdog).
 *
 * Everything is fed by one poll of `GET /plugins/dsh-deveco-connect/status`,
 * whose `proxy` field carries the full proxy status (running / auth_state /
 * user / auth_expiry_at / auto_restarts). Actions POST to the sibling routes.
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

        return { status: status, busy: busy, note: note, act: act, refresh: refresh };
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
        var view = viewOf(status);
        var p = proxyOf(status);
        var models = (status && status.models) || [];
        var running = !!(p.running && !p.unreachable);
        var auth = p.auth_state || null;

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
                { style: { fontSize: '13px' } },
                models.length === 0 ? '\u2014' : models.map(function (m) { return m.name || m.id; }).join(' · '),
              ),
            ),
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

      return { inject: inject, apply: apply, name: NS + '-client' };
    },
  });
})();
