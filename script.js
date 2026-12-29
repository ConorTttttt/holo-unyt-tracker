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

// Sum a daily series over `days` UTC calendar days, ending `skip` days before
// the day of the last sync.
function sumDays(points, key, syncTime, days, skip = 0) {
  const end = Math.floor(syncTime / DAY) * DAY - skip * DAY;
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

function plotChart(canvasId, emptyId, points, key, color, endTime) {
  const canvas = $(canvasId), empty = $(emptyId), parent = canvas.parentElement;
  const data = (points || []).map(p => ({t: Date.parse(p.date), v: Number(p[key])}))
    .filter(p => Number.isFinite(p.t) && Number.isFinite(p.v));
  empty.style.display = data.length ? 'none' : 'flex';
  const w = parent.clientWidth, h = parent.clientHeight, dpr = window.devicePixelRatio || 1;
  if (!data.length || w <= 0 || h <= 0) return;
  canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
  const c = canvas.getContext('2d'); c.scale(dpr, dpr);

  const last = data[data.length - 1], start = data[0].t;
  const end = Math.max(endTime, last.t, start + DAY);
  const step = axisStep(last.v), top = Math.max(step, Math.ceil(last.v / step) * step);
  const pad = {l: 48, r: 14, t: 12, b: 30}, W = w - pad.l - pad.r, H = h - pad.t - pad.b;
  // Horizontal position is real elapsed time, so quiet spells look quiet.
  const x = t => pad.l + (t - start) / (end - start) * W;
  const y = v => pad.t + H - v / top * H;

  c.font = '12px system-ui'; c.textAlign = 'right'; c.textBaseline = 'middle'; c.lineWidth = 1;
  for (let v = 0; v <= top + step / 2; v += step) {
    c.strokeStyle = '#ffffff14'; c.beginPath(); c.moveTo(pad.l, y(v)); c.lineTo(w - pad.r, y(v)); c.stroke();
    c.fillStyle = '#a3b3cc'; c.fillText(compact(v), pad.l - 9, y(v));
  }

  // Totals only change on days with deposits, so step between them.
  const line = () => {
    c.beginPath(); c.moveTo(x(start), y(0));
    let previous = 0;
    for (const p of data) { c.lineTo(x(p.t), y(previous)); c.lineTo(x(p.t), y(p.v)); previous = p.v; }
    c.lineTo(x(end), y(previous));
  };
  const gradient = c.createLinearGradient(0, pad.t, 0, h - pad.b);
  gradient.addColorStop(0, color + '44'); gradient.addColorStop(1, color + '00');
  line(); c.lineTo(x(end), y(0)); c.closePath(); c.fillStyle = gradient; c.fill();
  line(); c.strokeStyle = color; c.lineWidth = 2.5; c.lineJoin = 'round'; c.stroke();

  const dayLabel = t => new Date(t).toLocaleDateString('en-GB', {day: 'numeric', month: 'short', timeZone: 'UTC'});
  const spanDays = Math.floor(end / DAY) - Math.floor(start / DAY);
  const ticks = Math.min(spanDays, W > 380 ? 4 : 3);
  c.fillStyle = '#a3b3cc'; c.textBaseline = 'bottom';
  for (let i = 0; i <= ticks; i++) {
    const t = i === ticks ? end : start + Math.round(spanDays * i / ticks) * DAY;
    c.textAlign = i === 0 ? 'left' : i === ticks ? 'right' : 'center';
    c.fillText(dayLabel(t), x(t), h - 4);
  }
  canvas.setAttribute('aria-label', `${canvas.closest('section').querySelector('h2').textContent}: ${formatHOT(last.v)} as of ${dayLabel(end)}, starting ${dayLabel(start)}`);
}

// Read the public repository directly: GITHUB_TOKEN data commits do not
// trigger GitHub Pages branch builds, so the published site's local JSON
// can remain older than the data stored on the main branch.
const PUBLIC_DATA_URL = 'https://raw.githubusercontent.com/ConorTttttt/holo-unyt-tracker/main/data/bridge.json';
async function fetchLatestBridgeData(){
  const urls = [PUBLIC_DATA_URL, 'data/bridge.json'];
  let lastError;
  for(const url of urls){
    try {
      const res = await fetch(url + '?t=' + Date.now(), {cache: 'no-store'});
      if(!res.ok) throw new Error('Data request failed: ' + res.status);
      const data = await res.json();
      if(data.schemaVersion !== 2) throw new Error('Unexpected data format');
      return data;
    } catch(error) { lastError = error; }
  }
  throw lastError || new Error('Could not load bridge data');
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
  const comparable = Date.parse(data.timeline?.[0]?.date) <= Math.floor(syncTime / DAY) * DAY - 59 * DAY;
  $('activity-trend').textContent = `${compact(recent)} HOT bridged in over the last 30 days` +
    (comparable ? `, compared with ${compact(before)} in the 30 days before.` : '.');
}

function showEvents(data) {
  const rows = (data.recentTransactions || []).map(tx => {
    const incoming = tx.direction === 'in', hash = String(tx.hash || '');
    if (!incoming && tx.direction !== 'admin') return '';
    if (!/^0x[a-fA-F0-9]{64}$/.test(hash)) return '';
    const date = new Date(tx.date).toLocaleString('en-GB', {timeZone: 'UTC', dateStyle: 'medium', timeStyle: 'short'});
    return `<tr role="row"><td role="cell" class="${incoming ? 'incoming' : 'outgoing'}">${incoming ? '↓ Deposit' : '↑ Admin release'}</td><td role="cell"><b>${formatHOT(tx.amount)}</b></td><td role="cell">${escapeText(date)}</td><td role="cell"><a class="hash" target="_blank" rel="noopener" href="https://etherscan.io/tx/${hash}">${hash.slice(0, 8)}…${hash.slice(-4)} ↗</a></td></tr>`;
  }).join('');
  $('transactions').innerHTML = rows || '<tr role="row"><td role="cell" colspan="4" class="emptycell">No deposits or admin releases yet.</td></tr>';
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
  showEvents(data);
  drawCharts();
}

function drawCharts() {
  if (!current) return;
  const syncTime = Date.parse(current.updatedAt);
  plotChart('chart', 'emptychart', current.timeline, 'cumulativeDeposited', '#5ce1c0', syncTime);
  plotChart('wallet-chart', 'empty-wallet-chart', current.walletTimeline, 'uniqueWallets', '#84b6ff', syncTime);
}

async function load() {
  try {
    const data = await fetchLatestBridgeData();
    // The bundled fallback file can be older than what is already on screen.
    const older = current && !(Date.parse(data.updatedAt) >= Date.parse(current.updatedAt));
    refreshFailed = Boolean(older);
    if (data.updatedAt && !older) { current = data; render(); }
  } catch (error) {
    refreshFailed = true;
    console.error(error);
  }
  showStatus();
}

load();
window.addEventListener('resize', drawCharts);
// Keep an open dashboard fresh even when GitHub Pages is not rebuilt.
setInterval(load, 5 * 60 * 1000);
setInterval(showStatus, 60 * 1000);
