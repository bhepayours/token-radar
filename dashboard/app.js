// Token Radar — the page: filters, sorts, and the detail view, all client-side.
// The data comes from data.js (window.RADAR), written by main.ts from the
// same board as board.json, so the page and the board can never disagree.

const D = window.RADAR;
const $ = (id) => document.getElementById(id);
const rowsEl = $('rows');
const boardEl = $('board');
const detailEl = $('detail');
const detailBody = $('detail-body');

// The watchlist slugs ride in the data so the page can star watchlist rows.
const WATCH = new Set(D.watchlistSlugs || []);

/** $1,240,000,000 -> $1.24B; $312,500,000 -> $312.50M; $45,200 -> $45.20K. */
function money(n) {
  if (n === null || n === undefined) return '—';
  if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
  if (n >= 1e6) return '$' + (n / 1e6).toFixed(2) + 'M';
  if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
  return '$' + Math.round(n);
}

/** A whole-dollar figure with commas: 2753981495 -> $2,753,981,495. */
function moneyFull(n) {
  return '$' + Math.round(n).toLocaleString('en-US');
}

/** +12.5% in green, -4.0% in red, nothing reported as a dash. */
function changeCell(v) {
  if (v === null || v === undefined) return '<span class="flat">—</span>';
  const cls = v > 0 ? 'up' : v < 0 ? 'down' : 'flat';
  const sign = v > 0 ? '+' : '';
  return `<span class="${cls}">${sign}${v.toFixed(1)}%</span>`;
}

/** Escape the few characters a protocol name could carry into markup. */
function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function chainList(r) {
  return r.chains.length ? esc(r.chains.slice(0, 3).join(', ')) + (r.chains.length > 3 ? ` +${r.chains.length - 3}` : '') : '—';
}

// ---------------------------------------------------------------- header

(function header() {
  const top = D.rows[0];
  $('stats').innerHTML = `
    <div><dt>Snapshot</dt><dd>${esc(D.as_of)}</dd></div>
    <div><dt>Watchlist</dt><dd>${D.watchlist_size}</dd></div>
    <div><dt>Board rows</dt><dd>${D.board_size} <small>(${D.early_size} early)</small></dd></div>
    <div><dt>Total implied</dt><dd>${money(D.total_implied_usd)}</dd></div>
    <div><dt>Top pick</dt><dd style="font-size:15px">${top ? esc(top.name) : '—'}</dd></div>`;
  $('model').innerHTML = `
    <p><b>Model ${esc(D.model_version)}:</b> implied value = TVL × ${D.model.tvl_multiple}
    × growth × maturity × reach.</p>
    <code>growth = 1 + clamp(7d %, ${D.model.growth_low}, ${D.model.growth_high}) × ${D.model.growth_weight / 100}</code>
    <code>maturity = ${D.model.maturity_floor} + min(age, ${D.model.maturity_span_days}d) / ${D.model.maturity_span_days} × ${(1 - D.model.maturity_floor).toFixed(2)}</code>
    <code>reach = 1 + extra chains × ${D.model.reach_per_chain}</code>
    <p>Every row is scored by the same formula — no protocol name is special-cased.</p>`;
  $('source').textContent = `Source: ${D.source}. Implied values are this radar's own claim, never a price.`;
})();

// ---------------------------------------------------------------- filters

const state = { view: 'board', q: '', category: '', chain: '', risk: '', sort: 'value', wl: false };

function fillSelect(el, values) {
  for (const v of values) {
    const o = document.createElement('option');
    o.value = v;
    o.textContent = v;
    el.appendChild(o);
  }
}
fillSelect($('category'), [...new Set(D.rows.map((r) => r.category).filter(Boolean))].sort());
fillSelect($('chain'), [...new Set(D.rows.flatMap((r) => r.chains))].sort());

const SORTS = {
  value: (a, b) => b.implied_value_usd - a.implied_value_usd,
  tvl: (a, b) => b.tvl_usd - a.tvl_usd,
  change: (a, b) => (b.change_7d ?? -Infinity) - (a.change_7d ?? -Infinity),
  age: (a, b) => (b.age_days ?? -1) - (a.age_days ?? -1),
  risk: (a, b) => a.risk_score - b.risk_score,
  name: (a, b) => a.name.localeCompare(b.name),
};

function filteredRows() {
  const q = state.q.trim().toLowerCase();
  return D.rows
    .filter((r) => !state.wl || WATCH.has(r.slug))
    .filter((r) => !state.category || r.category === state.category)
    .filter((r) => !state.chain || r.chains.includes(state.chain))
    .filter((r) => !state.risk || r.risk_band === state.risk)
    .filter((r) => !q || r.name.toLowerCase().includes(q) || r.slug.toLowerCase().includes(q))
    .sort(SORTS[state.sort] || SORTS.value);
}

function liveRows() {
  const q = state.q.trim().toLowerCase();
  return D.live.filter((r) => !q || r.name.toLowerCase().includes(q) || r.slug.toLowerCase().includes(q));
}

// ---------------------------------------------------------------- table

function boardHead() {
  boardEl.querySelector('thead').innerHTML = `<tr>
    <th data-sort="value" class="num">#</th><th data-sort="name">Protocol</th><th>Category</th>
    <th>Chains</th><th data-sort="tvl" class="num">TVL</th><th data-sort="change" class="num">7d</th>
    <th data-sort="value" class="num">Implied value</th><th data-sort="risk" class="num">Risk</th></tr>`;
}

function liveHead() {
  boardEl.querySelector('thead').innerHTML = `<tr>
    <th class="num">#</th><th>Protocol</th><th>Category</th><th>Chains</th>
    <th class="num">TVL</th><th class="num">7d</th><th class="num">Market cap</th><th class="num">Note</th></tr>`;
}

function render() {
  const isLive = state.view === 'live';
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.view === state.view));
  document.querySelectorAll('.controls .field, .controls .check').forEach((el) => {
    el.style.display = isLive && el.querySelector('#category,#chain,#risk,#sort,#watchlist-only') ? 'none' : '';
  });
  if (isLive) {
    liveHead();
    const rows = liveRows();
    rowsEl.innerHTML = rows.map((r, i) => `<tr data-slug="${esc(r.slug)}" data-live="1">
      <td class="num rank">${i + 1}</td>
      <td class="name">${esc(r.name)}<small>${esc(r.slug)}</small></td>
      <td class="cat">${esc(r.category || '—')}</td><td class="chain">${chainList(r)}</td>
      <td class="num">${money(r.tvl_usd)}</td><td class="num">${changeCell(r.change_7d)}</td>
      <td class="num value">${money(r.mcap_usd)}</td><td class="cat">Trades already</td></tr>`).join('');
    $('count').innerHTML = `<b>${rows.length}</b> protocols whose token already trades — shown at the market's own value, never ranked with the board.`;
    $('empty').hidden = rows.length > 0;
    return;
  }
  boardHead();
  const rows = filteredRows();
  rowsEl.innerHTML = rows.map((r) => `<tr data-slug="${esc(r.slug)}" class="${detailEl.dataset.slug === r.slug ? 'selected' : ''}">
    <td class="num rank${r.rank <= 3 ? ' top3' : ''}">${r.rank}</td>
    <td class="name">${esc(r.name)}<small>${esc(r.slug)}${WATCH.has(r.slug) ? '<span class="watch">★ watchlist</span>' : ''}</small></td>
    <td class="cat">${esc(r.category || '—')}</td><td class="chain">${chainList(r)}</td>
    <td class="num">${money(r.tvl_usd)}</td><td class="num">${changeCell(r.change_7d)}</td>
    <td class="num value">${money(r.implied_value_usd)}</td>
    <td class="num"><span class="badge ${r.risk_band}">${r.risk_band} ${r.risk_score}</span></td></tr>`).join('');
  const total = D.rows.length;
  const sortLabel = { value: 'implied value', tvl: 'TVL', change: '7-day change', age: 'age', risk: 'risk, low first', name: 'name' }[state.sort] || 'implied value';
  $('count').innerHTML = `Showing <b>${rows.length}</b> of ${total} pre-token protocols` +
    (state.wl || state.category || state.chain || state.risk || state.q ? ' — filtered' : '') +
    `. Ranked by ${sortLabel}; click any row for its detail and farm plan.`;
  $('empty').hidden = rows.length > 0;
  document.querySelectorAll('th[data-sort]').forEach((th) => {
    th.classList.toggle('sorted', th.dataset.sort === state.sort);
  });
}

// ---------------------------------------------------------------- detail

function meter(label, value, max, shown) {
  const pct = Math.max(0, Math.min(100, (value / max) * 100));
  return `<div class="meter"><div class="row"><span>${label}</span><span>${shown}</span></div>
    <div class="bar"><i style="width:${pct.toFixed(1)}%"></i></div></div>`;
}

function showDetail(slug) {
  const r = D.rows.find((x) => x.slug === slug);
  if (!r) return;
  detailEl.dataset.slug = slug;
  const base = r.tvl_usd * D.model.tvl_multiple;
  const ageText = r.age_days === null ? 'not reported' : `${r.age_days.toLocaleString('en-US')} days`;
  detailBody.innerHTML = `
    <h2>${esc(r.name)}</h2>
    <p class="sub">${esc(r.category || 'Uncategorised')} · ${chainList(r)} · tracked since ${esc(r.listed_at || 'unknown')}</p>
    <p class="big">${moneyFull(r.implied_value_usd)}</p>
    <p class="big-label">Implied value — rank #${r.rank} of ${D.board_size} · risk <span class="badge ${r.risk_band}">${r.risk_band} ${r.risk_score}</span></p>
    <dl class="kv">
      <div><dt>TVL</dt><dd>${moneyFull(r.tvl_usd)}</dd></div>
      <div><dt>7-day change</dt><dd>${r.change_7d === null ? 'not reported' : (r.change_7d > 0 ? '+' : '') + r.change_7d.toFixed(2) + '%'}</dd></div>
      <div><dt>Days tracked</dt><dd>${ageText}</dd></div>
      <div><dt>Token recorded</dt><dd>None — pre-token</dd></div>
    </dl>
    <h3>How the model scored it</h3>
    ${meter('Base — TVL × ' + D.model.tvl_multiple, base, D.rows[0].tvl_usd * D.model.tvl_multiple, moneyFull(base))}
    ${meter('Growth multiplier', r.growth_multiplier, 1.9, '×' + r.growth_multiplier.toFixed(2))}
    ${meter('Maturity multiplier', r.maturity_multiplier, 1, '×' + r.maturity_multiplier.toFixed(2))}
    ${meter('Reach multiplier', r.reach_multiplier, 1.3, '×' + r.reach_multiplier.toFixed(2))}
    <p class="note">Implied value = ${moneyFull(base)} × ${r.growth_multiplier.toFixed(2)} × ${r.maturity_multiplier.toFixed(2)} × ${r.reach_multiplier.toFixed(2)}.
    The same formula scores every row; nothing about the name ${esc(r.name)} is special-cased.</p>
    <h3>Farm plan — six steps</h3>
    <ol class="steps">${r.farm_steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>
    <p class="note">This plan is a starting point, not advice. Verify every step on the protocol's own
    site, never pay anyone to claim for you, and never farm with money you cannot afford to lose.</p>`;
  detailEl.hidden = false;
  render();
}

function showLiveDetail(slug) {
  const r = D.live.find((x) => x.slug === slug);
  if (!r) return;
  detailEl.dataset.slug = slug;
  detailBody.innerHTML = `
    <h2>${esc(r.name)}</h2>
    <p class="sub">${esc(r.category || 'Uncategorised')} · ${chainList(r)}</p>
    <p class="big">${moneyFull(r.mcap_usd ?? 0)}</p>
    <p class="big-label">Market cap — this token already trades, so the radar shows the market's own value and does not rank it.</p>
    <dl class="kv">
      <div><dt>TVL</dt><dd>${moneyFull(r.tvl_usd)}</dd></div>
      <div><dt>7-day change</dt><dd>${r.change_7d === null ? 'not reported' : (r.change_7d > 0 ? '+' : '') + r.change_7d.toFixed(2) + '%'}</dd></div>
    </dl>
    <p class="note">Nothing to farm here for a launch: the token exists. The board's job is the protocols
    that still record no token — switch back to the pre-token board to farm those.</p>`;
  detailEl.hidden = false;
  render();
}

function closeDetail() {
  detailEl.hidden = true;
  detailEl.dataset.slug = '';
  render();
}

rowsEl.addEventListener('click', (e) => {
  const tr = e.target.closest('tr[data-slug]');
  if (!tr) return;
  if (tr.dataset.live) showLiveDetail(tr.dataset.slug);
  else showDetail(tr.dataset.slug);
});
boardEl.addEventListener('click', (e) => {
  const th = e.target.closest('th[data-sort]');
  if (!th || state.view === 'live') return;
  const key = th.dataset.sort === 'name' ? 'name' : th.dataset.sort;
  state.sort = key;
  $('sort').value = key === 'name' ? 'value' : key;
  render();
});
$('detail-close').addEventListener('click', closeDetail);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeDetail(); });

// ---------------------------------------------------------------- controls

$('q').addEventListener('input', (e) => { state.q = e.target.value; render(); });
$('category').addEventListener('change', (e) => { state.category = e.target.value; render(); });
$('chain').addEventListener('change', (e) => { state.chain = e.target.value; render(); });
$('risk').addEventListener('change', (e) => { state.risk = e.target.value; render(); });
$('sort').addEventListener('change', (e) => { state.sort = e.target.value; render(); });
$('watchlist-only').addEventListener('change', (e) => { state.wl = e.target.checked; render(); });
document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => {
  state.view = t.dataset.view;
  closeDetail();
}));

// ---------------------------------------------------------------- deep links

// ?view=detail&slug=veda opens one protocol; ?view=filter&category=Dexs&sort=change
// opens the board filtered; ?view=live opens the trading view. The screenshots
// use these links, and a reader can share one.
(function deepLink() {
  const p = new URLSearchParams(location.search);
  const view = p.get('view');
  if (view === 'live') { state.view = 'live'; }
  if (view === 'filter') {
    if (p.get('category')) { state.category = p.get('category'); $('category').value = state.category; }
    if (p.get('chain')) { state.chain = p.get('chain'); $('chain').value = state.chain; }
    if (p.get('risk')) { state.risk = p.get('risk'); $('risk').value = state.risk; }
    if (p.get('sort') && SORTS[p.get('sort')]) { state.sort = p.get('sort'); $('sort').value = state.sort; }
    if (p.get('q')) { state.q = p.get('q'); $('q').value = state.q; }
  }
  render();
  if (view === 'detail' && p.get('slug')) showDetail(p.get('slug'));
})();

document.querySelector('main').setAttribute('aria-busy', 'false');
