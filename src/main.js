/**
 * main.js — App entry point.
 *
 * Single-page form, no auth, no tabs. The page boots straight to the claim
 * form. Identity comes from the form's Employee Name / Department /
 * Designation fields (persisted in localStorage between visits).
 */

import { call, getApiUrl, isConfigured } from './api.js';
import { listOutbox, removeOutbox } from './db.js';
import { render as renderForm } from './form/ClaimForm.js';
import { toast } from './toast.js';

const params = new URLSearchParams(location.search);
const isDemo = params.get('demo') === '1' || !getApiUrl();

let appCtx = null;

async function init() {
  registerSw();

  const status = document.getElementById('apiStatus');
  if (isDemo) {
    appCtx = demoBootstrap();
    status.textContent = 'Demo mode — UI only, no real saves.';
  } else {
    status.textContent = 'Connecting…';
    try {
      appCtx = await call('bootstrap', null, { skipActor: true });
      status.textContent = '';
    } catch (e) {
      appCtx = demoBootstrap();
      status.textContent = 'Server unreachable: ' + e.message + ' (running in demo)';
    }
  }

  await renderForm(document.getElementById('routeHost'), appCtx);

  window.addEventListener('online', flushOutbox);
  flushOutbox();
}

async function flushOutbox() {
  if (!navigator.onLine) return;
  if (isDemo) return;
  let entries;
  try { entries = await listOutbox(); } catch { return; }
  if (!entries.length) return;
  for (const e of entries) {
    try {
      await call('createClaim', { claim: e.claim, receiptIds: e.receiptIds || [], actor: e.actor });
      await removeOutbox(e.id);
      toast('Synced one queued claim.');
    } catch (err) {
      console.warn('Outbox flush stopped:', err.message);
      return;
    }
  }
}

function registerSw() {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('./sw.js').catch(err => {
    console.warn('SW registration failed:', err);
  });
  navigator.serviceWorker.addEventListener('message', (e) => {
    if (e.data && e.data.type === 'flush-outbox') flushOutbox();
  });
}

function demoBootstrap() {
  return {
    settings: { HQ_City: 'Jalandhar', TwoWheelerRate: 3.5 },
    cities: [
      'Amritsar', 'Ludhiana', 'Jalandhar', 'Patiala', 'Bathinda', 'Mohali',
      'Hoshiarpur', 'Gurdaspur', 'Firozpur', 'Pathankot',
      'Faridabad', 'Gurugram', 'Panipat', 'Ambala', 'Yamunanagar', 'Rohtak',
      'Hisar', 'Karnal', 'Sonipat', 'Panchkula'
    ],
    employees: [],
    modes: ['Two Wheeler', 'Bus', 'Auto', 'Others'],
    chargeable: ['Chargeable', 'Non-Chargeable'],
    hqCity: 'Jalandhar',
    twoWheelerRate: 3.5,
    mealCaps: { breakfast: null, tea: null, lunch: null, dinner: null }
  };
}

window.TaBill = {
  setApiUrl: (u) => { localStorage.setItem('ta_api_url', u); }
};

document.addEventListener('DOMContentLoaded', init);
