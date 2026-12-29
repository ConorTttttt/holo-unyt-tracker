const $ = id => document.getElementById(id);
const DAY = 24 * 60 * 60 * 1000;
const STALE_AFTER = 90 * 60 * 1000;
const formatHOT = v => v == null ? '—' : Number(v).toLocaleString('en-GB', {maximumFractionDigits: 2});
const intFmt = v => v == null ? '—' : Number(v).toLocaleString('en-GB');
const plural = (n, word) => intFmt(n) + ' ' + word + (n === 1 ? '' : 's');
const escapeText = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

function compact(v, digits = 2) {
  if (v == null || !Number.isFinite(Number(v))) return '—';
  const n = Number(v);
  // Thresholds sit just below each unit so rounding never shows "1,000K".
  for (const [size, unit] of [[1e9, 'B'], [1e6, 'M'], [1e3, 'K']]) {
    if (Math.abs(n) >= size * 0.9995) return (n / size).toLocaleString('en-GB', {maximumFractionDigits: digits}) + unit;
  }
  return n.toLocaleString('en-GB', {maximumFractionDigits: digits});
}

function formatPercent(v) {
  if (v == null || !Number.isFinite(Number(v))) return '—';
  const n = Number(v);
  if (n > 0 && n < 0.000001) return '<0.000001%';
  const digits = n >= 1 || n === 0 ? 2 : n >= 0.01 ? 4 : 6;
  return n.toLocaleString('en-GB', {minimumFractionDigits: 2, maximumFractionDigits: digits}) + '%';
}

function timeAgo(date) {
  const minutes = Math.max(0, Math.floor((Date.now() - date.getTime()) / 60000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return plural(minutes, 'minute') + ' ago';
  if (minutes < 48 * 60) return plural(Math.floor(minutes / 60), 'hour') + ' ago';
  return plural(Math.floor(minutes / 1440), 'day') + ' ago';
}

const dayStart = t => Math.floor(t / DAY) * DAY;
const dayLabel = (t, year) => new Date(t).toLocaleDateString('en-GB', {day: 'numeric', month: 'short', year: year ? 'numeric' : undefined, timeZone: 'UTC'});
const icon = name => `<svg class="icon" aria-hidden="true"><use href="#i-${name}"/></svg>`;
const shortHex = s => s.slice(0, 6) + '…' + s.slice(-4);

// Sum a daily series over `days` UTC calendar days, ending `skip` days before
// the day of the last sync.
function sumDays(points, key, syncTime, days, skip = 0) {
  const end = dayStart(syncTime) - skip * DAY;
  return (points || []).reduce((sum, p) => {
    const t = Date.parse(p.date);
    return t <= end && t > end - days * DAY ? sum + Number(p[key]) : sum;
  }, 0);
}

// Round axis steps (1, 2, 2.5 or 5 × a power of ten) that cover the maximum.
function axisStep(max) {
  const rough = Math.max(max, 1) / 4, power = 10 ** Math.floor(Math.log10(rough));
  return Math.max(1, [1, 2, 2.5, 5, 10].find(m => m * power >= rough) * power);
}

const CHARTS = [
  {id: 'chart', series: 'timeline', total: 'cumulativeDeposited', added: 'deposited', color: '--series-1', unit: () => 'HOT', none: 'No deposits',
    title: {total: 'HOT bridged in over time', daily: 'HOT bridged in per day'},
    sub: {total: 'Running total of deposits. Releases are not subtracted.', daily: 'Deposits on each UTC day.'}},
  {id: 'wallet-chart', series: 'walletTimeline', total: 'uniqueWallets', added: 'newWallets', color: '--series-2', unit: n => n === 1 ? 'wallet' : 'wallets', none: 'No new wallets',
    title: {total: 'Unique locking wallets over time', daily: 'New unique locking wallets per day'},
    sub: {total: 'Running total. Each wallet is counted once.', daily: 'Wallets making their first ever deposit on each UTC day.'}}
];
const chartState = {range: 'all', view: 'total'};

// One entry per UTC day up to the last sync, so quiet days take up space too.
function dailySeries(data, chart) {
  const byDay = new Map((data[chart.series] || []).map(p => [Date.parse(p.date), p]));
  const days = [...byDay.keys()].filter(Number.isFinite);
  if (!days.length) return [];
  const end = Math.max(dayStart(Date.parse(data.updatedAt)), ...days), series = [];
  let total = 0;
  for (let t = Math.min(...days); t <= end; t += DAY) {
    const p = byDay.get(t);
    if (p) total = Number(p[chart.total]);
    series.push({t, total, added: p ? Number(p[chart.added]) : 0});
  }
  return chartState.range === 'all' ? series : series.slice(-Number(chartState.range));
}

function plotChart(chart) {
  const canvas = $(chart.id), parent = canvas.parentElement, daily = chartState.view === 'daily';
  const data = current ? dailySeries(current, chart) : [];
  $(chart.id + '-title').textContent = chart.title[chartState.view];
  $(chart.id + '-sub').textContent = chart.sub[chartState.view];
  const quiet = daily && data.length > 0 && data.every(p => !p.added), empty = $(chart.id + '-empty');
  empty.style.display = data.length && !quiet ? 'none' : 'flex';
  const w = parent.clientWidth, h = parent.clientHeight, dpr = window.devicePixelRatio || 1;
  if (!data.length || w <= 0 || h <= 0) return;
  canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
  if (quiet) {
    // Resizing the canvas above also cleared it.
    chart.geometry = null;
    empty.textContent = `${chart.none} in these ${data.length} days`;
    canvas.setAttribute('aria-label', empty.textContent);
    return;
  }
  const c = canvas.getContext('2d'); c.scale(dpr, dpr);

  const value = p => daily ? p.added : p.total;
  const max = Math.max(...data.map(value)), step = axisStep(max), top = Math.max(step, Math.ceil(max / step) * step);
  const pad = {l: 48, r: 14, t: 12, b: 30}, W = w - pad.l - pad.r, H = h - pad.t - pad.b, slot = W / data.length;
  const x = i => pad.l + i * slot;
  const y = v => pad.t + H - v / top * H;
  chart.geometry = {data, left: pad.l, slot, width: w, top: y, value};

  const css = getComputedStyle(canvas), token = name => css.getPropertyValue(name).trim();
  const color = token(chart.color), ink = token('--muted'), grid = token('--grid');
  c.font = '12px ' + css.fontFamily; c.textAlign = 'right'; c.textBaseline = 'middle'; c.lineWidth = 1;
  for (let v = 0; v <= top + step / 2; v += step) {
    c.strokeStyle = grid; c.beginPath(); c.moveTo(pad.l, y(v)); c.lineTo(w - pad.r, y(v)); c.stroke();
    c.fillStyle = ink; c.fillText(compact(v), pad.l - 9, y(v));
  }
  const active = chart.active;
  if (active != null) { c.fillStyle = grid; c.fillRect(x(active), pad.t, slot, H); }

  if (daily) {
    const gap = slot > 6 ? 2 : slot > 3 ? 1 : 0, barWidth = Math.min(slot - gap, 24);
    data.forEach((p, i) => {
      if (!p.added) return;
      // Keep small days visible next to very large ones.
      const height = Math.max(2, y(0) - y(p.added)), radius = Math.min(4, barWidth / 2, height);
      c.fillStyle = active == null || active === i ? color : color + '80';
      c.beginPath(); c.roundRect(x(i) + (slot - barWidth) / 2, y(0) - height, barWidth, height, [radius, radius, 0, 0]); c.fill();
    });
  } else {
    // Totals only change on days with deposits, so step between them.
    const line = () => {
      c.beginPath(); c.moveTo(x(0), y(data[0].total - data[0].added));
      data.forEach((p, i) => { c.lineTo(x(i), y(p.total)); c.lineTo(x(i + 1), y(p.total)); });
    };
    const gradient = c.createLinearGradient(0, pad.t, 0, h - pad.b);
    gradient.addColorStop(0, color + token('--area-top')); gradient.addColorStop(1, color + token('--area-end'));
    line(); c.lineTo(x(data.length), y(0)); c.lineTo(x(0), y(0)); c.closePath(); c.fillStyle = gradient; c.fill();
    line(); c.strokeStyle = color; c.lineWidth = 2; c.lineJoin = 'round'; c.stroke();
    if (active != null) {
      c.beginPath(); c.arc(x(active + .5), y(data[active].total), 5, 0, Math.PI * 2);
      c.fillStyle = color; c.fill(); c.strokeStyle = token('--panel'); c.lineWidth = 2; c.stroke();
    }
  }

  // Evenly spaced whole days, counted back so the latest day is always labelled.
  const labelStep = Math.max(1, Math.ceil((data.length - 1) / (W > 380 ? 4 : 3)));
  c.fillStyle = ink; c.textBaseline = 'bottom';
  for (let i = data.length - 1; i >= 0; i -= labelStep) {
    const atEnd = i === data.length - 1;
    c.textAlign = atEnd ? 'right' : 'center';
    c.fillText(dayLabel(data[i].t), atEnd ? w - pad.r : x(i + .5), h - 4);
  }
  const last = data[data.length - 1], added = data.reduce((sum, p) => sum + p.added, 0), summary = daily ? added : last.total;
  canvas.setAttribute('aria-label', `${chart.title[chartState.view]}, ${dayLabel(data[0].t)} to ${dayLabel(last.t)}. ` +
    `${daily ? 'Total for the period' : 'Latest total'}: ${formatHOT(summary)} ${chart.unit(summary)}. Use the left and right arrow keys to read each day.`);
}

function selectDay(chart, index) {
  const tip = $(chart.id + '-tip'), g = chart.geometry;
  chart.active = g && index != null ? Math.min(g.data.length - 1, Math.max(0, index)) : null;
  plotChart(chart);
  chart.activeDay = chart.active == null ? null : g.data[chart.active].t;
  tip.hidden = chart.active == null;
  if (tip.hidden) return;
  const p = g.data[chart.active], line = (value, label) => {
    const row = document.createElement('span'), strong = document.createElement('b');
    strong.textContent = value; row.append(strong, ' ' + label); return row;
  };
  const date = document.createElement('span');
  date.textContent = dayLabel(p.t, true);
  tip.replaceChildren(date, line(formatHOT(p.total), chart.unit(p.total) + ' in total'), line('+' + formatHOT(p.added), 'that day'));
  const middle = g.left + (chart.active + .5) * g.slot, width = tip.offsetWidth;
  // Sit beside the selected day, on whichever side has room.
  const right = middle + 14 + width <= g.width;
  tip.style.left = Math.max(0, right ? middle + 14 : middle - 14 - width) + 'px';
}

function setUpCharts() {
  for (const chart of CHARTS) {
    const canvas = $(chart.id);
    const pick = event => {
      if (!chart.geometry) return;
      const index = Math.floor((event.clientX - canvas.getBoundingClientRect().left - chart.geometry.left) / chart.geometry.slot);
      if (index !== chart.active) selectDay(chart, index);
    };
    canvas.addEventListener('pointerdown', pick);
    canvas.addEventListener('pointermove', pick);
    // On touch the value stays up after the finger lifts, until a tap elsewhere.
    canvas.addEventListener('pointerleave', event => { if (event.pointerType === 'mouse') selectDay(chart, null); });
    canvas.addEventListener('blur', () => selectDay(chart, null));
    canvas.addEventListener('keydown', event => {
      if (!chart.geometry) return;
      const last = chart.geometry.data.length - 1, at = chart.active;
      const next = {ArrowLeft: at == null ? last : at - 1, ArrowRight: at == null ? 0 : at + 1, Home: 0, End: last}[event.key];
      if (event.key === 'Escape') selectDay(chart, null);
      else if (next != null) { event.preventDefault(); selectDay(chart, next); }
    });
    document.addEventListener('pointerdown', event => { if (event.target !== canvas && chart.active != null) selectDay(chart, null); });
  }
}

function setUpChoice(id, onChange) {
  $(id).addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    for (const b of $(id).children) b.setAttribute('aria-pressed', String(b === button));
    onChange(button.dataset.value);
  });
}

function showChartData(data) {
  const wallets = new Map((data.walletTimeline || []).map(p => [p.date, p]));
  $('chart-data').innerHTML = (data.timeline || []).map(p => {
    const wallet = wallets.get(p.date) || {};
    return `<tr><th scope="row">${escapeText(dayLabel(Date.parse(p.date), true))}</th><td>${formatHOT(p.deposited)}</td><td>${formatHOT(p.cumulativeDeposited)}</td><td>${intFmt(wallet.newWallets)}</td><td>${intFmt(wallet.uniqueWallets)}</td></tr>`;
  }).reverse().join('');
}

// Read the public repository directly: GITHUB_TOKEN data commits do not
// trigger GitHub Pages branch builds, so the published site's local JSON
// can remain older than the data stored on the main branch.
const DATA_URLS = ['https://raw.githubusercontent.com/ConorTttttt/holo-unyt-tracker/main/data/', 'data/'];
async function fetchData(file, isValid) {
  let lastError;
  for (const base of DATA_URLS) {
    try {
      const res = await fetch(base + file + '?t=' + Date.now(), {cache: 'no-store', signal: AbortSignal.timeout?.(8000)});
      if (!res.ok) throw new Error('Data request failed: ' + res.status);
      const data = await res.json();
      if (!isValid(data)) throw new Error('Unexpected data format');
      return data;
    } catch (error) { lastError = error; }
  }
  throw lastError;
}

let current = null, refreshFailed = false;

function showStatus() {
  let state, text;
  if (!current) {
    state = refreshFailed ? 'error' : 'waiting';
    text = refreshFailed ? "Can't load data right now. Trying again every 5 minutes." : 'Waiting for the first data update';
  } else {
    const updated = new Date(current.updatedAt), age = Date.now() - updated.getTime();
    state = age > DAY ? 'error' : refreshFailed || age > STALE_AFTER ? 'stale' : 'fresh';
    text = refreshFailed ? "Can't refresh. Showing data from " + timeAgo(updated)
      : state === 'fresh' ? 'Updated ' + timeAgo(updated)
      : 'Updates are delayed. Showing data from ' + timeAgo(updated);
    $('status').title = updated.toLocaleString('en-GB', {dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC'}) + ' UTC';
  }
  $('status').dataset.state = state;
  $('retry').hidden = !refreshFailed;
  $('retry').disabled = loading;
  $('retry').textContent = loading ? 'Trying…' : 'Try again';
  if (!current) for (const el of document.querySelectorAll('[data-wait]')) el.textContent = refreshFailed ? 'Data unavailable' : 'Waiting for data';
  // Avoid repeat screen-reader announcements when nothing changed.
  if ($('status-text').textContent !== text) $('status-text').textContent = text;
}

function showActivity(data, syncTime) {
  const deposit = (data.recentTransactions || []).find(tx => tx.direction === 'in');
  const newWallets = sumDays(data.walletTimeline, 'newWallets', syncTime, 7);
  $('activity').hidden = !deposit;
  if (!deposit) return;
  $('activity-last').textContent = `Last deposit: ${intFmt(Math.round(Number(deposit.amount)))} HOT, ${timeAgo(new Date(deposit.date))}. ` +
    (newWallets ? plural(newWallets, 'new wallet') : 'No new wallets') + ' in the last 7 days.';

  const recent = sumDays(data.timeline, 'deposited', syncTime, 30);
  const before = sumDays(data.timeline, 'deposited', syncTime, 30, 30);
  // Only compare once the bridge has existed for both full periods.
  const comparable = Date.parse(data.timeline?.[0]?.date) <= dayStart(syncTime) - 59 * DAY;
  $('activity-trend').textContent = `${compact(recent)} HOT bridged in over the last 30 days` +
    (comparable ? `, compared with ${compact(before)} in the 30 days before.` : '.');

  // Once the bridge is over 30 days old, show how much arrived at the start.
  const first = Date.parse(data.timeline?.[0]?.date), cutoff = first + 10 * DAY, total = Number(data.totalDeposited);
  const early = (data.timeline || []).filter(p => Date.parse(p.date) <= cutoff).pop();
  $('activity-early').textContent = early && total > 0 && syncTime - first > 30 * DAY
    ? `${Math.round(Number(early.cumulativeDeposited) / total * 100)}% of all HOT bridged in so far had arrived by ${dayLabel(cutoff)}.` : '';
}

const FIRST_ROWS = 8, MORE_ROWS = 20;
const eventsState = {sort: 'newest', shown: FIRST_ROWS, all: null, loadedFor: null};

// The full history lives in its own file; bridge.json only has the latest 20.
async function loadAllEvents() {
  if (!current || eventsState.loadedFor === current.updatedAt) return;
  const version = current.updatedAt;
  try {
    const file = await fetchData('events.json', d => Array.isArray(d.events));
    eventsState.all = file.events.map(e => ({
      hash: e.hash, direction: e.type === 'lock' ? 'in' : 'admin', amount: Number(e.amountRaw) / 1e18,
      date: Number(e.timestamp) * 1000, counterparty: e.sender || e.recipient, order: [e.blockNumber, e.logIndex]
    })).sort((a, b) => b.order[0] - a.order[0] || b.order[1] - a.order[1]);
    eventsState.loadedFor = version;
    showEvents();
  } catch (error) { console.error(error); }
}

function showEvents() {
  if (!current) return;
  const latest = current.recentTransactions || [];
  // Fall back to the latest 20 if the full history is missing or behind.
  const complete = eventsState.all && eventsState.all.length >= (current.trackedEvents || 0);
  const events = (complete ? eventsState.all : latest).filter(tx =>
    (tx.direction === 'in' || tx.direction === 'admin') && /^0x[a-fA-F0-9]{64}$/.test(tx.hash));
  const sorted = eventsState.sort === 'largest' ? [...events].sort((a, b) => Number(b.amount) - Number(a.amount)) : events;
  const partial = !complete && (current.trackedEvents || 0) > events.length;
  $('events-sub').textContent = (partial ? `Showing the latest ${events.length} only. ` : '') + "Claims aren't listed because they can only be estimated. Times are in UTC.";
  const link = (kind, hex) => `<a class="hash" target="_blank" rel="noopener" href="https://etherscan.io/${kind}/${hex}">${shortHex(hex)}${icon('out')}</a>`;
  const focused = $('transactions').contains(document.activeElement) ? document.activeElement.href : null;
  $('transactions').innerHTML = sorted.slice(0, eventsState.shown).map(tx => {
    const incoming = tx.direction === 'in', date = new Date(tx.date), wallet = String(tx.counterparty || '');
    const exact = date.toLocaleString('en-GB', {timeZone: 'UTC', dateStyle: 'medium', timeStyle: 'short'});
    return `<tr role="row"><td role="cell" class="${incoming ? 'incoming' : 'outgoing'}">${incoming ? icon('down') + ' Deposit' : icon('up') + ' Admin release'}</td><td role="cell"><b>${formatHOT(tx.amount)}</b></td><td role="cell">${escapeText(timeAgo(date))} <small>${escapeText(exact)}</small></td><td role="cell"><span class="tag">${incoming ? 'From' : 'To'} </span>${/^0x[a-fA-F0-9]{40}$/.test(wallet) ? link('address', wallet) : '—'}</td><td role="cell"><span class="tag">Tx </span>${link('tx', tx.hash)}</td></tr>`;
  }).join('') || '<tr role="row"><td role="cell" colspan="5" class="emptycell">No deposits or admin releases yet.</td></tr>';
  if (focused) [...$('transactions').querySelectorAll('a')].find(a => a.href === focused)?.focus({preventScroll: true});
  const left = sorted.length - eventsState.shown;
  $('more').hidden = left <= 0;
  $('more').textContent = `Show ${Math.min(left, MORE_ROWS)} more (${left} left)`;
}

function setUpPlaces() {
  const list = $('places');
  // Move by as many whole cards as fit on screen, and wrap round at either end.
  const move = direction => {
    const [first, second] = list.children, width = second.offsetLeft - first.offsetLeft;
    const end = list.scrollWidth - list.clientWidth, atEdge = direction > 0 ? list.scrollLeft >= end - 5 : list.scrollLeft <= 5;
    if (atEdge) list.scrollTo({left: direction > 0 ? 0 : end});
    else list.scrollBy({left: direction * Math.max(1, Math.floor((list.clientWidth + 12) / width)) * width});
  };
  $('spend-prev').addEventListener('click', () => move(-1));
  $('spend-next').addEventListener('click', () => move(1));
}

function setUpCopy() {
  for (const button of document.querySelectorAll('[data-copy]')) button.addEventListener('click', async () => {
    let message = 'Copied';
    try { await navigator.clipboard.writeText(button.dataset.copy); } catch { message = "Can't copy"; }
    button.textContent = message;
    $('copy-status').textContent = message === 'Copied' ? 'Address copied' : "Can't copy. Select the address instead.";
    setTimeout(() => { button.textContent = 'Copy'; $('copy-status').textContent = ''; }, 2000);
  });
}

function render() {
  if (!current) return;
  const data = current, syncTime = Date.parse(data.updatedAt);
  const locked = Number(data.currentLocked), supply = Number(data.totalSupply);
  const hasShare = data.currentLocked != null && data.totalSupply != null && supply > 0 && locked >= 0;

  $('locked').textContent = compact(data.currentLocked);
  $('locked-exact').textContent = formatHOT(data.currentLocked) + ' HOT';
  $('bridged-percent').textContent = formatPercent(hasShare ? locked / supply * 100 : null);
  $('supply-ratio').textContent = !hasShare ? 'Supply data unavailable' : locked > 0 ? `About 1 in every ${intFmt(Number((supply / locked).toPrecision(2)))} HOT` : 'None locked';
  $('supply-total').textContent = hasShare ? formatHOT(supply) : '—';
  $('unique-wallets').textContent = intFmt(data.uniqueDepositingWallets);
  $('lock-count').textContent = intFmt(data.depositTransfers);

  const newWallets = sumDays(data.walletTimeline, 'newWallets', syncTime, 7);
  $('week-hot').textContent = compact(sumDays(data.timeline, 'deposited', syncTime, 7));
  $('week-wallets').textContent = newWallets ? plural(newWallets, 'new wallet') : 'No new wallets';

  $('flow-in').textContent = formatHOT(data.totalDeposited);
  $('flow-out').textContent = formatHOT(data.totalWithdrawn);
  $('flow-locked').textContent = formatHOT(data.currentLocked);
  $('estimated-claimed').textContent = formatHOT(data.estimatedClaimed);
  $('admin-withdrawn').textContent = formatHOT(data.adminWithdrawn);

  showActivity(data, syncTime);
  showEvents();
  showChartData(data);
  drawCharts(true);
}

function drawCharts(keepDay = false) {
  for (const chart of CHARTS) {
    const day = keepDay === true ? chart.activeDay : null;
    selectDay(chart, null);
    const index = day == null || !chart.geometry ? -1 : chart.geometry.data.findIndex(p => p.t === day);
    if (index >= 0) selectDay(chart, index);
  }
}

let loading = false;
async function load() {
  if (loading) return;
  loading = true;
  showStatus();
  try {
    const data = await fetchData('bridge.json', d => d.schemaVersion === 2);
    // The bundled fallback file can be older than what is already on screen.
    const older = current && !(Date.parse(data.updatedAt) >= Date.parse(current.updatedAt));
    refreshFailed = Boolean(older);
    if (data.updatedAt && !older) {
      // Leave the page alone when nothing changed, so readers keep their place.
      const changed = data.updatedAt !== current?.updatedAt;
      current = data;
      if (changed) render();
      loadAllEvents();
    }
  } catch (error) {
    refreshFailed = true;
    console.error(error);
  }
  loading = false;
  showStatus();
}

setUpCharts();
setUpPlaces();
setUpCopy();
setUpChoice('range', value => { chartState.range = value; drawCharts(); });
setUpChoice('view', value => { chartState.view = value; drawCharts(); });
setUpChoice('sort', value => { eventsState.sort = value; eventsState.shown = FIRST_ROWS; showEvents(); });
$('more').addEventListener('click', () => {
  const firstNew = eventsState.shown;
  eventsState.shown += MORE_ROWS;
  showEvents();
  // Keep keyboard focus in place once the button disappears.
  if ($('more').hidden) $('transactions').rows[firstNew]?.querySelector('a')?.focus({preventScroll: true});
});
load();
// Fonts can arrive after the first drawing.
document.fonts?.ready.then(() => drawCharts(true));
// The charts read their colours from the page, so redraw them when the device switches between light and dark.
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => drawCharts(true));
// Phones fire resize when the address bar hides; only a new width matters.
let lastWidth = window.innerWidth;
window.addEventListener('resize', () => {
  if (window.innerWidth === lastWidth) return;
  lastWidth = window.innerWidth;
  drawCharts(true);
});
$('retry').addEventListener('click', load);
// Keep an open dashboard fresh even when GitHub Pages is not rebuilt.
setInterval(load, 5 * 60 * 1000);
setInterval(showStatus, 60 * 1000);
