/* Irrisur Telemetría — cálculos geográficos.
   Procedimiento de Juan Diego (documento funcional):
   - Recta 0° = recta centro→voladizo girada P grados en sentido antihorario.
   - Ángulo 0° desplazado del norte = de Norte a recta 0°, sentido horario.
   - Ángulo de camino = de recta 0° a recta centro→calle, sentido horario. */
(function (root) {
  const R = 6371008.8; // radio medio terrestre (m)
  const rad = d => d * Math.PI / 180;
  const deg = r => r * 180 / Math.PI;
  const norm360 = a => ((a % 360) + 360) % 360;

  // Rumbo inicial de p1 a p2, en grados desde el norte geográfico, sentido horario.
  function bearing(p1, p2) {
    const φ1 = rad(p1.lat), φ2 = rad(p2.lat), Δλ = rad(p2.lon - p1.lon);
    const y = Math.sin(Δλ) * Math.cos(φ2);
    const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
    return norm360(deg(Math.atan2(y, x)));
  }

  // Distancia en metros (haversine).
  function distance(p1, p2) {
    const φ1 = rad(p1.lat), φ2 = rad(p2.lat);
    const Δφ = φ2 - φ1, Δλ = rad(p2.lon - p1.lon);
    const a = Math.sin(Δφ / 2) ** 2 + Math.cos(φ1) * Math.cos(φ2) * Math.sin(Δλ / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
  }

  // Coordenadas locales en metros respecto de un origen (x = este, y = norte).
  function toLocal(origin, p) {
    const x = rad(p.lon - origin.lon) * Math.cos(rad(origin.lat)) * R;
    const y = rad(p.lat - origin.lat) * R;
    return { x, y };
  }

  function computeAngles(centro, calle, voladizo, anguloPanel) {
    const rumboVoladizo = bearing(centro, voladizo);
    const rumboCalle = bearing(centro, calle);
    const angulo0 = norm360(rumboVoladizo - anguloPanel);
    const anguloCamino = norm360(rumboCalle - angulo0);
    return {
      rumboVoladizo, rumboCalle, angulo0, anguloCamino,
      distVoladizo: distance(centro, voladizo),
      distCalle: distance(centro, calle)
    };
  }

  /* Interpreta una coordenada escrita a mano.
     Acepta: -38.12345 | 38,12345 | 38°09'12.3" | 38 9 12,3 | S 38 09 12.3 | 38°09.205'
     En Argentina latitud y longitud son siempre negativas: se fuerza el signo. */
  function parseCoord(text) {
    if (text == null) return null;
    let s = String(text).trim().toUpperCase();
    if (!s) return null;
    s = s.replace(/[NSEOW]/g, ' ').replace(/,/g, '.').replace(/[°º'’′"”″]/g, ' ').replace(/-/g, ' ');
    const parts = s.split(/\s+/).filter(Boolean).map(Number);
    if (!parts.length || parts.some(n => !isFinite(n))) return null;
    let value, decimals = 0;
    if (parts.length === 1) {
      value = parts[0];
      const m = String(text).replace(',', '.').match(/\.(\d+)/);
      decimals = m ? m[1].length : 0;
    } else if (parts.length === 2) {
      if (parts[1] >= 60) return null;
      value = parts[0] + parts[1] / 60;
      decimals = 6; // minutos decimales: precisión suficiente
      const m = String(text).replace(',', '.').match(/\d+\.(\d+)\s*['’′]?\s*$/);
      if (!m) decimals = 3; // minutos enteros: poca precisión
    } else if (parts.length === 3) {
      if (parts[1] >= 60 || parts[2] >= 60) return null;
      value = parts[0] + parts[1] / 60 + parts[2] / 3600;
      decimals = 5;
      if (Number.isInteger(parts[2])) decimals = 4; // segundos enteros ≈ 30 m
    } else return null;
    return { value: -Math.abs(value), decimals };
  }

  function toDMS(value, isLat) {
    const hemi = isLat ? (value < 0 ? 'S' : 'N') : (value < 0 ? 'O' : 'E');
    let a = Math.abs(value);
    let d = Math.floor(a); a = (a - d) * 60;
    let m = Math.floor(a); let s = (a - m) * 60;
    s = Math.round(s * 10) / 10;
    if (s >= 60) { s = 0; m += 1; }
    if (m >= 60) { m = 0; d += 1; }
    return `${d}°${String(m).padStart(2, '0')}'${s.toFixed(1).padStart(4, '0')}" ${hemi}`;
  }

  // Rango aproximado de Argentina continental.
  function inArgentina(p) {
    return p.lat <= -21.5 && p.lat >= -55.5 && p.lon <= -53 && p.lon >= -74;
  }

  /* Promedia lecturas GPS: pondera por 1/precisión², descarta las que quedan
     lejos del promedio y vuelve a promediar. */
  function averageReadings(readings) {
    if (!readings.length) return null;
    const wavg = list => {
      let sw = 0, la = 0, lo = 0;
      for (const r of list) { const w = 1 / Math.max(r.acc, 1) ** 2; sw += w; la += r.lat * w; lo += r.lon * w; }
      return { lat: la / sw, lon: lo / sw };
    };
    let mean = wavg(readings);
    const kept = readings.filter(r => distance(mean, r) <= Math.max(3, 2 * r.acc));
    const used = kept.length >= Math.ceil(readings.length / 2) ? kept : readings;
    mean = wavg(used);
    const spread = Math.max(...used.map(r => distance(mean, r)));
    const accMean = used.reduce((a, r) => a + r.acc, 0) / used.length;
    // Precisión informada: la media de las lecturas usadas (criterio conservador:
    // los errores del GPS del celular están correlacionados y no bajan con √n).
    const acc = accMean;
    return { lat: mean.lat, lon: mean.lon, acc, used: used.length, discarded: readings.length - used.length, spread };
  }

  const api = { bearing, distance, toLocal, computeAngles, parseCoord, toDMS, inArgentina, averageReadings, norm360 };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Geo = api;
})(typeof self !== 'undefined' ? self : this);
