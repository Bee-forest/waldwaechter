// Standorte und Baumartenempfehlung für eine ganze Fläche (Flurstück oder Bestand).
// Die Standortskarte von ThüringenForst gibt es nur als Kartendienst (Abfrage je Punkt, keine Flächengeometrie).
// Deshalb wird die Fläche mit einem Punktraster abgetastet: Punkte mit gleicher Standortseinheit (und gleicher
// Wuchseinheit/Klimabereich-Tabelle) bilden eine Standortsfläche; ihr Anteil ergibt sich aus der Zahl der Punkte.
// Live abgefragt, nichts wird gespeichert.
import { generateGrid, areaM2Polys, centroid } from './geo.js';
import { gfiUrl, parseFeatures, standortNorm } from './map/geoinfo.js';
import { empfehlung, empfehlungMitErsatz, bztDaten } from './bzt.js';

const FORST = 'https://www.geoproxy.geoportal-th.de/geoproxy/services/forst/FORST';

async function standortAm(pt) {
  for (let versuch = 0; versuch < 2; versuch++) {
    try {
      const res = await fetch(gfiUrl(FORST, 'standort_fl', pt), { mode: 'cors' });
      if (!res.ok) continue;
      const f = parseFeatures(await res.text())[0];
      return f ? standortNorm(f) : { nichtKartiert: true, leer: true };
    } catch { /* nochmal */ }
  }
  return null; // Abfrage fehlgeschlagen
}

/** Gründe, warum für einen Teil der Fläche keine Empfehlung aus dem Tabellenwerk vorliegt */
export function grundText(g) {
  switch (g.grund) {
    case 'abfrage': return 'Die Standortskarte war für diese Punkte nicht erreichbar (Geoportal überlastet oder kein Netz).';
    case 'nichtKartiert': return 'Die Standortskarte von ThüringenForst führt diesen Teil als „nicht kartiert“ – hier gibt es keine forstliche Standortserkundung.';
    case 'keineKarte': return 'An diesen Punkten liegt keine Fläche der Standortskarte – meist kein Wald (Offenland, Weg, Gewässer) oder ein Kartierungsrand.';
    case 'ausserhalb': return 'Liegt außerhalb der Thüringer Wuchseinheiten – das Tabellenwerk gilt hier nicht.';
    case 'keineDaten': return `Die Wuchseinheit ${g.r?.wuchseinheitName || ''} kommt im Tabellenwerk nicht vor.`;
    case 'keinEintrag': return `Für die Standortseinheit ${g.einheit} (Standortsgruppe ${g.gruppe || '–'}) nennt das Tabellenwerk in der Wuchseinheit ${g.r?.wuchseinheitName || ''} keinen Eintrag – auch keinen für eine Einheit derselben Standortsgruppe und keinen in benachbarten Wuchseinheiten bis 5 km.`;
    default: return '';
  }
}

/**
 * Fläche abtasten. polys: [[ring, ...holes], ...]
 * Rückgabe: { gruppen: [{ key, einheit, gruppe, standort, r, ersatz, punkte, anteil, ha, mitte, grund }], abstand, punkte, ha }
 */
export async function standorteInFlaeche(polys, { maxPunkte = 48, onFortschritt = null } = {}) {
  await bztDaten();
  const ring = polys[0][0];
  const m2 = areaM2Polys(polys);
  const abstand = Math.max(15, Math.sqrt(m2 / maxPunkte));
  let pts = generateGrid(ring, abstand, { polys });
  if (!pts.length) pts = [centroid(ring)];
  const erg = new Array(pts.length);
  let fertig = 0, i = 0;
  const arbeiter = async () => {
    while (i < pts.length) {
      const k = i++;
      erg[k] = await standortAm(pts[k]);
      fertig++; onFortschritt?.(fertig, pts.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(6, pts.length) }, arbeiter));
  const gruppen = new Map();
  for (let k = 0; k < pts.length; k++) {
    const s = erg[k], pt = pts[k];
    let key, info;
    if (!s) { key = 'abfrage'; info = { grund: 'abfrage' }; }
    else if (s.nichtKartiert) { key = s.leer ? 'keineKarte' : 'nichtKartiert'; info = { grund: key }; }
    else {
      const r = await empfehlung(pt, { einheit: s.Standortseinheiten, gruppe: s.Standortsgruppe });
      const ok = r.status === 'ok';
      // gruppiert wird nur nach der Standortseinheit – liegt die Fläche über einer Wuchseinheits- oder Klimagrenze, gilt die Empfehlung der Mehrzahl der Punkte
      key = ok ? `ok|${s.Standortseinheiten}` : `${r.status}|${s.Standortseinheiten}`;
      info = { einheit: s.Standortseinheiten, gruppe: s.Standortsgruppe, standort: s, r, grund: ok ? null : r.status };
    }
    if (!gruppen.has(key)) gruppen.set(key, { key, ...info, punkte: [], varianten: new Map() });
    const gr = gruppen.get(key);
    gr.punkte.push(pt);
    if (info.r?.status === 'ok') { const vk = `${info.r.ersatzWE?.wuchseinheit || info.r.wuchseinheit}|${info.r.klimabereichTabelle}|${info.r.code}`; const v = gr.varianten.get(vk) || { r: info.r, n: 0 }; v.n++; gr.varianten.set(vk, v); }
  }
  const ha = m2 / 10000;
  const liste = [...gruppen.values()].map((g) => {
    const mx = g.punkte.reduce((a, p) => a + p[0], 0) / g.punkte.length, my = g.punkte.reduce((a, p) => a + p[1], 0) / g.punkte.length;
    const mitte = g.punkte.slice().sort((a, b) => Math.hypot(a[0] - mx, a[1] - my) - Math.hypot(b[0] - mx, b[1] - my))[0];
    const vs = [...g.varianten.values()].sort((x, y) => y.n - x.n);
    return { ...g, r: vs[0]?.r || g.r, weitereVarianten: vs.slice(1).map((v) => v.r), anteil: g.punkte.length / pts.length, ha: (g.punkte.length / pts.length) * ha, mitte };
  }).sort((a, b) => (a.grund ? 1 : 0) - (b.grund ? 1 : 0) || b.punkte.length - a.punkte.length);
  // Ohne Eintrag oder ohne Kartierung: Empfehlung vom nächstgelegenen kartierten Standort als Ersatz (wie bei einem Punkt)
  for (const g of liste) {
    if (!g.grund || g.grund === 'abfrage' || g.grund === 'ausserhalb') continue;
    const e = await empfehlungMitErsatz(g.mitte, g.einheit ? { einheit: g.einheit, gruppe: g.gruppe } : {}).catch(() => null);
    if (e?.ersatz && e.r?.status === 'ok') g.ersatz = { ...e.ersatz, r: e.r };
  }
  return { gruppen: liste, abstand, punkte: pts.length, ha };
}
