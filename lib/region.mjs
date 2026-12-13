/**
 * dsh-deveco-connect — region / real-name helpers (host half).
 *
 * Ported verbatim from the magpie plugin's lib/region.mjs so both plugins share
 * one source of truth for the DevEco region policy. DevEco serves Mainland
 * China only and refuses requests originating from a European timezone
 * (HTTP 451); this module turns that policy into client-visible hints.
 *
 * Only the host uses it: the /status route computes a `region` object and the
 * settings page renders it. The inference path is untouched — these are hints,
 * never gates.
 *
 * @module dsh-deveco-connect/region
 */

/** DevEco is Mainland-China-only and refuses European-timezone requests. */
export const MAINLAND_ONLY =
  'DevEco Code 仅面向中国大陆地区提供服务，不支持欧洲时区发起请求。';
export const CHINA_ACCOUNT_ONLY = 'DevEco Code 仅支持中国大陆地区的华为账号。';
export const REAL_NAME_REQUIRED =
  '该华为账号尚未完成实名认证，请先完成华为账号实名认证后再重新登录。';

/** Whether a timezone is European (IANA id starts with Europe/, or a common abbreviation). */
export function isEuropeanTimezone(tz) {
  const t = String(tz || '');
  if (t.startsWith('Europe/')) return true;
  // A few runtimes hand back an abbreviation instead of an IANA id.
  return /^(WET|CET|EET|MSK|GMT[+-]?[01]|UTC[+-]?[01])$/.test(t);
}

/** The current process timezone, best-effort. */
export function localTimezone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  } catch {
    return '';
  }
}

/**
 * Build the region block served on /status.
 *
 * `realName` is the proxy-reported real-name flag: true / false / null (null
 * means "unknown / not signed in" and yields no hint). A European timezone
 * always wins over the real-name hint — it is the harder block.
 *
 * @param {object} opts
 * @param {string} [opts.timezone] IANA timezone of the machine (defaults to localTimezone()).
 * @param {boolean|null} [opts.realName] Whether the signed-in account is real-name verified.
 */
export function buildRegion({ timezone, realName } = {}) {
  const tz = typeof timezone === 'string' ? timezone : localTimezone();
  const european = isEuropeanTimezone(tz);
  let warning = null;
  if (european) warning = MAINLAND_ONLY;
  else if (realName === false) warning = REAL_NAME_REQUIRED;
  return {
    timezone: tz,
    european,
    realName: realName === true || realName === false ? realName : null,
    warning,
  };
}
