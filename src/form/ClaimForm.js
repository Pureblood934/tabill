/**
 * ClaimForm.js — single-screen entry form.
 *
 * Layout matches the existing Excel groups so the form is familiar to anyone
 * coming from the spreadsheet:
 *   1. Header (auto from logged-in user)
 *   2. Visit details
 *   3. Time
 *   4. Travel
 *   5. Order references (collapsed by default)
 *   6. Receipts (camera + OCR chips)
 *   7. Misc & Meals  — Jalandhar disables B/L/D
 *   8. Live total in sticky footer
 *   9. Save (online → API; offline → outbox)
 */

import { totalAmount, totalMisc, isHQ, num, inr } from './calc.js';
import { call } from '../api.js';
import {
  saveDraft, loadDraft, clearDraft,
  enqueueOutbox, stashReceipt, deleteReceipt
} from '../db.js';
import { captureAndUpload } from './receiptCapture.js';
import { toast } from '../toast.js';

const PERSIST_KEYS = {
  employeeName:  'ta_emp_name',
  department:    'ta_emp_department',
  designation:   'ta_emp_designation',
  authorisedBy:  'ta_emp_authorised_by',
  mode:          'ta_last_mode',
  rate:          'ta_last_rate',
  timeIn:        'ta_last_time_in',
  timeOut:       'ta_last_time_out',
  state:         'ta_last_state',
  placeOfVisit:  'ta_last_place'
};

function loadPersisted() {
  const out = {};
  for (const [k, sk] of Object.entries(PERSIST_KEYS)) {
    const v = localStorage.getItem(sk);
    if (v !== null && v !== '') out[k] = v;
  }
  return out;
}

function savePersisted(c) {
  for (const [k, sk] of Object.entries(PERSIST_KEYS)) {
    if (c[k] !== '' && c[k] !== null && c[k] !== undefined) {
      localStorage.setItem(sk, String(c[k]));
    }
  }
}

const saveEmployeeIdentity = savePersisted;

const QUICK_AMOUNTS = {
  tea:       [10, 20, 30, 50],
  breakfast: [50, 100, 150],
  lunch:     [100, 150, 200, 300],
  dinner:    [150, 200, 300]
};

const STATES = ['Punjab', 'Haryana', 'Chandigarh', 'Other'];
const CITIES_BY_STATE = {
  Punjab: [
    'Amritsar', 'Ludhiana', 'Jalandhar', 'Patiala', 'Bathinda', 'Mohali',
    'Hoshiarpur', 'Gurdaspur', 'Firozpur', 'Pathankot', 'Ropar', 'Moga',
    'Faridkot', 'Muktsar', 'Barnala', 'Sangrur', 'Fatehgarh Sahib',
    'Kapurthala', 'Tarn Taran', 'Nawanshahr', 'Mansa', 'Fazilka', 'Malerkotla'
  ],
  Haryana: [
    'Gurugram', 'Faridabad', 'Hisar', 'Rohtak', 'Panipat', 'Ambala',
    'Karnal', 'Sonipat', 'Yamunanagar', 'Bhiwani', 'Sirsa', 'Jhajjar',
    'Rewari', 'Mahendragarh', 'Palwal', 'Mewat', 'Panchkula', 'Kaithal',
    'Kurukshetra', 'Fatehabad', 'Jind', 'Charkhi Dadri', 'Nuh'
  ],
  Chandigarh: ['Chandigarh'],
  Other: []
};

function inferStateFromCity(city) {
  if (!city) return '';
  const c = String(city).trim();
  for (const s of STATES) {
    if (CITIES_BY_STATE[s].some(x => x.toLowerCase() === c.toLowerCase())) return s;
  }
  return 'Other';
}

function cityDatalistFor(state) {
  return CITIES_BY_STATE[state] || [];
}

export async function render(host, ctx) {
  const draft = (await loadDraft()) || {};
  const claim = makeInitialClaim(ctx, draft);

  host.innerHTML = formHtml(ctx, claim);
  attachHandlers(host, claim, ctx);
  recompute(host, claim, ctx);
}

function makeInitialClaim(ctx, draft) {
  const today = isoDate(new Date());
  const persisted = loadPersisted();
  return {
    employeeName: persisted.employeeName || '',
    department: persisted.department || '',
    designation: persisted.designation || '',
    authorisedBy: persisted.authorisedBy || '',
    dateOfSubmission: today,
    periodFrom: '', periodTo: '',
    dateOfVisit: today,
    purpose: '',
    state: persisted.state || inferStateFromCity(persisted.placeOfVisit) || 'Punjab',
    placeOfVisit: persisted.placeOfVisit || '',
    punjabHaryana: persisted.state || inferStateFromCity(persisted.placeOfVisit) || '',
    timeIn: persisted.timeIn || '',
    timeOut: persisted.timeOut || '',
    mode: persisted.mode || 'Two Wheeler',
    distance: '',
    rate: persisted.rate ? Number(persisted.rate) : (ctx.twoWheelerRate || 3.5),
    bomNo: '', poNumber: '', chargeable: 'Non-Chargeable', saleBillNo: '',
    partsCost: '', labourCost: '', otherCost: '',
    breakfast: '', tea: '', lunch: '', dinner: '',
    remarks: '',
    receiptIds: [],
    receiptLocals: [],
    ...draft
  };
}

function formHtml(ctx, c) {
  const modes = ctx.modes || ['Two Wheeler', 'Four Wheeler', 'Bus', 'Auto', 'Others'];
  const seg = modes.map(m =>
    `<button type="button" data-mode="${esc(m)}" class="${c.mode === m ? 'active' : ''}">${esc(m)}</button>`
  ).join('');
  const stateSeg = STATES.map(s =>
    `<button type="button" data-state="${esc(s)}" class="${c.state === s ? 'active' : ''}">${esc(s)}</button>`
  ).join('');
  const cityOptions = cityDatalistFor(c.state).map(city =>
    `<option value="${esc(city)}"></option>`
  ).join('');

  const employeeCollapsed = c.employeeName && c.department && c.designation ? 'collapsed' : '';

  const moneyField = (name, label, presets = []) => `
    <div class="field">
      <label>${esc(label)}</label>
      <input type="number" name="${name}" inputmode="decimal" min="0" step="0.01" value="${esc(c[name])}" placeholder="0" />
      ${presets.length ? `<div class="quick-chips" data-target="${name}">
        ${presets.map(v => `<button type="button" class="chip-btn" data-amount="${v}">₹${v}</button>`).join('')}
        <button type="button" class="chip-btn clear" data-amount="0">Clear</button>
      </div>` : ''}
    </div>`;

  return `
  <form id="claimForm" autocomplete="off">

    <section class="section ${employeeCollapsed}">
      <header data-toggle>
        <span>Employee ${c.employeeName ? `· ${esc(c.employeeName)}` : '<span class="section-required-badge">REQUIRED</span>'}</span>
        <span class="caret">▾</span>
      </header>
      <div class="section-body">
        <div class="row2">
          <div class="field"><label>Employee Name *</label><input name="employeeName" value="${esc(c.employeeName)}" placeholder="Your full name" autocomplete="name" required /></div>
          <div class="field"><label>Department</label><input name="department" value="${esc(c.department)}" placeholder="e.g. Service" /></div>
          <div class="field"><label>Designation</label><input name="designation" value="${esc(c.designation)}" placeholder="e.g. Engineer" /></div>
          <div class="field"><label>Authorised By</label><input name="authorisedBy" value="${esc(c.authorisedBy)}" placeholder="Manager name" /></div>
        </div>
      </div>
    </section>

    <section class="section">
      <header data-toggle><span>Visit</span><span class="caret">▾</span></header>
      <div class="section-body">
        <div class="row2">
          <div class="field"><label>Date of Submission</label><input type="date" name="dateOfSubmission" value="${esc(c.dateOfSubmission)}" /></div>
          <div class="field"><label>Date of Visit *</label><input type="date" name="dateOfVisit" value="${esc(c.dateOfVisit)}" required /></div>
        </div>
        <div class="row2">
          <div class="field"><label>Period From</label><input type="date" name="periodFrom" value="${esc(c.periodFrom)}" /></div>
          <div class="field"><label>Period To</label><input type="date" name="periodTo" value="${esc(c.periodTo)}" /></div>
        </div>
        <div class="field">
          <label>State *</label>
          <div class="segmented" id="stateSegmented">${stateSeg}</div>
        </div>
        <div class="field">
          <label>City *</label>
          <input list="cityList" name="placeOfVisit" value="${esc(c.placeOfVisit)}" placeholder="${c.state === 'Other' ? 'Type the city name' : 'Type or pick from ' + esc(c.state)}" required autocomplete="off" />
          <datalist id="cityList">${cityOptions}</datalist>
        </div>
        <div class="field">
          <label>Purpose of Visit</label>
          <textarea name="purpose" rows="2" placeholder="Customer service, delivery, etc.">${esc(c.purpose)}</textarea>
        </div>
        <div class="row2">
          <div class="field"><label>Time In</label><input type="time" name="timeIn" value="${esc(c.timeIn)}" /></div>
          <div class="field"><label>Time Out</label><input type="time" name="timeOut" value="${esc(c.timeOut)}" /></div>
        </div>
      </div>
    </section>

    <section class="section">
      <header data-toggle><span>Travel</span><span class="caret">▾</span></header>
      <div class="section-body">
        <div class="field"><label>Mode of Travel</label>
          <div class="segmented" id="modeSegmented">${seg}</div>
        </div>
        <div class="row2" id="travelInputs">
          <div class="field" data-show-when="twoWheeler">
            <label>Distance (km)</label>
            <input type="number" name="distance" inputmode="decimal" min="0" step="0.1" value="${esc(c.distance)}" placeholder="0" />
          </div>
          <div class="field">
            <label id="rateLabel">Rate (₹/km)</label>
            <input type="number" name="rate" inputmode="decimal" min="0" step="0.01" value="${esc(c.rate)}" placeholder="0" />
            <span class="hint" id="rateHint">Default ${ctx.twoWheelerRate} ₹/km — editable</span>
          </div>
        </div>
      </div>
    </section>

    <section class="section">
      <header data-toggle><span>Meals</span><span class="caret">▾</span></header>
      <div class="section-body">
        <p class="hint" id="mealHint" hidden>Local visit (HQ) — Breakfast / Lunch / Dinner are not claimable. Tea is allowed.</p>
        ${moneyField('tea', 'Tea (₹)', QUICK_AMOUNTS.tea)}
        ${moneyField('breakfast', 'Breakfast (₹)', QUICK_AMOUNTS.breakfast)}
        ${moneyField('lunch', 'Lunch (₹)', QUICK_AMOUNTS.lunch)}
        ${moneyField('dinner', 'Dinner (₹)', QUICK_AMOUNTS.dinner)}
      </div>
    </section>

    <section class="section collapsed">
      <header data-toggle><span>Receipts</span><span class="caret">▾</span></header>
      <div class="section-body">
        <div class="receipts-grid" id="receiptsGrid"></div>
        <label class="add-receipt" id="addReceipt">
          <span style="font-size:24px">📷</span>
          <span>Add Receipt (camera or gallery)</span>
        </label>
      </div>
    </section>

    <section class="section collapsed">
      <header data-toggle><span>Misc Costs (optional)</span><span class="caret">▾</span></header>
      <div class="section-body">
        <div class="row2">
          ${moneyField('partsCost', 'Parts (₹)')}
          ${moneyField('labourCost', 'Labour (₹)')}
          ${moneyField('otherCost', 'Other (₹)')}
        </div>
      </div>
    </section>

    <section class="section collapsed">
      <header data-toggle><span>Order Reference (optional)</span><span class="caret">▾</span></header>
      <div class="section-body">
        <div class="row2">
          <div class="field"><label>BOM No.</label><input name="bomNo" value="${esc(c.bomNo)}" /></div>
          <div class="field"><label>P.O. Number</label><input name="poNumber" value="${esc(c.poNumber)}" /></div>
          <div class="field"><label>Sale Bill No.</label><input name="saleBillNo" value="${esc(c.saleBillNo)}" /></div>
        </div>
        <div class="field">
          <label>Chargeable?</label>
          <div class="segmented" id="chargeableSegmented">
            ${(ctx.chargeable || ['Chargeable', 'Non-Chargeable']).map(v =>
              `<button type="button" data-chargeable="${esc(v)}" class="${c.chargeable === v ? 'active' : ''}">${esc(v)}</button>`
            ).join('')}
          </div>
        </div>
      </div>
    </section>

    <section class="section collapsed">
      <header data-toggle><span>Remarks (optional)</span><span class="caret">▾</span></header>
      <div class="section-body">
        <div class="field"><label>Remarks</label><textarea name="remarks" rows="2" placeholder="Any notes for the approver…">${esc(c.remarks)}</textarea></div>
      </div>
    </section>

  </form>

  <div class="sticky-footer">
    <button type="button" class="btn ghost" id="resetBtn">Clear</button>
    <button type="button" class="btn save-mega" id="saveBtn">
      <span>Save</span>
      <span class="save-amt" id="saveAmt">${inr(totalAmount(c, ctx.hqCity))}</span>
    </button>
  </div>
  `;
}

function attachHandlers(host, claim, ctx) {
  host.querySelectorAll('.section header[data-toggle]').forEach(h => {
    h.addEventListener('click', () => h.parentElement.classList.toggle('collapsed'));
  });

  const modeSeg = host.querySelector('#modeSegmented');
  modeSeg.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-mode]');
    if (!btn) return;
    [...modeSeg.querySelectorAll('button')].forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    claim.mode = btn.dataset.mode;
    syncModeUI(host, claim, ctx);
    recompute(host, claim, ctx);
    saveDraft(claim);
  });

  const stateSeg = host.querySelector('#stateSegmented');
  stateSeg.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-state]');
    if (!btn) return;
    [...stateSeg.querySelectorAll('button')].forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    claim.state = btn.dataset.state;
    claim.punjabHaryana = btn.dataset.state;
    rebuildCityDatalist(host, claim.state);
    syncCityPlaceholder(host, claim.state);
    saveDraft(claim);
  });

  const chargeSeg = host.querySelector('#chargeableSegmented');
  chargeSeg.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-chargeable]');
    if (!btn) return;
    [...chargeSeg.querySelectorAll('button')].forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    claim.chargeable = btn.dataset.chargeable;
    saveDraft(claim);
  });

  host.querySelectorAll('.quick-chips').forEach(group => {
    group.addEventListener('click', (e) => {
      const btn = e.target.closest('.chip-btn');
      if (!btn) return;
      const target = group.dataset.target;
      const amount = btn.dataset.amount;
      const input = host.querySelector(`input[name="${target}"]`);
      if (!input || input.disabled) return;
      input.value = amount === '0' ? '' : amount;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      group.querySelectorAll('.chip-btn').forEach(b => b.classList.remove('active'));
      if (amount !== '0') btn.classList.add('active');
    });
  });

  host.querySelectorAll('#claimForm [name]').forEach(el => {
    const evt = (el.tagName === 'SELECT' || el.type === 'date' || el.type === 'time' || el.tagName === 'TEXTAREA') ? 'change' : 'input';
    el.addEventListener(evt, () => {
      claim[el.name] = el.value;
      if (el.name === 'placeOfVisit') {
        const guessed = inferStateFromCity(el.value);
        if (guessed && guessed !== 'Other' && guessed !== claim.state) {
          claim.state = guessed;
          claim.punjabHaryana = guessed;
          host.querySelectorAll('#stateSegmented button').forEach(b =>
            b.classList.toggle('active', b.dataset.state === guessed));
          rebuildCityDatalist(host, guessed);
          syncCityPlaceholder(host, guessed);
        }
        syncMealsUI(host, claim, ctx);
      }
      recompute(host, claim, ctx);
      saveDraft(claim);
    });
  });

  host.querySelector('#addReceipt').addEventListener('click', async () => {
    let tile = null;
    try {
      const result = await captureAndUpload({
        onProgress: (p) => {
          if (p.stage === 'compressed') {
            tile = createReceiptTile(host, claim, {
              localId: p.localId,
              dataBase64: p.dataBase64
            }, 'uploading');
          } else if (p.stage === 'uploading') {
            if (tile) setTileStatus(tile, 'uploading');
          }
        }
      });
      if (!result) return;

      if (result.fileId) {
        claim.receiptIds.push(result.fileId);
        if (tile) {
          tile.dataset.id = result.fileId;
          setTileStatus(tile, 'done');
          if (result.detectedAmount) addOcrChip(tile, result.detectedAmount);
        }
        if (result.detectedAmount) {
          toast(`OCR detected ₹${result.detectedAmount}. Tap a field to apply.`);
          showOcrChip(host, result.detectedAmount, result.fileId);
        } else {
          toast('Receipt uploaded.');
        }
      } else if (result.queued) {
        claim.receiptLocals.push(result.localId);
        if (tile) setTileStatus(tile, result.error ? 'error' : 'queued');
        if (result.error) {
          toast('Upload failed: ' + result.error + ' (saved locally, retry later)');
        } else {
          toast('Offline — receipt saved locally. Will upload on reconnect.');
        }
      }
      saveDraft(claim);
    } catch (e) {
      if (tile) setTileStatus(tile, 'error');
      toast('Receipt error: ' + e.message);
    }
  });

  host.querySelector('#saveBtn').addEventListener('click', () => submitClaim(host, claim, ctx));
  host.querySelector('#resetBtn').addEventListener('click', async () => {
    if (!confirm('Discard this claim?')) return;
    await clearDraft();
    location.reload();
  });

  syncModeUI(host, claim, ctx);
  syncMealsUI(host, claim, ctx);
}

function syncModeUI(host, claim, ctx) {
  const isTW = claim.mode === 'Two Wheeler';
  const isFW = claim.mode === 'Four Wheeler';
  const usesDistance = isTW || isFW;

  // Show Distance field for both Two Wheeler and Four Wheeler
  host.querySelectorAll('[data-show-when="twoWheeler"]').forEach(el => {
    el.style.display = usesDistance ? '' : 'none';
  });

  const rateLabel = host.querySelector('#rateLabel');
  const rateHint = host.querySelector('#rateHint');

  if (usesDistance) {
    rateLabel.textContent = 'Rate (₹/km)';
    const defaultRate = isFW
      ? (ctx.fourWheelerRate || ctx.twoWheelerRate)
      : ctx.twoWheelerRate;
    rateHint.textContent = `Default ${defaultRate} ₹/km — editable`;

    // When switching to Four Wheeler, seed the rate from fourWheelerRate
    // if the field is still at the two-wheeler default or empty.
    if (isFW && ctx.fourWheelerRate &&
        (!claim.rate || Number(claim.rate) === Number(ctx.twoWheelerRate))) {
      claim.rate = ctx.fourWheelerRate;
      const rateInput = host.querySelector('input[name="rate"]');
      if (rateInput) rateInput.value = ctx.fourWheelerRate;
    }
  } else {
    rateLabel.textContent = `Fare (₹) — ${claim.mode}`;
    rateHint.textContent = 'Flat fare for this mode';
    if (!claim.rate || Number(claim.rate) === Number(ctx.twoWheelerRate)) {
      claim.rate = '';
      const rateInput = host.querySelector('input[name="rate"]');
      if (rateInput) rateInput.value = '';
    }
  }
}

function rebuildCityDatalist(host, state) {
  const list = host.querySelector('#cityList');
  if (!list) return;
  list.innerHTML = cityDatalistFor(state).map(c =>
    `<option value="${esc(c)}"></option>`
  ).join('');
}

function syncCityPlaceholder(host, state) {
  const input = host.querySelector('input[name="placeOfVisit"]');
  if (!input) return;
  input.placeholder = state === 'Other'
    ? 'Type the city name'
    : `Type or pick from ${state}`;
}

function syncMealsUI(host, claim, ctx) {
  const hq = isHQ(claim, ctx.hqCity);
  ['breakfast', 'lunch', 'dinner'].forEach(name => {
    const el = host.querySelector(`input[name="${name}"]`);
    if (!el) return;
    el.disabled = hq;
    if (hq) { el.value = ''; claim[name] = ''; }
    const chips = host.querySelector(`.quick-chips[data-target="${name}"]`);
    if (chips) chips.querySelectorAll('button').forEach(b => { b.disabled = hq; b.style.opacity = hq ? '0.4' : ''; });
  });
  const hint = host.querySelector('#mealHint');
  if (hint) hint.hidden = !hq;
}

function recompute(host, claim, ctx) {
  const total = totalAmount(claim, ctx.hqCity);
  const amt = host.querySelector('#saveAmt');
  if (amt) amt.textContent = inr(total);
}

function createReceiptTile(host, claim, info, initialStatus) {
  const grid = host.querySelector('#receiptsGrid');
  const section = grid.closest('.section');
  if (section) section.classList.remove('collapsed');

  const tile = document.createElement('div');
  tile.className = 'receipt-tile';
  tile.dataset.id = info.fileId || info.localId;
  const src = info.dataBase64
    ? `data:image/jpeg;base64,${info.dataBase64}`
    : (info.thumbnailLink || '');
  tile.innerHTML = `
    ${src ? `<img alt="receipt" src="${src}">` : '<span>Receipt</span>'}
    <button type="button" class="remove" aria-label="Remove">×</button>
    <div class="receipt-overlay" data-state="${initialStatus || 'uploading'}">
      <div class="spinner"></div>
      <div class="overlay-label"></div>
    </div>
  `;
  tile.querySelector('.remove').addEventListener('click', async () => {
    tile.remove();
    claim.receiptIds = claim.receiptIds.filter(x => x !== (info.fileId || tile.dataset.id));
    claim.receiptLocals = claim.receiptLocals.filter(x => x !== info.localId);
    if (info.localId) { try { await deleteReceipt(info.localId); } catch (e) { /* ignore */ } }
  });
  grid.appendChild(tile);

  setTileStatus(tile, initialStatus || 'uploading');
  return tile;
}

function setTileStatus(tile, status) {
  const overlay = tile.querySelector('.receipt-overlay');
  if (!overlay) return;
  overlay.dataset.state = status;
  const label = overlay.querySelector('.overlay-label');
  if (label) {
    label.textContent = ({
      uploading: 'Uploading…',
      done: '',
      queued: 'Queued',
      error: 'Failed'
    })[status] || '';
  }
  tile.classList.toggle('tile-done', status === 'done');
  tile.classList.toggle('tile-error', status === 'error');
  tile.classList.toggle('tile-queued', status === 'queued');
  tile.classList.toggle('tile-uploading', status === 'uploading');
}

function addOcrChip(tile, amount) {
  const existing = tile.querySelector('.ocr-chip');
  if (existing) existing.remove();
  const chip = document.createElement('div');
  chip.className = 'ocr-chip';
  chip.textContent = '₹' + amount;
  tile.appendChild(chip);
}

function showOcrChip(host, amount, fileId) {
  const target = prompt(
    `OCR found ₹${amount}.\n\nWhich field should it go into?\n\n1) Parts\n2) Labour\n3) Other\n4) Breakfast\n5) Tea\n6) Lunch\n7) Dinner\n\nEnter 1-7 (or cancel):`
  );
  const map = { '1': 'partsCost', '2': 'labourCost', '3': 'otherCost', '4': 'breakfast', '5': 'tea', '6': 'lunch', '7': 'dinner' };
  const field = map[String(target || '').trim()];
  if (!field) return;
  const el = host.querySelector(`input[name="${field}"]`);
  if (!el || el.disabled) return;
  el.value = amount;
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

async function submitClaim(host, claim, ctx) {
  if (!claim.employeeName) {
    toast('Employee Name is required.');
    return;
  }
  if (!claim.dateOfVisit || !claim.placeOfVisit) {
    toast('Date of Visit and Place of Visit are required.');
    return;
  }
  const saveBtn = host.querySelector('#saveBtn');
  saveBtn.disabled = true; saveBtn.querySelector('span:first-child').textContent = 'Saving…';

  saveEmployeeIdentity(claim);
  const actor = {
    name: claim.employeeName,
    department: claim.department || '',
    designation: claim.designation || '',
    authorisedBy: claim.authorisedBy || '',
    role: 'employee'
  };
  const payload = {
    claim: serializableClaim(claim),
    receiptIds: claim.receiptIds || [],
    actor: actor
  };

  if (!navigator.onLine) {
    await enqueueOutbox(payload);
    await clearDraft();
    renderSuccess(host, ctx, claim, { queued: true });
    return;
  }

  try {
    const result = await call('createClaim', payload);
    await clearDraft();
    renderSuccess(host, ctx, claim, { ...result, queued: false });
  } catch (e) {
    await enqueueOutbox(payload);
    toast('Save failed (' + e.message + ') — queued for retry.');
    saveBtn.disabled = false;
    saveBtn.querySelector('span:first-child').textContent = 'Save';
  }
}

function renderSuccess(host, ctx, claim, result) {
  const isQueued = !!result.queued;
  const total = result.totalAmount != null ? result.totalAmount : totalAmount(claim, ctx.hqCity);
  const sNo = result.sNo;
  const rowNumber = result.rowNumber;
  const receiptCount = (claim.receiptIds || []).length + (claim.receiptLocals || []).length;

  const row = (label, value) => value === '' || value === null || value === undefined
    ? ''
    : `<div class="review-row"><span class="review-label">${esc(label)}</span><span class="review-value">${esc(String(value))}</span></div>`;

  const moneyRow = (label, v) => {
    if (v === '' || v === null || v === undefined || Number(v) === 0) return '';
    return row(label, inr(v));
  };

  // FIX: Four Wheeler also shows distance × rate in the review card
  const usesDistance = claim.mode === 'Two Wheeler' || claim.mode === 'Four Wheeler';
  const travelLine = usesDistance
    ? `${claim.mode} · ${claim.distance || 0} km × ${inr(claim.rate)}`
    : `${claim.mode} · ${inr(claim.rate)}`;

  const html = `
  <div class="success-wrap">
    <div class="success-hero ${isQueued ? 'queued' : ''}">
      <div class="success-icon">${isQueued ? '⏳' : '✓'}</div>
      <h2>${isQueued ? 'Saved offline' : 'Claim saved'}</h2>
      <p class="success-sub">${isQueued
        ? 'No internet right now — your claim will sync automatically when you\'re back online.'
        : `S.No. ${esc(sNo)} · ${inr(total)}${rowNumber ? ' · row ' + rowNumber : ''}`}</p>
    </div>

    <div class="review-card">
      <div class="review-section">
        <h3>Employee</h3>
        ${row('Name', claim.employeeName)}
        ${row('Department', claim.department)}
        ${row('Designation', claim.designation)}
        ${row('Authorised By', claim.authorisedBy)}
      </div>

      <div class="review-section">
        <h3>Visit</h3>
        ${row('Date of Visit', claim.dateOfVisit)}
        ${row('Date of Submission', claim.dateOfSubmission)}
        ${row('Period', [claim.periodFrom, claim.periodTo].filter(Boolean).join(' → '))}
        ${row('State', claim.state)}
        ${row('City', claim.placeOfVisit)}
        ${row('Purpose', claim.purpose)}
        ${row('Time', [claim.timeIn, claim.timeOut].filter(Boolean).join(' → '))}
      </div>

      <div class="review-section">
        <h3>Travel</h3>
        ${row('Mode', travelLine)}
      </div>

      ${(claim.partsCost || claim.labourCost || claim.otherCost) ? `
      <div class="review-section">
        <h3>Misc costs</h3>
        ${moneyRow('Parts', claim.partsCost)}
        ${moneyRow('Labour', claim.labourCost)}
        ${moneyRow('Other', claim.otherCost)}
      </div>` : ''}

      ${(claim.tea || claim.breakfast || claim.lunch || claim.dinner) ? `
      <div class="review-section">
        <h3>Meals</h3>
        ${moneyRow('Tea', claim.tea)}
        ${moneyRow('Breakfast', claim.breakfast)}
        ${moneyRow('Lunch', claim.lunch)}
        ${moneyRow('Dinner', claim.dinner)}
      </div>` : ''}

      ${(claim.bomNo || claim.poNumber || claim.saleBillNo || claim.chargeable !== 'Non-Chargeable') ? `
      <div class="review-section">
        <h3>Order reference</h3>
        ${row('BOM', claim.bomNo)}
        ${row('PO', claim.poNumber)}
        ${row('Sale Bill', claim.saleBillNo)}
        ${row('Chargeable', claim.chargeable)}
      </div>` : ''}

      ${receiptCount ? `
      <div class="review-section">
        <h3>Receipts</h3>
        <div class="review-row"><span class="review-label">Attached</span><span class="review-value">${receiptCount} file${receiptCount === 1 ? '' : 's'}</span></div>
        ${(claim.receiptIds || []).map(id =>
          `<div class="review-row"><span class="review-label">Open</span><span class="review-value"><a href="https://drive.google.com/file/d/${esc(id)}/view" target="_blank" rel="noreferrer noopener">📎 view</a></span></div>`
        ).join('')}
      </div>` : ''}

      ${claim.remarks ? `
      <div class="review-section">
        <h3>Remarks</h3>
        <p class="review-remark">${esc(claim.remarks)}</p>
      </div>` : ''}

      <div class="review-total">
        <span>Total amount</span>
        <strong>${inr(total)}</strong>
      </div>
    </div>

    <div class="success-actions">
      <button type="button" class="btn full" id="newClaimBtn">File another claim</button>
    </div>
  </div>
  `;
  host.innerHTML = html;

  host.querySelector('#newClaimBtn').addEventListener('click', () => {
    location.reload();
  });
}

function serializableClaim(c) {
  const out = {};
  for (const k of Object.keys(c)) {
    if (k === 'receiptLocals' || k === 'receiptIds') continue;
    out[k] = c[k];
  }
  return out;
}

function isoDate(d) { return d.toISOString().slice(0, 10); }
function esc(s) {
  if (s === null || s === undefined) return '';
  return String(s).replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}
