/* DPD Log — personal shift & earnings tracker */
(() => {
  'use strict';

  const STORE_KEY = 'dpdlog.v1';
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');

  /* ================= Dates (local, YYYY-MM-DD) ================= */
  const pad = n => String(n).padStart(2, '0');
  const toISO = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const fromISO = s => {
    const [y, m, d] = s.split('-').map(Number);
    return new Date(y, m - 1, d);
  };
  const isISO = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(fromISO(s));
  const todayISO = () => toISO(new Date());
  const addDays = (iso, n) => {
    const d = fromISO(iso);
    d.setDate(d.getDate() + n);
    return toISO(d);
  };
  const diffDays = (a, b) => Math.round((fromISO(b) - fromISO(a)) / 864e5);
  const mondayOf = iso => addDays(iso, -((fromISO(iso).getDay() + 6) % 7));
  const fmt = (iso, o) => fromISO(iso).toLocaleDateString('en-GB', o);
  const fmtLong = iso => fmt(iso, { weekday: 'long', day: 'numeric', month: 'long' });
  const fmtShort = iso => fmt(iso, { weekday: 'short', day: 'numeric', month: 'short' });
  const fmtDM = iso => fmt(iso, { day: 'numeric', month: 'short' });
  const fmtDMY = iso => fmt(iso, { day: 'numeric', month: 'short', year: 'numeric' });
  const fmtUK = iso => fmt(iso, { day: '2-digit', month: '2-digit', year: 'numeric' });
  const isWeekend = iso => {
    const d = fromISO(iso).getDay();
    return d === 0 || d === 6;
  };
  const relDay = iso => {
    const t = todayISO();
    if (iso === t) return 'Today';
    if (iso === addDays(t, -1)) return 'Yesterday';
    return fmtShort(iso);
  };
  // Finishing after midnight? Before 4am the app assumes you're logging yesterday's shift.
  const defaultShiftDate = () => (new Date().getHours() < 4 ? addDays(todayISO(), -1) : todayISO());

  /* ================= Money ================= */
  const gbp = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' });
  const gbpRate = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP', minimumFractionDigits: 2, maximumFractionDigits: 3 });
  const intFmt = new Intl.NumberFormat('en-GB');
  const money = n => gbp.format(n);
  const round2 = n => Math.round((n + Number.EPSILON) * 100) / 100;
  const num = v => {
    const n = typeof v === 'number' ? v : parseFloat(String(v ?? '').replace(',', '.').replace(/[^\d.]/g, ''));
    return Number.isFinite(n) && n >= 0 ? n : 0;
  };
  const whole = v => Math.max(0, Math.min(99999, Math.round(num(v))));
  // Route numbers are stored without a "Route" prefix, upper-cased: "route 12b" -> "12B"
  const cleanRoute = v => String(v ?? '').replace(/^\s*route\s*/i, '').trim().toUpperCase().slice(0, 16);
  const escHTML = v => String(v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const plural = (n, one, many = one + 's') => `${intFmt.format(n)} ${n === 1 ? one : many}`;
  const shortRate = x => {
    const p = x * 100;
    return x > 0 && x < 1 && Math.abs(p - Math.round(p)) < 1e-9 ? `${Math.round(p)}p` : gbpRate.format(x);
  };

  /*
   * Pay for one shift:
   *   delivered parcels × delivery rate (weekday or weekend, fixed when saved)
   * + collections × collection rate (covers the first parcel at each collection)
   * + extra parcels × extra-parcel rate, where extras = parcels collected − collections
   */
  function pay(e) {
    const r = e.rates;
    const extras = Math.max(0, e.collected - e.collections);
    const deliveryPay = round2(e.delivered * r.delivery);
    const collectionPay = round2(e.collections * r.collection);
    const extraPay = round2(extras * r.extraParcel);
    return { extras, deliveryPay, collectionPay, extraPay, total: round2(deliveryPay + collectionPay + extraPay) };
  }

  function totals(list) {
    const t = {
      days: list.length, delivered: 0, deliveredWeekday: 0, deliveredWeekend: 0, collections: 0, collected: 0, extras: 0,
      deliveryPay: 0, deliveryPayWeekday: 0, deliveryPayWeekend: 0, collectionPay: 0, extraPay: 0, total: 0,
    };
    for (const e of list) {
      const p = pay(e);
      const we = isWeekend(e.date);
      t.delivered += e.delivered;
      t[we ? 'deliveredWeekend' : 'deliveredWeekday'] += e.delivered;
      t.collections += e.collections;
      t.collected += e.collected;
      t.extras += p.extras;
      t.deliveryPay += p.deliveryPay;
      t[we ? 'deliveryPayWeekend' : 'deliveryPayWeekday'] += p.deliveryPay;
      t.collectionPay += p.collectionPay;
      t.extraPay += p.extraPay;
      t.total += p.total;
    }
    for (const k of ['deliveryPay', 'deliveryPayWeekday', 'deliveryPayWeekend', 'collectionPay', 'extraPay', 'total']) t[k] = round2(t[k]);
    return t;
  }

  /* ================= State ================= */
  const DEFAULT_RATES = { deliveryWeekday: 1.2, deliveryWeekend: 1.4, collection: 1.2, extraParcel: 0.05 };
  const blank = () => ({
    version: 2,
    rates: { ...DEFAULT_RATES },
    settings: { name: '', driverId: '', periodStart: '', lastRoute: '', routes: [] },
    entries: {},
  });

  function normalise(d) {
    const s = blank();
    if (!d || typeof d !== 'object') return s;
    for (const k of Object.keys(s.rates)) if (d.rates && d.rates[k] !== undefined) s.rates[k] = num(d.rates[k]);
    for (const k of Object.keys(s.settings)) if (typeof d.settings?.[k] === 'string') s.settings[k] = d.settings[k];
    if (s.settings.periodStart && !isISO(s.settings.periodStart)) s.settings.periodStart = '';
    if (Array.isArray(d.settings?.routes)) s.settings.routes = [...new Set(d.settings.routes.map(cleanRoute).filter(Boolean))].slice(0, 40);
    s.settings.lastRoute = cleanRoute(s.settings.lastRoute);
    for (const [iso, e] of Object.entries(d.entries || {})) {
      if (!isISO(iso) || !e || typeof e !== 'object') continue;
      s.entries[iso] = {
        date: iso,
        delivered: whole(e.delivered),
        collections: whole(e.collections),
        collected: whole(e.collected),
        route: cleanRoute(e.route),
        rates:
          e.rates && typeof e.rates === 'object'
            ? { delivery: num(e.rates.delivery), collection: num(e.rates.collection), extraParcel: num(e.rates.extraParcel) }
            : effectiveRates(iso, s.rates),
        savedAt: typeof e.savedAt === 'string' ? e.savedAt : null,
      };
    }
    return s;
  }

  // The rates that apply to a given date (weekend delivery rate on Saturdays and Sundays).
  function effectiveRates(iso, rates = state.rates) {
    return {
      delivery: isWeekend(iso) ? rates.deliveryWeekend : rates.deliveryWeekday,
      collection: rates.collection,
      extraParcel: rates.extraParcel,
    };
  }

  function load() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (raw) return normalise(JSON.parse(raw));
    } catch (_) { /* fall through */ }
    return blank();
  }

  let state = load();

  function persist() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(state));
      return true;
    } catch (_) {
      toast('Couldn’t save — storage is full or blocked');
      return false;
    }
  }

  const sortedDates = () => Object.keys(state.entries).sort();
  const entriesIn = (from, to) => sortedDates().filter(d => d >= from && d <= to).map(d => state.entries[d]);
  const ratesSet = () => Object.values(state.rates).some(v => v > 0);

  /* ================= UI helpers ================= */
  let toastTimer;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 2400);
  }

  function shake(el) {
    el.classList.remove('shake');
    void el.offsetWidth;
    el.classList.add('shake');
  }

  function openModal(sel) {
    const m = $(sel);
    clearTimeout(m._hideTimer);
    m.hidden = false;
    requestAnimationFrame(() => requestAnimationFrame(() => m.classList.add('open')));
  }

  function closeModal(sel) {
    const m = $(sel);
    m.classList.remove('open');
    clearTimeout(m._hideTimer);
    m._hideTimer = setTimeout(() => (m.hidden = true), 320);
  }

  function confirmSheet({ title, message, confirm = 'OK', destructive = false }) {
    return new Promise(resolve => {
      $('#confirmTitle').textContent = title;
      $('#confirmMsg').textContent = message;
      const ok = $('#confirmOk');
      const cancel = $('#confirmCancel');
      ok.textContent = confirm;
      ok.classList.toggle('danger', destructive);
      const done = v => {
        ok.onclick = cancel.onclick = null;
        closeModal('#confirmModal');
        resolve(v);
      };
      ok.onclick = () => done(true);
      cancel.onclick = () => done(false);
      openModal('#confirmModal');
    });
  }

  function countUp(el, target) {
    if (reduceMotion.matches) {
      el.textContent = money(target);
      return;
    }
    const start = performance.now();
    const dur = 1200;
    const frame = now => {
      const t = Math.min(1, (now - start) / dur);
      const eased = 1 - Math.pow(1 - t, 4);
      el.textContent = money(t === 1 ? target : target * eased);
      if (t < 1) requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }

  // Tapping an invisible date input on desktop browsers doesn't always open the picker.
  $$('.date-overlay').forEach(inp =>
    inp.addEventListener('click', () => {
      try { inp.showPicker && inp.showPicker(); } catch (_) { /* iOS opens it natively */ }
    })
  );

  async function shareOrDownload(blob, filename, title) {
    const file = new File([blob], filename, { type: blob.type });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title });
        return 'shared';
      } catch (err) {
        if (err && err.name === 'AbortError') return 'cancelled';
        // fall through to download
      }
    }
    download(blob, filename);
    return 'downloaded';
  }

  function download(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }

  /* ================= Navigation ================= */
  const TABS = ['log', 'history', 'export', 'settings'];
  let currentTab = 'log';
  const render = {};

  function go(tab) {
    if (!TABS.includes(tab)) return;
    const changed = tab !== currentTab;
    currentTab = tab;
    $$('.view').forEach(v => {
      const on = v.id === `view-${tab}`;
      v.hidden = !on;
      if (on && changed && !reduceMotion.matches) {
        v.classList.remove('enter');
        void v.offsetWidth;
        v.classList.add('enter');
      }
    });
    $$('.tab').forEach((b, i) => {
      const on = b.dataset.tab === tab;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', String(on));
      if (on) moveIndicator(i, changed);
    });
    $('#topbarTitle').textContent = $(`#view-${tab}`).dataset.title;
    if (changed) window.scrollTo(0, 0);
    onScroll();
    render[tab]();
  }

  function moveIndicator(i, animate) {
    const ind = $('.tab-indicator');
    ind.style.setProperty('--i', i);
    if (animate && !reduceMotion.matches) {
      ind.classList.remove('squish');
      void ind.offsetWidth;
      ind.classList.add('squish');
    }
  }

  function onScroll() {
    $('#topbar').classList.toggle('scrolled', window.scrollY > 36);
  }
  addEventListener('scroll', onScroll, { passive: true });

  $$('.tab').forEach(b => b.addEventListener('click', () => go(b.dataset.tab)));
  document.addEventListener('click', e => {
    const g = e.target.closest('[data-goto]');
    if (g) go(g.dataset.goto);
  });

  // Slide the tab bar away while the keyboard is up.
  document.addEventListener('focusin', e => {
    if (e.target.matches('input:not([type=date]):not([type=file])')) document.body.classList.add('typing');
  });
  document.addEventListener('focusout', () => {
    setTimeout(() => {
      if (!document.activeElement || !document.activeElement.matches('input:not([type=date]):not([type=file])'))
        document.body.classList.remove('typing');
    }, 60);
  });

  /* ================= LOG ================= */
  const FIELDS = ['delivered', 'collections', 'collected'];
  let logDate = defaultShiftDate();
  let logRoute = '';

  // New shifts start on the last route used (or the only saved route).
  function defaultRoute() {
    const { routes, lastRoute } = state.settings;
    if (lastRoute && routes.includes(lastRoute)) return lastRoute;
    return routes.length === 1 ? routes[0] : '';
  }

  function renderRouteChips() {
    const routes = state.settings.routes.slice();
    if (logRoute && !routes.includes(logRoute)) routes.unshift(logRoute); // a shift on a since-removed route
    const box = $('#routeChips');
    box.innerHTML =
      routes
        .map(r => `<button class="rchip${r === logRoute ? ' active' : ''}" data-route="${escHTML(r)}" aria-pressed="${r === logRoute}">${escHTML(r)}</button>`)
        .join('') +
      `<button class="rchip add${routes.length ? '' : ' wide'}" data-add-route aria-label="Add a route"><svg class="ico" viewBox="0 0 24 24"><path d="M12 6v12M6 12h12"/></svg>${routes.length ? '' : '<span>Add route</span>'}</button>`;
    $('#routeCard').classList.remove('need');
    const active = box.querySelector('.active');
    if (active && active.offsetLeft + active.offsetWidth > box.scrollLeft + box.clientWidth) box.scrollLeft = active.offsetLeft - 8;
    updateChipFades();
  }

  function updateChipFades() {
    const b = $('#routeChips');
    b.classList.toggle('fade-l', b.scrollLeft > 2);
    b.classList.toggle('fade-r', b.scrollLeft + b.clientWidth < b.scrollWidth - 2);
  }

  function loadLogInputs() {
    const e = state.entries[logDate];
    for (const f of FIELDS) $(`#in-${f}`).value = e ? String(e[f]) : '';
    logRoute = e ? e.route : defaultRoute();
  }

  render.log = function renderLog() {
    const t = todayISO();
    const di = $('#logDate');
    di.max = t;
    di.value = logDate;
    $('#logEyebrow').textContent = fmtLong(logDate);
    $('#logTitle').textContent = logDate === t ? 'Today’s shift' : logDate === addDays(t, -1) ? 'Yesterday’s shift' : 'Past shift';
    $('#logDateLabel').textContent = relDay(logDate);
    const e = state.entries[logDate];
    $('#entryStatus').hidden = !e;
    if (e) $('#entryStatusText').textContent = `Logged · ${money(pay(e).total)}`;
    $('#saveBtnLabel').textContent = e ? 'Update shift' : 'Save shift';
    $('#deleteBtn').hidden = !e;
    $('#ratesBanner').hidden = ratesSet();
    const er = effectiveRates(logDate);
    $('#hint-delivered').textContent = `Total drops · ${shortRate(er.delivery)} each (${isWeekend(logDate) ? 'weekend' : 'weekday'})`;
    $('#hint-collections').textContent = `Collection stops · ${shortRate(er.collection)} each`;
    $('#hint-collected').textContent = `All parcels picked up · extras ${shortRate(er.extraParcel)}`;
    if (!e && (!logRoute || !state.settings.routes.includes(logRoute))) logRoute = defaultRoute();
    renderRouteChips();
  };

  function setLogDate(iso) {
    if (!isISO(iso)) return;
    logDate = iso > todayISO() ? todayISO() : iso;
    loadLogInputs();
    render.log();
  }

  $('#logDate').addEventListener('change', e => setLogDate(e.target.value || defaultShiftDate()));

  FIELDS.forEach(f => {
    const inp = $(`#in-${f}`);
    inp.addEventListener('input', () => {
      const clean = inp.value.replace(/\D/g, '').slice(0, 5);
      if (clean !== inp.value) inp.value = clean;
    });
    inp.addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        const next = FIELDS[FIELDS.indexOf(f) + 1];
        if (next) $(`#in-${next}`).focus();
        else { inp.blur(); saveShift(); }
      }
    });
  });

  $$('.step').forEach(btn => {
    const field = btn.closest('.field-card').dataset.field;
    const inp = $(`#in-${field}`);
    const delta = Number(btn.dataset.step);
    let holdT, repT;
    const bump = () => {
      const v = Math.max(0, Math.min(99999, whole(inp.value) + delta));
      inp.value = String(v);
      inp.classList.remove('bump');
      void inp.offsetWidth;
      inp.classList.add('bump');
    };
    const stop = () => {
      clearTimeout(holdT);
      clearInterval(repT);
    };
    btn.addEventListener('pointerdown', e => {
      e.preventDefault();
      bump();
      holdT = setTimeout(() => (repT = setInterval(bump, 65)), 420);
    });
    ['pointerup', 'pointerleave', 'pointercancel'].forEach(t => btn.addEventListener(t, stop));
    btn.addEventListener('click', e => { if (e.detail === 0) bump(); }); // keyboard
    btn.addEventListener('contextmenu', e => e.preventDefault());
  });

  function saveShift() {
    const vals = {};
    for (const f of FIELDS) vals[f] = whole($(`#in-${f}`).value);
    if (!vals.delivered && !vals.collections && !vals.collected) {
      shake($('#saveBtn'));
      toast('Enter your numbers first');
      return;
    }
    if (state.settings.routes.length && !logRoute) {
      const card = $('#routeCard');
      card.classList.add('need');
      shake(card);
      toast('Pick your route first');
      return;
    }
    const existed = !!state.entries[logDate];
    if (logRoute) state.settings.lastRoute = logRoute;
    state.entries[logDate] = {
      date: logDate,
      ...vals,
      route: logRoute,
      rates: effectiveRates(logDate),
      savedAt: new Date().toISOString(),
    };
    if (!persist()) return;
    document.activeElement && document.activeElement.blur();
    loadLogInputs();
    render.log();
    showEarnings(state.entries[logDate], existed);
  }
  $('#saveBtn').addEventListener('click', saveShift);

  $('#routeChips').addEventListener('scroll', updateChipFades, { passive: true });
  $('#routeChips').addEventListener('click', async e => {
    const chip = e.target.closest('[data-route]');
    if (chip) {
      logRoute = chip.dataset.route;
      renderRouteChips();
      return;
    }
    if (!e.target.closest('[data-add-route]')) return;
    const typed = await promptSheet({ title: 'Add a route', message: 'Type the route number. It’ll be saved for next time.', placeholder: 'e.g. 101' });
    if (typed === null) return;
    const route = addRoute(typed);
    if (!route) return;
    logRoute = route;
    renderRouteChips();
  });

  $('#deleteBtn').addEventListener('click', async () => {
    if (!state.entries[logDate]) return;
    const ok = await confirmSheet({
      title: 'Delete this shift?',
      message: `${fmtLong(logDate)} will be removed from your log.`,
      confirm: 'Delete',
      destructive: true,
    });
    if (!ok) return;
    delete state.entries[logDate];
    persist();
    loadLogInputs();
    render.log();
    toast('Shift deleted');
  });

  // Tap the coin for a spin
  const brandCoin = $('#brandCoin');
  brandCoin.addEventListener('click', () => {
    brandCoin.classList.remove('spin');
    void brandCoin.offsetWidth;
    brandCoin.classList.add('spin');
  });

  /* ---------- Earnings pop-up ---------- */
  let earnTimer;
  function showEarnings(e, updated) {
    const p = pay(e);
    const r = e.rates;
    $('#earnEyebrow').textContent = (updated ? 'Updated · ' : '') + fmtLong(e.date) + (e.route ? ` · Route ${e.route}` : '');
    $('#earnHeading').textContent = e.date === todayISO() ? 'You made today' : 'You made';
    $('#earnRows').innerHTML = [
      [isWeekend(e.date) ? 'Deliveries · weekend' : 'Deliveries · weekday', `${plural(e.delivered, 'parcel')} × ${gbpRate.format(r.delivery)}`, p.deliveryPay],
      ['Collections', `${plural(e.collections, 'collection')} × ${gbpRate.format(r.collection)}`, p.collectionPay],
      ['Extra parcels', `${plural(p.extras, 'extra')} (${intFmt.format(e.collected)} collected) × ${shortRate(r.extraParcel)}`, p.extraPay],
    ]
      .map(
        ([label, calc, amt]) =>
          `<div class="bd-row"><span class="bd-label">${label}</span><span class="bd-calc">${calc}</span><b class="bd-amt">${money(amt)}</b></div>`
      )
      .join('');
    $('#earnHint').hidden = ratesSet();
    $('#earnTotal').textContent = money(0);
    openModal('#earnModal');
    setTimeout(() => countUp($('#earnTotal'), p.total), 180);

    const bar = $('#earnBar');
    bar.classList.remove('run');
    void bar.offsetWidth;
    bar.classList.add('run');
    clearTimeout(earnTimer);
    earnTimer = setTimeout(() => closeModal('#earnModal'), 8000);
  }
  const closeEarnings = () => {
    clearTimeout(earnTimer);
    closeModal('#earnModal');
  };
  $('#earnDone').addEventListener('click', closeEarnings);
  $('#earnModal').addEventListener('click', e => { if (e.target.id === 'earnModal') closeEarnings(); });

  /* ================= HISTORY ================= */
  let chartSel = null;
  let chartDays = [];

  render.history = function renderHistory() {
    const t = todayISO();
    const from = addDays(t, -27);
    const tot = totals(entriesIn(from, t));
    $('#histHero').textContent = money(tot.total);
    $('#histHeroSub').textContent = `${fmtDM(from)} – ${fmtDM(t)} · ${plural(tot.days, 'shift')}`;

    const wk = totals(entriesIn(mondayOf(t), t));
    setTile('week', money(wk.total), `${plural(wk.days, 'shift')} since Monday`);
    setTile('avg', tot.days ? money(round2(tot.total / tot.days)) : '—', 'per shift, last 4 weeks');
    setTile('delivered', intFmt.format(tot.delivered), 'parcels, last 4 weeks');
    setTile('collected', intFmt.format(tot.collected), `from ${plural(tot.collections, 'collection')}`);

    drawChart(from, t);
    renderHistoryList();
  };

  function setTile(key, value, sub) {
    const tile = $(`.tile[data-tile="${key}"]`);
    $('.tile-value', tile).textContent = value;
    $('.stat-sub', tile).textContent = sub;
  }

  function niceScale(max) {
    if (!(max > 0)) return { top: 100, step: 50 };
    const raw = max / 3;
    const mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const norm = raw / mag;
    const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10) * mag;
    return { top: Math.ceil(max / step) * step, step };
  }

  const compactMoney = v => (v >= 1000 ? `£${+(v / 1000).toFixed(1)}K` : `£${+v.toFixed(1)}`);

  function barPath(x, y, w, h, r) {
    r = Math.min(r, w / 2, h);
    return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
  }

  function drawChart(from, to) {
    const wrap = $('#chart');
    const W = Math.max(260, Math.floor(wrap.clientWidth || 320));
    const H = 176;
    const P = { l: 44, r: 6, t: 14, b: 24 };
    const n = diffDays(from, to) + 1;
    chartDays = Array.from({ length: n }, (_, i) => addDays(from, i));
    const vals = chartDays.map(d => (state.entries[d] ? pay(state.entries[d]).total : null));
    const max = Math.max(0, ...vals.filter(v => v !== null));
    const { top, step } = niceScale(max);
    const pw = W - P.l - P.r;
    const ph = H - P.t - P.b;
    const slot = pw / n;
    const bw = Math.max(3, Math.min(24, slot - 2));
    const y = v => P.t + ph - (v / top) * ph;
    const base = P.t + ph;
    if (chartSel && !chartDays.includes(chartSel)) chartSel = null;

    let s = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" class="${chartSel ? 'has-sel' : ''}" aria-hidden="true">`;
    for (let v = step; v <= top + 1e-9; v += step) {
      const yy = Math.round(y(v)) + 0.5;
      s += `<line class="grid" x1="${P.l}" x2="${W - P.r}" y1="${yy}" y2="${yy}"/>`;
      s += `<text class="tick" x="${P.l - 8}" y="${yy + 4}" text-anchor="end">${compactMoney(v)}</text>`;
    }
    s += `<text class="tick" x="${P.l - 8}" y="${base + 4}" text-anchor="end">£0</text>`;

    chartDays.forEach((d, i) => {
      const cx = P.l + slot * i + slot / 2;
      const v = vals[i];
      if (d === chartSel) s += `<line class="cursor" x1="${cx}" x2="${cx}" y1="${P.t}" y2="${base}"/>`;
      if (v !== null && v > 0) {
        const yt = y(v);
        s += `<path class="bar${d === chartSel ? ' sel' : ''}" d="${barPath(cx - bw / 2, yt, bw, Math.max(base - yt, 2), 4)}"/>`;
      } else if (v !== null) {
        s += `<rect class="zero" x="${cx - bw / 2}" y="${base - 2}" width="${bw}" height="2" rx="1"/>`;
      }
      if (i % 7 === 0 || i === n - 1) {
        const anchor = i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle';
        const lx = i === 0 ? P.l + slot * i : i === n - 1 ? P.l + slot * (i + 1) : cx;
        s += `<text class="xlab" x="${lx}" y="${H - 6}" text-anchor="${anchor}">${i === n - 1 ? 'Today' : fmtDM(d)}</text>`;
      }
    });
    s += `<line class="base" x1="${P.l}" x2="${W - P.r}" y1="${base + 0.5}" y2="${base + 0.5}"/>`;
    chartDays.forEach((d, i) => {
      s += `<rect class="hit" data-i="${i}" x="${P.l + slot * i}" y="0" width="${slot}" height="${H}"/>`;
    });
    s += '</svg>';

    let tip = '';
    if (chartSel) {
      const i = chartDays.indexOf(chartSel);
      const e = state.entries[chartSel];
      const cx = P.l + slot * i + slot / 2;
      const half = 80;
      const left = Math.min(Math.max(cx, half), W - half);
      tip = e
        ? `<div class="tip" style="left:${left}px"><span class="muted-line">${fmtShort(chartSel)}${e.route ? ` · Route ${escHTML(e.route)}` : ''}</span><b>${money(pay(e).total)}</b>${intFmt.format(e.delivered)} delivered<br>${plural(e.collections, 'collection')} · ${intFmt.format(e.collected)} collected</div>`
        : `<div class="tip" style="left:${left}px"><span class="muted-line">${fmtShort(chartSel)}</span><b>No shift</b>Nothing logged</div>`;
    }
    wrap.innerHTML = s + tip;
    wrap._geom = { from, to };
  }

  function selectChartIndex(i) {
    if (i < 0 || i >= chartDays.length) return;
    const d = chartDays[i];
    if (d === chartSel) return;
    chartSel = d;
    const g = $('#chart')._geom;
    drawChart(g.from, g.to);
  }

  const chartEl = $('#chart');
  chartEl.addEventListener('pointerdown', e => {
    const hit = e.target.closest('.hit');
    if (!hit) return;
    const d = chartDays[+hit.dataset.i];
    if (d === chartSel && e.pointerType !== 'mouse') {
      chartSel = null;
      const g = chartEl._geom;
      drawChart(g.from, g.to);
    } else selectChartIndex(+hit.dataset.i);
  });
  chartEl.addEventListener('pointermove', e => {
    if (e.pointerType !== 'mouse') return;
    const hit = e.target.closest('.hit');
    if (hit) selectChartIndex(+hit.dataset.i);
  });
  chartEl.addEventListener('pointerleave', e => {
    if (e.pointerType !== 'mouse' || !chartSel) return;
    chartSel = null;
    const g = chartEl._geom;
    drawChart(g.from, g.to);
  });
  chartEl.addEventListener('keydown', e => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const cur = chartSel ? chartDays.indexOf(chartSel) : chartDays.length;
    selectChartIndex(cur + (e.key === 'ArrowLeft' ? -1 : 1));
  });
  let resizeT;
  addEventListener('resize', () => {
    clearTimeout(resizeT);
    resizeT = setTimeout(() => currentTab === 'history' && chartEl._geom && drawChart(chartEl._geom.from, chartEl._geom.to), 120);
  });

  function renderHistoryList() {
    const box = $('#histList');
    const dates = sortedDates().reverse();
    if (!dates.length) {
      box.innerHTML = `<div class="glass empty"><svg class="ico" viewBox="0 0 24 24"><path d="M12 3l8.5 4.5v9L12 21l-8.5-4.5v-9z"/><path d="M3.5 7.5L12 12l8.5-4.5M12 12v9"/></svg><strong>No shifts yet</strong>Log your first shift and it’ll show up here.</div>`;
      return;
    }
    const groups = new Map();
    for (const d of dates) {
      const m = mondayOf(d);
      if (!groups.has(m)) groups.set(m, []);
      groups.get(m).push(state.entries[d]);
    }
    let html = '';
    for (const [mon, list] of groups) {
      const t = totals(list);
      html += `<div class="group"><div class="group-head"><span>Week of ${fmtDMY(mon)}</span><span class="group-total">${money(t.total)}</span></div><div class="list glass">`;
      html += list
        .map(e => {
          const p = pay(e);
          return `<button class="row shift-row" data-date="${e.date}"><div class="row-main"><div class="row-title">${fmtShort(e.date)}${e.route ? `<span class="route-tag">Route ${escHTML(e.route)}</span>` : ''}</div><div class="row-sub">${intFmt.format(e.delivered)} delivered · ${intFmt.format(e.collections)} coll. · ${intFmt.format(e.collected)} collected</div></div><span class="amt">${money(p.total)}</span><svg class="ico chev" viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg></button>`;
        })
        .join('');
      html += '</div></div>';
    }
    box.innerHTML = html;
  }

  $('#histList').addEventListener('click', e => {
    const row = e.target.closest('.shift-row');
    if (!row) return;
    setLogDate(row.dataset.date);
    go('log');
  });

  /* ================= EXPORT ================= */
  let range = null;

  function periodRanges() {
    const a = state.settings.periodStart;
    if (!isISO(a)) return null;
    const k = Math.floor(diffDays(a, todayISO()) / 28);
    const start = addDays(a, 28 * k);
    return {
      current: { from: start, to: addDays(start, 27) },
      last: { from: addDays(start, -28), to: addDays(start, -1) },
    };
  }

  function presets() {
    const t = todayISO();
    const list = [];
    const p = periodRanges();
    if (p) list.push(['This pay period', p.current], ['Last pay period', p.last]);
    list.push(['Last 4 weeks', { from: addDays(t, -27), to: t }], ['Previous 4 weeks', { from: addDays(t, -55), to: addDays(t, -28) }]);
    const all = sortedDates();
    if (all.length) list.push(['Everything', { from: all[0], to: all[all.length - 1] }]);
    return list;
  }

  render.export = function renderExport() {
    const drv = state.settings.driverId.trim();
    $('#expEyebrow').textContent = drv ? `Driver ${drv} · Send to DPD` : 'Send to DPD';
    $('#expDriverNote').hidden = !!drv;
    if (!range) range = presets()[0][1];
    const ps = presets();
    $('#expChips').innerHTML = ps
      .map(([label, r], i) => {
        const on = r.from === range.from && r.to === range.to;
        return `<button class="chip glass${on ? ' active' : ''}" data-preset="${i}">${label}</button>`;
      })
      .join('');
    $('#expChips')._presets = ps;

    $('#expFrom').value = range.from;
    $('#expTo').value = range.to;
    $('#expFromLabel').textContent = fmtDMY(range.from);
    $('#expToLabel').textContent = fmtDMY(range.to);
    const span = diffDays(range.from, range.to) + 1;
    const list = entriesIn(range.from, range.to);
    $('#expSpan').textContent = `${plural(span, 'day')}${span === 28 ? ' (4 weeks)' : ''} · ${plural(list.length, 'shift')} logged`;

    const t = totals(list);
    $('#expTotal').textContent = money(t.total);
    $('#expRows').innerHTML = [
      ['Weekday deliveries', intFmt.format(t.deliveredWeekday), t.deliveryPayWeekday],
      ['Weekend deliveries', intFmt.format(t.deliveredWeekend), t.deliveryPayWeekend],
      ['Collections', intFmt.format(t.collections), t.collectionPay],
      ['Extra parcels', intFmt.format(t.extras), t.extraPay],
    ]
      .map(([k, n, v]) => `<div class="sum-row"><span class="k">${k}</span><span class="n">${n}</span><span class="v">${money(v)}</span></div>`)
      .join('');
    const empty = !list.length;
    $('#expEmpty').hidden = !empty;
    $('#shareXlsx').disabled = empty;
    $('#downloadXlsx').disabled = empty;
  };

  $('#expChips').addEventListener('click', e => {
    const c = e.target.closest('[data-preset]');
    if (!c) return;
    const p = $('#expChips')._presets[+c.dataset.preset];
    range = { ...p[1] };
    render.export();
  });

  $('#expFrom').addEventListener('change', e => {
    const v = e.target.value;
    if (!isISO(v)) return render.export();
    range = { from: v, to: addDays(v, 27) }; // keep a 4-week window by default
    render.export();
  });
  $('#expTo').addEventListener('change', e => {
    const v = e.target.value;
    if (!isISO(v)) return render.export();
    range = v < range.from ? { from: addDays(v, -27), to: v } : { from: range.from, to: v };
    render.export();
  });

  function reportWorkbook(from, to) {
    const X = window.XLSXLite;
    const list = entriesIn(from, to);
    const T = totals(list);
    const who = [state.settings.name.trim(), state.settings.driverId.trim() && `Driver ${state.settings.driverId.trim()}`].filter(Boolean).join('  ·  ');
    const sub = `${who ? who + '  ·  ' : ''}Period ${fmtUK(from)} – ${fmtUK(to)}  ·  Generated ${fmtUK(todayISO())}`;

    /* ----- Sheet 1: Daily Log ----- */
    const COLS = [
      ['date', 'Date', 12], ['day', 'Day', 7], ['route', 'Route', 9],
      ['delivered', 'Parcels delivered', 11], ['dRate', 'Rate', 8], ['dPay', 'Delivery pay', 12],
      ['coll', 'Collections', 12], ['cRate', 'Rate', 8], ['cPay', 'Collection pay', 12],
      ['collected', 'Parcels collected', 11], ['extras', 'Extra parcels', 10], ['xRate', 'Rate', 8], ['xPay', 'Extra parcel pay', 13],
      ['total', 'Day total', 13],
    ];
    const NC = COLS.length;
    const L = Object.fromEntries(COLS.map(([k], i) => [k, X.colName(i)]));
    const lastCol = X.colName(NC - 1);
    const routeCell = r => (/^[1-9]\d{0,14}$/.test(r) ? Number(r) : r); // plain numbers as numbers, anything else as text
    const rows = [];
    rows.push({ h: 32, cells: [{ v: 'DPD Earnings Report', s: 'title' }, ...Array(NC - 1).fill({ s: 'title' })] });
    rows.push({ h: 22, cells: [{ v: sub, s: 'subtitle' }] });
    rows.push({ h: 8, cells: [] });
    rows.push({ h: 34, cells: COLS.map(([, v]) => ({ v, s: 'header' })) });
    const first = 5;
    list.forEach((e, i) => {
      const r = first + i;
      const p = pay(e);
      const c = {
        date: { v: X.serial(e.date), s: 'date' },
        day: { v: fmt(e.date, { weekday: 'short' }), s: 'text' },
        route: { v: e.route ? routeCell(e.route) : '', s: 'center' },
        delivered: { v: e.delivered, s: 'int' },
        dRate: { v: e.rates.delivery, s: 'rate' },
        dPay: { f: `ROUND(${L.delivered}${r}*${L.dRate}${r},2)`, v: p.deliveryPay, s: 'money' },
        coll: { v: e.collections, s: 'int' },
        cRate: { v: e.rates.collection, s: 'rate' },
        cPay: { f: `ROUND(${L.coll}${r}*${L.cRate}${r},2)`, v: p.collectionPay, s: 'money' },
        collected: { v: e.collected, s: 'int' },
        extras: { f: `MAX(0,${L.collected}${r}-${L.coll}${r})`, v: p.extras, s: 'int' },
        xRate: { v: e.rates.extraParcel, s: 'rate' },
        xPay: { f: `ROUND(${L.extras}${r}*${L.xRate}${r},2)`, v: p.extraPay, s: 'money' },
        total: { f: `${L.dPay}${r}+${L.cPay}${r}+${L.xPay}${r}`, v: p.total, s: 'moneyBold' },
      };
      rows.push({ h: 19, cells: COLS.map(([k]) => c[k]) });
    });
    const last = first + list.length - 1;
    const sum = (k, v, s) => ({ f: `SUM(${L[k]}${first}:${L[k]}${last})`, v, s });
    const tot = {
      date: { v: 'Total', s: 'totLabel' },
      day: { v: plural(T.days, 'shift'), s: 'totLabel' },
      delivered: sum('delivered', T.delivered, 'totInt'),
      dPay: sum('dPay', T.deliveryPay, 'totMoney'),
      coll: sum('coll', T.collections, 'totInt'),
      cPay: sum('cPay', T.collectionPay, 'totMoney'),
      collected: sum('collected', T.collected, 'totInt'),
      extras: sum('extras', T.extras, 'totInt'),
      xPay: sum('xPay', T.extraPay, 'totMoney'),
      total: sum('total', T.total, 'totMoney'),
    };
    rows.push({ h: 24, cells: COLS.map(([k]) => tot[k] || { s: 'totBlank' }) });
    rows.push({ h: 8, cells: [] });
    const noteRow = rows.length + 1;
    rows.push({
      h: 20,
      cells: [{ v: 'Saturday and Sunday deliveries use the weekend rate. Each collection’s rate covers its first parcel; extra parcels = parcels collected − collections.', s: 'subtitle' }],
    });

    /* ----- Sheet 2: Summary ----- */
    const srows = [];
    srows.push({ h: 32, cells: [{ v: 'Earnings Summary', s: 'title' }, ...Array(5).fill({ s: 'title' })] });
    srows.push({ h: 22, cells: [{ v: sub, s: 'subtitle' }] });
    srows.push({ h: 8, cells: [] });
    const kv = (k, v, s = 'value') => srows.push({ h: 20, cells: [{ v: k, s: 'label' }, { v, s }] });
    kv('Period', `${fmtUK(from)} – ${fmtUK(to)}`);
    kv('Shifts worked', T.days, 'valueInt');
    kv('Parcels delivered (weekday)', T.deliveredWeekday, 'valueInt');
    kv('Parcels delivered (weekend)', T.deliveredWeekend, 'valueInt');
    kv('Collections completed', T.collections, 'valueInt');
    kv('Parcels collected', T.collected, 'valueInt');
    kv('Extra parcels', T.extras, 'valueInt');
    srows.push({ h: 8, cells: [] });
    kv('Weekday delivery pay', T.deliveryPayWeekday, 'valueMoney');
    kv('Weekend delivery pay', T.deliveryPayWeekend, 'valueMoney');
    kv('Collection pay', T.collectionPay, 'valueMoney');
    kv('Extra parcel pay', T.extraPay, 'valueMoney');
    srows.push({ h: 26, cells: [{ v: 'Total earnings', s: 'bigLabel' }, { v: T.total, s: 'bigMoney' }] });
    srows.push({ h: 14, cells: [] });
    srows.push({ h: 34, cells: ['Week commencing', 'Shifts', 'Delivered', 'Collections', 'Collected', 'Earnings'].map(v => ({ v, s: 'header' })) });
    const weeks = new Map();
    for (const e of list) {
      const m = mondayOf(e.date);
      if (!weeks.has(m)) weeks.set(m, []);
      weeks.get(m).push(e);
    }
    const wFirst = srows.length + 1;
    for (const [mon, wl] of weeks) {
      const w = totals(wl);
      srows.push({
        h: 19,
        cells: [
          { v: X.serial(mon), s: 'date' },
          { v: w.days, s: 'int' },
          { v: w.delivered, s: 'int' },
          { v: w.collections, s: 'int' },
          { v: w.collected, s: 'int' },
          { v: w.total, s: 'moneyBold' },
        ],
      });
    }
    const wLast = srows.length;
    const wsum = (col, v, s) => ({ f: `SUM(${col}${wFirst}:${col}${wLast})`, v, s });
    srows.push({
      h: 24,
      cells: [
        { v: 'Total', s: 'totLabel' },
        wsum('B', T.days, 'totInt'),
        wsum('C', T.delivered, 'totInt'),
        wsum('D', T.collections, 'totInt'),
        wsum('E', T.collected, 'totInt'),
        wsum('F', T.total, 'totMoney'),
      ],
    });

    const byRoute = new Map();
    for (const e of list) {
      if (!e.route) continue;
      if (!byRoute.has(e.route)) byRoute.set(e.route, []);
      byRoute.get(e.route).push(e);
    }
    if (byRoute.size) {
      srows.push({ h: 14, cells: [] });
      srows.push({ h: 34, cells: ['Route', 'Shifts', 'Delivered', 'Collections', 'Collected', 'Earnings'].map(v => ({ v, s: 'header' })) });
      const routeKeys = [...byRoute.keys()].sort((a, b) => a.localeCompare(b, 'en-GB', { numeric: true }));
      for (const r of routeKeys) {
        const w = totals(byRoute.get(r));
        srows.push({
          h: 19,
          cells: [
            { v: `Route ${r}`, s: 'text' },
            { v: w.days, s: 'int' },
            { v: w.delivered, s: 'int' },
            { v: w.collections, s: 'int' },
            { v: w.collected, s: 'int' },
            { v: w.total, s: 'moneyBold' },
          ],
        });
      }
    }

    return X.build(
      [
        {
          name: 'Daily Log',
          cols: COLS.map(c => c[2]),
          rows,
          merges: [`A1:${lastCol}1`, `A2:${lastCol}2`, `A${noteRow}:${lastCol}${noteRow}`],
          freeze: 4,
          landscape: true,
          printTitles: '$4:$4',
        },
        { name: 'Summary', cols: [28, 14, 12, 12, 12, 14], rows: srows, merges: ['A1:F1', 'A2:F2'] },
      ],
      { title: `DPD Earnings ${fmtUK(from)} – ${fmtUK(to)}`, author: state.settings.name.trim() || 'DPD Log' }
    );
  }

  async function exportRange(from, to, mode) {
    if (!entriesIn(from, to).length) {
      toast('No shifts in those dates');
      return;
    }
    const blob = reportWorkbook(from, to);
    const drvTag = state.settings.driverId.trim().replace(/[^A-Za-z0-9]+/g, '');
    const name = `DPD-earnings_${drvTag ? drvTag + '_' : ''}${fmtUK(from).replace(/\//g, '-')}_to_${fmtUK(to).replace(/\//g, '-')}.xlsx`;
    if (mode === 'download') {
      download(blob, name);
      toast('Excel file downloaded');
      return;
    }
    const res = await shareOrDownload(blob, name, 'DPD earnings');
    if (res === 'downloaded') toast('Excel file downloaded');
  }

  $('#shareXlsx').addEventListener('click', () => exportRange(range.from, range.to, 'share'));
  $('#downloadXlsx').addEventListener('click', () => exportRange(range.from, range.to, 'download'));

  /* ================= SETTINGS ================= */
  const RATE_KEYS = ['deliveryWeekday', 'deliveryWeekend', 'collection', 'extraParcel'];
  const rateText = r => {
    if (!r) return '';
    const s = String(+r.toFixed(3));
    const dec = (s.split('.')[1] || '').length;
    return dec <= 2 ? r.toFixed(2) : s;
  };

  render.settings = function renderSettings() {
    for (const k of RATE_KEYS) {
      const inp = $(`#rate-${k}`);
      if (document.activeElement !== inp) inp.value = rateText(state.rates[k]);
    }
    if (document.activeElement !== $('#set-name')) $('#set-name').value = state.settings.name;
    if (document.activeElement !== $('#set-driver')) $('#set-driver').value = state.settings.driverId;
    renderRouteList();
    const ps = state.settings.periodStart;
    $('#set-period').value = ps || '';
    $('#periodLabel').textContent = ps ? fmtDMY(ps) : 'Not set';
    $('#clearPeriod').hidden = !ps;
    const n = sortedDates().length;
    $('#dataNote').textContent = `${plural(n, 'shift')} stored on this phone only. Keep DPD Log on your Home Screen and make a backup now and then.`;
  };

  RATE_KEYS.forEach(k => {
    const inp = $(`#rate-${k}`);
    inp.addEventListener('input', () => {
      let v = inp.value.replace(',', '.').replace(/[^\d.]/g, '');
      const i = v.indexOf('.');
      if (i !== -1) v = v.slice(0, i + 1) + v.slice(i + 1).replace(/\./g, '').slice(0, 3);
      if (v !== inp.value) inp.value = v;
    });
    inp.addEventListener('change', () => {
      state.rates[k] = Math.round(num(inp.value) * 1000) / 1000;
      persist();
      inp.value = rateText(state.rates[k]);
      toast('Rates saved');
    });
    inp.addEventListener('keydown', e => { if (e.key === 'Enter') inp.blur(); });
  });

  [['#set-name', 'name', 'Name saved'], ['#set-driver', 'driverId', 'Driver number saved']].forEach(([sel, key, msg]) => {
    const inp = $(sel);
    inp.addEventListener('change', () => {
      state.settings[key] = inp.value.trim().slice(0, 40);
      inp.value = state.settings[key];
      persist();
      toast(state.settings[key] ? msg : 'Cleared');
    });
    inp.addEventListener('keydown', e => { if (e.key === 'Enter') inp.blur(); });
  });

  $('#set-period').addEventListener('change', e => {
    const v = e.target.value;
    state.settings.periodStart = isISO(v) ? v : '';
    persist();
    range = null;
    render.settings();
    toast(state.settings.periodStart ? 'Pay period saved' : 'Pay period cleared');
  });
  $('#clearPeriod').addEventListener('click', () => {
    state.settings.periodStart = '';
    persist();
    range = null;
    render.settings();
    toast('Pay period cleared');
  });

  $('#exportAll').addEventListener('click', () => {
    const all = sortedDates();
    if (!all.length) return toast('No shifts logged yet');
    exportRange(all[0], all[all.length - 1], 'share');
  });

  $('#backupBtn').addEventListener('click', async () => {
    const blob = new Blob([JSON.stringify({ app: 'dpd-log', exportedAt: new Date().toISOString(), ...state }, null, 2)], { type: 'application/json' });
    const res = await shareOrDownload(blob, `dpd-log-backup-${todayISO()}.json`, 'DPD Log backup');
    if (res === 'downloaded') toast('Backup downloaded');
  });

  $('#restoreBtn').addEventListener('click', () => $('#restoreInput').click());
  $('#restoreInput').addEventListener('change', async e => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    let data;
    try {
      data = normalise(JSON.parse(await file.text()));
    } catch (_) {
      toast('That file isn’t a DPD Log backup');
      return;
    }
    const n = Object.keys(data.entries).length;
    const ok = await confirmSheet({
      title: 'Restore backup?',
      message: `This replaces what’s on this phone with the backup (${plural(n, 'shift')}, plus its rates and settings).`,
      confirm: 'Restore',
    });
    if (!ok) return;
    state = data;
    persist();
    range = null;
    loadLogInputs();
    render.settings();
    toast(`Restored ${plural(n, 'shift')}`);
  });

  $('#wipeBtn').addEventListener('click', async () => {
    const n = sortedDates().length;
    if (!n) return toast('Nothing to delete');
    const ok = await confirmSheet({
      title: 'Delete all shifts?',
      message: `All ${plural(n, 'shift')} will be removed from this phone. Your rates and settings stay. Consider a backup first.`,
      confirm: 'Delete all',
      destructive: true,
    });
    if (!ok) return;
    state.entries = {};
    persist();
    loadLogInputs();
    render.settings();
    toast('All shifts deleted');
  });

  /* ================= ROUTES ================= */
  // Adds a route to Settings (if new) and returns its clean number, or '' if nothing valid was typed.
  function addRoute(typed) {
    const route = cleanRoute(typed);
    if (!route) {
      toast('Type a route number');
      return '';
    }
    if (state.settings.routes.includes(route)) {
      toast(`Route ${route} is already saved`);
      return route;
    }
    state.settings.routes.push(route);
    persist();
    toast(`Route ${route} added`);
    return route;
  }

  function renderRouteList() {
    const routes = state.settings.routes;
    $('#routeList').innerHTML =
      routes
        .map(
          r => `<div class="row"><span class="row-icon tint-orange"><svg class="ico" viewBox="0 0 24 24"><path d="M3 16.5v-10A1.5 1.5 0 0 1 4.5 5h8A1.5 1.5 0 0 1 14 6.5v10"/><path d="M14 9h3.6a1.5 1.5 0 0 1 1.2.6l1.9 2.6a1.5 1.5 0 0 1 .3.9v2.4a1 1 0 0 1-1 1h-1"/><path d="M9.2 16.5h5.6"/><circle cx="7" cy="17" r="2"/><circle cx="17" cy="17" r="2"/></svg></span><span class="row-title">Route ${escHTML(r)}</span><button class="icon-btn" data-remove-route="${escHTML(r)}" aria-label="Remove route ${escHTML(r)}"><svg class="ico" viewBox="0 0 24 24"><path d="M6 12h12"/></svg></button></div>`
        )
        .join('') +
      `<div class="row add-row"><span class="row-icon tint-fill"><svg class="ico" viewBox="0 0 24 24"><path d="M12 6v12M6 12h12"/></svg></span><input class="text-input left" id="newRoute" placeholder="${routes.length ? 'Add another route' : 'Add a route number'}" autocomplete="off" autocapitalize="characters" spellcheck="false" enterkeyhint="done" aria-label="New route number"><button class="chip-btn" id="addRouteBtn">Add</button></div>`;
  }

  function addRouteFromSettings() {
    const inp = $('#newRoute');
    if (!cleanRoute(inp.value)) {
      shake(inp.closest('.row'));
      return toast('Type a route number');
    }
    addRoute(inp.value);
    renderRouteList();
    $('#newRoute').focus();
  }

  $('#routeList').addEventListener('click', async e => {
    if (e.target.closest('#addRouteBtn')) return addRouteFromSettings();
    const rm = e.target.closest('[data-remove-route]');
    if (!rm) return;
    const r = rm.dataset.removeRoute;
    const ok = await confirmSheet({
      title: `Remove route ${r}?`,
      message: 'Shifts you’ve already logged on this route keep it.',
      confirm: 'Remove',
      destructive: true,
    });
    if (!ok) return;
    state.settings.routes = state.settings.routes.filter(x => x !== r);
    if (state.settings.lastRoute === r) state.settings.lastRoute = '';
    persist();
    renderRouteList();
    toast(`Route ${r} removed`);
  });
  $('#routeList').addEventListener('keydown', e => {
    if (e.key === 'Enter' && e.target.id === 'newRoute') {
      e.preventDefault();
      addRouteFromSettings();
    }
  });

  // Small sheet with one text box. Resolves to the text, or null if cancelled.
  function promptSheet({ title, message = '', placeholder = '', confirm = 'Add' }) {
    return new Promise(resolve => {
      const inp = $('#promptInput');
      $('#promptTitle').textContent = title;
      $('#promptMsg').textContent = message;
      inp.value = '';
      inp.placeholder = placeholder;
      const ok = $('#promptOk');
      const cancel = $('#promptCancel');
      ok.textContent = confirm;
      const done = v => {
        ok.onclick = cancel.onclick = inp.onkeydown = null;
        inp.blur();
        closeModal('#promptModal');
        resolve(v);
      };
      ok.onclick = () => done(inp.value);
      cancel.onclick = () => done(null);
      inp.onkeydown = e => { if (e.key === 'Enter') done(inp.value); };
      openModal('#promptModal');
      inp.focus(); // inside the tap, so iOS shows the keyboard
    });
  }

  /* ================= Boot ================= */
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') render[currentTab]();
  });

  loadLogInputs();
  go('log');

  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
  }

  // test hook (harmless in production)
  window.__dpdlog = { get state() { return state; }, reportWorkbook, pay, totals };
})();
