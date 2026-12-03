/* Irrimetría Panel — gestión de trabajos de telemetría (Juan Diego / Leandro). */
(function () {
  'use strict';
  const CFG = self.APP_CONFIG, G = self.Geo;
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
  const root = $('#root');
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ic = (n, sz) => `<svg class="i"${sz ? ` style="width:${sz}px;height:${sz}px"` : ''} viewBox="0 0 24 24" aria-hidden="true">${self.PICONS[n] || ''}</svg>`;
  const nf = (n, d = 0) => Number(n).toLocaleString('es-AR', { minimumFractionDigits: d, maximumFractionDigits: d });
  const fmtAng = a => nf(a, 1) + '°';
  const fmtM = m => m >= 1000 ? nf(m / 1000, 2) + ' km' : nf(m, 0) + ' m';
  const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  const ND = '<span class="nd">Sin cargar</span>';
  const MARK = '<svg viewBox="0 0 48 48" width="30" height="30" aria-hidden="true"><circle cx="24" cy="24" r="16.5" fill="none" stroke="currentColor" stroke-width="3"/><path d="M24 24 L24 9.5 A14.5 14.5 0 0 1 36.6 16.8 Z" fill="#11C7FF"/><line x1="24" y1="24" x2="38.3" y2="15.7" stroke="currentColor" stroke-width="3" stroke-linecap="round"/><line x1="24" y1="5" x2="24" y2="10" stroke="currentColor" stroke-width="3" stroke-linecap="round"/><circle cx="24" cy="24" r="3" fill="currentColor"/></svg>';
  const DEV = { IL: 'Icon Link', CVP: 'Commander VP', FC: 'Field Commander', AT: 'Aqua Trac', CL: 'Crop Link', WS: 'Weather Station' };
  const PAGE = 25;

  // ---------- estado ----------
  const P = {
    token: null, user: null, rows: [], loaded: false, loading: false, error: '', generado: null,
    view: 'res', filters: { q: '', periodo: '', cliente: '', instalador: '', dispositivo: '', estado: '' },
    sort: { key: 'fecha', dir: -1 }, page: 0, sel: null, drawer: false, photoCache: new Map(),
    collapsed: localStorage.getItem('panel_collapsed') === '1', saved: null
  };
  try { const s = JSON.parse(localStorage.getItem('panel_sesion') || 'null'); if (s && s.exp > Date.now()) { P.token = s.token; P.user = s.nombre; } } catch (e) {}

  let toastT;
  function toast(msg, kind = '', icon = 'check') {
    const t = $('#toast');
    t.innerHTML = `<div class="${kind}" role="status">${ic(icon, 16)}${esc(msg)}</div>`;
    clearTimeout(toastT); toastT = setTimeout(() => { t.innerHTML = ''; }, 2600);
  }
  async function copy(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch (e) {
      const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select();
      let ok = false; try { ok = document.execCommand('copy'); } catch (e2) {} ta.remove(); return ok;
    }
  }

  // ---------- servidor ----------
  // Dentro del Apps Script (HtmlService) se habla directo con el servidor; en GitHub, por fetch.
  const GAS = !!(self.google && google.script && google.script.run);
  function apiGas(body, ms) {
    return new Promise(res => {
      const t = setTimeout(() => res({ ok: false, error: 'El servidor tardó demasiado en responder.' }), ms);
      google.script.run.withSuccessHandler(r => { clearTimeout(t); res(r || { ok: false, error: 'El servidor respondió algo inesperado.' }); })
        .withFailureHandler(() => { clearTimeout(t); res({ ok: false, red: true, error: 'No se pudo conectar con el servidor. Revisá la conexión.' }); })
        .panelApi(body);
    });
  }
  async function api(body, ms = 30000) {
    if (GAS) return apiGas(body, ms);
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), ms);
    try {
      const r = await fetch(CFG.appsScriptUrl, { method: 'POST', redirect: 'follow', signal: ctl.signal, headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body) });
      const txt = await r.text();
      try { return JSON.parse(txt); } catch (e) { return { ok: false, error: 'El servidor respondió algo inesperado.' }; }
    } catch (e) {
      return { ok: false, red: true, error: e.name === 'AbortError' ? 'El servidor tardó demasiado en responder.' : 'No se pudo conectar con el servidor. Revisá la conexión.' };
    } finally { clearTimeout(t); }
  }
  // Si la sesión vence, se vuelve a entrar solo con el nombre que ya eligió.
  async function sessionExpired() {
    P.token = null; localStorage.removeItem('panel_sesion');
    const n = localStorage.getItem('panel_nombre');
    if (n && (await entrar(n)).ok) return load();
    renderLogin();
  }

  // ---------- datos ----------
  const photoId = url => { const m = String(url || '').match(/\/d\/([\w-]{10,})/) || String(url || '').match(/[?&]id=([\w-]{10,})/); return m ? m[1] : null; };
  const numOr = v => (v === '' || v == null || isNaN(Number(v))) ? null : Number(v);
  function toRows(cols, filas) {
    const ix = {}; cols.forEach((c, i) => { ix[c] = i; });
    return filas.map(f => {
      const g = (...names) => { for (const n of names) if (ix[n] != null && f[ix[n]] !== '' && f[ix[n]] != null) return f[ix[n]]; return ''; };
      const pt = k => {
        const lat = numOr(g(k + ' lat')), lon = numOr(g(k + ' lon'));
        return lat == null || lon == null ? null : { lat, lon, acc: numOr(g(k + ' precisión (m)')), met: g(k + ' método') };
      };
      const devRaw = String(g('Dispositivo'));
      const code = devRaw.startsWith('Otro:') ? 'Otro' : devRaw;
      const fotos = [];
      const addF = (cell, label) => String(cell || '').split('\n').forEach((u, i, arr) => { const id = photoId(u); if (id) fotos.push({ id, label: arr.length > 1 ? `${label} ${i + 1}` : label }); });
      addF(g('Foto serial'), 'Etiqueta serial'); addF(g('Foto tablero'), 'Tablero'); addF(g('Fotos GPS'), 'Pantalla GPS');
      const fotoBorrada = /Foto eliminada/.test(String(g('Foto serial')) + String(g('Foto tablero')) + String(g('Fotos GPS')));
      const fechaStr = g('Fecha trabajo', 'Recibido');
      const estadoTxt = String(g('Estado'));
      return {
        id: String(g('ID')), fecha: fechaStr ? new Date(fechaStr) : null, instalador: String(g('Instalador')), acomp: String(g('Acompañante')),
        cliente: String(g('Cliente')), campo: String(g('Campo')), pivote: String(g('Pivote')), equipo: String(g('Nº de equipo')),
        tipo: String(g('Tipo de trabajo')), dev: code, devLabel: DEV[code] ? `${DEV[code]} (${code})` : devRaw,
        serial: String(g('Número de serie')), serialOrigen: String(g('Origen serial')), tablero: String(g('Modelo de tablero', 'Modelo de panel')), nroPanel: String(g('Nº de panel')),
        config: String(g('Configuración del equipo')), caudal: g('Caudal de cartilla (m3/h)'), lamina: g('Lámina mínima (mm)'), horas: g('Horas vuelta al 100%'),
        tension: g('Tensión de panel (V)'), presPanel: g('Presión de panel (bar)'), presMan: g('Presión de manómetro (bar)'),
        centro: pt('Centro'), calle: pt('Calle'), voladizo: pt('Voladizo'), sinCalle: String(g('Calle método')) === 'Sin calle',
        anguloPanel: numOr(g('Ángulo panel (°)')), detenido: String(g('Pivote detenido')), a0: numOr(g('Panel 0 (°)')), camino: numOr(g('Camino del pivot (°)')),
        dV: numOr(g('Distancia centro-voladizo (m)')), dC: numOr(g('Distancia centro-calle (m)')), advert: String(g('Advertencias')),
        fotos, fotoBorrada, estado: estadoTxt === 'Dado de alta' ? 'ok' : 'pend', fechaAlta: g('Fecha de alta'), altaPor: String(g('Alta marcada por'))
      };
    });
  }
  async function load(silent) {
    if (P.loading) return;
    P.loading = true; P.error = '';
    if (!silent) renderShell();
    const r = await api({ action: 'panel_datos', token: P.token }, 45000);
    P.loading = false;
    if (r.sesion === false) return sessionExpired();
    if (!r.ok) { P.error = r.error || 'No se pudieron cargar los datos.'; renderShell(); return; }
    P.rows = toRows(r.cols, r.filas); P.loaded = true; P.generado = new Date();
    renderShell();
  }

  // ---------- métricas ----------
  const startOfWeek = d => { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };
  const inPeriod = (r, p) => {
    if (!p || !r.fecha) return !p;
    const now = new Date();
    if (p === 'mes') return r.fecha.getFullYear() === now.getFullYear() && r.fecha.getMonth() === now.getMonth();
    if (p === 'semana') return r.fecha >= startOfWeek(now);
    if (p === '30') return r.fecha >= new Date(now - 30 * 864e5);
    return true;
  };
  // Un equipo = un número de serie distinto (si falta el serial, cuenta el trabajo).
  const equipos = rows => new Set(rows.map(r => r.serial ? 'S' + r.serial : 'T' + r.id)).size;
  function metrics() {
    const rows = P.rows;
    const now = new Date();
    return {
      trabajos: rows.length, equipos: equipos(rows),
      mes: equipos(rows.filter(r => inPeriod(r, 'mes'))), semana: equipos(rows.filter(r => inPeriod(r, 'semana'))),
      pend: rows.filter(r => r.estado === 'pend').length,
      mesLabel: now.toLocaleDateString('es-AR', { month: 'long', year: 'numeric' }),
      semLabel: `Desde el lunes ${startOfWeek(now).toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit' })}`
    };
  }
  const countBy = (rows, key, uniq) => {
    const m = new Map();
    rows.forEach(r => { const k = r[key] || 'Sin dato'; if (!m.has(k)) m.set(k, []); m.get(k).push(r); });
    return Array.from(m.entries()).map(([k, rs]) => [k, uniq ? equipos(rs) : rs.length]).sort((a, b) => b[1] - a[1]);
  };

  // ---------- filtros ----------
  function filtered() {
    const f = P.filters, q = norm(f.q);
    let rs = P.rows.filter(r =>
      inPeriod(r, f.periodo) &&
      (!f.cliente || r.cliente === f.cliente) && (!f.instalador || r.instalador === f.instalador) &&
      (!f.dispositivo || r.dev === f.dispositivo) && (!f.estado || r.estado === f.estado) &&
      (!q || norm([r.cliente, r.campo, r.pivote, r.equipo, r.serial, r.instalador, r.tablero].join(' ')).includes(q)));
    const k = P.sort.key, d = P.sort.dir;
    const val = r => k === 'fecha' ? (r.fecha ? r.fecha.getTime() : 0) : norm(r[k]);
    rs.sort((a, b) => (val(a) > val(b) ? 1 : val(a) < val(b) ? -1 : 0) * d);
    return rs;
  }
  const FL = { periodo: { mes: 'Este mes', semana: 'Esta semana', '30': 'Últimos 30 días' }, estado: { pend: 'Pendiente de alta', ok: 'Dado de alta' } };
  const filterLabel = (k, v) => ({ periodo: 'Período', cliente: 'Cliente', instalador: 'Instalador', dispositivo: 'Dispositivo', estado: 'Estado' }[k] + ': ' + ((FL[k] && FL[k][v]) || (k === 'dispositivo' && DEV[v]) || v));
  function setFilters(obj) { P.filters = Object.assign({ q: '', periodo: '', cliente: '', instalador: '', dispositivo: '', estado: '' }, obj); P.page = 0; }

  // ---------- render ----------
  async function entrar(nombre) {
    const r = await api({ action: 'panel_login', nombre });
    if (!r.ok) return r;
    P.token = r.token; P.user = r.nombre;
    localStorage.setItem('panel_nombre', r.nombre);
    localStorage.setItem('panel_sesion', JSON.stringify({ token: r.token, nombre: r.nombre, exp: Date.now() + (r.venceEnSeg || 21600) * 1000 - 60000 }));
    return r;
  }
  async function renderLogin(msg, err) {
    root.innerHTML = `<main class="login"><div class="box">
      <div class="brand"><span style="color:#082B4D">${MARK}</span>Irrimetría Panel</div>
      <h1>¿Quién sos?</h1><p>Elegí tu nombre para entrar al panel de telemetría.</p>
      <div class="who" id="who"><div class="skel" style="height:52px"></div><div class="skel" style="height:52px"></div></div>
      ${err ? `<div class="err" role="alert">${ic('circle-alert', 16)}${esc(err)}</div>` : ''}${msg ? `<div class="info">${esc(msg)}</div>` : ''}
    </div></main>`;
    const r = await api({ action: 'panel_nombres' });
    const who = $('#who'); if (!who) return;
    if (!r.ok) { who.innerHTML = `<div class="err" role="alert">${ic('circle-alert', 16)}${esc(r.error || 'No se pudo conectar con el servidor.')}</div><button class="btn sec" data-login-retry>Reintentar</button>`; $('[data-login-retry]').onclick = () => renderLogin(); return; }
    who.innerHTML = r.nombres.map(n => `<button class="who-b" data-n="${esc(n)}"><span class="av">${esc(n.split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase())}</span>${esc(n)}${ic('chevron-right')}</button>`).join('');
    $$('.who-b').forEach(b => b.addEventListener('click', async () => {
      $$('.who-b').forEach(x => { x.disabled = true; });
      b.lastElementChild.outerHTML = '<span class="spinner dark"></span>';
      const res = await entrar(b.dataset.n);
      if (!res.ok) return renderLogin('', res.error || 'No se pudo ingresar.');
      P.view = 'res'; renderShell(); load();
    }));
  }

  function shellHTML(title, body, extraTop = '') {
    const pend = P.rows.filter(r => r.estado === 'pend').length;
    const ini = (P.user || '?').split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase();
    const ago = P.generado ? Math.max(0, Math.round((Date.now() - P.generado) / 60000)) : null;
    return `<div class="app${P.collapsed ? ' collapsed' : ''}">
      <nav class="side" aria-label="Secciones">
        <div class="logo">${MARK}<div class="logo-t">Irrimetría <span>Panel</span></div></div>
        <button class="nav${P.view === 'res' ? ' on' : ''}" data-a="nav" data-v="res" title="Resumen">${ic('layout-dashboard')}<span class="lbl">Resumen</span></button>
        <button class="nav${P.view !== 'res' ? ' on' : ''}" data-a="nav" data-v="tra" title="Trabajos realizados">${ic('list-checks')}<span class="lbl">Trabajos realizados</span>${pend ? `<span class="cnt num" aria-label="${pend} pendientes de alta">${pend}</span>` : ''}</button>
        <div class="grow"></div>
        <button class="side-btn" data-a="collapse" title="${P.collapsed ? 'Expandir menú' : 'Contraer menú'}">${ic(P.collapsed ? 'panel-left-open' : 'panel-left-close')}<span class="lbl">Contraer menú</span></button>
        <button class="side-btn" data-a="logout" title="Cambiar de usuario">${ic('log-out')}<span class="lbl">Cambiar de usuario</span></button>
        <div class="user"><span class="av">${esc(ini)}</span><div class="user-t">${esc(P.user || '')}<small>Irrisur, telemetría</small></div></div>
      </nav>
      <main class="main">
        <header class="top">${extraTop}<h1>${esc(title)}</h1>
          <span class="sync">${P.loading ? '<span class="spinner dark"></span>Actualizando…' : ago == null ? '' : `${ic('cloud-check', 16)}Actualizado ${ago < 1 ? 'recién' : `hace ${ago} min`}`}</span>
          <button class="btn sec" data-a="reload" ${P.loading ? 'disabled' : ''}>${ic('refresh-cw', 16)}Actualizar</button></header>
        <div class="scroll" id="scroll"><div class="content">${body}</div></div>
      </main></div>`;
  }

  function errorBanner() {
    return P.error ? `<div class="banner err" role="alert">${ic(P.error.includes('conectar') ? 'wifi-off' : 'circle-alert')}${esc(P.error)}<button class="btn sec" data-a="reload">Reintentar</button></div>` : '';
  }

  function renderShell() {
    if (!P.token) return renderLogin();
    if (P.view === 'full') return renderFull();
    const html = P.view === 'res' ? shellHTML('Resumen', resumenHTML()) : shellHTML('Trabajos realizados', trabajosHTML());
    root.innerHTML = html;
    if (P.view === 'tra') { renderTable(); restoreScroll(); }
    if (P.drawer) openDrawer(P.sel, true);
  }

  // Resumen
  function resumenHTML() {
    if (!P.loaded) return errorBanner() + `<div class="kpis">${'<div class="card kpi"><div class="skel" style="height:14px;width:60%"></div><div class="skel" style="height:30px;width:40%;margin-top:10px"></div><div class="skel" style="height:12px;width:50%;margin-top:8px"></div></div>'.repeat(4)}</div>
      <div class="grid2">${'<div class="card" style="height:220px;padding:16px"><div class="skel" style="height:14px;width:40%"></div></div>'.repeat(2)}</div>`;
    if (!P.rows.length) return errorBanner() + `<div class="card empty">${ic('list-checks', 28)}<b>Todavía no llegaron trabajos</b>Cuando los instaladores envíen el primero desde la app, va a aparecer acá.</div>`;
    const m = metrics();
    const kpi = (lab, v, sub, icon, filt, cls = '') => `<button class="card kpi ${cls}" data-a="kpi" data-f='${esc(JSON.stringify(filt))}'><span class="k-h">${lab}<span class="k-i">${ic(icon, 16)}</span></span><span class="k-v num">${v}</span><span class="k-s">${sub}</span></button>`;
    const bars = (items, key, total) => { const mx = Math.max(1, ...items.map(x => x[1])); return items.map(([k, v]) => `<button class="bar" data-a="bar" data-k="${key}" data-v="${esc(k)}" title="Ver trabajos de ${esc(DEV[k] || k)}"><span>${esc(DEV[k] || k)}</span><span class="tr"><i style="width:${(v / mx * 100).toFixed(0)}%"></i></span><b class="num">${v}</b></button>`).join(''); };
    const recent = P.rows.slice().sort((a, b) => (b.fecha || 0) - (a.fecha || 0)).slice(0, 8);
    return errorBanner() + `
      <div class="kpis">
        ${kpi('Equipos activados', nf(m.equipos), `En ${nf(m.trabajos)} trabajos realizados`, 'cpu', {})}
        ${kpi('Activaciones del mes', nf(m.mes), m.mesLabel.charAt(0).toUpperCase() + m.mesLabel.slice(1), 'calendar', { periodo: 'mes' })}
        ${kpi('Activaciones de la semana', nf(m.semana), m.semLabel, 'clock', { periodo: 'semana' })}
        ${kpi('Pendientes de alta en Valmont', nf(m.pend), m.pend ? `Revisar pendientes ${ic('chevron-right', 14)}` : 'Todo dado de alta', m.pend ? 'triangle-alert' : 'circle-check', { estado: 'pend' }, 'alert' + (m.pend ? '' : ' zero'))}
      </div>
      <div class="grid2">
        <section class="card"><div class="c-h"><h2>Trabajos por instalador</h2><small>Total: ${nf(m.trabajos)}</small></div><div class="bars">${bars(countBy(P.rows, 'instalador'), 'instalador')}</div></section>
        <section class="card"><div class="c-h"><h2>Equipos activados por dispositivo</h2><small>Total: ${nf(m.equipos)}</small></div><div class="bars">${bars(countBy(P.rows, 'dev', true), 'dispositivo')}</div></section>
      </div>
      <section class="card"><div class="c-h"><h2>Últimos trabajos recibidos</h2><button class="btn ghost" data-a="nav" data-v="tra">Ver todos${ic('chevron-right', 16)}</button></div>
        <div class="tbl-wrap" style="max-height:none;margin-top:6px">${tableHTML(recent, false)}</div></section>`;
  }

  // Trabajos
  function opts(key, values, label) {
    const cur = P.filters[key];
    return `<label class="sel"><span class="sr">${label}</span><select data-f="${key}" class="${cur ? 'on' : ''}"><option value="">${label}: todos</option>${values.map(([v, t]) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>${ic('chevron-down', 16)}</label>`;
  }
  function trabajosHTML() {
    if (!P.loaded) return errorBanner() + `<section class="card" style="padding:16px">${'<div class="skel" style="height:38px;margin:8px 0"></div>'.repeat(8)}</section>`;
    const uniq = k => Array.from(new Set(P.rows.map(r => r[k]).filter(Boolean))).sort((a, b) => a.localeCompare(b, 'es'));
    return errorBanner() + `<section class="card" id="tcard">
      <div class="toolbar">
        <label class="search">${ic('search')}<span class="sr">Buscar</span><input id="q" type="search" placeholder="Buscar cliente, pivote, equipo, serie…" value="${esc(P.filters.q)}"></label>
        ${opts('periodo', [['semana', 'Esta semana'], ['mes', 'Este mes'], ['30', 'Últimos 30 días']], 'Período')}
        ${opts('cliente', uniq('cliente').map(v => [v, v]), 'Cliente')}
        ${opts('instalador', uniq('instalador').map(v => [v, v]), 'Instalador')}
        ${opts('dispositivo', uniq('dev').map(v => [v, DEV[v] ? `${v}, ${DEV[v]}` : v]), 'Dispositivo')}
        ${opts('estado', [['pend', 'Pendiente de alta'], ['ok', 'Dado de alta']], 'Estado')}
      </div>
      <div class="fbar" id="fbar"></div>
      <div class="tbl-wrap" id="tbl"></div>
      <div class="pager" id="pager"></div></section>`;
  }
  const CHIP = { pend: `<span class="chip pend">${ic('clock')}Pendiente de alta</span>`, ok: `<span class="chip ok">${ic('circle-check')}Dado de alta</span>` };
  const fdate = d => d ? d.toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '';
  const ftime = d => d ? d.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false }) : '';
  function tableHTML(rows, sortable = true) {
    const cols = [['fecha', 'Fecha'], ['cliente', 'Cliente y establecimiento'], ['pivote', 'Pivote'], ['instalador', 'Instalador'], ['tipo', 'Trabajo'], ['dev', 'Dispositivo'], ['serial', 'Serie'], ['estado', 'Alta en Valmont']];
    const head = cols.map(([k, t]) => {
      if (!sortable) return `<th class="nosort">${t}</th>`;
      const on = P.sort.key === k;
      return `<th class="${on ? 'sorted' : ''}" aria-sort="${on ? (P.sort.dir > 0 ? 'ascending' : 'descending') : 'none'}"><button data-a="sort" data-k="${k}">${t}${ic(on ? (P.sort.dir > 0 ? 'arrow-up' : 'arrow-down') : 'arrow-up-down')}</button></th>`;
    }).join('') + '<th class="nosort"><span class="sr">Abrir</span></th>';
    const body = rows.map(r => `<tr tabindex="0" data-a="open" data-id="${esc(r.id)}" class="${P.drawer && P.sel === r.id ? 'cur' : ''}">
      <td class="num">${fdate(r.fecha)}<span class="sub">${ftime(r.fecha)}</span></td>
      <td><b>${esc(r.cliente) || ND}</b><span class="sub">${esc(r.campo)}</span></td>
      <td>${esc(r.pivote) || ND}<span class="sub num">${esc(r.equipo)}</span></td>
      <td>${esc(r.instalador)}${r.acomp ? `<span class="sub">con ${esc(r.acomp)}</span>` : ''}</td>
      <td>${esc(r.tipo) || '<span class="nd">-</span>'}</td>
      <td><span class="chip dev">${esc(r.dev)}</span></td>
      <td class="num">${esc(r.serial) || ND}</td>
      <td>${CHIP[r.estado]}</td><td class="go">${ic('chevron-right')}</td></tr>`).join('');
    return `<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
  }
  function renderTable() {
    const rs = filtered();
    const pages = Math.max(1, Math.ceil(rs.length / PAGE));
    if (P.page >= pages) P.page = pages - 1;
    const pageRows = rs.slice(P.page * PAGE, (P.page + 1) * PAGE);
    const active = Object.entries(P.filters).filter(([k, v]) => v && k !== 'q');
    $('#fbar').innerHTML = `<span class="res-n num">${rs.length === P.rows.length ? `${nf(rs.length)} trabajos` : `${nf(rs.length)} de ${nf(P.rows.length)} trabajos`}</span>
      ${active.map(([k, v]) => `<span class="fchip">${esc(filterLabel(k, v))}<button data-a="unf" data-k="${k}" aria-label="Quitar filtro ${esc(filterLabel(k, v))}">${ic('x')}</button></span>`).join('')}
      ${active.length || P.filters.q ? `<button class="btn ghost" data-a="clear">${ic('filter-x', 16)}Limpiar filtros</button>` : ''}`;
    $('#tbl').innerHTML = rs.length ? tableHTML(pageRows) : `<div class="empty">${ic('search', 28)}<b>Ningún trabajo coincide con los filtros</b>Probá con otra búsqueda o limpiá los filtros.<button class="btn sec" data-a="clear">${ic('filter-x', 16)}Limpiar filtros</button></div>`;
    $('#pager').innerHTML = rs.length > PAGE ? `<span class="num">Mostrando ${P.page * PAGE + 1} a ${Math.min(rs.length, (P.page + 1) * PAGE)} de ${nf(rs.length)}</span>
      <span style="display:flex;gap:8px"><button class="btn sec" data-a="pg" data-d="-1" ${P.page === 0 ? 'disabled' : ''}>${ic('chevron-left', 16)}Anterior</button><button class="btn sec" data-a="pg" data-d="1" ${P.page >= pages - 1 ? 'disabled' : ''}>Siguiente${ic('chevron-right', 16)}</button></span>` : '';
    $$('select[data-f]').forEach(s => s.classList.toggle('on', !!P.filters[s.dataset.f]));
  }
  function saveScroll() { const t = $('#tbl'), s = $('#scroll'); P.saved = { t: t ? t.scrollTop : 0, s: s ? s.scrollTop : 0 }; }
  function restoreScroll() { if (!P.saved) return; const t = $('#tbl'), s = $('#scroll'); if (t) t.scrollTop = P.saved.t; if (s) s.scrollTop = P.saved.s; }

  // ---------- ficha ----------
  const cpBtn = (val, label) => val == null || val === '' ? '' : `<button class="cp" data-a="copy" data-v="${esc(val)}" aria-label="Copiar ${esc(label)}">${ic('copy')}Copiar</button>`;
  const kvRow = (dt, dd, copyVal, label, sub) => `<dt>${dt}</dt><dd>${dd === '' || dd == null ? ND : `${esc(dd)}${sub ? `<span class="s">${esc(sub)}</span>` : ''}`}</dd><span class="cps">${dd === '' || dd == null || label === null ? '' : cpBtn(copyVal != null ? copyVal : dd, label || dt)}</span>`;
  const unit = (v, u) => v === '' || v == null ? '' : `${String(v).replace('.', ',')} ${u}`;
  function coordRow(name, p, extraNoCalle) {
    if (!p) return `<dt>${name}</dt><dd>${extraNoCalle ? '<span class="nd">Sin calle de acceso</span>' : ND}</dd><span></span>`;
    const lat = p.lat.toFixed(6), lon = p.lon.toFixed(6);
    const prec = p.acc != null ? `±${nf(p.acc, 1)} m, ${p.met || 'GPS'}` : (p.met || '');
    return `<dt>${name}</dt><dd class="num">${lat}, ${lon}<span class="s">${esc(prec)}</span></dd><span class="cps"><button class="cp" data-a="copy" data-v="${lat}" aria-label="Copiar latitud de ${name}">${ic('copy')}Lat</button><button class="cp" data-a="copy" data-v="${lon}" aria-label="Copiar longitud de ${name}">${ic('copy')}Lon</button><a class="cp" href="https://www.google.com/maps?q=${lat},${lon}" target="_blank" rel="noopener" aria-label="Ver ${name} en Google Maps">${ic('map-pin')}Maps</a></span>`;
  }
  function resultTiles(r) {
    const tile = (lab, v) => v == null ? `<div class="rt na"><div><small>${lab}</small><b>${lab === 'Camino del pivot' && r.sinCalle ? 'Sin calle' : 'Sin calcular'}</b></div></div>`
      : `<div class="rt"><div><small>${lab}</small><b class="num">${fmtAng(v)}</b></div><button class="cp" data-a="copy" data-v="${v.toFixed(1)}" aria-label="Copiar ${lab}">${ic('copy')}Copiar</button></div>`;
    return `<div class="res2">${tile('Panel 0', r.a0)}${tile('Camino del pivot', r.camino)}</div>`;
  }
  function photosHTML(r) {
    if (!r.fotos.length) return `<p style="margin:10px 0 0;color:var(--muted)">${r.fotoBorrada ? 'Las fotos se eliminaron por antigüedad (más de 6 meses).' : 'Sin fotos.'}</p>`;
    return `<div class="thumbs">${r.fotos.map((f, i) => `<button class="th" data-a="photo" data-i="${i}" aria-label="Ver foto: ${esc(f.label)}"><span class="im" data-thumb="${esc(f.id)}"><span class="spinner dark"></span></span><span>${esc(f.label)}</span></button>`).join('')}</div>`;
  }
  function blocksDevice(r) {
    const hasTab = r.dev === 'CVP' || r.dev === 'FC' || r.tablero;
    return `<section class="blk"><h3>${ic('cpu', 16)}Dispositivo</h3><dl class="kv">
      <dt>Tipo</dt><dd>${esc(r.devLabel)}</dd><span></span>${kvRow('Número de serie', r.serial, null, 'número de serie', /IA|servidor|Pendiente/.test(r.serialOrigen) ? r.serialOrigen : '')}
      ${hasTab ? kvRow('Modelo de tablero', r.tablero, null, 'modelo de tablero') + kvRow('Nº de panel', r.nroPanel, null, 'número de panel') : ''}</dl>${photosHTML(r)}</section>`;
  }
  function blocksCoords(r) {
    return `<section class="blk"><h3>${ic('map-pin', 16)}Coordenadas</h3><dl class="kv">
      ${coordRow('Centro', r.centro)}${coordRow('Calle', r.calle, r.sinCalle)}${coordRow('Voladizo', r.voladizo)}
      ${kvRow('Ángulo del panel', r.anguloPanel == null ? '' : nf(r.anguloPanel, 1) + '°', r.anguloPanel == null ? null : String(r.anguloPanel), 'ángulo del panel', r.detenido ? `Pivote detenido: ${r.detenido.toLowerCase()}` : '')}</dl></section>`;
  }
  function blocksId(r) {
    return `<section class="blk"><h3>${ic('user', 16)}Identificación</h3><dl class="kv">
      ${kvRow('Cliente', r.cliente)}${kvRow('Establecimiento', r.campo)}${kvRow('Pivote', r.pivote)}${kvRow('Nº de equipo', r.equipo, null, 'número de equipo')}
      ${kvRow('Fecha del trabajo', r.fecha ? `${fdate(r.fecha)}, ${ftime(r.fecha)}` : '', null, null)}${kvRow('Instaladores', [r.instalador, r.acomp].filter(Boolean).join(' y '), null, null)}${kvRow('Tipo de trabajo', r.tipo, null, null)}</dl></section>`;
  }
  function blocksDocs(r) {
    return `<section class="blk"><h3>${ic('file-text', 16)}Datos del equipo y carta de aspersión</h3><dl class="kv">
      ${kvRow('Configuración', r.config)}${kvRow('Caudal de cartilla', unit(r.caudal, 'm³/h'), r.caudal, 'caudal')}${kvRow('Lámina mínima', unit(r.lamina, 'mm'), r.lamina, 'lámina')}${kvRow('Horas vuelta al 100%', unit(r.horas, 'h'), r.horas, 'horas por vuelta')}
      ${kvRow('Tensión de panel', unit(r.tension, 'V'), r.tension, 'tensión')}${kvRow('Presión de panel', unit(r.presPanel, 'bar'), r.presPanel, 'presión de panel')}${kvRow('Presión de manómetro', unit(r.presMan, 'bar'), r.presMan, 'presión de manómetro')}</dl>
      <p style="margin:10px 0 0;color:var(--muted)">Carta de aspersión: <span class="nd">sin cargar</span></p></section>`;
  }
  const altaBox = r => r.estado === 'ok' ? `<div class="okbox">${ic('circle-check')}Dado de alta en Valmont${r.fechaAlta ? ` el ${fdate(new Date(r.fechaAlta))}` : ''}${r.altaPor ? ` por ${esc(r.altaPor)}` : ''}</div>` : '';
  const warnBox = r => r.advert ? `<div class="warnbox">${ic('triangle-alert')}<div>${esc(r.advert).replace(/\n/g, '<br>')}</div></div>` : '';

  function openDrawer(id, keep) {
    const r = P.rows.find(x => x.id === id); if (!r) return;
    if (!keep) saveScroll();
    P.sel = id; P.drawer = true;
    closeDrawerDom();
    document.body.insertAdjacentHTML('beforeend', `<div class="veil" data-a="close"></div>
      <aside class="drawer" role="dialog" aria-modal="true" aria-labelledby="d-t">
        <div class="d-h"><div style="flex:1;min-width:0"><div class="d-tags">${CHIP[r.estado]}<span class="chip dev">${esc(r.dev)}</span></div>
          <h2 id="d-t">${esc([r.pivote, r.campo].filter(Boolean).join(', ') || 'Trabajo sin identificar')}</h2>
          <p>${esc([r.cliente, r.equipo && 'Equipo ' + r.equipo, `Cargado por ${r.instalador}`].filter(Boolean).join('. '))}</p></div>
          <button class="icn" data-a="expand" aria-label="Ampliar ficha" title="Ampliar">${ic('maximize-2')}</button>
          <button class="icn" data-a="close" aria-label="Cerrar ficha" title="Cerrar (Esc)">${ic('x')}</button></div>
        <div class="d-b">${altaBox(r)}${resultTiles(r)}${warnBox(r)}${blocksDevice(r)}${blocksCoords(r)}${blocksId(r)}${blocksDocs(r)}</div>
        ${r.estado === 'pend' ? `<div class="d-f"><button class="btn okb" data-a="alta">${ic('circle-check')}Marcar como dado de alta</button></div>` : ''}
      </aside>`);
    $$('tbody tr').forEach(tr => tr.classList.toggle('cur', tr.dataset.id === id));
    loadThumbs(r);
    setTimeout(() => { const b = $('.drawer [data-a="close"]'); b && b.focus(); }, 30);
  }
  function closeDrawerDom() { $$('.veil, .drawer').forEach(e => e.remove()); }
  function closeDrawer() {
    const id = P.sel; P.drawer = false; closeDrawerDom();
    $$('tbody tr').forEach(tr => tr.classList.remove('cur'));
    const tr = id && $(`tbody tr[data-id="${CSS.escape(id)}"]`); tr && tr.focus({ preventScroll: true });
  }

  function renderFull() {
    const r = P.rows.find(x => x.id === P.sel); if (!r) { P.view = 'tra'; return renderShell(); }
    const back = `<button class="btn ghost" data-a="back">${ic('chevron-left', 16)}Volver a la tabla</button>`;
    let schem = '';
    if (r.centro && r.voladizo && r.a0 != null) {
      const cfg = r.config.match(/(\d+)\s*tramos?.*?x\s*(\d+(?:[.,]\d+)?)\s*m.*?voladizo\s*(?:de\s*)?(\d+(?:[.,]\d+)?)/i);
      const largo = cfg ? (+cfg[1]) * parseFloat(cfg[2].replace(',', '.')) + parseFloat(cfg[3].replace(',', '.')) : null;
      schem = `<section class="card schem">${schematicSVG(r)}<div style="display:flex;flex-direction:column;gap:10px">
        <div class="stat"><small>Centro a voladizo</small><b class="num">${r.dV != null ? fmtM(r.dV) : ND}</b>${largo ? `<span class="s">Según la configuración cargada: ${fmtM(largo)}</span>` : ''}</div>
        <div class="stat"><small>Centro a calle</small><b class="num">${r.dC != null ? fmtM(r.dC) : (r.sinCalle ? '<span class="nd">Sin calle</span>' : ND)}</b></div>
        <div class="stat"><small>Ángulo del panel</small><b class="num">${r.anguloPanel != null ? nf(r.anguloPanel, 1) + '°' : ND}</b>${r.detenido ? `<span class="s">Pivote detenido: ${esc(r.detenido.toLowerCase())}</span>` : ''}</div></div></section>`;
    } else schem = `<section class="card empty">${ic('map-pin', 26)}<b>Faltan coordenadas para dibujar el esquema</b></section>`;
    const title = [r.pivote, r.campo].filter(Boolean).join(', ') || 'Trabajo';
    const altaBtn = r.estado === 'pend' ? `<button class="btn okb" data-a="alta">${ic('circle-check')}Marcar como dado de alta</button>` : CHIP.ok;
    root.innerHTML = shellHTML(title, `${altaBox(r)}${warnBox(r)}<div class="full"><div class="col">${resultTiles(r)}${schem}${blocksId(r)}</div><div class="col">${blocksCoords(r)}${blocksDevice(r)}${blocksDocs(r)}</div></div>`, back).replace('<span class="sync">', `${altaBtn}<span class="sync">`);
    loadThumbs(r);
  }

  // Esquema del pivote: misma representación que la app de instaladores.
  function schematicSVG(r) {
    const C = r.centro, V = r.voladizo, A = r.calle;
    const rv = G.bearing(C, V), dV = G.distance(C, V);
    const hasCalle = !!A && r.camino != null;
    const dA = hasCalle ? G.distance(C, A) : 0, ra = hasCalle ? G.bearing(C, A) : 0;
    const a0 = r.a0, cam = r.camino;
    const lv = G.toLocal(C, V), la = hasCalle ? G.toLocal(C, A) : { x: 0, y: 0 };
    const W = 340, H = 330, cx = 170, cy = 178, maxR = 108;
    const R = Math.max(dV, 1), k = maxR / Math.max(R, dA, 1);
    const Pt = (b, rr) => [cx + rr * Math.sin(b * Math.PI / 180), cy - rr * Math.cos(b * Math.PI / 180)];
    const pv = [cx + lv.x * k, cy - lv.y * k], pa = [cx + la.x * k, cy - la.y * k], p0 = Pt(a0, R * k);
    const arc = (b1, b2, rr) => { const d = G.norm360(b2 - b1), s = Pt(b1, rr), e = Pt(b1 + d, rr); return d < .5 ? '' : `M${s[0].toFixed(1)} ${s[1].toFixed(1)} A${rr} ${rr} 0 ${d > 180 ? 1 : 0} 1 ${e[0].toFixed(1)} ${e[1].toFixed(1)}`; };
    const lab = (pt, txt, color, b) => {
      const sn = Math.sin(b * Math.PI / 180), cs = -Math.cos(b * Math.PI / 180);
      let x = pt[0] + sn * 14, y = pt[1] + cs * 14 + 4, an = sn > .3 ? 'start' : sn < -.3 ? 'end' : 'middle';
      const w = txt.length * 7.4;
      if (an === 'start' && x + w > W - 6) { an = 'end'; x = pt[0] - 8; y = pt[1] - 14; }
      if (an === 'end' && x - w < 6) { an = 'start'; x = pt[0] + 8; y = pt[1] - 14; }
      return `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="${an}" font-size="12.5" font-weight="700" fill="${color}" paint-order="stroke" stroke="#fff" stroke-width="3">${txt}</text>`;
    };
    const q = Pt(a0, R * k * .6), off = Pt(a0 - 90, 16);
    const m1 = Pt(a0 / 2, 30), m2 = hasCalle ? Pt(a0 + cam / 2, 86) : [0, 0];
    return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Esquema del pivote con el norte arriba">
      <circle cx="${cx}" cy="${cy}" r="${(R * k).toFixed(1)}" fill="#EAF3FB" fill-opacity=".55" stroke="#B6C6D6" stroke-dasharray="4 4"/>
      <line x1="${cx}" y1="${cy}" x2="${cx}" y2="24" stroke="#526477" stroke-width="1.5"/><path d="M${cx - 5} 28 L${cx} 19 L${cx + 5} 28 Z" fill="#526477"/>
      <text x="${cx}" y="14" text-anchor="middle" font-size="13" font-weight="800" fill="#13263A">N</text>
      <path d="${arc(0, a0, 46)}" fill="none" stroke="#1568B0" stroke-width="2"/>
      ${hasCalle ? `<path d="${arc(a0, a0 + cam, 68)}" fill="none" stroke="#0FA3D6" stroke-width="2"/>` : ''}
      <text x="${m1[0].toFixed(1)}" y="${(m1[1] + 4).toFixed(1)}" text-anchor="middle" font-size="11" font-weight="800" fill="#1568B0" paint-order="stroke" stroke="#fff" stroke-width="3">${nf(a0, 1)}°</text>
      ${hasCalle ? `<text x="${m2[0].toFixed(1)}" y="${(m2[1] + 4).toFixed(1)}" text-anchor="middle" font-size="11" font-weight="800" fill="#0A7EA8" paint-order="stroke" stroke="#fff" stroke-width="3">${nf(cam, 1)}°</text>` : ''}
      <line x1="${cx}" y1="${cy}" x2="${p0[0].toFixed(1)}" y2="${p0[1].toFixed(1)}" stroke="#1568B0" stroke-width="3" stroke-dasharray="7 5"/>
      <line x1="${cx}" y1="${cy}" x2="${pv[0].toFixed(1)}" y2="${pv[1].toFixed(1)}" stroke="#082B4D" stroke-width="3"/>
      ${hasCalle ? `<line x1="${cx}" y1="${cy}" x2="${pa[0].toFixed(1)}" y2="${pa[1].toFixed(1)}" stroke="#0FA3D6" stroke-width="3"/><circle cx="${pa[0].toFixed(1)}" cy="${pa[1].toFixed(1)}" r="6" fill="#0FA3D6"/>` : ''}
      <circle cx="${pv[0].toFixed(1)}" cy="${pv[1].toFixed(1)}" r="6" fill="#082B4D"/><circle cx="${p0[0].toFixed(1)}" cy="${p0[1].toFixed(1)}" r="4" fill="#1568B0"/>
      <circle cx="${cx}" cy="${cy}" r="7" fill="#fff" stroke="#082B4D" stroke-width="3"/>
      ${lab(pv, 'Voladizo', '#082B4D', rv)}${hasCalle ? lab(pa, 'Calle', '#0A7EA8', ra) : ''}
      <text x="${(q[0] + off[0] - cx).toFixed(1)}" y="${(q[1] + off[1] - cy + 4).toFixed(1)}" text-anchor="middle" font-size="12" font-weight="800" fill="#1568B0" paint-order="stroke" stroke="#fff" stroke-width="3">Panel 0</text>
      <g font-size="11.5" font-weight="600" fill="#526477"><line x1="14" y1="${H - 12}" x2="34" y2="${H - 12}" stroke="#1568B0" stroke-width="3" stroke-dasharray="6 4"/><text x="40" y="${H - 8}">Panel 0</text><line x1="112" y1="${H - 12}" x2="132" y2="${H - 12}" stroke="#082B4D" stroke-width="3"/><text x="138" y="${H - 8}">Voladizo</text>${hasCalle ? `<line x1="210" y1="${H - 12}" x2="230" y2="${H - 12}" stroke="#0FA3D6" stroke-width="3"/><text x="236" y="${H - 8}">Calle</text>` : ''}</g></svg>`;
  }

  // ---------- fotos ----------
  async function getPhoto(id) {
    if (P.photoCache.has(id)) return P.photoCache.get(id);
    const pr = api({ action: 'panel_foto', token: P.token, fileId: id }, 40000).then(r => {
      if (r.sesion === false) { sessionExpired(); return null; }
      if (!r.ok) { P.photoCache.delete(id); return { error: r.error || 'No se pudo cargar la foto.' }; }
      const bin = atob(r.data), arr = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      return { url: URL.createObjectURL(new Blob([arr], { type: r.mime || 'image/jpeg' })) };
    });
    P.photoCache.set(id, pr); return pr;
  }
  function loadThumbs(r) {
    r.fotos.forEach(f => getPhoto(f.id).then(res => {
      $$(`[data-thumb="${CSS.escape(f.id)}"]`).forEach(el => { el.innerHTML = res && res.url ? `<img src="${res.url}" alt="">` : ic('image', 22); if (res && res.error) el.title = res.error; });
    }));
  }
  let V = null;
  function openViewer(r, i) {
    V = { r, i, z: 1, x: 0, y: 0 }; renderViewer();
  }
  function renderViewer() {
    const { r, i } = V, f = r.fotos[i];
    $$('.viewer').forEach(e => e.remove());
    document.body.insertAdjacentHTML('beforeend', `<div class="viewer" role="dialog" aria-modal="true" aria-label="Foto ampliada">
      <div class="v-h"><div class="t"><b>${esc(f.label)}</b><small>${esc([r.pivote, r.campo].filter(Boolean).join(', '))}${f.label === 'Etiqueta serial' && r.serial ? `. Serie cargada: ${esc(r.serial)}` : ''}. Foto ${i + 1} de ${r.fotos.length}</small></div>
        <button class="v-btn" data-v="zout" aria-label="Alejar">${ic('zoom-out')}</button><span class="v-zoom num" id="vz">100%</span><button class="v-btn" data-v="zin" aria-label="Acercar">${ic('zoom-in')}</button>
        <button class="v-btn" data-v="reset">Ajustar</button><button class="v-btn" data-v="close">${ic('x')}Cerrar (Esc)</button></div>
      <div class="v-stage" id="vs"><div class="v-msg"><span class="spinner"></span>Cargando foto…</div>
        ${r.fotos.length > 1 ? `<button class="v-nav l" data-v="prev" aria-label="Foto anterior" ${i === 0 ? 'disabled' : ''}>${ic('chevron-left', 24)}</button><button class="v-nav r" data-v="next" aria-label="Foto siguiente" ${i === r.fotos.length - 1 ? 'disabled' : ''}>${ic('chevron-right', 24)}</button>` : ''}</div></div>`);
    getPhoto(f.id).then(res => {
      if (!V || V.r.fotos[V.i] !== f) return;
      const st = $('#vs'); const msg = $('.v-msg', st);
      if (!res || res.error) { msg.innerHTML = `${ic('circle-alert', 26)}${esc(res ? res.error : 'No se pudo cargar la foto.')}`; return; }
      msg.outerHTML = `<img id="vimg" src="${res.url}" alt="${esc(f.label)}" draggable="false">`;
      applyZoom();
    });
    setTimeout(() => { const b = $('.viewer [data-v="close"]'); b && b.focus(); }, 30);
  }
  function applyZoom() {
    const img = $('#vimg'); if (!img || !V) return;
    if (V.z <= 1) { V.x = 0; V.y = 0; }
    img.style.transform = `translate(${V.x}px, ${V.y}px) scale(${V.z})`;
    $('#vz').textContent = Math.round(V.z * 100) + '%';
  }
  function zoom(d, cx, cy) {
    if (!V) return;
    const nz = Math.min(6, Math.max(1, V.z * d));
    if (cx != null) { const st = $('#vs').getBoundingClientRect(); const ox = cx - st.left - st.width / 2, oy = cy - st.top - st.height / 2; V.x = ox - (ox - V.x) * (nz / V.z); V.y = oy - (oy - V.y) * (nz / V.z); }
    V.z = nz; applyZoom();
  }
  function closeViewer() { $$('.viewer').forEach(e => e.remove()); V = null; }

  // ---------- alta ----------
  function confirmAlta(r) {
    document.body.insertAdjacentHTML('beforeend', `<div class="modal-wrap" data-m="bg"><div class="modal" role="dialog" aria-modal="true" aria-labelledby="m-t">
      <div class="badge">${ic('circle-check', 26)}</div><h2 id="m-t">¿Marcar como dado de alta en Valmont?</h2>
      <p>Confirmá que ya cargaste este equipo en el sistema de Valmont. Se actualiza el Sheet y los contadores.</p>
      <dl class="kv sum">${[['Equipo', [r.pivote, r.campo].filter(Boolean).join(', ') + (r.equipo ? ` (${r.equipo})` : '')], ['Serie', r.serial], ['Panel 0', r.a0 != null ? fmtAng(r.a0) : ''], ['Camino del pivot', r.camino != null ? fmtAng(r.camino) : (r.sinCalle ? 'Sin calle' : '')]].map(([a, b]) => `<dt>${a}</dt><dd class="num">${b ? esc(b) : ND}</dd>`).join('')}</dl>
      <div class="acts"><button class="btn sec" data-m="no">Cancelar</button><button class="btn okb" data-m="yes">${ic('check', 16)}Sí, dado de alta</button></div></div></div>`);
    const wrap = $('.modal-wrap'); $('[data-m="no"]', wrap).focus();
    wrap.addEventListener('click', async e => {
      const b = e.target.closest('[data-m]'); if (!b) return;
      if (b.dataset.m === 'no' || (b.dataset.m === 'bg' && e.target === wrap)) return wrap.remove();
      if (b.dataset.m !== 'yes') return;
      b.disabled = true; $('[data-m="no"]', wrap).disabled = true; b.innerHTML = '<span class="spinner"></span>Guardando…';
      const res = await api({ action: 'panel_alta', token: P.token, id: r.id });
      if (res.sesion === false) { wrap.remove(); return sessionExpired(); }
      if (!res.ok || res.id !== r.id) { b.disabled = false; $('[data-m="no"]', wrap).disabled = false; b.innerHTML = `${ic('check', 16)}Sí, dado de alta`; return toast(res.error || 'No se pudo guardar. Probá de nuevo.', 'err', 'circle-alert'); }
      r.estado = 'ok'; r.fechaAlta = res.fechaAlta; r.altaPor = res.por;
      wrap.remove(); toast('Marcado como dado de alta en Valmont', 'ok', 'circle-check');
      if (P.view === 'full') renderFull(); else { const keep = P.drawer; saveScroll(); renderShell(); if (keep) openDrawer(r.id, true); }
    });
  }

  // ---------- eventos ----------
  document.addEventListener('click', async e => {
    const vb = e.target.closest('.viewer [data-v]');
    if (vb) {
      const a = vb.dataset.v;
      if (a === 'close') closeViewer(); else if (a === 'zin') zoom(1.4); else if (a === 'zout') zoom(1 / 1.4); else if (a === 'reset') { V.z = 1; applyZoom(); }
      else if (a === 'prev' && V.i > 0) { V.i--; V.z = 1; renderViewer(); } else if (a === 'next' && V.i < V.r.fotos.length - 1) { V.i++; V.z = 1; renderViewer(); }
      return;
    }
    const t = e.target.closest('[data-a]'); if (!t) return;
    const a = t.dataset.a;
    if (a === 'nav') { closeDrawer(); P.view = t.dataset.v; if (P.view === 'tra') P.saved = null; renderShell(); if (P.view === 'tra') { const s = $('#scroll'); s && (s.scrollTop = 0); } }
    else if (a === 'collapse') { P.collapsed = !P.collapsed; localStorage.setItem('panel_collapsed', P.collapsed ? '1' : '0'); $('.app').classList.toggle('collapsed', P.collapsed); }
    else if (a === 'logout') { localStorage.removeItem('panel_sesion'); localStorage.removeItem('panel_nombre'); P.token = null; closeDrawer(); renderLogin(); }
    else if (a === 'reload') { saveScroll(); await load(true); }
    else if (a === 'kpi') { setFilters(JSON.parse(t.dataset.f)); P.view = 'tra'; P.saved = null; renderShell(); }
    else if (a === 'bar') { setFilters({ [t.dataset.k]: t.dataset.v }); P.view = 'tra'; P.saved = null; renderShell(); }
    else if (a === 'sort') { const k = t.dataset.k; P.sort = { key: k, dir: P.sort.key === k ? -P.sort.dir : (k === 'fecha' ? -1 : 1) }; renderTable(); }
    else if (a === 'unf') { P.filters[t.dataset.k] = ''; P.page = 0; renderTable(); }
    else if (a === 'clear') { const q = $('#q'); setFilters({}); if (q) q.value = ''; $$('select[data-f]').forEach(s => { s.value = ''; }); renderTable(); }
    else if (a === 'pg') { P.page += +t.dataset.d; renderTable(); $('#tbl').scrollTop = 0; }
    else if (a === 'open') openDrawer(t.dataset.id);
    else if (a === 'close') closeDrawer();
    else if (a === 'expand') { saveScroll(); P.drawer = false; closeDrawerDom(); P.view = 'full'; renderFull(); }
    else if (a === 'back') { P.view = 'tra'; renderShell(); }
    else if (a === 'alta') { const r = P.rows.find(x => x.id === P.sel); r && confirmAlta(r); }
    else if (a === 'photo') { const r = P.rows.find(x => x.id === P.sel); r && openViewer(r, +t.dataset.i); }
    else if (a === 'copy') {
      const ok = await copy(t.dataset.v);
      if (!ok) return toast('No se pudo copiar', 'err', 'circle-alert');
      const old = t.innerHTML; t.classList.add('done'); t.innerHTML = `${ic('check')}Copiado`;
      setTimeout(() => { t.classList.remove('done'); t.innerHTML = old; }, 1500);
    }
  });
  document.addEventListener('keydown', e => {
    if (V) {
      if (e.key === 'Escape') closeViewer();
      else if (e.key === 'ArrowLeft' && V.i > 0) { V.i--; V.z = 1; renderViewer(); }
      else if (e.key === 'ArrowRight' && V.i < V.r.fotos.length - 1) { V.i++; V.z = 1; renderViewer(); }
      else if (e.key === '+' || e.key === '=') zoom(1.4); else if (e.key === '-') zoom(1 / 1.4);
      return;
    }
    const modal = $('.modal-wrap'); if (modal) { if (e.key === 'Escape') modal.remove(); return; }
    if (e.key === 'Escape' && P.drawer) { closeDrawer(); return; }
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('tbody tr[data-id]')) { e.preventDefault(); openDrawer(e.target.dataset.id); }
  });
  document.addEventListener('change', e => { const s = e.target.closest('select[data-f]'); if (s) { P.filters[s.dataset.f] = s.value; P.page = 0; renderTable(); } });
  let qT;
  document.addEventListener('input', e => { if (e.target.id === 'q') { clearTimeout(qT); qT = setTimeout(() => { P.filters.q = e.target.value; P.page = 0; renderTable(); }, 180); } });
  // Zoom con rueda y arrastre en el visor
  document.addEventListener('wheel', e => { if (!V || !e.target.closest('#vs')) return; e.preventDefault(); zoom(e.deltaY < 0 ? 1.15 : 1 / 1.15, e.clientX, e.clientY); }, { passive: false });
  let drag = null;
  document.addEventListener('pointerdown', e => { if (!V || !e.target.closest('#vs') || e.target.closest('.v-nav') || V.z <= 1) return; drag = { x: e.clientX - V.x, y: e.clientY - V.y }; $('#vs').classList.add('drag'); });
  document.addEventListener('pointermove', e => { if (!drag || !V) return; V.x = e.clientX - drag.x; V.y = e.clientY - drag.y; applyZoom(); });
  document.addEventListener('pointerup', () => { if (drag) { drag = null; const s = $('#vs'); s && s.classList.remove('drag'); } });
  document.addEventListener('dblclick', e => { if (!V || !e.target.closest('#vimg')) return; if (V.z > 1) { V.z = 1; applyZoom(); } else zoom(2.5, e.clientX, e.clientY); });
  setInterval(() => { if (P.token && P.view !== 'full') { const s = $('.sync'); if (s && P.generado && !P.loading) { const m = Math.round((Date.now() - P.generado) / 60000); s.innerHTML = `${ic('cloud-check', 16)}Actualizado ${m < 1 ? 'recién' : `hace ${m} min`}`; } } }, 30000);

  // ---------- arranque ----------
  if (!GAS && 'serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {});
  if (P.token) { renderShell(); load(); }
  else if (localStorage.getItem('panel_nombre')) sessionExpired();
  else renderLogin();
  self.__panel = P;
})();
