/* Irrisur Telemetría — app de instaladores (beta). */
(function () {
  'use strict';
  const CFG = self.APP_CONFIG;
  const G = self.Geo;
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
  const appEl = $('#app');

  // ---------- utilidades ----------
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const icon = (n, cls = '') => `<svg class="i ${cls}" viewBox="0 0 24 24" aria-hidden="true">${self.ICONS[n] || ''}</svg>`;
  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : 'id-' + Date.now().toString(36) + Math.random().toString(36).slice(2));
  const nf = (n, d = 0) => Number(n).toLocaleString('es-AR', { minimumFractionDigits: d, maximumFractionDigits: d });
  const fmtAngle = a => nf(a, 1) + '°';
  const fmtM = m => m >= 1000 ? nf(m / 1000, 2) + ' km' : nf(m, 0) + ' m';
  const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim().replace(/\s+/g, ' ');
  const fmtDate = ts => {
    const d = new Date(ts);
    const today = new Date();
    const hm = d.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });
    if (d.toDateString() === today.toDateString()) return 'Hoy, ' + hm;
    return d.toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit' }) + ', ' + hm;
  };
  const vibrate = ms => { try { navigator.vibrate && navigator.vibrate(ms); } catch (e) {} };
  let toastTimer;
  function toast(msg, ic = 'check') {
    const t = $('#toast');
    t.innerHTML = `<div role="status">${icon(ic, 'i-s')}${esc(msg)}</div>`;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.innerHTML = ''; }, msg.length > 40 ? 5000 : 2200);
  }
  function confirmSheet(title, text, okLabel, cancelLabel) {
    return new Promise(resolve => {
      const el = document.createElement('div');
      el.className = 'sheet-wrap';
      el.innerHTML = `<div class="sheet" role="dialog" aria-modal="true" aria-labelledby="sh-t"><h2 class="title" id="sh-t" style="font-size:20px">${esc(title)}</h2><p class="lead">${text}</p>
        <div style="display:grid;gap:10px;margin-top:20px"><button class="btn btn-primary" data-r="1">${esc(okLabel)}</button><button class="btn btn-secondary" data-r="0">${esc(cancelLabel)}</button></div></div>`;
      el.addEventListener('click', e => { const b = e.target.closest('[data-r]'); if (b || e.target === el) { el.remove(); resolve(!!(b && b.dataset.r === '1')); } });
      document.body.appendChild(el);
      $('[data-r="0"]', el).focus();
    });
  }
  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch (e) {
      const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select();
      let ok = false; try { ok = document.execCommand('copy'); } catch (e2) {} ta.remove(); return ok;
    }
  }
  const blobToB64 = blob => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(blob); });

  async function compressImage(file) {
    try {
      const bmp = await createImageBitmap(file);
      const max = 1600, k = Math.min(1, max / Math.max(bmp.width, bmp.height));
      const c = document.createElement('canvas');
      c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
      c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
      return await new Promise(r => c.toBlob(r, 'image/jpeg', 0.82));
    } catch (e) { return file; }
  }

  // ---------- estado ----------
  const S = {
    operario: null,
    online: navigator.onLine,
    draft: null,
    jobs: [],
    remote: [], remoteAt: 0,
    config: { campos: [], tableros: [] },
    screen: 'home',
    jobView: null,
    updateReg: null,
    userUpdate: false,
    syncing: false,
    meter: null,
    coordMode: {},    // método elegido por punto
    manual: {},       // texto manual por punto
    photoReading: {}, // lecturas en curso
    lastSuccessId: null
  };
  const serverOk = () => !!CFG.appsScriptUrl;
  const PUNTOS = [
    { key: 'centro', name: 'Centro del pivote', short: 'Centro', icon: 'locate-fixed', where: 'Parate lo más cerca posible del centro del pivote.' },
    { key: 'calle', name: 'Calle de acceso', short: 'Calle', icon: 'route', where: 'Parate sobre la calle de acceso al pivote.' },
    { key: 'voladizo', name: 'Voladizo', short: 'Voladizo', icon: 'milestone', where: 'Parate debajo del extremo del voladizo, con el pivote detenido.' }
  ];
  // Barricadas: dos topes donde el pivote frena y vuelve. Se miden solo si el pivote las tiene.
  const BARR = [
    { key: 'barr1', name: 'Barricada 1', short: 'Barr. 1', icon: 'octagon', where: 'Parate junto a una de las barricadas.' },
    { key: 'barr2', name: 'Barricada 2', short: 'Barr. 2', icon: 'octagon', where: 'Parate junto a la otra barricada.' }
  ];
  const pts = d => d && d.barricada === true && !isUno(d) ? PUNTOS.concat(BARR) : PUNTOS;
  // Un punto cuenta como resuelto si está medido, o si es la calle y el pivote no tiene calle.
  // Field Commander: tiene GPS propio, así que el voladizo y el ángulo del panel no hacen falta;
  // solo se calcula el rumbo de la calle respecto al norte.
  const isFC = d => d && d.dispositivo === 'FC';
  // Aqua Trac, Crop Link y estación meteorológica: un solo punto (la ubicación del equipo), sin calle ni voladizo.
  const UNO = ['AT', 'CL', 'WS'];
  const isUno = d => d && UNO.includes(d.dispositivo);
  const ptDone = (d, key) => !!d.puntos[key] || (key === 'calle' && d.sinCalle === true) || (key === 'voladizo' && isFC(d)) || ((key === 'calle' || key === 'voladizo') && isUno(d));
  const UBIC = { key: 'centro', name: 'Ubicación del equipo', short: 'Ubicación', icon: 'locate-fixed', where: 'Parate junto al equipo instalado.' };
  const ptShow = (d, p) => isUno(d) && p.key === 'centro' ? UBIC : p;
  const STEPS = ['Ubicación del trabajo', 'Tipo de trabajo', 'Dispositivo', 'Datos del dispositivo', 'Coordenadas', 'Resultado y revisión'];
  // El paso 3 interno se muestra en dos pantallas: elegir dispositivo (3) y sus datos (4).
  const dispStep = d => d.step < 3 ? d.step : d.step === 3 ? (d.devDet ? 4 : 3) : d.step + 1;

  // ---------- operario ----------
  function resolveOperario() {
    const p = new URLSearchParams(location.search).get('op');
    if (p) {
      const key = norm(p).replace(/[^a-z0-9]/g, '');
      const name = CFG.operarios[key] || (key.charAt(0).toUpperCase() + key.slice(1));
      localStorage.setItem('operario', JSON.stringify({ key, name }));
    }
    try { S.operario = JSON.parse(localStorage.getItem('operario')); } catch (e) { S.operario = null; }
  }

  // ---------- navegación (botón atrás de Android) ----------
  let trap = false;
  function ensureTrap() { if (!trap) { history.pushState({ trap: true }, ''); trap = true; } }
  window.addEventListener('popstate', () => {
    trap = false;
    if (S.screen === 'home' || S.screen === 'name') return; // deja salir de la app
    back();
    if (S.screen !== 'home') ensureTrap();
  });

  function setScreen(name, dir = 'fwd') {
    stopMeter();
    if (diagMeter && name !== 'diag') { diagMeter.stop(); diagMeter = null; }
    S.screen = name;
    if (name !== 'home' && name !== 'name') ensureTrap();
    render(dir);
  }

  function back() {
    if (S.screen === 'wizard') {
      const d = S.draft;
      if (d.step === 3 && d.devDet) { d.devDet = false; saveDraft(); return render('back'); }
      if (d.step > 1) { d.step--; saveDraft(); return render('back'); }
      return setScreen('home', 'back');
    }
    if (S.screen === 'job' && S.jobFrom === 'jobs') return setScreen('jobs', 'back');
    setScreen('home', 'back');
  }

  // ---------- borrador ----------
  function newDraft() {
    return {
      id: uid(), createdAt: Date.now(), updatedAt: Date.now(), operario: S.operario,
      step: 1, sub: 0,
      cliente: '', campo: '', pivote: '', equipo: '', acompanante: '',
      tipoTrabajo: '', tipoTrabajoOtro: '',
      dispositivo: '', dispositivoOtro: '',
      serial: '', serialFoto: null, serialFuente: '',
      tablero: '', tableroFoto: null, tableroFuente: '', nroPanel: '',
      configuracion: '', tensionPanel: '', presionPanel: '', presionManometro: '', presionPanelUnidad: 'bar', presionManometroUnidad: 'bar', caudal: '', lamina: '', horasVuelta: '',
      puntos: { centro: null, calle: null, voladizo: null, barr1: null, barr2: null },
      anguloPanel: '', pivoteDetenido: false, sinCalle: null, barricada: null
    };
  }
  let saveTimer;
  function saveDraft(immediate) {
    if (!S.draft) return;
    S.draft.updatedAt = Date.now();
    clearTimeout(saveTimer);
    const doIt = () => DB.put('drafts', S.draft).then(() => DB.meta.set('activeDraft', S.draft.id)).catch(console.error);
    if (immediate) return doIt();
    saveTimer = setTimeout(doIt, 250);
  }

  // ---------- servidor ----------
  async function api(body, timeoutMs = 30000) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const r = await fetch(CFG.appsScriptUrl, {
        method: 'POST', redirect: 'follow', signal: ctl.signal,
        headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body)
      });
      const txt = await r.text();
      try { return JSON.parse(txt); } catch (e) { return { ok: false, error: 'El servidor respondió algo inesperado.' }; }
    } finally { clearTimeout(t); }
  }

  async function loadConfig() {
    const cached = await DB.meta.get('config');
    if (cached) S.config = Object.assign(S.config, cached);
    if (!serverOk() || !S.online) return;
    try {
      const r = await fetch(CFG.appsScriptUrl + '?action=config', { redirect: 'follow' });
      const j = await r.json();
      if (j && j.ok) {
        S.config = { campos: j.campos || [], tableros: j.tableros || [] };
        DB.meta.set('config', S.config);
      }
    } catch (e) { /* sin servidor: se usa lo guardado */ }
  }

  async function jobPayload(job) {
    const ya = job.edicion ? (job.fotosEnviadas || []) : [];
    const ids = photoIds(job).filter(id => !ya.includes(id));
    const fotos = {};
    for (const id of ids) {
      const ph = await DB.get('photos', id);
      if (ph) fotos[id] = { mime: ph.mime || 'image/jpeg', data: await blobToB64(ph.blob) };
    }
    const clean = JSON.parse(JSON.stringify(job));
    delete clean.status; delete clean.lastError; delete clean.fotosEnviadas; delete clean.alta;
    return { action: 'guardar', job: clean, fotos };
  }

  async function syncAll() {
    if (S.syncing || !S.online || !serverOk()) return;
    const pend = S.jobs.filter(isPend);
    if (!pend.length) return;
    S.syncing = true; refreshLive();
    for (const job of pend) {
      try {
        const res = await api(await jobPayload(job), 60000);
        if (res && res.ok && res.id === job.id) {
          job.status = 'enviado'; job.sentAt = Date.now(); job.fila = res.fila || null; job.lastError = '';
          job.fotosEnviadas = Array.from(new Set([...(job.fotosEnviadas || []), ...photoIds(job)]));
        } else if (res && res.bloqueado) {
          job.status = 'bloqueado'; job.alta = true; job.lastError = res.error || 'Ya está dado de alta en AgSense365.';
          if (res.serial && !job.serial) job.serial = res.serial;
        } else {
          job.lastError = (res && res.error) || 'El servidor no confirmó el envío.';
        }
      } catch (e) {
        job.lastError = e.name === 'AbortError' ? 'El envío tardó demasiado.' : 'No se pudo conectar con el servidor.';
      }
      await DB.put('jobs', job);
    }
    S.syncing = false; refreshLive();
  }
  // Trae del Sheet qué trabajos ya dio de alta Juan (quedan bloqueados para editar).
  async function syncEstados(ids) {
    if (!S.online || !serverOk()) return false;
    const mine = ids || S.jobs.filter(j => j.status === 'enviado' || j.status === 'bloqueado').map(j => j.id);
    if (!mine.length) return true;
    try {
      const r = await api({ action: 'estados', ids: mine }, 20000);
      if (!r || !r.ok || !r.estados) return false;
      let cambio = false;
      for (const j of S.jobs) {
        if (!(j.id in r.estados)) continue;
        const alta = r.estados[j.id] === 'alta';
        if (!!j.alta !== alta) { j.alta = alta; cambio = true; await DB.put('jobs', j); }
      }
      if (cambio && (S.screen === 'home' || S.screen === 'jobs' || S.screen === 'job')) render('none');
      return true;
    } catch (e) { return false; }
  }

  async function readPhoto(tipo, blob) {
    if (!serverOk() || !S.online) return { ok: false, offline: true };
    try {
      return await api({ action: 'leer', tipo, mime: blob.type || 'image/jpeg', data: await blobToB64(blob), opciones: tipo === 'tablero' ? allTableros() : undefined }, 35000);
    } catch (e) { return { ok: false, error: 'No se pudo leer la foto.' }; }
  }

  // ---------- conexión y actualizaciones ----------
  const pruebaChip = () => CFG.modoPrueba ? `<span class="conn" style="background:var(--accent);color:var(--brand-deep)">PRUEBA</span>` : '';
  function connChip() {
    return S.online
      ? `<span class="conn" data-live="conn"><span class="dot"></span>En línea</span>`
      : `<span class="conn off" data-live="conn"><span class="dot"></span>Sin conexión</span>`;
  }
  function onConn() {
    S.online = navigator.onLine;
    $$('[data-live="conn"]').forEach(el => { el.outerHTML = connChip(); });
    if (S.online) { loadConfig(); syncAll(); toast('Volvió la conexión', 'wifi'); }
    else toast('Estás sin conexión. Podés seguir trabajando.', 'wifi-off');
    refreshLive();
  }
  window.addEventListener('online', onConn);
  window.addEventListener('offline', onConn);

  function setupSW() {
    if (!('serviceWorker' in navigator)) return;
    navigator.serviceWorker.register('sw.js').then(reg => {
      const flag = () => { S.updateReg = reg; if (S.screen === 'home') render('none'); };
      if (reg.waiting && navigator.serviceWorker.controller) flag();
      reg.addEventListener('updatefound', () => {
        const w = reg.installing;
        w && w.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) flag(); });
      });
      setInterval(() => reg.update().catch(() => {}), 30 * 60 * 1000);
    }).catch(() => {});
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (S.userUpdate) location.reload(); });
  }
  function applyUpdate() {
    if (!S.updateReg || !S.updateReg.waiting) return;
    S.userUpdate = true;
    S.updateReg.waiting.postMessage('SKIP_WAITING');
  }

  // ---------- render principal ----------
  function render(dir = 'fwd') {
    let html = '';
    if (S.screen === 'name') html = viewName();
    else if (S.screen === 'home') html = viewHome();
    else if (S.screen === 'wizard') html = viewWizard();
    else if (S.screen === 'success') html = viewSuccess();
    else if (S.screen === 'job') html = viewJob();
    else if (S.screen === 'jobs') html = viewJobs();
    else if (S.screen === 'diag') html = viewDiag();
    const prev = $('.content') || $('.home-scroll');
    const keep = dir === 'none' && prev ? prev.scrollTop : 0;
    appEl.innerHTML = `<div class="screen ${dir === 'back' ? 'back' : ''}" ${dir === 'none' ? 'style="animation:none"' : ''}>${html}</div>`;
    afterRender();
    const c = $('.content') || $('.home-scroll'); if (c) c.scrollTop = keep;
  }
  // refresca partes que dependen de estado global sin perder lo que se está escribiendo
  function refreshLive() {
    if (S.screen === 'home') render('none');
    if (S.screen === 'success') { const el = $('[data-live="sendstate"]'); if (el) el.outerHTML = sendState(S.jobs.find(j => j.id === S.lastSuccessId)); }
    if (S.screen === 'job') render('none');
    if (S.screen === 'jobs') { const l = $('#jobs-list'); if (l) l.innerHTML = jobsListHTML(); }
  }

  function afterRender() {
    if (S.screen === 'wizard') {
      const d = S.draft;
      if (d.step === 4) mountCoords();
      if (d.step === 5) mountResult(d);
    }
    if (S.screen === 'job') { const jv = findJob(S.jobView); if (jv && jv.resultado) mountResult(jv); }
    if (S.screen === 'diag') mountDiag();
    loadThumbs();
  }

  // ---------- pantalla: nombre ----------
  function viewName() {
    const ops = Object.entries(CFG.operarios);
    return `
      <header class="home-top"><div class="home-brand">${wordmark()}${connChip()}</div>
        <p class="hello">Hola</p><p class="hello-sub">Elegí tu nombre. Lo vas a hacer una sola vez.</p></header>
      <div class="content">
        <div class="choices">${ops.map(([k, n]) => `<button class="choice" data-act="pick-op" data-key="${esc(k)}" data-name="${esc(n)}"><span class="c-ico">${icon('smartphone')}</span><span class="c-name">${esc(n)}</span></button>`).join('')}</div>
        <label class="field"><span class="label">Otro nombre</span><input class="input" id="op-name" autocomplete="name" placeholder="Tu nombre"></label>
      </div>
      <div class="bottom"><button class="btn btn-primary" data-act="save-op">Continuar</button></div>`;
  }

  function wordmark() {
    return `<div class="wordmark">${markSvg()}<div>Irrisur <span>Telemetría</span></div></div>`;
  }
  function markSvg() {
    return `<svg viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="24" r="16.5" fill="none" stroke="#F4F6F5" stroke-width="3"/><path d="M24 24 L24 9.5 A14.5 14.5 0 0 1 36.6 16.8 Z" fill="#11C7FF"/><line x1="24" y1="24" x2="38.3" y2="15.7" stroke="#F4F6F5" stroke-width="3" stroke-linecap="round"/><line x1="24" y1="5" x2="24" y2="10" stroke="#F4F6F5" stroke-width="3" stroke-linecap="round"/><circle cx="24" cy="24" r="3" fill="#F4F6F5"/></svg>`;
  }

  // ---------- pantalla: inicio ----------
  // Trabajos propios: los del celular + los que bajaron del Sheet (cargados desde otro celular).
  const allJobs = () => S.jobs.concat(S.remote.filter(r => !S.jobs.some(j => j.id === r.id)));
  const findJob = id => S.jobs.find(j => j.id === id) || S.remote.find(j => j.id === id);
  const sheetName = () => { const n = (S.operario && S.operario.name) || ''; return CFG.modoPrueba ? '[PRUEBA] ' + n : n; };
  function fromSheet(t) {
    const numOr = x => (x === '' || x == null || isNaN(Number(x))) ? null : Number(x);
    const devRaw = String(t.dispositivo || ''), otro = /^Otro:?\s*/i.test(devRaw);
    const presSplit = x => { const m = String(x == null ? '' : x).trim().match(/^([\d.,-]+)\s*(.*)$/); return m ? [m[1], m[2] || 'bar'] : [String(x || ''), '']; };
    const [pp, ppu] = presSplit(t.presionPanel), [pm, pmu] = presSplit(t.presionManometro);
    const puntos = { centro: t.centro, calle: t.calle, voladizo: t.voladizo };
    const C = t.centro, fc = devRaw === 'FC';
    const resultado = {
      fc, sinCalle: !!t.sinCalle, angulo0: numOr(t.angulo0), anguloCamino: numOr(t.anguloCamino), anguloPanel: numOr(t.anguloPanel),
      distVoladizo: numOr(t.distVoladizo), distCalle: numOr(t.distCalle),
      rumboVoladizo: C && t.voladizo ? G.bearing(C, t.voladizo) : null, rumboCalle: C && t.calle ? G.bearing(C, t.calle) : null,
      advertencias: String(t.advertencias || '').split('\n').filter(Boolean),
      barr: numOr(t.barr1) != null && numOr(t.barr2) != null ? { b1: numOr(t.barr1), b2: numOr(t.barr2), recorrido: numOr(t.recorrido), bloqueado: numOr(t.recorrido) != null ? 360 - numOr(t.recorrido) : null } : null
    };
    const fecha = Date.parse(t.fecha) || 0;
    return {
      id: t.id, remote: true, status: 'enviado', alta: !!t.alta, savedAt: fecha, createdAt: fecha,
      operario: S.operario, acompanante: t.acompanante || '', cliente: t.cliente || '', campo: t.campo || '', pivote: t.pivote || '', equipo: String(t.equipo || ''),
      tipoTrabajo: 'otro', tipoTrabajoOtro: t.tipo || '', dispositivo: otro ? 'OTRO' : devRaw, dispositivoOtro: otro ? devRaw.replace(/^Otro:?\s*/i, '') : '',
      serial: String(t.serial || ''), tablero: t.tablero || '', nroPanel: String(t.nroPanel || ''), configuracion: t.configuracion || '',
      caudal: t.caudal, lamina: t.lamina, horasVuelta: t.horasVuelta, tensionPanel: t.tensionPanel,
      presionPanel: pp, presionPanelUnidad: ppu, presionManometro: pm, presionManometroUnidad: pmu,
      puntos, sinCalle: !!t.sinCalle, barricada: t.barricada === 'Sí' ? true : t.barricada === 'No' ? false : null, anguloPanel: t.anguloPanel === '' ? '' : t.anguloPanel, pivoteDetenido: t.detenido === 'Sí',
      resultado: (resultado.angulo0 != null || resultado.anguloCamino != null || fc) && C ? resultado : null
    };
  }
  async function syncRemote() {
    if (!S.online || !serverOk() || !S.operario) return;
    try {
      const r = await api({ action: 'mis_trabajos', nombre: sheetName() }, 25000);
      if (!r || !r.ok || !Array.isArray(r.trabajos)) return;
      S.remote = r.trabajos.map(fromSheet); S.remoteAt = Date.now();
      // Los trabajos que sí están en este celular toman el estado de alta del Sheet.
      for (const j of S.jobs) { const t = r.trabajos.find(x => x.id === j.id); if (t && !!j.alta !== !!t.alta) { j.alta = !!t.alta; await DB.put('jobs', j); } }
      await DB.meta.set('remoteJobs', { at: S.remoteAt, list: S.remote });
      if (S.screen === 'home' || S.screen === 'jobs') render('none');
    } catch (e) { /* sin señal: queda la última lista */ }
  }
  const isPend = j => j.status !== 'enviado' && j.status !== 'bloqueado';
  const photoIds = j => [j.serialFoto, j.tableroFoto, ...['centro', 'calle', 'voladizo', 'barr1', 'barr2'].map(k => j.puntos && j.puntos[k] && j.puntos[k].fotoId)].filter(Boolean);
  function statusChip(job) {
    if (!job) return '';
    if (job.alta) return `<span class="status sent">${icon('lock', 'i-s')}Dado de alta</span>`;
    if (job.status === 'bloqueado') return `<span class="status err">${icon('lock', 'i-s')}Cambios no aplicados</span>`;
    if (job.status === 'enviado') return `<span class="status sent">${icon('circle-check', 'i-s')}${job.edicion ? 'Editado y enviado' : 'Enviado'}</span>`;
    if (job.lastError && S.online) return `<span class="status err">${icon('circle-alert', 'i-s')}No se envió</span>`;
    return `<span class="status local">${icon('smartphone', 'i-s')}Pendiente de envío</span>`;
  }
  function viewHome() {
    const d = S.draft;
    const pend = S.jobs.filter(isPend);
    const todos = allJobs();
    const recent = todos.slice().sort((a, b) => b.savedAt - a.savedAt).slice(0, 8);
    const name = S.operario ? S.operario.name : '';
    let blocks = '';
    if (S.updateReg) {
      blocks += `<div class="banner info">${icon('refresh-cw')}<div><b>Hay una versión nueva de la app</b>Tus trabajos y borradores se conservan.<br><button class="btn btn-secondary" data-act="update">Actualizar ahora</button></div></div>`;
    }
    if (d) {
      blocks += `<button class="card card-row tap" data-act="continue"><span class="badge-icon">${icon('play')}</span><span class="grow"><span class="card-title">${d.jobId ? 'Continuar edición' : 'Continuar trabajo'}</span><span class="card-sub" style="display:block">${esc([d.pivote, d.campo].filter(Boolean).join(', ') || 'Sin datos todavía')}. Paso ${dispStep(d)} de ${STEPS.length}</span></span>${icon('chevron-right')}</button>`;
    }
    if (pend.length) {
      const one = pend.length === 1;
      const why = !serverOk() ? 'Falta configurar el servidor en la app.' : (!S.online ? 'Se van a enviar cuando haya conexión.' : (S.syncing ? 'Enviando…' : 'Están guardados en el celular.'));
      blocks += `<div class="card"><div class="card-row"><span class="badge-icon warn">${icon('cloud-upload')}</span><span class="grow"><span class="card-title">${pend.length} ${one ? 'trabajo' : 'trabajos'} sin enviar</span><span class="card-sub" style="display:block;white-space:normal">${why}</span></span></div>
        ${S.online && serverOk() ? `<button class="btn btn-secondary btn-block" style="margin-top:14px" data-act="sync" ${S.syncing ? 'disabled' : ''}>${S.syncing ? '<span class="spinner"></span>Enviando…' : icon('send') + 'Enviar ahora'}</button>` : ''}</div>`;
    }
    return `<div class="home-scroll">
      <header class="home-top">
        <div class="home-brand">${wordmark()}<span style="display:flex;gap:6px">${pruebaChip()}${connChip()}</span></div>
        <p class="hello">Hola, ${esc(name)}</p>
        <p class="hello-sub">${S.online ? 'Listo para cargar un trabajo.' : 'Estás sin conexión. Podés seguir trabajando.'}</p>
      </header>
      <div class="home-body">
        <button class="cta-new" data-act="new"><span class="plus">${icon('plus', 'i-l')}</span><span>Nuevo trabajo<small>Instalación, activación o configuración</small></span></button>
        <div style="display:grid;gap:12px;margin-top:16px">${blocks}</div>
        <h2 class="section-h">Mis trabajos</h2>
        <div class="list">${recent.length ? recent.map(jobItem).join('') : `<div class="empty">Todavía no cargaste trabajos. Tocá Nuevo trabajo para empezar.</div>`}</div>
        ${todos.length > recent.length ? `<button class="btn btn-secondary btn-block" style="margin-top:12px" data-act="all-jobs">${icon('list')}Ver todos mis trabajos (${todos.length})</button>` : ''}
        <div class="home-foot"><button class="btn-ghost btn" data-act="diag">${icon('activity', 'i-s')}Diagnóstico GPS</button><span class="num">v${esc(CFG.version)}</span></div>
      </div></div>`;
  }

  function jobItem(j) {
    return `
          <button class="list-item tap" data-act="open-job" data-id="${esc(j.id)}">
            <span class="grow" style="flex:1;min-width:0"><span class="card-title" style="display:block">${esc(j.pivote || 'Sin pivote')}</span><span class="card-sub" style="display:block">${esc([j.campo, j.cliente].filter(Boolean).join(', '))}</span>
            <span style="display:flex;align-items:center;gap:10px;margin-top:8px;flex-wrap:wrap">${statusChip(j)}<span class="card-sub num">${esc(fmtDate(j.savedAt))}</span>${j.remote ? `<span class="card-sub">${icon('smartphone', 'i-s')} Otro celular</span>` : ''}</span></span>
            ${icon('chevron-right')}</button>`;
  }

  // ---------- pantalla: todos mis trabajos ----------
  function jobsFiltered() {
    const q = norm(S.jobsQ || '');
    return allJobs().sort((a, b) => b.savedAt - a.savedAt)
      .filter(j => !q || norm([j.cliente, j.campo, j.pivote, j.equipo, j.serial].join(' ')).includes(q));
  }
  function jobsListHTML() {
    const list = jobsFiltered();
    const n = allJobs().length;
    return `<p class="card-sub num" style="margin:0 2px">${list.length === n ? `${n} ${n === 1 ? 'trabajo' : 'trabajos'}` : `${list.length} de ${n} trabajos`}</p>
      <div class="list">${list.length ? list.map(jobItem).join('') : `<div class="empty">Ningún trabajo coincide con la búsqueda.</div>`}</div>`;
  }
  function viewJobs() {
    return `${appbar('Mis trabajos', false)}<main class="content">
      <label class="field"><span class="label">Buscar</span><input class="input" id="jobs-q" type="search" placeholder="Cliente, campo, pivote o serie" value="${esc(S.jobsQ || '')}" autocomplete="off"></label>
      <div id="jobs-list" style="display:grid;gap:10px">${jobsListHTML()}</div>
      <p class="card-sub" style="text-align:center;margin:4px 0 0">${S.remoteAt ? `Incluye los que cargaste desde otros celulares. Actualizado ${esc(fmtDate(S.remoteAt))}.` : S.online ? 'Buscando los que cargaste desde otros celulares…' : 'Sin señal: se muestran los de este celular.'}</p></main>`;
  }

  // ---------- asistente ----------
  function appbar(title, showProgress) {
    const d = S.draft;
    return `<header class="appbar">
      <div class="appbar-row"><button class="icon-btn" data-act="back" aria-label="Volver">${icon('chevron-left')}</button><h1>${esc(title)}</h1>${pruebaChip()}${connChip()}</div>
      ${showProgress ? `<div class="progress"><div class="segs" aria-hidden="true">${STEPS.map((_, i) => `<i class="${i + 1 < dispStep(d) ? 'done' : i + 1 === dispStep(d) ? 'now' : ''}"></i>`).join('')}</div>
        <div class="step-label">Paso ${dispStep(d)} de ${STEPS.length}. ${esc(STEPS[dispStep(d) - 1])}</div></div>` : ''}
    </header>`;
  }

  function viewWizard() {
    const d = S.draft;
    let body = '', bottom = '';
    if (d.step === 1) [body, bottom] = step1(d);
    if (d.step === 2) [body, bottom] = step2(d);
    if (d.step === 3) [body, bottom] = step3(d);
    if (d.step === 4) [body, bottom] = step4(d);
    if (d.step === 5) [body, bottom] = step5(d);
    return `${appbar(S.draft && S.draft.jobId ? 'Editar trabajo' : 'Nuevo trabajo', true)}<main class="content">${body}</main><footer class="bottom" id="bottom">${bottom}</footer>`;
  }
  const nextBtn = (label = 'Siguiente', act = 'next') => `<button class="btn btn-primary" data-act="${act}">${esc(label)}${icon('chevron-right')}</button>`;

  // Paso 1
  function suggestions(field, d) {
    const all = [...S.config.campos, ...S.jobs.map(j => ({ cliente: j.cliente, campo: j.campo, pivote: j.pivote }))];
    let pool = all;
    if (field !== 'cliente' && d.cliente) pool = pool.filter(r => norm(r.cliente) === norm(d.cliente));
    if (field === 'pivote' && d.campo) pool = pool.filter(r => norm(r.campo) === norm(d.campo));
    const seen = new Map();
    pool.forEach(r => { const v = r[field]; if (v && !seen.has(norm(v))) seen.set(norm(v), v); });
    return Array.from(seen.values());
  }
  function suggestHTML(field) {
    const d = S.draft, q = norm(d[field]);
    const list = suggestions(field, d);
    if (!q) return '';
    if (list.some(v => norm(v) === q)) return '';
    const hits = list.filter(v => norm(v).includes(q)).slice(0, 5);
    if (!hits.length) {
      const what = { cliente: 'cliente', campo: 'campo', pivote: 'pivote' }[field];
      return list.length || S.config.campos.length ? `<span class="hint">Es un ${what} nuevo: se va a sumar a la lista.</span>` : '';
    }
    return `<div class="suggest">${hits.map(v => `<button data-act="pick-sug" data-field="${field}" data-value="${esc(v)}">${icon('map-pin', 'i-s')}${esc(v)}</button>`).join('')}</div>`;
  }
  function step1(d) {
    const f = (key, label, ph) => `<div class="field" data-wrap="${key}"><label class="label" for="f-${key}">${label}</label>
      <input class="input" id="f-${key}" data-field="${key}" value="${esc(d[key])}" placeholder="${ph}" autocomplete="off" autocapitalize="words" enterkeyhint="next">
      <div data-sug="${key}">${suggestHTML(key)}</div></div>`;
    return [`
      <div><h2 class="title">¿Dónde es el trabajo?</h2><p class="lead"><span class="date-chip">${icon('clock', 'i-s')}${esc(fmtDate(d.createdAt))}</span></p><p class="lead">Completá lo que tengas. Ningún dato es obligatorio.</p></div>
      <div>${f('cliente', 'Cliente o firma', 'Ej.: Satusagger')}${f('campo', 'Campo o establecimiento', 'Ej.: La Alcira')}${f('pivote', 'Nombre del pivote', 'Ej.: Pivote 3')}
        <div class="field" data-wrap="equipo"><label class="label" for="f-equipo">Nº de equipo</label><input class="input num" id="f-equipo" data-field="equipo" value="${esc(d.equipo)}" placeholder="Ej.: L2.EQ41" autocomplete="off" autocapitalize="characters" spellcheck="false"></div>
        <div class="field" data-wrap="acompanante"><label class="label" for="f-acomp">Compañero de instalación</label><input class="input" id="f-acomp" data-field="acompanante" value="${esc(d.acompanante)}" placeholder="Si fuiste con alguien" autocomplete="off" autocapitalize="words"></div></div>`,
      nextBtn()];
  }

  // Paso 2
  function step2(d) {
    return [`
      <div><h2 class="title">¿Qué trabajo vas a hacer?</h2><p class="lead">Opcional.</p></div>
      <div class="choices" role="radiogroup">${CFG.tiposTrabajo.map(t => `
        <button class="choice" role="radio" aria-checked="${d.tipoTrabajo === t.id}" data-act="pick" data-field="tipoTrabajo" data-value="${t.id}">
          <span class="c-ico">${icon(t.icon, 'i-l')}</span><span class="c-name">${esc(t.label)}</span><span class="tick">${icon('check')}</span></button>`).join('')}</div>
      ${d.tipoTrabajo === 'otro' ? `<div class="field" data-wrap="tipoTrabajoOtro"><label class="label" for="f-tto">¿Cuál?</label><input class="input" id="f-tto" data-field="tipoTrabajoOtro" value="${esc(d.tipoTrabajoOtro)}" placeholder="Describí el trabajo"></div>` : ''}`,
      nextBtn()];
  }

  // Paso 3
  const PRES_UNIDADES = ['bar', 'PSI', 'kPa', 'kgf/cm²'];
  const presTxt = (v, u) => v === '' || v == null ? '' : `${v} ${u || 'bar'}`;
  const devInfo = id => CFG.dispositivos.find(x => x.id === id);
  const allTableros = () => Array.from(new Set([...(CFG.tableros || []), ...(S.config.tableros || [])]));
  function photoBlock(kind, d) {
    const fotoId = d[kind + 'Foto'];
    const reading = S.photoReading[kind];
    const label = kind === 'serial' ? 'Sacar foto de la etiqueta' : 'Sacar foto del tablero';
    let status = '';
    if (reading) status = `<span class="reading"><span class="spinner"></span>Leyendo la foto…</span>`;
    else if (d[kind + 'Fuente'] === 'foto') status = `<span class="pill ok">${icon('check', 'i-s')}Leído de la foto. Revisá que coincida.</span>`;
    else if (fotoId && !d[kind]) status = `<span class="hint" style="margin:0">${S.online && serverOk() ? 'No se pudo leer. Escribilo a mano.' : 'Sin conexión: la foto quedó guardada. Escribilo a mano o seguí: se lee al enviar.'}</span>`;
    else if (fotoId) status = `<span class="pill">${icon('image', 'i-s')}Foto guardada</span>`;
    return `<div class="photo-row">${fotoId ? `<img class="thumb" data-photo="${esc(fotoId)}" alt="Foto">` : ''}
      <label class="btn btn-secondary" style="flex:1">${icon('camera')}${fotoId ? 'Sacar otra foto' : label}<input type="file" accept="image/*" capture="environment" class="sr" data-photo-input="${kind}"></label></div>
      <div style="margin-top:8px" data-photo-status="${kind}">${status}</div>`;
  }
  function step3(d) {
    const dev = devInfo(d.dispositivo);
    const tabl = allTableros();
    if (d.devDet && d.dispositivo) return step3Datos(d, dev, tabl);
    return [`
      <div><h2 class="title">Dispositivo</h2><p class="lead">Elegí qué dispositivo vas a instalar. En el paso siguiente cargás sus datos.</p></div>
      <div class="choices" role="radiogroup">${CFG.dispositivos.map((x, i, arr) => `
        <button class="choice" role="radio" aria-checked="${d.dispositivo === x.id}" data-act="pick" data-field="dispositivo" data-value="${x.id}" ${i === arr.length - 1 && arr.length % 2 ? 'style="grid-column:1/-1;min-height:72px"' : ''}>
          <span class="c-code">${x.id === 'OTRO' ? icon('ellipsis', 'i-l') : esc(x.id)}</span><span class="c-name">${esc(x.label)}</span><span class="tick">${icon('check')}</span></button>`).join('')}</div>
      ${d.dispositivo === 'OTRO' ? `<div class="field" data-wrap="dispositivoOtro"><label class="label" for="f-do">¿Qué dispositivo?</label><input class="input" id="f-do" data-field="dispositivoOtro" value="${esc(d.dispositivoOtro)}"></div>` : ''}
`,
      nextBtn()];
  }
  // Sin número de serie el equipo no se puede rastrear: se pide el número o la foto de la etiqueta.
  // Si la etiqueta no se puede leer, el instalador lo declara y queda como advertencia.
  function sinSerialHTML(d) {
    if (d.serial && d.serial.trim()) return '';
    if (d.sinSerial) return `<div class="banner warn" style="margin-top:12px">${icon('triangle-alert')}<div><b>Marcado sin número de serie</b>Va a figurar como advertencia para Juan. Si después lo conseguís, editá el trabajo y cargalo.<br><button class="btn btn-ghost" data-act="sin-serial-no" style="padding-left:0;margin-top:4px">Deshacer</button></div></div>`;
    if (d.serialFoto) return '';
    return `<button class="btn btn-ghost" data-act="sin-serial" style="padding-left:0;margin-top:8px">${icon('circle-alert', 'i-s')}No se puede leer la etiqueta</button>`;
  }
  function step3Datos(d, dev, tabl) {
    const nombre = d.dispositivo === 'OTRO' ? (d.dispositivoOtro || 'Otro') : `${dev.label} (${dev.id})`;
    return [`
      <div><h2 class="title">Datos del dispositivo</h2>
        <div class="card card-row" style="margin-top:12px"><span class="badge-icon">${icon('cpu')}</span><span class="grow"><span class="card-sub" style="display:block">Dispositivo</span><span class="card-title">${esc(nombre)}</span></span><button class="btn btn-ghost" data-act="dev-change">${icon('pencil', 'i-s')}Cambiar</button></div>
        <p class="lead" style="margin-top:12px">Completá los datos de abajo. Deslizá hasta el final antes de seguir.</p></div>
      <div class="card">
        <div class="field" data-wrap="serial"><label class="label" for="f-serial">Número de serie <span class="req">obligatorio</span></label>
          <input class="input num" id="f-serial" data-field="serial" value="${esc(d.serial)}" placeholder="Ej.: 292947" autocomplete="off" autocapitalize="characters" spellcheck="false"></div>
        ${photoBlock('serial', d)}
        <div id="sin-serial">${sinSerialHTML(d)}</div>
      </div>
      ${dev && dev.tablero ? `<div class="card">
        <div class="field" data-wrap="tablero"><label class="label" for="f-tablero">Modelo de tablero</label>
          <input class="input" id="f-tablero" data-field="tablero" value="${esc(d.tablero)}" placeholder="${esc(tabl[0] ? 'Ej.: ' + tabl[0] : 'Modelo del tablero')}" autocomplete="off">
          <div data-sug="tablero">${tableroSug(d)}</div></div>
        ${photoBlock('tablero', d)}
        <div class="field" data-wrap="nroPanel" style="margin-top:16px"><label class="label" for="f-nropanel">Nº de panel</label><input class="input num" id="f-nropanel" data-field="nroPanel" value="${esc(d.nroPanel)}" autocomplete="off" spellcheck="false"></div>
      </div>` : ''}
      ${equipoCard(d)}`,
      nextBtn()];
  }
  function equipoCard(d) {
    const num = (key, label, unit, ph) => `<div class="field" data-wrap="${key}"><label class="label" for="f-${key}">${label}</label>
      <div class="input-wrap"><input class="input num" id="f-${key}" data-field="${key}" inputmode="decimal" value="${esc(d[key])}" placeholder="${ph}" autocomplete="off" style="padding-right:70px"><span class="suffix">${unit}</span></div></div>`;
    // Presión: el instalador elige la unidad en la que lee el registro.
    const pres = (key, label) => { const u = d[key + 'Unidad'] || 'bar'; return `<div class="field" data-wrap="${key}"><label class="label" for="f-${key}">${label}</label>
      <div class="input-wrap"><input class="input num" id="f-${key}" data-field="${key}" inputmode="decimal" value="${esc(d[key])}" placeholder="Ej.: 2,5" autocomplete="off" style="padding-right:118px">
        <select class="unit-sel" data-field="${key}Unidad" aria-label="Unidad de ${label.toLowerCase()}">${PRES_UNIDADES.map(x => `<option value="${x}" ${x === u ? 'selected' : ''}>${x}</option>`).join('')}</select></div></div>`; };
    return `<div class="card"><div class="card-title" style="margin-bottom:4px">Datos del equipo</div><p class="hint" style="margin:0 0 14px">Opcionales. Cargá los que tengas a mano.</p>
      <div class="field" data-wrap="configuracion"><label class="label" for="f-configuracion">Configuración del equipo</label><input class="input" id="f-configuracion" data-field="configuracion" value="${esc(d.configuracion)}" placeholder="Ej.: 10 tramos 8000 x 54 m, voladizo 25 m" autocomplete="off"></div>
      ${num('caudal', 'Caudal de cartilla', 'm³/h', 'Ej.: 150,1')}${num('lamina', 'Lámina mínima', 'mm', 'Ej.: 1,6')}${num('horasVuelta', 'Horas en dar la vuelta al 100%', 'h', 'Ej.: 11,5')}
      ${num('tensionPanel', 'Tensión de panel', 'V', 'Ej.: 480')}${pres('presionPanel', 'Presión de panel')}${pres('presionManometro', 'Presión de manómetro')}</div>`;
  }
  function tableroSug(d) {
    const q = norm(d.tablero), list = allTableros();
    if (list.some(v => norm(v) === q)) return '';
    const hits = (q ? list.filter(v => norm(v).includes(q)) : list).slice(0, 6);
    return hits.length ? `<div class="suggest">${hits.map(v => `<button data-act="pick-sug" data-field="tablero" data-value="${esc(v)}">${icon('circuit-board', 'i-s')}${esc(v)}</button>`).join('')}</div>` : '';
  }

  // Validación por paso
  function validate(step) {
    const d = S.draft, errs = [];
    if (step === 1) {
      // Ningún dato es obligatorio en este paso.
    }
    // Paso 2: opcional.
    if (step === 4) {
      const falta = pts(d).find(p => !ptDone(d, p.key));
      if (falta) errs.push([null, `Falta confirmar el punto: ${falta.name}.`]);
      else if (!isUno(d) && d.barricada == null) errs.push([null, 'Respondé si el pivote tiene barricadas.']);
    }
    if (step === 3) {
      if (!d.dispositivo) errs.push([null, 'Elegí el dispositivo.']);
      else {
        if (d.dispositivo === 'OTRO' && !d.dispositivoOtro.trim()) errs.push(['dispositivoOtro', 'Escribí qué dispositivo es.']);
        // Serial: obligatorio (escrito o con foto de la etiqueta), salvo que se declare ilegible.
        if (!String(d.serial || '').trim() && !d.serialFoto && !d.sinSerial) errs.push(['serial', 'Cargá el número de serie o sacale una foto a la etiqueta. Sin él, el equipo no se puede rastrear.']);
        // Modelo de tablero: obligatorio para CVP y FC (escrito o con foto).
        const dev = devInfo(d.dispositivo);
        if (dev && dev.tablero && !d.tablero.trim() && !d.tableroFoto) errs.push(['tablero', 'Escribí el modelo de tablero o sacale una foto.']);
      }
    }
    return errs;
  }
  function showErrors(errs) {
    $$('.field.invalid').forEach(f => { f.classList.remove('invalid'); const m = $('.err-msg', f); m && m.remove(); });
    let first = null;
    errs.forEach(([field, msg]) => {
      const w = field && $(`[data-wrap="${field}"]`);
      if (w) {
        w.classList.add('invalid');
        w.insertAdjacentHTML('beforeend', `<div class="err-msg">${icon('circle-alert', 'i-s')}${esc(msg)}</div>`);
        first = first || w;
      } else toast(msg, 'circle-alert');
    });
    if (first) { first.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
    vibrate(30);
  }

  // ---------- Paso 4: coordenadas ----------
  function step4(d) {
    if (isUno(d) && d.sub) d.sub = 0;
    if (d.sub >= pts(d).length) d.sub = 0;
    if (!d.puntos.barr1 && d.puntos.barr1 !== null) { d.puntos.barr1 = null; d.puntos.barr2 = null; }
    const p = ptShow(d, pts(d)[d.sub]);
    const pt = d.puntos[p.key];
    const mode = S.coordMode[p.key] || 'gps';
    const ptInfo = (q, key) => (!q && key === 'calle' && d.sinCalle === true) ? 'Sin calle' : (!q && key === 'voladizo' && isFC(d)) ? 'Opcional' : !q ? 'Falta' : q.acc != null ? `±${nf(q.acc, 1)} m` : (q.metodo === 'foto' ? 'Foto' : 'Manual');
    const tabs = `<div class="points${pts(d).length > 3 ? ' five' : ''}">${pts(d).map((x0, i) => { if (isUno(d) && i > 0) return `<button class="pt off" disabled aria-disabled="true" title="Este equipo no lo lleva">${icon(x0.icon)}<span>${esc(x0.short)}</span><span class="pt-acc">No aplica</span></button>`; const x = ptShow(d, x0); const q = d.puntos[x.key]; const ok = ptDone(d, x.key); const bad = q && q.acc != null && q.acc > CFG.gps.buena; return `<button class="pt ${i === d.sub ? 'now' : ''} ${ok ? 'done' : ''}" data-act="goto-pt" data-i="${i}">${icon(ok ? 'circle-check' : x.icon)}<span>${esc(x.short)}</span><span class="pt-acc num ${bad ? 'bad' : ''}">${esc(ptInfo(q, x.key))}</span></button>`; }).join('')}</div>`;
    const where = `<div class="where"><span class="badge-icon">${icon(p.icon, 'i-l')}</span><div><h2 class="title">${esc(p.name)}</h2><p class="lead">${esc(p.where)}</p></div></div>`;
    let body;
    const askCalle = p.key === 'calle' && !pt && d.sinCalle !== false;
    if (pt) body = confirmedCard(pt, p);
    else if (askCalle && d.sinCalle === true) body = `<div class="coord-card ok">
        <div class="card-row"><span class="badge-icon ok">${icon('circle-check')}</span><div class="grow"><div class="card-title">Este pivote no tiene calle de acceso</div><div class="card-sub">Solo se registran el centro y el voladizo.</div></div></div>
        <button class="btn btn-ghost" data-act="calle-si" style="margin-top:8px;padding-left:0">${icon('route', 'i-s')}Sí tiene calle, medirla</button></div>`;
    else if (askCalle) body = `<div class="card"><div class="card-title" style="font-size:18px">¿El pivote tiene calle de acceso?</div>
        <p class="hint" style="margin:6px 0 16px">Si no tiene, se registran solo el centro y el voladizo.</p>
        <div style="display:grid;gap:10px"><button class="btn btn-primary" data-act="calle-si">${icon('route')}Sí, tiene calle</button>
        <button class="btn btn-secondary" data-act="calle-no">${icon('x')}No tiene calle</button></div></div>`;
    else body = `${p.key === 'calle' ? `<button class="btn btn-ghost" data-act="calle-no" style="padding-left:0;margin-bottom:-8px">${icon('x', 'i-s')}Este pivote no tiene calle</button>` : ''}<div class="seg" role="tablist">
        <button role="tab" aria-selected="${mode === 'gps'}" data-act="mode" data-mode="gps">${icon('satellite', 'i-s')}GPS</button>
        <button role="tab" aria-selected="${mode === 'manual'}" data-act="mode" data-mode="manual">${icon('keyboard', 'i-s')}Manual</button>
        <button role="tab" aria-selected="${mode === 'foto'}" data-act="mode" data-mode="foto">${icon('camera', 'i-s')}Foto</button></div>
      <div id="method">${mode === 'gps' ? instrumentHTML() : mode === 'manual' ? manualHTML(p.key) : fotoGpsHTML(p.key)}</div>`;
    const fcNote = p.key === 'voladizo' && isFC(d) && !pt ? `<div class="banner info">${icon('info')}<div><b>Opcional en Field Commander</b>El FC tiene GPS integrado: no hace falta el voladizo ni el ángulo del panel. Si querés, medilo igual para el registro.<br><button class="btn btn-secondary" data-act="next" style="margin-top:10px">Seguir sin voladizo${icon('chevron-right')}</button></div></div>` : '';
    const extra = p.key === 'voladizo' && !isFC(d) ? `
      <div class="card">
        <div class="field" data-wrap="anguloPanel"><label class="label" for="f-ang">Ángulo que marca el panel</label>
          <div class="input-wrap"><input class="input num" id="f-ang" data-field="anguloPanel" inputmode="decimal" value="${esc(d.anguloPanel)}" placeholder="Ej.: 132,5"><span class="suffix">°</span></div>
          <span class="hint">Leelo en el panel de control con el pivote en la misma posición.</span></div>
        <div style="margin-top:14px"><div class="check" role="checkbox" tabindex="0" aria-checked="${!!d.pivoteDetenido}" data-act="toggle-detenido" data-wrap="pivoteDetenido">
          <span class="box">${icon('check')}</span><div><b>El pivote quedó detenido</b><span>Entre la medición del voladizo y la lectura del panel.</span></div></div></div>
      </div>` : '';
    // Pregunta de barricadas: en la pestaña de la calle, una vez resuelta la calle.
    const barrQ = !isUno(d) && p.key === 'calle' && (pt || d.sinCalle === true) ? (d.barricada == null
      ? `<div class="card"><div class="card-title" style="font-size:18px">¿El pivote tiene barricadas?</div>
        <p class="hint" style="margin:6px 0 16px">Topes donde el pivote frena y vuelve. Si tiene, se miden las dos.</p>
        <div style="display:grid;gap:10px"><button class="btn btn-primary" data-act="barr-si">${icon('octagon')}Sí, tiene barricadas</button>
        <button class="btn btn-secondary" data-act="barr-no">${icon('x')}No tiene</button></div></div>`
      : `<div class="card card-row"><span class="badge-icon">${icon('octagon')}</span><span class="grow"><span class="card-sub" style="display:block">Barricadas</span><span class="card-title">${d.barricada ? 'Sí, se miden las dos' : 'No tiene'}</span></span><button class="btn btn-ghost" data-act="${d.barricada ? 'barr-no' : 'barr-si'}">${d.barricada ? 'No tiene' : 'Sí tiene'}</button></div>`) : '';
    return [`${tabs}${where}${fcNote}${body}${barrQ}${extra}`, coordsBottom(d)];
  }

  function confirmedCard(pt, p) {
    const m = { gps: 'GPS del celular', manual: 'Carga manual', foto: 'Foto del GPS' }[pt.metodo];
    const accPill = pt.acc != null ? `<span class="pill ${pt.acc <= CFG.gps.buena ? 'ok' : 'warn'} num">±${nf(pt.acc, 1)} m</span>` : '';
    const decPill = pt.decimals != null && pt.decimals < 5 ? `<span class="pill warn">Pocos decimales</span>` : '';
    return `<div class="coord-card ok">
      <div class="card-row"><span class="badge-icon ok">${icon('circle-check')}</span><div class="grow"><div class="card-title">Punto confirmado</div><div class="card-sub">${esc(m)}</div></div></div>
      <div class="coord-main num" style="margin-top:14px">${esc(G.toDMS(pt.lat, true))}<br>${esc(G.toDMS(pt.lon, false))}</div>
      <div class="coord-dec num">${pt.lat.toFixed(6)}, ${pt.lon.toFixed(6)}</div>
      <div class="meta-row">${accPill}${decPill}</div>
      ${pt.diag ? diagDetails(pt.diag) : ''}
      <button class="btn btn-ghost" data-act="redo-pt" style="margin-top:8px;padding-left:0">${icon('rotate-ccw', 'i-s')}Medir de nuevo</button></div>`;
  }

  function coordsBottom(d) {
    const p = pts(d)[d.sub];
    const pt = d.puntos[p.key];
    const mode = S.coordMode[p.key] || 'gps';
    if (p.key === 'calle' && !pt && d.sinCalle == null) return `<button class="btn btn-primary" disabled>Respondé si tiene calle</button>`;
    if (p.key === 'calle' && !isUno(d) && d.barricada == null && (pt || d.sinCalle === true)) return `<button class="btn btn-primary" disabled>Respondé si tiene barricadas</button>`;
    if (pt || (ptDone(d, p.key) && !(p.key === 'voladizo' && isFC(d)))) {
      const L = pts(d), n = L.length;
      const nextI = Array.from({ length: n - 1 }, (_, k) => (d.sub + k + 1) % n).find(i => !ptDone(d, L[i].key));
      if (nextI != null) return `<button class="btn btn-primary" data-act="next-pt" data-i="${nextI}">Ir a ${esc(L[nextI].name.toLowerCase())}${icon('chevron-right')}</button>`;
      return `<button class="btn btn-primary" data-act="next">Ver resultado${icon('chevron-right')}</button>`;
    }
    if (mode === 'gps') {
      const m = S.meter;
      if (m && m.phase === 'ready') return `<button class="btn btn-secondary" data-act="gps-restart" style="flex:0 0 auto">${icon('rotate-ccw')}Repetir</button><button class="btn btn-primary" data-act="gps-confirm">${icon('check')}Confirmar punto</button>`;
      if (m && (m.phase === 'acquiring' || m.phase === 'stabilizing')) return `<button class="btn btn-secondary" data-act="gps-cancel">Cancelar medición</button>`;
      return `<button class="btn btn-primary" data-act="gps-start">${icon('crosshair')}${m && m.phase === 'failed' ? 'Intentar de nuevo' : 'Empezar medición'}</button>`;
    }
    if (mode === 'foto' && !S.manual[p.key + '_fotoId']) return `<label class="btn btn-primary">${icon('camera')}Sacar foto del GPS<input type="file" accept="image/*" capture="environment" class="sr" data-gpsphoto="${p.key}"></label>`;
    return `<button class="btn btn-primary" data-act="manual-use">${icon('check')}Usar esta coordenada</button>`;
  }
  function refreshBottom() { const b = $('#bottom'); if (b && S.screen === 'wizard') b.innerHTML = S.draft.step === 4 ? coordsBottom(S.draft) : b.innerHTML; }

  // Carga manual
  function manualHTML(key) {
    const m = S.manual[key] || { lat: '', lon: '' };
    return `<div class="card">
      <div class="field" data-wrap="m-lat"><label class="label" for="m-lat">Latitud</label><input class="input num" id="m-lat" data-manual="lat" value="${esc(m.lat)}" placeholder="-38,153412 o 38°09'12,3&quot;" autocomplete="off" spellcheck="false"></div>
      <div class="field" data-wrap="m-lon"><label class="label" for="m-lon">Longitud</label><input class="input num" id="m-lon" data-manual="lon" value="${esc(m.lon)}" placeholder="-58,775021 o 58°46'30,1&quot;" autocomplete="off" spellcheck="false"></div>
      <div id="interp">${interpHTML(key)}</div>
      <span class="hint">Podés escribir grados decimales o grados, minutos y segundos separados por espacios. El signo negativo lo pone la app.</span></div>`;
  }
  function interpHTML(key) {
    const m = S.manual[key] || {};
    const la = G.parseCoord(m.lat), lo = G.parseCoord(m.lon);
    if (!m.lat && !m.lon) return '';
    const parts = [];
    if (m.lat && !la) parts.push(`<div class="err-msg">${icon('circle-alert', 'i-s')}No entiendo la latitud.</div>`);
    if (m.lon && !lo) parts.push(`<div class="err-msg">${icon('circle-alert', 'i-s')}No entiendo la longitud.</div>`);
    if (la && lo) {
      const pt = { lat: la.value, lon: lo.value };
      parts.push(`<div class="interp num">Entendí: <b>${esc(G.toDMS(pt.lat, true))}  ${esc(G.toDMS(pt.lon, false))}</b></div>`);
      if (!G.inArgentina(pt)) parts.push(`<div class="banner error" style="margin-top:10px">${icon('triangle-alert')}<div>Este punto cae fuera de Argentina. ¿Están invertidas la latitud y la longitud?</div></div>`);
      if (Math.min(la.decimals, lo.decimals) < 5) parts.push(`<div class="banner warn" style="margin-top:10px">${icon('triangle-alert')}<div>Con pocos decimales el error puede pasar los 10 m. Si el GPS muestra más, cargalos todos.</div></div>`);
    }
    return parts.join('');
  }
  function fotoGpsHTML(key) {
    const fid = S.manual[key + '_fotoId'];
    const reading = S.photoReading['gps_' + key];
    if (!fid) return `<div class="banner info">${icon('camera')}<div><b>Foto de la pantalla del GPS</b>Sacale una foto a la pantalla donde se ve la coordenada. ${S.online && serverOk() ? 'La app la lee y te muestra el valor para que lo confirmes.' : 'Sin conexión no se puede leer: la foto queda guardada y escribís la coordenada a mano.'}</div></div>`;
    return `<div class="photo-row"><img class="thumb" data-photo="${esc(fid)}" alt="Foto del GPS"><div style="flex:1">${reading ? `<span class="reading"><span class="spinner"></span>Leyendo la coordenada…</span>` : `<span class="pill">${icon('image', 'i-s')}Foto guardada</span>`}</div>
      <label class="btn btn-ghost">${icon('rotate-ccw', 'i-s')}Otra<input type="file" accept="image/*" capture="environment" class="sr" data-gpsphoto="${key}"></label></div>
      ${S.manual[key + '_leido'] ? `<div class="banner ok" style="margin-top:12px">${icon('check')}<div>Leído de la foto. Revisá que coincida con la pantalla del GPS.</div></div>` : ''}
      ${manualHTML(key)}`;
  }

  function useManual() {
    const d = S.draft, p = pts(d)[d.sub], m = S.manual[p.key] || {};
    const la = G.parseCoord(m.lat), lo = G.parseCoord(m.lon);
    if (!la || !lo) return showErrors([['m-lat', 'Escribí latitud y longitud.']]);
    const pt = { lat: la.value, lon: lo.value };
    if (!G.inArgentina(pt)) return showErrors([['m-lon', 'Revisá el punto: cae fuera de Argentina.']]);
    const mode = S.coordMode[p.key] || 'gps';
    d.puntos[p.key] = { lat: pt.lat, lon: pt.lon, acc: null, decimals: Math.min(la.decimals, lo.decimals), metodo: mode === 'foto' ? 'foto' : 'manual', fotoId: mode === 'foto' ? S.manual[p.key + '_fotoId'] || null : null, texto: { lat: m.lat, lon: m.lon }, t: Date.now() };
    saveDraft(true); vibrate(40); toast('Punto confirmado');
    render('none');
  }

  // ---------- instrumento GPS ----------
  function accToR(a) {
    if (a == null) return 0;
    if (a <= 5) return Math.max(6, 40 * a / 5);
    if (a <= 10) return 40 + 35 * (a - 5) / 5;
    if (a <= 20) return 75 + 40 * (a - 10) / 10;
    return Math.min(132, 115 + 17 * (a - 20) / 10);
  }
  function stateOf(acc) {
    if (acc == null) return 'idle';
    if (acc <= CFG.gps.buena) return 'green';
    if (acc < CFG.gps.regular) return 'yellow';
    return 'red';
  }
  const STATE_COLOR = { green: '#5FD39A', yellow: '#F2C14E', red: '#F0766B', idle: '#B4CDE6' };

  function instrumentHTML(diagMode) {
    return `<section class="instrument" aria-live="polite">
      <div class="readout"><div class="big num" id="g-big">--<small>m</small></div>
        <div class="state idle" id="g-state">${icon('satellite', 'i-s')}<span>Listo para medir</span></div></div>
      <svg class="radar" viewBox="0 0 300 300" role="img" aria-label="Indicador de precisión del GPS">
        <circle cx="150" cy="150" r="140" fill="#0D3A66"/>
        <circle class="ring" cx="150" cy="150" r="40"/><circle class="ring" cx="150" cy="150" r="75"/><circle class="ring" cx="150" cy="150" r="115"/>
        <line class="axis" x1="150" y1="14" x2="150" y2="286"/><line class="axis" x1="14" y1="150" x2="286" y2="150"/>
        <text class="ring-label" x="178" y="122">5 m</text><text class="ring-label" x="203" y="96">10 m</text><text class="ring-label" x="232" y="68">20 m</text>
        <text x="150" y="32" text-anchor="middle" fill="#B4CDE6" font-size="12" font-weight="700">N</text>
        <g class="sweep" id="g-sweep"><path d="M150 150 L150 12 A138 138 0 0 1 219 30.4 Z" fill="#11C7FF" fill-opacity=".08"/><line x1="150" y1="150" x2="150" y2="12" stroke="#11C7FF" stroke-opacity=".5" stroke-width="1.5"/></g>
        <circle class="acc" id="g-acc" cx="150" cy="150" r="0" fill="#B4CDE6" fill-opacity=".16" stroke="#B4CDE6" stroke-width="2"/>
        <g id="g-dots"></g>
        <circle cx="150" cy="150" r="5" fill="#F4F6F5"/><circle id="g-ok" cx="150" cy="150" r="0" fill="none" stroke="#5FD39A" stroke-width="3"/>
      </svg>
      <p class="inst-msg" id="g-msg">${diagMode ? 'Tocá Empezar para iniciar una medición de prueba.' : 'Tocá Empezar medición. Si el celular pide permiso de ubicación, tocá Permitir.'}</p>
      <div class="bar" id="g-bar" hidden><i></i></div>
      <div class="inst-stats num" id="g-stats"></div>
    </section>
    <div id="g-extra"></div>`;
  }

  class GpsMeter {
    constructor(onUpdate) { this.onUpdate = onUpdate; this.reset(); }
    reset() {
      this.phase = 'idle'; this.readings = []; this.collected = []; this.last = null; this.result = null;
      this.startT = null; this.goodT = null; this.stabT0 = null; this.lost = 0; this.n = 0; this.error = null; this.progress = 0;
    }
    start() {
      this.stop(); this.reset();
      if (!('geolocation' in navigator)) { this.phase = 'unavailable'; this.error = 'Este celular no permite usar la ubicación desde la app.'; return this.onUpdate(this); }
      this.phase = 'acquiring'; this.startT = Date.now();
      this.watch = navigator.geolocation.watchPosition(p => this.onPos(p), e => this.onErr(e), { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 });
      this.timer = setInterval(() => this.tick(), 200);
      this.onUpdate(this);
    }
    stop() {
      if (this.watch != null) navigator.geolocation.clearWatch(this.watch);
      this.watch = null; clearInterval(this.timer); this.timer = null;
    }
    onPos(p) {
      const g = CFG.gps;
      const r = { t: Date.now(), lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy, status: '' };
      this.n++; this.last = r; this.readings.push(r);
      if (this.n <= g.lecturasDescartadasAlInicio) { r.status = 'inicio'; return this.onUpdate(this); }
      if (this.phase === 'acquiring') {
        if (r.acc <= g.buena) {
          this.phase = 'stabilizing'; this.stabT0 = r.t; if (!this.goodT) this.goodT = r.t;
          this.collected = [r]; r.status = 'aceptada'; this.lost = 0;
        } else r.status = 'sin usar';
      } else if (this.phase === 'stabilizing') {
        if (r.acc <= g.toleranciaEstabilizacion) { this.collected.push(r); r.status = 'aceptada'; this.lost = 0; }
        else { r.status = 'descartada'; if (r.acc >= g.regular) this.lost++; }
        if (this.lost >= 4) { this.phase = 'acquiring'; this.collected.forEach(c => { c.status = 'descartada'; }); this.collected = []; this.lostMsg = true; }
      }
      this.onUpdate(this);
    }
    onErr(e) {
      if (e.code === 1) { this.phase = 'denied'; this.stop(); }
      else if (e.code === 2) { this.error = 'El celular no encuentra su ubicación. Revisá que la ubicación esté activada.'; }
      this.onUpdate(this);
    }
    tick() {
      const g = CFG.gps;
      if (this.phase === 'stabilizing') {
        const el = Date.now() - this.stabT0;
        this.progress = Math.min(1, el / g.estabilizacionMs);
        if (el >= g.estabilizacionMs && this.collected.length >= g.lecturasMinimas) return this.finish();
        if (el >= g.estabilizacionMs * 2.5) { this.phase = 'failed'; this.error = 'No se pudo estabilizar la ubicación. Probá de nuevo en un lugar más despejado.'; this.stop(); }
      }
      this.onUpdate(this);
    }
    finish() {
      const avg = G.averageReadings(this.collected);
      const usedSet = new Set();
      this.result = Object.assign(avg, { t: Date.now() });
      this.phase = 'ready'; this.progress = 1; this.stop(); vibrate(60);
      this.onUpdate(this);
    }
    diagSummary() {
      const r = this.result;
      return {
        fecha: new Date(r ? r.t : Date.now()).toISOString(),
        lecturas: this.readings.length,
        aceptadas: this.readings.filter(x => x.status === 'aceptada').length,
        descartadas: this.readings.filter(x => x.status !== 'aceptada').length,
        usadasEnPromedio: r ? r.used : 0,
        segundosHastaBuenaPrecision: this.goodT ? Math.round((this.goodT - this.startT) / 100) / 10 : null,
        segundosTotales: Math.round(((r ? r.t : Date.now()) - this.startT) / 100) / 10,
        lat: r ? r.lat : null, lon: r ? r.lon : null, precision: r ? r.acc : null, dispersion: r ? r.spread : null,
        lecturasDetalle: this.readings.map(x => ({ t: x.t, lat: x.lat, lon: x.lon, acc: x.acc, estado: x.status || 'sin usar' }))
      };
    }
  }

  function stopMeter() { if (S.meter) { S.meter.stop(); if (S.meter.phase !== 'ready') S.meter = null; } }

  function paintInstrument(m, diagMode) {
    const big = $('#g-big'); if (!big) return;
    const acc = m.phase === 'ready' ? m.result.acc : (m.last ? m.last.acc : null);
    const st = m.phase === 'ready' ? 'green' : stateOf(acc);
    const col = STATE_COLOR[st];
    const a = $('#g-acc');
    a.setAttribute('r', accToR(acc)); a.setAttribute('fill', col); a.setAttribute('stroke', col);
    big.innerHTML = acc == null ? '--<small>m</small>' : `±${nf(acc, acc < 10 ? 1 : 0)}<small>m</small>`;
    $('#g-sweep').style.display = (m.phase === 'acquiring' || m.phase === 'stabilizing') ? '' : 'none';
    $('#g-ok').setAttribute('r', m.phase === 'ready' ? 22 : 0);
    // puntos de lecturas recientes, relativos al promedio en curso (8 px por metro)
    const recent = m.readings.filter(r => r.status === 'aceptada' || r.status === 'sin usar').slice(-24);
    const ref = m.phase === 'ready' ? m.result : (m.collected.length ? G.averageReadings(m.collected) : recent[recent.length - 1]);
    $('#g-dots').innerHTML = ref ? recent.map(r => { const l = G.toLocal(ref, r); const k = 8; const x = Math.max(-130, Math.min(130, l.x * k)), y = Math.max(-130, Math.min(130, l.y * k)); return `<circle cx="${(150 + x).toFixed(1)}" cy="${(150 - y).toFixed(1)}" r="3" fill="#F4F6F5" fill-opacity="${r.status === 'aceptada' ? .9 : .35}"/>`; }).join('') : '';

    let label, ic, cls = st, msg = '';
    if (m.phase === 'idle') { label = 'Listo para medir'; ic = 'satellite'; cls = 'idle'; }
    else if (m.phase === 'acquiring' && acc == null) { label = 'Buscando tu ubicación…'; ic = 'satellite'; cls = 'idle'; msg = 'Mantené el celular quieto, a cielo abierto.'; }
    else if (m.phase === 'acquiring' && st === 'red') { label = 'Precisión insuficiente'; ic = 'triangle-alert'; msg = m.lostMsg ? 'Se perdió precisión. Buscando de nuevo.' : 'Mantené el celular quieto.'; }
    else if (m.phase === 'acquiring') { label = 'Mejorando precisión…'; ic = 'gauge'; msg = 'Mantené el celular quieto.'; }
    else if (m.phase === 'stabilizing') { label = 'Buena precisión'; ic = 'check'; msg = 'Buena precisión. Estabilizando ubicación.'; }
    else if (m.phase === 'ready') { label = 'Punto listo'; ic = 'circle-check'; msg = diagMode ? 'Medición terminada.' : 'Punto listo para confirmar.'; }
    else if (m.phase === 'failed') { label = 'No se pudo estabilizar'; ic = 'circle-alert'; cls = 'red'; msg = m.error; }
    else if (m.phase === 'denied') { label = 'Ubicación bloqueada'; ic = 'lock'; cls = 'red'; }
    else if (m.phase === 'unavailable') { label = 'Sin ubicación'; ic = 'circle-alert'; cls = 'red'; msg = m.error; }
    if (m.error && m.phase === 'acquiring' && !m.last) msg = m.error;
    if (m.phase === 'acquiring' && Date.now() - m.startT > 60000) msg = 'Está tardando. Alejate de techos, árboles y de la camioneta, y esperá.';
    const stEl = $('#g-state'); stEl.className = 'state ' + cls; stEl.innerHTML = `${icon(ic, 'i-s')}<span>${esc(label)}</span>`;
    $('#g-msg').textContent = msg;
    const bar = $('#g-bar');
    bar.hidden = !(m.phase === 'stabilizing' || m.phase === 'ready');
    $('i', bar).style.width = Math.round((m.progress || 0) * 100) + '%';
    $('#g-stats').innerHTML = m.readings.length ? `<span>${m.readings.length} lecturas</span><span>${m.collected.length || (m.result ? m.result.used : 0)} en el promedio</span>${m.phase === 'stabilizing' ? `<span>${Math.max(0, Math.ceil((CFG.gps.estabilizacionMs - (Date.now() - m.stabT0)) / 1000))} s</span>` : ''}` : '';

    const extra = $('#g-extra');
    if (extra) {
      if (m.phase === 'denied') extra.innerHTML = permissionHelp();
      else if (m.phase === 'ready' && !diagMode) {
        const r = m.result;
        extra.innerHTML = `<div class="coord-card" style="margin-top:16px"><div class="coord-main num">${esc(G.toDMS(r.lat, true))}<br>${esc(G.toDMS(r.lon, false))}</div><div class="coord-dec num">${r.lat.toFixed(6)}, ${r.lon.toFixed(6)}</div><div class="meta-row"><span class="pill ok num">±${nf(r.acc, 1)} m</span><span class="pill num">${r.used} lecturas promediadas</span></div>${diagDetails(m.diagSummary())}</div>`;
      } else extra.innerHTML = '';
    }
  }

  function permissionHelp() {
    const ios = /iphone|ipad/i.test(navigator.userAgent);
    return `<div class="banner error" style="margin-top:16px">${icon('lock')}<div><b>La app no tiene permiso para usar tu ubicación</b>
      ${ios ? 'Abrí Ajustes del iPhone, entrá a Privacidad y seguridad, después a Localización, y activala para Safari (Sitios web: Preguntar o Permitir).' : 'Abrí los Ajustes del celular, entrá a Aplicaciones, buscá Telemetría Irrisur (o Chrome), tocá Permisos y poné Ubicación en Permitir. Activá también Ubicación precisa.'}
      Después volvé y tocá Intentar de nuevo.</div></div>`;
  }

  function diagDetails(dg) {
    if (!dg) return '';
    return `<details class="diag" style="margin-top:14px"><summary>${icon('activity', 'i-s')}Detalle técnico</summary>
      <dl class="kv num"><dt>Lecturas recibidas</dt><dd>${dg.lecturas}</dd><dt>Aceptadas</dt><dd>${dg.aceptadas}</dd><dt>Descartadas</dt><dd>${dg.descartadas}</dd>
      <dt>Hasta buena precisión</dt><dd>${dg.segundosHastaBuenaPrecision == null ? '-' : nf(dg.segundosHastaBuenaPrecision, 1) + ' s'}</dd>
      <dt>Dispersión</dt><dd>${dg.dispersion == null ? '-' : nf(dg.dispersion, 1) + ' m'}</dd><dt>Medido</dt><dd>${esc(new Date(dg.fecha).toLocaleString('es-AR'))}</dd></dl></details>`;
  }

  function mountCoords() {
    const d = S.draft, p = pts(d)[d.sub];
    if (d.puntos[p.key]) return;
    if (p.key === 'calle' && d.sinCalle !== false) return;
    const mode = S.coordMode[p.key] || 'gps';
    if (mode === 'gps') {
      if (!S.meter || S.meter.key !== p.key) { S.meter = new GpsMeter(m => { paintInstrument(m); if (m._lastPhase !== m.phase) { m._lastPhase = m.phase; refreshBottom(); } }); S.meter.key = p.key; }
      else S.meter.onUpdate = m => { paintInstrument(m); if (m._lastPhase !== m.phase) { m._lastPhase = m.phase; refreshBottom(); } };
      paintInstrument(S.meter);
      if (navigator.permissions && navigator.permissions.query) {
        navigator.permissions.query({ name: 'geolocation' }).then(st => { if (st.state === 'denied' && S.meter && S.meter.phase === 'idle') { S.meter.phase = 'denied'; paintInstrument(S.meter); refreshBottom(); } }).catch(() => {});
      }
    }
    loadThumbs();
  }

  // ---------- Paso 5: resultado ----------
  function computeResult(d) {
    const { centro, calle, voladizo } = d.puntos;
    const ang = parseFloat(String(d.anguloPanel).replace(',', '.'));
    const sinCalle = d.sinCalle === true;
    let r;
    if (isUno(d)) {
      if (!centro) return null;
      r = { uno: true, rumboVoladizo: null, rumboCalle: null, angulo0: null, anguloCamino: null, distVoladizo: null, distCalle: null, sinCalle: false };
    } else if (isFC(d)) {
      if (!centro || (!calle && !sinCalle)) return null;
      const rc = calle ? G.bearing(centro, calle) : null;
      r = { fc: true, rumboVoladizo: voladizo ? G.bearing(centro, voladizo) : null, rumboCalle: rc, angulo0: null, anguloCamino: rc,
        distVoladizo: voladizo ? G.distance(centro, voladizo) : null, distCalle: calle ? G.distance(centro, calle) : null, sinCalle };
    } else if (!centro || !voladizo || (!calle && !sinCalle) || !isFinite(ang)) return null;
    else if (sinCalle) {
      const rv = G.bearing(centro, voladizo);
      r = { rumboVoladizo: rv, rumboCalle: null, angulo0: G.norm360(rv - ang), anguloCamino: null, distVoladizo: G.distance(centro, voladizo), distCalle: null, sinCalle: true };
    } else r = G.computeAngles(centro, calle, voladizo, ang);
    const warns = [];
    // Barricadas: ángulo desde Panel 0 (en FC, desde el norte). La 1 es donde empieza, en sentido horario, la zona bloqueada.
    if (d.barricada === true && !r.uno) {
      const B1 = d.puntos.barr1, B2 = d.puntos.barr2;
      if (!centro || !B1 || !B2) return null;
      const ref = r.fc ? 0 : r.angulo0;
      const m1 = { p: B1, rumbo: G.bearing(centro, B1), dist: G.distance(centro, B1) }, m2 = { p: B2, rumbo: G.bearing(centro, B2), dist: G.distance(centro, B2) };
      m1.ang = G.norm360(m1.rumbo - ref); m2.ang = G.norm360(m2.rumbo - ref);
      const span = (a, b) => G.norm360(b.ang - a.ang);
      let s1 = m1, s2 = m2;
      if (r.anguloCamino != null) { if (!(G.norm360(r.anguloCamino - m1.ang) < span(m1, m2))) { s1 = m2; s2 = m1; } }
      else if (span(m1, m2) > 180) { s1 = m2; s2 = m1; }
      const bloq = span(s1, s2);
      r.barr = { b1: s1.ang, b2: s2.ang, rumbo1: s1.rumbo, rumbo2: s2.rumbo, dist1: s1.dist, dist2: s2.dist, p1: s1.p, p2: s2.p, bloqueado: bloq, recorrido: 360 - bloq };
      if (bloq > 180) warns.push(`La zona bloqueada entre barricadas mide ${nf(bloq, 1)}°, más de media vuelta. Revisá las barricadas.`);
      if (bloq < 1) warns.push('Las dos barricadas quedaron casi en la misma dirección. Revisá que sean dos puntos distintos.');
      [s1, s2].forEach((b, i) => { if (r.distVoladizo && b.dist > r.distVoladizo * 1.1) warns.push(`Barricada ${i + 1}: está a ${fmtM(b.dist)} del centro, más lejos que el voladizo. Revisá ese punto.`); });
    }
    if (!String(d.serial || '').trim() && !d.serialFoto) warns.push('Sin número de serie: la etiqueta no se pudo leer. El equipo no se puede rastrear hasta cargarlo.');
    const [vMin, vMax] = CFG.distancias.voladizo, [cMin, cMax] = CFG.distancias.calle;
    if (r.distVoladizo != null && (r.distVoladizo < vMin || r.distVoladizo > vMax)) warns.push(`La distancia del centro al voladizo es de ${fmtM(r.distVoladizo)}: no parece la de un pivote. Revisá esos puntos.`);
    if (r.distCalle != null && (r.distCalle < cMin || r.distCalle > cMax)) warns.push(`La distancia del centro a la calle es de ${fmtM(r.distCalle)}. Revisá esos puntos.`);
    pts(d).forEach(p => {
      const pt = d.puntos[p.key];
      if (!pt) return;
      if (pt.acc != null && pt.acc > CFG.gps.buena) warns.push(`${p.name}: precisión de ±${nf(pt.acc, 1)} m, mayor a ${CFG.gps.buena} m.`);
      if (pt.decimals != null && pt.decimals < 5) warns.push(`${p.name}: la coordenada tiene pocos decimales; el error puede pasar los 10 m.`);
    });
    return Object.assign(r, { anguloPanel: r.fc || r.uno ? null : ang, advertencias: warns });
  }

  function resultBlock(d, res, readOnly) {
    const copyBtn = (v, label) => `<button class="copy-btn" data-act="copy" data-value="${v.toFixed(1)}" aria-label="Copiar ${esc(label)}">${icon('copy', 'i-s')}Copiar</button>`;
    if (res.uno) {
      const c = d.puntos.centro, dv = devInfo(d.dispositivo);
      return `<div class="banner info">${icon('info')}<div><b>${esc(dv ? dv.label : 'Este equipo')}: solo ubicación</b>No tiene calle ni voladizo, así que no hay ángulos para calcular. Se registra la ubicación del equipo.</div></div>
        ${c ? `<div class="result"><div><div class="r-label">Ubicación</div><div class="r-val num" style="font-size:20px">${c.lat.toFixed(6)}, ${c.lon.toFixed(6)}</div></div><button class="copy-btn" data-act="copy" data-value="${c.lat.toFixed(6)}, ${c.lon.toFixed(6)}">${icon('copy', 'i-s')}Copiar</button></div>` : ''}
        ${(res.advertencias || []).map(w => `<div class="banner warn">${icon('triangle-alert')}<div>${esc(w)}</div></div>`).join('')}`;
    }
    return `
      <div class="results">
        ${res.fc ? `<div class="banner info">${icon('info')}<div><b>Field Commander</b>Tiene GPS integrado: solo se calcula la calle respecto al norte.</div></div>` : `<div class="result"><div><div class="r-label">Panel 0</div><div class="r-val num">${fmtAngle(res.angulo0)}</div></div>${copyBtn(res.angulo0, 'Panel 0')}</div>`}
        ${res.anguloCamino != null ? `<div class="result"><div><div class="r-label">Camino del pivot</div><div class="r-val num">${fmtAngle(res.anguloCamino)}</div></div>${copyBtn(res.anguloCamino, 'Camino del pivot')}</div>` : res.fc ? `<div class="banner info">${icon('info')}<div>Sin calle de acceso: no hay ángulo para calcular. Se registra el centro.</div></div>` : `<div class="banner info">${icon('info')}<div>Sin calle de acceso: solo se calcula Panel 0.</div></div>`}
      </div>
      ${res.barr ? `<div class="results">
        <div class="result"><div><div class="r-label">Barricada 1${res.fc ? ' (desde el norte)' : ''}</div><div class="r-val num">${fmtAngle(res.barr.b1)}</div></div>${copyBtn(res.barr.b1, 'Barricada 1')}</div>
        <div class="result"><div><div class="r-label">Barricada 2${res.fc ? ' (desde el norte)' : ''}</div><div class="r-val num">${fmtAngle(res.barr.b2)}</div></div>${copyBtn(res.barr.b2, 'Barricada 2')}</div></div>
        <div class="banner info">${icon('octagon')}<div><b>El pivote recorre ${nf(res.barr.recorrido, 1)}°</b>Zona bloqueada de ${nf(res.barr.bloqueado, 1)}° entre la barricada 1 y la 2${res.anguloCamino != null ? ', con la calle adentro' : ''}.</div></div>` : ''}
      <div class="schematic" id="schematic"></div>
      <div class="dist">${res.fc ? [['Centro a calle', res.distCalle], ['Centro a voladizo', res.distVoladizo]].filter(x => x[1] != null).map(([k, v], i, a) => `<div class="card"${a.length === 1 ? ' style="grid-column:1/-1"' : ''}><span>${k}</span><b class="num">${fmtM(v)}</b></div>`).join('') : res.distCalle != null ? `<div class="card"><span>Centro a voladizo</span><b class="num">${fmtM(res.distVoladizo)}</b></div><div class="card"><span>Centro a calle</span><b class="num">${fmtM(res.distCalle)}</b></div>` : `<div class="card" style="grid-column:1/-1"><span>Centro a voladizo</span><b class="num">${fmtM(res.distVoladizo)}</b></div>`}</div>
      ${res.advertencias.length ? `<div class="banner warn">${icon('triangle-alert')}<div><b>Revisá antes de ${readOnly ? 'usar estos valores' : 'guardar'}</b>${res.advertencias.map(esc).join('<br>')}</div></div>` : ''}`;
  }

  function reviewBlock(d, editable) {
    const tt = d.tipoTrabajo === 'otro' ? d.tipoTrabajoOtro : (CFG.tiposTrabajo.find(t => t.id === d.tipoTrabajo) || {}).label;
    const dev = d.dispositivo === 'OTRO' ? d.dispositivoOtro : (devInfo(d.dispositivo) ? `${devInfo(d.dispositivo).label} (${d.dispositivo})` : '');
    const ptxt = pt => pt ? `${pt.lat.toFixed(6)}, ${pt.lon.toFixed(6)}${pt.acc != null ? ` (±${nf(pt.acc, 1)} m)` : ''}` : '-';
    const sec = (title, step, rows) => `<div class="card"><div class="review-h"><b>${title}</b>${editable ? `<button class="btn btn-ghost" data-act="edit-step" data-step="${step}">${icon('pencil', 'i-s')}Editar</button>` : ''}</div>
      <dl class="review">${rows.map(([k, v]) => `<div class="review-row"><dt>${k}</dt><dd class="num">${esc(v || '-')}</dd></div>`).join('')}</dl></div>`;
    return [
      sec('Ubicación', 1, [['Cliente', d.cliente], ['Campo', d.campo], ['Pivote', d.pivote], ['Nº de equipo', d.equipo], ['Instaladores', [d.operario && d.operario.name, d.acompanante].filter(Boolean).join(' y ')], ['Fecha', fmtDate(d.createdAt)]]),
      sec('Trabajo y dispositivo', 3, [['Tipo de trabajo', tt], ['Dispositivo', dev], ['Número de serie', d.serial || (d.serialFoto ? 'Se lee de la foto al enviar' : d.sinSerial ? 'Sin número: la etiqueta no se pudo leer' : '')], ...(devInfo(d.dispositivo) && devInfo(d.dispositivo).tablero ? [['Modelo de tablero', d.tablero || (d.tableroFoto ? 'Se lee de la foto al enviar' : '')], ['Nº de panel', d.nroPanel]] : [])]),
      sec('Datos del equipo', 3, [['Configuración', d.configuracion], ['Caudal de cartilla', d.caudal && d.caudal + ' m³/h'], ['Lámina mínima', d.lamina && d.lamina + ' mm'], ['Horas vuelta al 100%', d.horasVuelta && d.horasVuelta + ' h'], ['Tensión de panel', d.tensionPanel && d.tensionPanel + ' V'], ['Presión de panel', presTxt(d.presionPanel, d.presionPanelUnidad)], ['Presión de manómetro', presTxt(d.presionManometro, d.presionManometroUnidad)]]),
      isUno(d) ? sec('Coordenadas', 4, [['Ubicación del equipo', ptxt(d.puntos.centro)]]) : sec('Coordenadas', 4, [['Centro', ptxt(d.puntos.centro)], ['Calle', d.sinCalle === true ? 'Sin calle de acceso' : ptxt(d.puntos.calle)], ['Voladizo', isFC(d) && !d.puntos.voladizo ? 'No hace falta (FC)' : ptxt(d.puntos.voladizo)], ...(d.barricada === true ? [['Barricada 1', ptxt(d.puntos.barr1)], ['Barricada 2', ptxt(d.puntos.barr2)]] : d.barricada === false ? [['Barricadas', 'No tiene']] : []), ...(isFC(d) ? [] : [['Ángulo del panel', d.anguloPanel !== '' ? String(d.anguloPanel).replace('.', ',') + '°' : ''], ['Pivote detenido', d.pivoteDetenido ? 'Sí' : 'No']])])
    ].join('');
  }

  function step5(d) {
    const res = computeResult(d);
    if (!res) return [`<div class="banner error">${icon('circle-alert')}<div>${isUno(d) ? 'Falta la ubicación del equipo.' : isFC(d) ? 'Falta el centro o la calle.' : 'Faltan coordenadas o el ángulo del panel.'}</div></div>`, `<button class="btn btn-secondary" data-act="edit-step" data-step="4">Volver a coordenadas</button>`];
    return [`<div><h2 class="title">Resultado</h2><p class="lead">${isUno(d) ? 'Este equipo solo registra su ubicación.' : isFC(d) ? 'Calculado con el centro y la calle.' : d.sinCalle === true ? 'Calculado con el centro, el voladizo y el ángulo del panel.' : 'Calculado con las tres coordenadas y el ángulo del panel.'}</p></div>${resultBlock(d, res)}<h2 class="section-h" style="margin-bottom:0">Revisá los datos</h2>${reviewBlock(d, true)}`,
      d.jobId ? `<div style="display:grid;gap:10px"><button class="btn btn-primary btn-block" data-act="save-job">${icon('send')}Guardar y enviar cambios</button><button class="btn btn-ghost btn-block" data-act="discard-edit">Descartar cambios</button></div>`
        : `<button class="btn btn-primary" data-act="save-job">${icon('save')}Guardar trabajo</button>`];
  }

  function mountResult(d) {
    if (!d) return;
    const res = d.resultado || computeResult(d);
    const el = $('#schematic'); if (el && res && !res.uno) el.innerHTML = schematicSVG(d, res);
  }

  // Esquema del pivote con las coordenadas reales, norte arriba.
  // Barricadas en el esquema: zona bloqueada sombreada y una marca en cada tope.
  function barrSVG(C, bb, k, cx, cy, Rk) {
    if (!bb || !bb.p1 || !bb.p2) return '';
    const P = (b, r) => [cx + r * Math.sin(b * Math.PI / 180), cy - r * Math.cos(b * Math.PI / 180)];
    const loc = q => { const l = G.toLocal(C, q); return [cx + l.x * k, cy - l.y * k]; };
    const a = P(bb.rumbo1, Rk), e = P(bb.rumbo1 + bb.bloqueado, Rk), p1 = loc(bb.p1), p2 = loc(bb.p2);
    const dia = (q, t) => `<path d="M${q[0].toFixed(1)} ${(q[1] - 7).toFixed(1)}l7 7l-7 7l-7 -7z" fill="#D85A30" stroke="#fff" stroke-width="1.5"/><text x="${q[0].toFixed(1)}" y="${(q[1] - 11).toFixed(1)}" text-anchor="middle" font-size="11" font-weight="800" fill="#B5461F" paint-order="stroke" stroke="#fff" stroke-width="3">${t}</text>`;
    return `<path d="M${cx} ${cy}L${a[0].toFixed(1)} ${a[1].toFixed(1)}A${Rk.toFixed(1)} ${Rk.toFixed(1)} 0 ${bb.bloqueado > 180 ? 1 : 0} 1 ${e[0].toFixed(1)} ${e[1].toFixed(1)}Z" fill="#D85A30" fill-opacity=".18"/>
      <line x1="${cx}" y1="${cy}" x2="${p1[0].toFixed(1)}" y2="${p1[1].toFixed(1)}" stroke="#D85A30" stroke-width="2"/><line x1="${cx}" y1="${cy}" x2="${p2[0].toFixed(1)}" y2="${p2[1].toFixed(1)}" stroke="#D85A30" stroke-width="2"/>
      ${dia(p1, 'B1')}${dia(p2, 'B2')}`;
  }
  function schematicSVG(d, res) {
    if (res.fc) return schematicFC(d, res);
    const C = d.puntos.centro, V = d.puntos.voladizo, A = d.puntos.calle;
    const hasCalle = !!A && res.anguloCamino != null;
    const lv = G.toLocal(C, V), la = hasCalle ? G.toLocal(C, A) : { x: 0, y: 0 };
    const W = 340, H = 330, cx = 170, cy = 178, maxR = 108;
    const R = Math.max(res.distVoladizo, 1);
    const bb = res.barr;
    const k = maxR / Math.max(R, res.distCalle || 0, (bb && bb.dist1) || 0, (bb && bb.dist2) || 0, 1);
    const P = (b, r) => [cx + r * Math.sin(b * Math.PI / 180), cy - r * Math.cos(b * Math.PI / 180)];
    const pv = [cx + lv.x * k, cy - lv.y * k], pa = [cx + la.x * k, cy - la.y * k];
    const p0 = P(res.angulo0, R * k);
    const arc = (b1, b2, r) => {
      const delta = G.norm360(b2 - b1); const s = P(b1, r), e = P(b1 + delta, r);
      if (delta < 0.5) return '';
      return `M${s[0].toFixed(1)} ${s[1].toFixed(1)} A${r} ${r} 0 ${delta > 180 ? 1 : 0} 1 ${e[0].toFixed(1)} ${e[1].toFixed(1)}`;
    };
    const lab = (pt, txt, color, b) => {
      const sn = Math.sin(b * Math.PI / 180), cs = -Math.cos(b * Math.PI / 180);
      let x = pt[0] + sn * 14, y = pt[1] + cs * 14 + 4;
      let anchor = sn > 0.3 ? 'start' : sn < -0.3 ? 'end' : 'middle';
      const w = txt.length * 7.4;
      if (anchor === 'start' && x + w > W - 6) { anchor = 'end'; x = pt[0] - 8; y = pt[1] - 14; }
      if (anchor === 'end' && x - w < 6) { anchor = 'start'; x = pt[0] + 8; y = pt[1] - 14; }
      return `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="${anchor}" font-size="12.5" font-weight="700" fill="${color}" paint-order="stroke" stroke="#fff" stroke-width="3">${txt}</text>`;
    };
    // Etiqueta "Panel 0" sobre la propia recta (al 60 %), corrida hacia el lado antihorario para no pisar al voladizo
    const lab0 = () => {
      const r = R * k * 0.6, b = res.angulo0, q = P(b, r);
      const off = P(b - 90, 16);
      const x = q[0] + (off[0] - cx), y = q[1] + (off[1] - cy) + 4;
      return `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="middle" font-size="12" font-weight="800" fill="#1568B0" paint-order="stroke" stroke="#fff" stroke-width="3">Panel 0</text>`;
    };
    const mid1 = P(res.angulo0 / 2, 30), mid2 = hasCalle ? P(res.angulo0 + res.anguloCamino / 2, 86) : [0, 0];
    return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Esquema del pivote con el norte arriba">
      <defs><marker id="ar" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10z" fill="#526477"/></marker></defs>
      <circle cx="${cx}" cy="${cy}" r="${(R * k).toFixed(1)}" fill="#EAF3FB" fill-opacity=".55" stroke="#B6C6D6" stroke-dasharray="4 4"/>
      <line x1="${cx}" y1="${cy}" x2="${cx}" y2="22" stroke="#526477" stroke-width="1.5" marker-end="url(#ar)"/>
      <text x="${cx}" y="16" text-anchor="middle" font-size="13" font-weight="800" fill="#13263A">N</text>
      ${barrSVG(C, bb, k, cx, cy, R * k)}
      <path d="${arc(0, res.angulo0, 46)}" fill="none" stroke="#1568B0" stroke-width="2"/>
      ${hasCalle ? `<path d="${arc(res.angulo0, res.angulo0 + res.anguloCamino, 68)}" fill="none" stroke="#0FA3D6" stroke-width="2"/>` : ''}
      <text x="${mid1[0].toFixed(1)}" y="${(mid1[1] + 4).toFixed(1)}" text-anchor="middle" font-size="11" font-weight="800" fill="#1568B0" paint-order="stroke" stroke="#fff" stroke-width="3">${nf(res.angulo0, 1)}°</text>
      ${hasCalle ? `<text x="${mid2[0].toFixed(1)}" y="${(mid2[1] + 4).toFixed(1)}" text-anchor="middle" font-size="11" font-weight="800" fill="#0A7EA8" paint-order="stroke" stroke="#fff" stroke-width="3">${nf(res.anguloCamino, 1)}°</text>` : ''}
      <line x1="${cx}" y1="${cy}" x2="${p0[0].toFixed(1)}" y2="${p0[1].toFixed(1)}" stroke="#1568B0" stroke-width="3" stroke-dasharray="7 5"/>
      <line x1="${cx}" y1="${cy}" x2="${pv[0].toFixed(1)}" y2="${pv[1].toFixed(1)}" stroke="#082B4D" stroke-width="3"/>
      ${hasCalle ? `<line x1="${cx}" y1="${cy}" x2="${pa[0].toFixed(1)}" y2="${pa[1].toFixed(1)}" stroke="#0FA3D6" stroke-width="3"/>` : ''}
      <circle cx="${pv[0].toFixed(1)}" cy="${pv[1].toFixed(1)}" r="6" fill="#082B4D"/>
      ${hasCalle ? `<circle cx="${pa[0].toFixed(1)}" cy="${pa[1].toFixed(1)}" r="6" fill="#0FA3D6"/>` : ''}
      <circle cx="${p0[0].toFixed(1)}" cy="${p0[1].toFixed(1)}" r="4" fill="#1568B0"/>
      <circle cx="${cx}" cy="${cy}" r="7" fill="#fff" stroke="#082B4D" stroke-width="3"/>
      ${lab(pv, 'Voladizo', '#082B4D', res.rumboVoladizo)}${hasCalle ? lab(pa, 'Calle', '#0A7EA8', res.rumboCalle) : ''}${lab0()}
      <g font-size="11.5" font-weight="600" fill="#526477"><line x1="14" y1="${H - 12}" x2="34" y2="${H - 12}" stroke="#1568B0" stroke-width="3" stroke-dasharray="6 4"/><text x="40" y="${H - 8}">Panel 0</text>
      <line x1="112" y1="${H - 12}" x2="132" y2="${H - 12}" stroke="#082B4D" stroke-width="3"/><text x="138" y="${H - 8}">Voladizo</text>
      ${hasCalle ? `<line x1="210" y1="${H - 12}" x2="230" y2="${H - 12}" stroke="#0FA3D6" stroke-width="3"/><text x="236" y="${H - 8}">Calle</text>` : ''}
      ${bb ? `<path d="M${(hasCalle ? 278 : 214)} ${H - 16}l4 4l-4 4l-4 -4z" fill="#D85A30"/><text x="${(hasCalle ? 288 : 224)}" y="${H - 8}">Barr.</text>` : ''}</g>
    </svg>`;
  }

  // Esquema del Field Commander: norte, calle (y voladizo si se midió).
  function schematicFC(d, res) {
    const C = d.puntos.centro, V = d.puntos.voladizo, A = d.puntos.calle;
    if (!C || (!A && !V && !res.barr)) return '';
    const W = 340, H = 300, cx = 170, cy = 160, maxR = 108;
    const k = maxR / Math.max(res.distCalle || 0, res.distVoladizo || 0, (res.barr && res.barr.dist1) || 0, (res.barr && res.barr.dist2) || 0, 1);
    const P = (b, r) => [cx + r * Math.sin(b * Math.PI / 180), cy - r * Math.cos(b * Math.PI / 180)];
    const loc = q => { const l = G.toLocal(C, q); return [cx + l.x * k, cy - l.y * k]; };
    const arc = (b2, r) => { const dl = G.norm360(b2); if (dl < 0.5) return ''; const s = P(0, r), e = P(dl, r); return `M${s[0].toFixed(1)} ${s[1].toFixed(1)} A${r} ${r} 0 ${dl > 180 ? 1 : 0} 1 ${e[0].toFixed(1)} ${e[1].toFixed(1)}`; };
    const lab = (pt, txt, color, b) => { const sn = Math.sin(b * Math.PI / 180), cs = -Math.cos(b * Math.PI / 180); let x = pt[0] + sn * 14, y = pt[1] + cs * 14 + 4, an = sn > .3 ? 'start' : sn < -.3 ? 'end' : 'middle'; const w = txt.length * 7.4; if (an === 'start' && x + w > W - 6) { an = 'end'; x = pt[0] - 8; y = pt[1] - 14; } if (an === 'end' && x - w < 6) { an = 'start'; x = pt[0] + 8; y = pt[1] - 14; } return `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="${an}" font-size="12.5" font-weight="700" fill="${color}" paint-order="stroke" stroke="#fff" stroke-width="3">${txt}</text>`; };
    const pa = A ? loc(A) : null, pv = V ? loc(V) : null, mid = A ? P(res.rumboCalle / 2, 58) : null;
    return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Esquema con el norte arriba">
      <defs><marker id="ar" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10z" fill="#526477"/></marker></defs>
      <circle cx="${cx}" cy="${cy}" r="${maxR}" fill="#EAF3FB" fill-opacity=".55" stroke="#B6C6D6" stroke-dasharray="4 4"/>
      ${barrSVG(C, res.barr, k, cx, cy, maxR)}
      <line x1="${cx}" y1="${cy}" x2="${cx}" y2="22" stroke="#526477" stroke-width="1.5" marker-end="url(#ar)"/>
      <text x="${cx}" y="16" text-anchor="middle" font-size="13" font-weight="800" fill="#13263A">N</text>
      ${A ? `<path d="${arc(res.rumboCalle, 46)}" fill="none" stroke="#0FA3D6" stroke-width="2"/>
      <text x="${mid[0].toFixed(1)}" y="${(mid[1] + 4).toFixed(1)}" text-anchor="middle" font-size="11" font-weight="800" fill="#0A7EA8" paint-order="stroke" stroke="#fff" stroke-width="3">${nf(res.rumboCalle, 1)}°</text>
      <line x1="${cx}" y1="${cy}" x2="${pa[0].toFixed(1)}" y2="${pa[1].toFixed(1)}" stroke="#0FA3D6" stroke-width="3"/><circle cx="${pa[0].toFixed(1)}" cy="${pa[1].toFixed(1)}" r="6" fill="#0FA3D6"/>${lab(pa, 'Calle', '#0A7EA8', res.rumboCalle)}` : ''}
      ${V ? `<line x1="${cx}" y1="${cy}" x2="${pv[0].toFixed(1)}" y2="${pv[1].toFixed(1)}" stroke="#082B4D" stroke-width="3"/><circle cx="${pv[0].toFixed(1)}" cy="${pv[1].toFixed(1)}" r="6" fill="#082B4D"/>${lab(pv, 'Voladizo', '#082B4D', res.rumboVoladizo)}` : ''}
      <circle cx="${cx}" cy="${cy}" r="7" fill="#fff" stroke="#082B4D" stroke-width="3"/>
    </svg>`;
  }

  async function saveJob() {
    const d = S.draft;
    const res = computeResult(d);
    if (!res) return;
    let job = Object.assign({}, d, { resultado: res, status: 'guardado', savedAt: Date.now(), appVersion: CFG.version, lastError: '' });
    const prev = d.jobId ? S.jobs.find(j => j.id === d.jobId) : null;
    if (prev) {
      // Edición: mismo ID; el servidor actualiza la fila (si Juan no lo dio de alta todavía).
      job = Object.assign(job, { id: prev.id, createdAt: prev.createdAt, edicion: (prev.edicion || 0) + 1, editadoAt: Date.now(),
        fotosEnviadas: prev.fotosEnviadas || photoIds(prev), sentAt: prev.sentAt, alta: false });
      delete job.jobId;
    }
    if (CFG.modoPrueba) { job.prueba = true; const nm = (job.operario && job.operario.name) || ''; job.operario = Object.assign({}, job.operario, { name: nm.startsWith('[PRUEBA] ') ? nm : '[PRUEBA] ' + nm }); }
    delete job.step; delete job.sub;
    await DB.put('jobs', job);
    await DB.del('drafts', d.id);
    await DB.meta.set('activeDraft', null);
    if (prev) S.jobs[S.jobs.indexOf(prev)] = job; else S.jobs.push(job);
    S.draft = null; S.lastSuccessId = job.id; S.manual = {}; S.coordMode = {}; S.meter = null;
    vibrate(60);
    setScreen('success');
    syncAll();
  }

  // ---------- éxito y detalle ----------
  function sendState(job) {
    if (!job) return '';
    if (job.status === 'enviado') return `<div class="banner ok" data-live="sendstate">${icon('cloud-upload')}<div><b>Trabajo enviado correctamente</b>El servidor confirmó que lo recibió.</div></div>`;
    if (S.syncing) return `<div class="banner info" data-live="sendstate"><span class="spinner"></span><div><b>Enviando…</b>Tu trabajo ya está guardado en el celular.</div></div>`;
    if (!serverOk()) return `<div class="banner warn" data-live="sendstate">${icon('smartphone')}<div><b>Pendiente de envío</b>Falta configurar el servidor. El trabajo está guardado en el celular.</div></div>`;
    if (!S.online) return `<div class="banner warn" data-live="sendstate">${icon('wifi-off')}<div><b>Pendiente de envío</b>Tu trabajo está guardado en el celular. Se envía solo cuando haya conexión.</div></div>`;
    return `<div class="banner warn" data-live="sendstate">${icon('circle-alert')}<div><b>Pendiente de envío</b>${esc(job.lastError || 'Todavía no se envió.')} Tu trabajo está guardado en el celular.<br><button class="btn btn-secondary" data-act="sync">${icon('send')}Reintentar</button></div></div>`;
  }
  function viewSuccess() {
    const job = S.jobs.find(j => j.id === S.lastSuccessId);
    return `<header class="appbar"><div class="appbar-row"><span style="width:8px"></span><h1>Trabajo guardado</h1>${connChip()}</div></header>
      <main class="content">
        <div class="done-hero"><div class="circle">${icon('check')}</div><h2 class="title">${job && job.edicion ? 'Cambios guardados en el celular' : 'Trabajo guardado en el celular'}</h2><p class="lead">${esc(job ? [job.pivote, job.campo].join(', ') : '')}</p></div>
        ${sendState(job)}
        ${job ? `<div class="results">
          ${job.resultado.angulo0 != null ? `<div class="result"><div><div class="r-label">Panel 0</div><div class="r-val num">${fmtAngle(job.resultado.angulo0)}</div></div><button class="copy-btn" data-act="copy" data-value="${job.resultado.angulo0.toFixed(1)}">${icon('copy', 'i-s')}Copiar</button></div>` : ''}
          ${job.resultado.anguloCamino != null ? `<div class="result"><div><div class="r-label">Camino del pivot</div><div class="r-val num">${fmtAngle(job.resultado.anguloCamino)}</div></div><button class="copy-btn" data-act="copy" data-value="${job.resultado.anguloCamino.toFixed(1)}">${icon('copy', 'i-s')}Copiar</button></div>` : ''}</div>` : ''}
      </main>
      <footer class="bottom"><button class="btn btn-secondary" data-act="home">${icon('house')}Inicio</button><button class="btn btn-primary" data-act="new">${icon('plus')}Otro trabajo</button></footer>`;
  }
  function viewJob() {
    const job = findJob(S.jobView);
    if (!job) return '';
    if (job.remote) return `${appbar(job.pivote || 'Trabajo', false)}<main class="content">
      <div><h2 class="title">${esc(job.pivote)}</h2><p class="lead">${esc([job.campo, job.cliente].join(', '))}. ${esc(fmtDate(job.savedAt))}</p></div>
      ${job.alta ? `<div class="banner ok">${icon('lock')}<div><b>Dado de alta en AgSense365</b>Juan ya lo cargó.</div></div>` : ''}
      <div class="banner info">${icon('smartphone')}<div><b>Cargado desde otro celular</b>Acá lo podés ver. Para editarlo, usá el celular donde lo cargaste.</div></div>
      ${job.resultado ? resultBlock(job, job.resultado, true) : ''}${reviewBlock(job, false)}</main>`;
    return `${appbar(job.pivote || 'Trabajo', false)}<main class="content">
      <div><h2 class="title">${esc(job.pivote)}</h2><p class="lead">${esc([job.campo, job.cliente].join(', '))}. ${esc(fmtDate(job.savedAt))}</p></div>
      ${job.alta ? `<div class="banner ok">${icon('lock')}<div><b>Dado de alta en AgSense365</b>Juan ya lo cargó, así que no se puede editar. Si hay que corregir algo, avisale a Juan.</div></div>`
        : job.status === 'enviado' ? `<div class="banner ok">${icon('circle-check')}<div><b>${job.edicion ? 'Cambios enviados' : 'Enviado'}</b>El servidor confirmó que lo recibió.</div></div>` : sendState(job)}
      ${!job.alta ? `<button class="btn btn-secondary btn-block" data-act="edit-job" data-id="${esc(job.id)}">${icon('pencil')}Editar trabajo</button>` : ''}
      ${resultBlock(job, job.resultado, true)}${reviewBlock(job, false)}</main>`;
  }

  // ---------- diagnóstico GPS ----------
  let diagMeter = null;
  function viewDiag() {
    return `<header class="appbar"><div class="appbar-row"><button class="icon-btn" data-act="back" aria-label="Volver">${icon('chevron-left')}</button><h1>Diagnóstico GPS</h1>${connChip()}</div></header>
      <main class="content">
        <div class="banner info">${icon('info')}<div>Para comparar con un GPS de mano: medí acá parado en el mismo lugar que el GPS y copiá los resultados.</div></div>
        ${instrumentHTML(true)}
        <div id="diag-out"></div>
      </main>
      <footer class="bottom" id="diag-bottom"></footer>`;
  }
  function diagBottom() {
    const m = diagMeter;
    if (m && (m.phase === 'acquiring' || m.phase === 'stabilizing')) return `<button class="btn btn-secondary" data-act="diag-stop">Detener</button>`;
    return `<button class="btn btn-primary" data-act="diag-start">${icon(m && m.phase !== 'idle' ? 'rotate-ccw' : 'crosshair')}${m && m.phase !== 'idle' ? 'Repetir medición' : 'Empezar'}</button>`;
  }
  async function diagOut() {
    const m = diagMeter; const out = $('#diag-out'); if (!out || !m) return;
    const dg = m.diagSummary();
    const hist = (await DB.meta.get('diagHistory')) || [];
    const rows = dg.lecturasDetalle.slice().reverse().slice(0, 60).map(r => `<tr class="${r.estado === 'aceptada' ? '' : 'rej'}"><td>${new Date(r.t).toLocaleTimeString('es-AR')}</td><td>${r.lat.toFixed(6)}</td><td>${r.lon.toFixed(6)}</td><td>${nf(r.acc, 1)}</td><td>${esc(r.estado)}</td></tr>`).join('');
    out.innerHTML = `
      <div class="card"><dl class="kv num" style="padding:0">
        <dt>Lecturas recibidas</dt><dd>${dg.lecturas}</dd><dt>Aceptadas</dt><dd>${dg.aceptadas}</dd><dt>Descartadas o sin usar</dt><dd>${dg.descartadas}</dd>
        <dt>Hasta buena precisión</dt><dd>${dg.segundosHastaBuenaPrecision == null ? '-' : nf(dg.segundosHastaBuenaPrecision, 1) + ' s'}</dd>
        <dt>Promedio final</dt><dd>${dg.lat == null ? '-' : dg.lat.toFixed(6) + ', ' + dg.lon.toFixed(6)}</dd>
        <dt>Precisión del promedio</dt><dd>${dg.precision == null ? '-' : '±' + nf(dg.precision, 1) + ' m'}</dd>
        <dt>Dispersión</dt><dd>${dg.dispersion == null ? '-' : nf(dg.dispersion, 1) + ' m'}</dd>
        <dt>Fecha y hora</dt><dd>${esc(new Date(dg.fecha).toLocaleString('es-AR'))}</dd></dl></div>
      ${rows ? `<div class="table-scroll"><table class="diag-table num"><thead><tr><th>Hora</th><th>Latitud</th><th>Longitud</th><th>±m</th><th>Estado</th></tr></thead><tbody>${rows}</tbody></table></div>` : ''}
      ${m.phase === 'ready' || hist.length ? `<div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
        <button class="btn btn-secondary" data-act="diag-copy">${icon('copy', 'i-s')}Copiar</button>
        <button class="btn btn-secondary" data-act="diag-csv">${icon('download', 'i-s')}Descargar CSV</button></div>
        <p class="hint">Se guardan las últimas ${hist.length} mediciones de diagnóstico en el celular; el CSV incluye todas.</p>` : ''}`;
  }
  function mountDiag() {
    if (!diagMeter) diagMeter = new GpsMeter(() => {});
    diagMeter.onUpdate = m => {
      paintInstrument(m, true);
      if (m._lp !== m.phase) {
        m._lp = m.phase; $('#diag-bottom').innerHTML = diagBottom();
        if (m.phase === 'ready') saveDiag(m).then(diagOut);
        else diagOut();
      } else if (m.readings.length !== m._lr) { m._lr = m.readings.length; diagOut(); }
    };
    paintInstrument(diagMeter, true);
    $('#diag-bottom').innerHTML = diagBottom();
    diagOut();
  }
  async function saveDiag(m) {
    const hist = (await DB.meta.get('diagHistory')) || [];
    const dg = m.diagSummary();
    hist.unshift(dg);
    await DB.meta.set('diagHistory', hist.slice(0, 30));
  }
  async function diagExport(kind) {
    const hist = (await DB.meta.get('diagHistory')) || [];
    if (kind === 'copy') {
      const head = 'Fecha\tLatitud\tLongitud\tPrecisión (m)\tDispersión (m)\tLecturas\tAceptadas\tSeg. hasta buena precisión';
      const lines = hist.map(h => [new Date(h.fecha).toLocaleString('es-AR'), h.lat, h.lon, h.precision && h.precision.toFixed(1), h.dispersion && h.dispersion.toFixed(1), h.lecturas, h.aceptadas, h.segundosHastaBuenaPrecision].join('\t'));
      const ok = await copyText([head, ...lines].join('\n'));
      return toast(ok ? 'Resultados copiados' : 'No se pudo copiar', ok ? 'check' : 'circle-alert');
    }
    const rows = [['medicion', 'fecha_medicion', 'lat_promedio', 'lon_promedio', 'precision_promedio_m', 'hora_lectura', 'lat', 'lon', 'precision_m', 'estado']];
    hist.forEach((h, i) => h.lecturasDetalle.forEach(r => rows.push([hist.length - i, h.fecha, h.lat, h.lon, h.precision, new Date(r.t).toISOString(), r.lat, r.lon, r.acc, r.estado])));
    const csv = rows.map(r => r.map(v => v == null ? '' : String(v)).join(',')).join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = `diagnostico-gps-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
  }

  // ---------- fotos ----------
  async function loadThumbs() {
    for (const img of $$('img[data-photo]')) {
      if (img.src) continue;
      const ph = await DB.get('photos', img.dataset.photo);
      if (ph) img.src = URL.createObjectURL(ph.blob);
    }
  }
  async function onPhoto(kind, file) {
    const d = S.draft;
    const blob = await compressImage(file);
    const id = uid();
    await DB.put('photos', { id, blob, mime: 'image/jpeg', draftId: d.id, kind, t: Date.now() });
    d[kind + 'Foto'] = id; d[kind + 'Fuente'] = '';
    saveDraft(true);
    S.photoReading[kind] = S.online && serverOk();
    render('none');
    if (!S.photoReading[kind]) return;
    const r = await readPhoto(kind, blob);
    S.photoReading[kind] = false;
    if (S.draft !== d) return;
    if (r && r.ok && r.valor) { d[kind] = String(r.valor).trim(); d[kind + 'Fuente'] = 'foto'; saveDraft(true); vibrate(30); }
    else toast('No se pudo leer la foto' + (r && r.error ? ': ' + String(r.error).slice(0, 90) : '.'), 'circle-alert');
    if (S.screen === 'wizard' && d.step === 3) render('none');
  }
  async function onGpsPhoto(key, file) {
    const blob = await compressImage(file);
    const id = uid();
    await DB.put('photos', { id, blob, mime: 'image/jpeg', draftId: S.draft.id, kind: 'gps-' + key, t: Date.now() });
    S.manual[key + '_fotoId'] = id; S.manual[key + '_leido'] = false;
    const reading = S.online && serverOk();
    S.photoReading['gps_' + key] = reading;
    render('none');
    if (!reading) return;
    const r = await readPhoto('gps', blob);
    S.photoReading['gps_' + key] = false;
    if (r && r.ok && r.lat != null && r.lon != null) {
      S.manual[key] = { lat: String(r.lat), lon: String(r.lon) }; S.manual[key + '_leido'] = true; vibrate(30);
    } else toast('No se pudo leer la coordenada' + (r && r.error ? ': ' + String(r.error).slice(0, 90) : '. Escribila a mano.'), 'circle-alert');
    if (S.screen === 'wizard' && S.draft.step === 4) render('none');
  }

  // ---------- eventos ----------
  appEl.addEventListener('click', async e => {
    const t = e.target.closest('[data-act]');
    if (!t) return;
    const act = t.dataset.act;
    const d = S.draft;
    switch (act) {
      case 'back': history.length > 1 && trap ? history.back() : back(); break;
      case 'home': setScreen('home', 'back'); break;
      case 'new':
        if (S.draft && !(await confirmSheet('Tenés un trabajo sin terminar', `${esc([S.draft.pivote, S.draft.campo].filter(Boolean).join(', ') || 'Sin datos todavía')}. Si empezás uno nuevo, se descarta.`, 'Descartar y empezar', 'Continuar el anterior'))) { setScreen('wizard'); break; }
        if (S.draft) await DB.del('drafts', S.draft.id);
        S.draft = newDraft(); S.manual = {}; S.coordMode = {}; S.meter = null; saveDraft(true); setScreen('wizard'); break;
      case 'continue': setScreen('wizard'); break;
      case 'edit-job': {
        const job = S.jobs.find(j => j.id === t.dataset.id); if (!job) break;
        if (S.draft) {
          if (S.draft.jobId === job.id) { setScreen('wizard'); break; }
          if (!(await confirmSheet('Tenés un trabajo sin terminar', `${esc([S.draft.pivote, S.draft.campo].filter(Boolean).join(', ') || 'Sin datos todavía')}. Si editás este, se descarta.`, 'Descartar y editar', 'Cancelar'))) break;
          await DB.del('drafts', S.draft.id);
        }
        if (S.online && serverOk() && job.status === 'enviado') {
          t.disabled = true; await syncEstados([job.id]); t.disabled = false;
          if (job.alta) { render('none'); return toast('Juan ya lo dio de alta: no se puede editar', 'lock'); }
        }
        const dr = JSON.parse(JSON.stringify(job));
        ['resultado', 'status', 'savedAt', 'sentAt', 'fila', 'lastError', 'fotosEnviadas', 'alta', 'appVersion'].forEach(k => delete dr[k]);
        Object.assign(dr, { id: uid(), jobId: job.id, step: 5, sub: 0, devDet: true, updatedAt: Date.now() });
        S.draft = dr; S.manual = {}; S.coordMode = {}; S.meter = null; saveDraft(true); setScreen('wizard'); break;
      }
      case 'discard-edit': {
        if (!(await confirmSheet('¿Descartar los cambios?', 'El trabajo queda como estaba.', 'Descartar cambios', 'Seguir editando'))) break;
        const jid = S.draft.jobId; await DB.del('drafts', S.draft.id); await DB.meta.set('activeDraft', null); S.draft = null;
        S.jobView = jid; S.jobFrom = 'home'; setScreen('job', 'back'); break;
      }
      case 'sync': syncAll(); break;
      case 'update': applyUpdate(); break;
      case 'diag': setScreen('diag'); break;
      case 'open-job': S.jobFrom = S.screen; S.jobView = t.dataset.id; setScreen('job'); break;
      case 'all-jobs': S.jobsQ = ''; setScreen('jobs'); syncEstados(); syncRemote(); break;
      case 'pick-op': localStorage.setItem('operario', JSON.stringify({ key: t.dataset.key, name: t.dataset.name })); S.operario = { key: t.dataset.key, name: t.dataset.name }; setScreen('home'); break;
      case 'save-op': {
        const v = ($('#op-name') || {}).value || '';
        if (!v.trim()) return toast('Elegí o escribí tu nombre', 'circle-alert');
        S.operario = { key: norm(v).replace(/[^a-z0-9]/g, ''), name: v.trim() };
        localStorage.setItem('operario', JSON.stringify(S.operario)); setScreen('home'); break;
      }
      case 'next': {
        if (d.step === 4) {
          const fi = pts(d).findIndex(p => !ptDone(d, p.key));
          if (fi >= 0) { stopMeter(); d.sub = fi; saveDraft(); render('none'); return toast(`Falta medir: ${pts(d)[fi].name}`, 'circle-alert'); }
          if (!isUno(d) && d.barricada == null) { stopMeter(); d.sub = 1; saveDraft(); render('none'); return toast('Respondé si el pivote tiene barricadas', 'circle-alert'); }
        }
        if (d.step === 3 && !d.devDet) {
          const e3 = [];
          if (!d.dispositivo) e3.push([null, 'Elegí el dispositivo.']);
          else if (d.dispositivo === 'OTRO' && !String(d.dispositivoOtro || '').trim()) e3.push(['dispositivoOtro', 'Escribí qué dispositivo es.']);
          if (e3.length) return showErrors(e3);
          d.devDet = true; saveDraft(); render(); { const sc = $('.content'); sc && (sc.scrollTop = 0); } break;
        }
        const errs = validate(d.step);
        if (errs.length) return showErrors(errs);
        if (d.step === 4 && !isFC(d) && !isUno(d)) {
          const ang = parseFloat(String(d.anguloPanel).replace(',', '.'));
          const e2 = [];
          if (!isFinite(ang) || ang < 0 || ang >= 360) e2.push(['anguloPanel', 'Escribí el ángulo del panel, entre 0 y 359,9°.']);
          if (!d.pivoteDetenido) e2.push(['pivoteDetenido', 'Confirmá que el pivote quedó detenido.']);
          if (e2.length) { if (d.sub !== 2) { d.sub = 2; saveDraft(); render('none'); } return showErrors(e2); }
        }
        d.step++; saveDraft(); stopMeter(); render(); break;
      }
      case 'pick': d[t.dataset.field] = t.dataset.value; saveDraft(); vibrate(10); render('none'); break;
      case 'pick-sug': {
        d[t.dataset.field] = t.dataset.value; saveDraft();
        const inp = $(`[data-field="${t.dataset.field}"]`); if (inp) inp.value = t.dataset.value;
        const box = $(`[data-sug="${t.dataset.field}"]`); if (box) box.innerHTML = '';
        if (t.dataset.field !== 'tablero') ['cliente', 'campo', 'pivote'].forEach(f => { const b = $(`[data-sug="${f}"]`); if (b && f !== t.dataset.field) b.innerHTML = suggestHTML(f); });
        break;
      }
      case 'goto-pt': { const i = +t.dataset.i; if (i !== d.sub) { stopMeter(); d.sub = i; saveDraft(); render('none'); } break; }
      case 'mode': stopMeter(); S.coordMode[pts(d)[d.sub].key] = t.dataset.mode; render('none'); break;
      case 'gps-start': S.meter.start(); refreshBottom(); { const ins = $('.instrument'); ins && ins.scrollIntoView({ behavior: 'smooth', block: 'start' }); } break;
      case 'gps-cancel': S.meter.stop(); S.meter.reset(); paintInstrument(S.meter); S.meter._lastPhase = 'idle'; refreshBottom(); break;
      case 'gps-restart': S.meter.start(); refreshBottom(); { const ins = $('.instrument'); ins && ins.scrollIntoView({ behavior: 'smooth', block: 'start' }); } break;
      case 'gps-confirm': {
        const m = S.meter, p = pts(d)[d.sub], r = m.result;
        d.puntos[p.key] = { lat: r.lat, lon: r.lon, acc: r.acc, metodo: 'gps', lecturas: r.used, dispersion: r.spread, t: r.t, diag: m.diagSummary() };
        S.meter = null; saveDraft(true); vibrate(40); toast('Punto confirmado'); render('none'); break;
      }
      case 'manual-use': useManual(); break;
      case 'calle-si': d.sinCalle = false; saveDraft(); vibrate(10); render('none'); break;
      case 'sin-serial': {
        if (!(await confirmSheet('¿Guardar sin número de serie?', 'Sin el número el equipo no se puede rastrear en AgSense365. Usalo solo si la etiqueta no se puede leer ni fotografiar.', 'Sí, no se puede leer', 'Cancelar'))) break;
        d.sinSerial = true; saveDraft(); { const b = $('#sin-serial'); if (b) b.innerHTML = sinSerialHTML(d); } const w = $('[data-wrap="serial"].invalid'); if (w) { w.classList.remove('invalid'); const m = $('.err-msg', w); m && m.remove(); } break;
      }
      case 'sin-serial-no': d.sinSerial = false; saveDraft(); { const b = $('#sin-serial'); if (b) b.innerHTML = sinSerialHTML(d); } break;
      case 'barr-si': stopMeter(); d.barricada = true; d.puntos.barr1 = d.puntos.barr1 || null; d.puntos.barr2 = d.puntos.barr2 || null; saveDraft(); vibrate(10); render('none'); break;
      case 'barr-no': stopMeter(); d.barricada = false; d.puntos.barr1 = null; d.puntos.barr2 = null; if (d.sub > 2) d.sub = 1; saveDraft(); vibrate(10); render('none'); break;
      case 'calle-no': stopMeter(); d.sinCalle = true; d.puntos.calle = null; saveDraft(); vibrate(10); render('none'); break;
      case 'redo-pt': d.puntos[pts(d)[d.sub].key] = null; saveDraft(); render('none'); break;
      case 'next-pt': stopMeter(); d.sub = +t.dataset.i; saveDraft(); render(); break;
      case 'toggle-detenido': d.pivoteDetenido = !d.pivoteDetenido; t.setAttribute('aria-checked', d.pivoteDetenido); saveDraft(); vibrate(10); break;
      case 'edit-step': d.step = +t.dataset.step; d.sub = 0; d.devDet = d.step === 3; saveDraft(); render('back'); break;
      case 'dev-change': d.devDet = false; saveDraft(); render('back'); break;
      case 'save-job': t.disabled = true; await saveJob(); break;
      case 'copy': {
        const ok = await copyText(t.dataset.value);
        if (ok) { vibrate(20); t.classList.add('done'); t.innerHTML = icon('check', 'i-s') + 'Copiado'; setTimeout(() => { t.classList.remove('done'); t.innerHTML = icon('copy', 'i-s') + 'Copiar'; }, 1600); }
        else toast('No se pudo copiar', 'circle-alert');
        break;
      }
      case 'diag-start': diagMeter.start(); break;
      case 'diag-stop': diagMeter.stop(); diagMeter.phase = diagMeter.result ? 'ready' : 'idle'; diagMeter.onUpdate(diagMeter); break;
      case 'diag-copy': diagExport('copy'); break;
      case 'diag-csv': diagExport('csv'); break;
    }
  });
  appEl.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[role="checkbox"]')) { e.preventDefault(); e.target.click(); } });

  appEl.addEventListener('input', e => {
    const t = e.target;
    if (t.id === 'jobs-q') { S.jobsQ = t.value; const l = $('#jobs-list'); if (l) l.innerHTML = jobsListHTML(); return; }
    if (t.dataset.field && S.draft) {
      const f = t.dataset.field;
      S.draft[f] = t.value;
      if (f === 'serial' || f === 'tablero') { if (S.draft[f + 'Fuente'] === 'foto') S.draft[f + 'Fuente'] = 'foto-editado'; }
      if (f === 'serial') { if (t.value.trim()) S.draft.sinSerial = false; const b = $('#sin-serial'); if (b) b.innerHTML = sinSerialHTML(S.draft); }
      saveDraft();
      const w = t.closest('.field.invalid'); if (w) { w.classList.remove('invalid'); const m = $('.err-msg', w); m && m.remove(); }
      const box = $(`[data-sug="${f}"]`);
      if (box) box.innerHTML = f === 'tablero' ? tableroSug(S.draft) : suggestHTML(f);
    }
    if (t.dataset.manual && S.draft) {
      const key = pts(S.draft)[S.draft.sub].key;
      S.manual[key] = S.manual[key] || { lat: '', lon: '' };
      S.manual[key][t.dataset.manual] = t.value;
      const i = $('#interp'); if (i) i.innerHTML = interpHTML(key);
    }
  });
  appEl.addEventListener('change', e => {
    const t = e.target;
    if (t.dataset.photoInput && t.files && t.files[0]) onPhoto(t.dataset.photoInput, t.files[0]);
    if (t.dataset.gpsphoto && t.files && t.files[0]) onGpsPhoto(t.dataset.gpsphoto, t.files[0]);
    if (t.matches('select[data-field]') && S.draft) { S.draft[t.dataset.field] = t.value; saveDraft(); }
  });
  // Al aparecer el teclado, mantener visible el campo activo
  appEl.addEventListener('focusin', e => { if (e.target.matches('input')) setTimeout(() => e.target.scrollIntoView({ block: 'center', behavior: 'smooth' }), 300); });

  // ---------- arranque ----------
  async function boot() {
    resolveOperario();
    try {
      await DB.open();
      S.jobs = await DB.all('jobs');
      const rc = await DB.meta.get('remoteJobs'); if (rc && Array.isArray(rc.list)) { S.remote = rc.list; S.remoteAt = rc.at || 0; }
      const activeId = await DB.meta.get('activeDraft');
      if (activeId) S.draft = (await DB.get('drafts', activeId)) || null;
    } catch (e) { console.error(e); toast('No se pudo abrir el almacenamiento del celular', 'circle-alert'); }
    try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch (e) {}
    S.screen = S.operario ? 'home' : 'name';
    render('none');
    if (self.__booted) self.__booted();
    const sp = $('#splash'); sp.classList.add('out'); setTimeout(() => sp.remove(), 300);
    setupSW();
    await loadConfig();
    await syncAll();
    syncEstados();
    syncRemote();
  }
  boot();
  self.__app = { S, computeResult, render }; // para pruebas
})();
