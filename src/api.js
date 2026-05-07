/**
 * api.js — fetch wrapper for the Apps Script Web App.
 *
 * Open-access mode: no ID token, no auth. Each request carries an `actor`
 * built by the caller from the form fields (Employee Name etc.). The backend
 * stores it as the self-declared submitter.
 *
 * Configure the deployed /exec URL via window.TA_API_URL (set in config.js)
 * or localStorage('ta_api_url') for ad-hoc switching from DevTools.
 */

export function getApiUrl() {
  return window.TA_API_URL
    || localStorage.getItem('ta_api_url')
    || '';
}

export function setApiUrl(url) {
  localStorage.setItem('ta_api_url', url);
}

export function isConfigured() {
  return !!getApiUrl();
}

export async function call(action, body, opts = {}) {
  const url = getApiUrl();
  if (!url) throw new Error('API URL not configured');
  const payload = Object.assign({ action }, body || {});
  if (!payload.actor && !opts.skipActor) {
    payload.actor = { name: 'Anonymous', role: 'employee' };
  }
  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(payload),
    redirect: 'follow'
  });
  if (!resp.ok) throw new Error('Network error: HTTP ' + resp.status);
  const json = await resp.json();
  if (!json.ok) throw new Error(json.error || 'API error');
  return json.data;
}

export async function health() {
  return call('health', null, { skipActor: true });
}
