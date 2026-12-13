**English** | [简体中文](README.md)

# dsh-deveco-connect

Connects the **DevEco Code models** you are signed in to on this machine (DeepSeek V4.1,
GLM-5.3) to DSH: it brings the local proxy up and keeps it alive with self-healing restarts,
reads run state, login expiry and the model list on every refresh of the status page, and
supports text and image input.

The proxy is `opencode-deveco` (`127.0.0.1:17128`), **bundled with the package**; it has no
non-builtin dependencies, so it loads under any resolution path.

## What it does

- **Proxy process management**: start / stop / restart / 60-second watchdog / Huawei OAuth
  login and logout. An explicit "stop" pauses the watchdog, leaving the proxy off until you
  start it again.
- **`deveco_proxy` tool**: `status | start | stop | restart | login | logout`, sharing the
  same service as the settings page.
- **Settings page + status routes**: `/plugins/dsh-deveco-connect/{status,start,stop,restart,login,logout}`,
  accepting loopback requests only.
- **Bundled vendor**: `vendor/opencode-deveco/` ships with the package. The proxy root
  prefers it, falls back to the original `dsh-connect-deveco` vendor tree, and can also be
  overridden with `DEVECO_PROXY_ROOT` or the `proxyRoot` config key.

## Where the provider is registered

**Not in this package.** The `deveco` model provider lives in the **profile's `cordis.patch.yml`**,
in the `llm-pi-ai` block:

```yaml
- id: llm-pi-ai
  name: '@deepseek-ai/dsh-llm-pi-ai'
  config:
    providers:
      deveco:
        displayName: DevEco Code
        api: openai-completions
        baseURL: http://127.0.0.1:17128/v2
        headers:
          authorization: Bearer deveco-local
        models:
          - id: DeepSeek-V4.1-Flash-1017
            name: DeepSeek V4.1 Flash 1017 (DevEco)
            contextWindow: 1048576
            input: [text, image]
          - id: GLM-5.3-DevEco
            name: GLM-5.3 (DevEco)
            contextWindow: 170000
            input: [text, image]
```

The DSH config layer **overrides** rather than deep-merges: a bundle patch written into
`llm-pi-ai`'s `providers` is replaced wholesale by the profile layer, so the provider must be
written at the profile level. This package's `cordis.patch.yml` only inserts its own line and
leaves `llm-pi-ai` untouched.

## Layout

| File | Purpose |
| --- | --- |
| `lib/index.js` | Host side: registers status/action routes, the `deveco_proxy` tool, the watchdog |
| `lib/client.js` | Client side: the settings page (account panel + proxy controls + model info) |
| `lib/proxy-manager.js` | Proxy management: start/stop/restart/login/logout/watchdog/WMI fallback |
| `cordis.patch.yml` | Only inserts its own line |
| `stop-proxy-wmi.ps1` | WMI fallback script to stop the proxy across an integrity boundary |
| `vendor/opencode-deveco/` | The bundled opencode-deveco proxy tree |
| `locale/{zh,en}.json` | Title and description in the plugin list |
| `icon.svg` | Plugin icon |

## Configuration

| Key | Default | Description |
| --- | --- | --- |
| `proxyRoot` | auto | Proxy root directory; defaults to the bundled vendor, falling back to the original plugin's vendor |
| `enabled` | `true` | For the status page display |

## Installation

Three ways to choose from:

**npm** (recommended; the package is published to npm):

```
dsh plugin add dsh-deveco-connect
```

**GitHub**:

```
dsh plugin add github:liudengxing/dsh-deveco-connect
```

**Local link** (for development): install this directory with `plugin_manager`'s
`install_bundle`, or symlink it into the profile's `node_modules`.

After installing, restart DSH (a new package's JS modules must be loaded again). After the
restart, the `deveco` provider in the profile's `llm-pi-ai` config takes effect, and the model
picker shows `DeepSeek V4.1 Flash 1017 (DevEco)` and `GLM-5.3 (DevEco)` under `DevEco Code`.

## Troubleshooting

- **Model not in the picker**: check that the profile's `cordis.patch.yml` `llm-pi-ai` block has
  `providers.deveco`, and that the proxy is running (click "Start" on the settings page).
- **Capsule shows "not signed in" / "authorization expired"**: click "Sign in again" on the
  settings page to complete Huawei authorization.
- **Requests return 401**: the `headers.authorization` Bearer value does not match what the
  proxy expects. The default is `Bearer deveco-local`, which the proxy ignores; if you changed
  it, align both sides.
- **Proxy won't start**: confirm `vendor/opencode-deveco/` is complete, or set `DEVECO_PROXY_ROOT`
  to point at an existing proxy tree.
