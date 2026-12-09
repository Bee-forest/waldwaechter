import { gassenRaster, hauptRichtung, gassenAbstaende } from './gassenraster.js';
import { eigeneFlaechenLayer } from './eigeneflaechen.js';
// Profimodus: Erschließung – Rückegassen (Linien) und Lagerplätze/Polterplätze (Punkte) als eigene Kartenebenen.
// Gassen per Hand, per GPS ablaufen oder als Vorschlag aus dem Luftbild; Lagerplätze mit Befahrbarkeit und Beschreibung.
import { h, fill, dialog, confirmDialog, toast, openPage } from '../ui.js';
import { store, uid } from '../store.js';
import { openFotos, fotoKnopfText, fotosLoeschen } from '../fotos.js';
import { createBaseMap } from './basemap.js';
import { standortSteuerung } from './standort.js';
import { distance, formatDist, polysOf } from '../geo.js';
import { umlaufSteuerung, vereinfachen } from '../umlauf.js';
import { erkenneGassen } from './gassenerkennung.js';
import { source } from '../data/source.js';
import { passtFlurstueck } from '../profi.js';

export const GASSE_FARBE = '#8D5A2B';
export const LAGER_FARBE = '#B5651D';
export const BEFAHRBAR = [
  ['ganzjaehrig', 'ganzjährig mit LKW befahrbar'],
  ['trocken', 'nur bei trockenem Wetter'],
  ['frost', 'nur bei Frost'],
  ['traktor', 'nur Traktor / Forwarder, kein LKW'],
];
const befahrbarText = (k) => BEFAHRBAR.find(([x]) => x === k)?.[1] || 'nicht angegeben';

const daten = () => store.get().erschliessung || { gassen: [], lager: [] };
const laenge = (line) => line.reduce((s, p, i) => (i ? s + distance(line[i - 1], p) : 0), 0);
function speichere(fn) {
  store.update((s) => { s.erschliessung = s.erschliessung || { gassen: [], lager: [] }; s.erschliessung.gassen ||= []; s.erschliessung.lager ||= []; fn(s.erschliessung); });
}

const lagerIcon = () => L.divIcon({ className: 'lagerpunkt', html: '<span aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18"><circle cx="7" cy="16" r="4" fill="none" stroke="#fff" stroke-width="2"/><circle cx="17" cy="16" r="4" fill="none" stroke="#fff" stroke-width="2"/><circle cx="12" cy="8" r="4" fill="none" stroke="#fff" stroke-width="2"/></svg></span>', iconSize: [32, 32], iconAnchor: [16, 16] });

// ---------- Dialoge ----------
export async function lagerDialog(alt = {}) {
  const w = { name: '', befahrbar: 'ganzjaehrig', lkw: true, menge: '', text: '', ...alt };
  const ok = await dialog({
    title: alt.id ? 'Lagerplatz bearbeiten' : 'Neuer Lagerplatz',
    body: h('div', { class: 'form' },
      h('label', {}, 'Name', h('input', { value: w.name, placeholder: 'z. B. Polterplatz Waldweg Nord', oninput: (e) => { w.name = e.target.value; } })),
      h('label', {}, 'Befahrbarkeit', h('select', { onchange: (e) => { w.befahrbar = e.target.value; } }, BEFAHRBAR.map(([k, l]) => h('option', { value: k, selected: k === w.befahrbar }, l)))),
      h('label', { class: 'check-row' }, h('input', { type: 'checkbox', checked: !!w.lkw, onchange: (e) => { w.lkw = e.target.checked; } }), 'Wendemöglichkeit für LKW'),
      h('label', {}, 'Platz für ca. (Fm, optional)', h('input', { type: 'number', min: 0, step: 10, inputmode: 'numeric', value: w.menge, oninput: (e) => { w.menge = e.target.value; } })),
      h('label', {}, 'Beschreibung', h('textarea', { rows: 3, placeholder: 'Zufahrt, Untergrund, Hindernisse, Ansprechpartner …', oninput: (e) => { w.text = e.target.value; } }, w.text))),
    actions: [{ label: 'Abbrechen', value: false }, { label: 'Speichern', value: true, primary: true }],
  });
  if (!ok) return null;
  const eintrag = { id: alt.id || uid(), at: alt.at, name: w.name.trim(), befahrbar: w.befahrbar, lkw: !!w.lkw, menge: Number(w.menge) || null, text: w.text.trim(), erfasst: alt.erfasst || Date.now() };
  speichere((e) => { const i = e.lager.findIndex((x) => x.id === eintrag.id); if (i >= 0) e.lager[i] = eintrag; else e.lager.push(eintrag); });
  return eintrag;
}

export const GASSE_BEFAHRBAR = [
  ['', 'nicht angegeben'],
  ['gut', 'jederzeit befahrbar'],
  ['trocken', 'nur bei Trockenheit'],
  ['frost', 'nur bei Frost'],
  ['schonend', 'nur mit Bändern / leichter Technik'],
  ['nicht', 'derzeit nicht befahrbar (nass, Hindernis)'],
];
const gasseBefahrbarText = (k) => GASSE_BEFAHRBAR.find(([x]) => x === k)?.[1] || '';
const HIMMEL = ['N', 'NNO', 'NO', 'ONO', 'O', 'OSO', 'SO', 'SSO', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
export const himmelsrichtung = (g) => HIMMEL[Math.round((((g % 360) + 360) % 360) / 22.5) % 16];

/** Richtung der Gasse vom ersten zum letzten Punkt (Grad, 0 = Nord, im Uhrzeigersinn) */
export function richtungAusLinie(line) {
  if (!line || line.length < 2) return null;
  const [a, b] = [line[0], line[line.length - 1]];
  const f1 = (a[0] * Math.PI) / 180, f2 = (b[0] * Math.PI) / 180, dl = ((b[1] - a[1]) * Math.PI) / 180;
  const y = Math.sin(dl) * Math.cos(f2), x = Math.cos(f1) * Math.sin(f2) - Math.sin(f1) * Math.cos(f2) * Math.cos(dl);
  return Math.round(((Math.atan2(y, x) * 180) / Math.PI + 360) % 360);
}

/** Kompass des Handys ca. 2 Sekunden lesen und mitteln */
async function kompassMessen() {
  if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
    const r = await DeviceOrientationEvent.requestPermission().catch(() => 'denied');
    if (r !== 'granted') throw new Error('Kompass nicht freigegeben.');
  }
  return new Promise((res, rej) => {
    let sx = 0, sy = 0, n = 0;
    const lesen = (e) => {
      let hd = e.webkitCompassHeading ?? (e.absolute && e.alpha != null ? 360 - e.alpha : null);
      if (hd == null) return;
      hd = (hd + (screen.orientation?.angle ?? 0) + 360) % 360;
      sx += Math.cos((hd * Math.PI) / 180); sy += Math.sin((hd * Math.PI) / 180); n++;
    };
    window.addEventListener('deviceorientationabsolute', lesen); window.addEventListener('deviceorientation', lesen);
    setTimeout(() => {
      window.removeEventListener('deviceorientationabsolute', lesen); window.removeEventListener('deviceorientation', lesen);
      if (!n) rej(new Error('Dieses Gerät liefert keine Kompassrichtung.'));
      else res(Math.round(((Math.atan2(sy, sx) * 180) / Math.PI + 360) % 360));
    }, 2000);
  });
}

export async function gasseDialog(g, { neu = false, verlauf = false } = {}) {
  const w = { name: g.name || '', grad: g.grad ?? '', befahrbar: g.befahrbar || '', breite: g.breite ?? '', abstand: g.abstand ?? '', notiz: g.notiz || '' };
  const ausLinie = richtungAusLinie(g.line);
  const gradFeld = h('input', { type: 'number', min: 0, max: 359, step: 1, inputmode: 'numeric', value: w.grad, placeholder: ausLinie != null ? `laut Karte ${ausLinie}°` : '', oninput: (e) => { w.grad = e.target.value; zeigeRichtung(); } });
  const richtungText = h('small', { class: 'muted' });
  const zeigeRichtung = () => { const v = Number(w.grad); richtungText.textContent = w.grad !== '' && Number.isFinite(v) ? `= ${himmelsrichtung(v)} (Gegenrichtung ${(v + 180) % 360}°)` : ''; };
  zeigeRichtung();
  const setze = (v) => { w.grad = String(v); gradFeld.value = w.grad; zeigeRichtung(); };
  const knopf = h('button', { type: 'button', class: 'btn btn-small', onclick: async (e) => {
    const b = e.currentTarget; b.disabled = true; b.textContent = 'Handy in Gassenrichtung halten …';
    try { setze(await kompassMessen()); toast('Richtung übernommen'); } catch (err) { toast(err.message); }
    b.disabled = false; b.textContent = 'Mit Kompass messen';
  } }, 'Mit Kompass messen');
  const r = await dialog({
    title: neu ? 'Angaben zur neuen Rückegasse' : 'Rückegasse',
    body: h('div', { class: 'form' },
      h('p', {}, `Länge ca. ${formatDist(Math.round(laenge(g.line)))}${g.quelle === 'luftbild' ? ' · aus dem Luftbild erkannt' : g.quelle === 'gps' ? ' · per GPS abgelaufen' : ''}`),
      h('label', {}, 'Name oder Nummer', h('input', { value: w.name, placeholder: 'z. B. Gasse 3', oninput: (e) => { w.name = e.target.value; } })),
      h('label', {}, 'Richtung (Grad, Kompass)', gradFeld, richtungText),
      h('div', { class: 'btn-row' }, knopf,
        ausLinie != null ? h('button', { type: 'button', class: 'btn btn-small', onclick: () => setze(ausLinie) }, `Aus Karte: ${ausLinie}°`) : null),
      h('label', {}, 'Befahrbarkeit', h('select', { onchange: (e) => { w.befahrbar = e.target.value; } }, GASSE_BEFAHRBAR.map(([k, l]) => h('option', { value: k, selected: k === w.befahrbar }, l)))),
      h('div', { class: 'form-row' },
        h('label', {}, 'Breite (m)', h('input', { type: 'number', min: 1, max: 10, step: 0.5, inputmode: 'decimal', value: w.breite, placeholder: '4', oninput: (e) => { w.breite = e.target.value; } })),
        h('label', {}, 'Gassenabstand (m)', h('input', { type: 'number', min: 10, max: 80, step: 1, inputmode: 'numeric', value: w.abstand, placeholder: '20', oninput: (e) => { w.abstand = e.target.value; } }))),
      h('label', {}, 'Notiz', h('textarea', { rows: 2, placeholder: 'z. B. Graben am Anfang, Bäume markiert, Steigung', oninput: (e) => { w.notiz = e.target.value; } }, w.notiz))),
    actions: [{ label: 'Löschen', value: 'weg' }, { label: fotoKnopfText(`gasse:${g.id}`), value: 'fotos' }, ...(verlauf ? [{ label: 'Verlauf bearbeiten', value: 'verlauf' }] : []), { label: neu ? 'Später' : 'Abbrechen', value: null }, { label: 'Speichern', value: 'ok', primary: true }],
  });
  if (r === 'weg') { if (await confirmDialog('Rückegasse löschen?', { ok: 'Löschen', danger: true })) { speichere((e) => { e.gassen = e.gassen.filter((x) => x.id !== g.id); }); fotosLoeschen(`gasse:${g.id}`); toast('Rückegasse gelöscht'); } return; }
  if (r === 'fotos') { openFotos(`gasse:${g.id}`, `Rückegasse${g.name ? ` ${g.name}` : ''}`); return; }
  if (r === 'verlauf') return 'verlauf';
  if (r !== 'ok') return;
  const zahl = (v) => (v === '' || v == null || !Number.isFinite(Number(v)) ? null : Number(v));
  speichere((e) => {
    const x = e.gassen.find((y) => y.id === g.id); if (!x) return;
    Object.assign(x, { name: w.name.trim(), grad: zahl(w.grad) == null ? null : ((Math.round(zahl(w.grad)) % 360) + 360) % 360, befahrbar: w.befahrbar, breite: zahl(w.breite), abstand: zahl(w.abstand), notiz: w.notiz.trim() });
  });
  toast('Angaben zur Gasse gespeichert');
}

/** Kurzbeschreibung für Tooltip und Listen */
export function gasseText(g) {
  return [g.name || 'Rückegasse', g.grad != null ? `${g.grad}° (${himmelsrichtung(g.grad)})` : null, formatDist(Math.round(laenge(g.line))),
    gasseBefahrbarText(g.befahrbar) || null, g.breite ? `${String(g.breite).replace('.', ',')} m breit` : null, g.notiz || null].filter(Boolean).join(' · ');
}

function lagerPopup(l, { aufBearbeiten, nurAnsehen = false } = {}) {
  return h('div', { class: 'lager-popup' },
    h('strong', {}, l.name || 'Lagerplatz'),
    h('p', {}, befahrbarText(l.befahrbar), l.lkw ? ' · LKW kann wenden' : ''),
    l.menge ? h('p', {}, `Platz für ca. ${l.menge} Fm`) : null,
    l.text ? h('p', { class: 'muted' }, l.text) : null,
    h('div', { class: 'btn-row' },
      nurAnsehen ? null : h('button', { class: 'btn btn-small', onclick: () => { aufBearbeiten?.(); lagerDialog(l); } }, 'Bearbeiten'),
      nurAnsehen ? null : h('button', { class: 'btn btn-small btn-danger-ghost', onclick: async () => { aufBearbeiten?.(); if (await confirmDialog('Lagerplatz löschen?', { ok: 'Löschen', danger: true })) { speichere((e) => { e.lager = e.lager.filter((x) => x.id !== l.id); }); fotosLoeschen(`lager:${l.id}`); } } }, 'Löschen'),
      h('button', { class: 'btn btn-small', onclick: () => { aufBearbeiten?.(); openFotos(`lager:${l.id}`, `Lagerplatz${l.name ? ` ${l.name}` : ''}`); } }, fotoKnopfText(`lager:${l.id}`)),
      h('a', { class: 'btn btn-small', href: `https://www.google.com/maps/dir/?api=1&destination=${l.at[0]},${l.at[1]}`, target: '_blank', rel: 'noopener' }, 'Navigation')));
}

// ---------- Kartenebenen ----------
/** Ebenen für eine Karte; zeichnen sich bei Änderungen selbst neu */
export function createErschliessungLayers(map, { klickbar = () => true, aufGasse = null, verschiebbar = false, ausblenden = () => null, nurAnsehen = false } = {}) {
  const gassen = L.layerGroup(), lager = L.layerGroup();
  function zeichne() {
    gassen.clearLayers(); lager.clearLayers();
    const d = daten();
    for (const g of d.gassen || []) {
      if (!g.line || g.line.length < 2 || ausblenden() === g.id) continue;
      gassen.addLayer(L.polyline(g.line, { color: GASSE_FARBE, weight: 5, opacity: 0.9, dashArray: '10 6', lineCap: 'butt', interactive: false }));
      // breite, unsichtbare Linie zum Antippen (gestrichelte Linien sind sonst in den Lücken nicht antippbar)
      const pl = L.polyline(g.line, { color: '#000', weight: 24, opacity: 0, lineCap: 'round', className: 'gasse-treffer' });
      pl.bindTooltip(gasseText(g), { sticky: true });
      if (nurAnsehen) pl.bindPopup(() => h('div', { class: 'lager-popup' }, h('strong', {}, g.name || 'Rückegasse'), h('p', {}, gasseText(g)), h('p', { class: 'muted' }, 'Ändern über „Bearbeiten“ → „Rückegassen und Lagerplätze bearbeiten“ oder „Eintragen“.'),
        h('div', { class: 'btn-row' }, h('button', { class: 'btn btn-small', onclick: () => { map.closePopup(); openFotos(`gasse:${g.id}`, `Rückegasse${g.name ? ` ${g.name}` : ''}`); } }, fotoKnopfText(`gasse:${g.id}`)))));
      else pl.on('click', (e) => { if (!klickbar()) return; L.DomEvent.stop(e); (aufGasse || gasseDialog)(g); });
      gassen.addLayer(pl);
    }
    for (const l of d.lager || []) {
      if (!l.at) continue;
      const m = L.marker(l.at, { icon: lagerIcon(), title: l.name || 'Lagerplatz', zIndexOffset: 400, draggable: verschiebbar });
      if (verschiebbar) m.on('dragend', () => { const ll = m.getLatLng(); speichere((e) => { const x = e.lager.find((y) => y.id === l.id); if (x) x.at = [Number(ll.lat.toFixed(7)), Number(ll.lng.toFixed(7))]; }); toast('Lagerplatz verschoben'); });
      m.bindPopup(() => lagerPopup(l, { aufBearbeiten: () => map.closePopup(), nurAnsehen }));
      m.on('click', (e) => { if (!klickbar()) { L.DomEvent.stop(e); m.closePopup(); } });
      lager.addLayer(m);
    }
  }
  zeichne();
  const ab = store.subscribe(zeichne);
  return { gassen, lager, entfernen: ab, neuZeichnen: zeichne };
}

// ---------- Bearbeiten ----------
export function openErschliessungEditor({ center, zoom = 17, modus = 'gasse', flaeche = null, onClose = null } = {}) {
  const s0 = store.get();
  const mapEl = h('div', { class: 'ersch-map' });
  const leiste = h('div', { class: 'ersch-leiste' });
  const umlaufHost = h('div');
  let draft = [], quelle = 'hand', vorschlaege = [], erkennt = false;
  const inhalt = h('div', { class: 'ersch' }, h('div', { class: 'ersch-werkzeuge', role: 'radiogroup', 'aria-label': 'Was möchtest du tun?' }), h('p', { class: 'ersch-was' }), mapEl, leiste, umlaufHost);
  const page = openPage('Erschließung bearbeiten', inhalt, { onClose: () => { umlauf?.stop(); standort?.stop(); lyr.entfernen(); abo(); map.remove(); try { onClose?.(); } catch (e) { console.warn(e); } } });
  const base = createBaseMap(mapEl, { center, zoom, basemap: s0.settings.basemap, alkis: true });
  const map = base.map;
  eigeneFlaechenLayer(map);
  L.control.zoom({ position: 'topleft' }).addTo(map);
  const standort = standortSteuerung(map, { schluessel: 'erschliessung', start: 'an' });
  let edit = null; // Verlauf einer bestehenden Gasse wird bearbeitet: { g, line }
  const lyr = createErschliessungLayers(map, {
    klickbar: () => modus !== 'erkennen' && modus !== 'raster' && !(modus === 'gasse' && draft.length),
    verschiebbar: true,
    ausblenden: () => edit?.g.id,
    aufGasse: (g) => verlaufStarten(g), // direkt mit Ziehpunkten und Schiebepfeil bearbeiten
  });
  lyr.gassen.addTo(map); lyr.lager.addTo(map);
  const draftLyr = L.layerGroup().addTo(map), vorLyr = L.layerGroup().addTo(map), abstLyr = L.layerGroup().addTo(map);
  // Raster-Einstellungen (neue Gassen mit festem Abstand)
  const R0 = (() => { try { return JSON.parse(localStorage.getItem('waldwaechter.gassenRaster') || '{}'); } catch { return {}; } })();
  const raster = { abstand: R0.abstand || 30, winkel: null, versatz: 0, breite: R0.breite || 4 };
  let zeigeAbstaende = true;
  const abstandsMarke = (m) => L.marker(m.at, { interactive: false, icon: L.divIcon({ className: 'gassen-abstand', html: `<span>${m.m} m</span>`, iconSize: [52, 22], iconAnchor: [26, 11] }) });
  function zeichneAbstaende() {
    abstLyr.clearLayers();
    if (!zeigeAbstaende || modus === 'raster') return;
    for (const a of gassenAbstaende(daten().gassen)) {
      abstLyr.addLayer(L.polyline([a.von, a.bis], { color: '#FFFFFF', weight: 1.5, dashArray: '3 4', opacity: 0.9, interactive: false }));
      abstLyr.addLayer(abstandsMarke(a));
    }
  }
  setTimeout(() => map.invalidateSize(), 250);

  const umlauf = umlaufSteuerung({ map, text: 'Gasse ablaufen', minAbstand: 5, onPunkt: (ll) => { quelle = 'gps'; draft.push(ll); zeichneDraft(); render(); },
    onEnde: () => { draft = vereinfachen(draft, 1.5); zeichneDraft(); render(); } });

  map.on('click', async (e) => {
    const ll = [e.latlng.lat, e.latlng.lng];
    if (edit) {
      if (edit.verlaengern) { // an das nähere Ende anhängen
        const L0 = edit.line;
        if (distance(ll, L0[0]) < distance(ll, L0[L0.length - 1])) L0.unshift(ll); else L0.push(ll);
        zeichneEdit(); editSpeichern(); render(); return;
      }
      verlaufEnde(true); return; // Tippen daneben beendet die Bearbeitung
    }
    if (modus === 'gasse') { draft.push(ll); zeichneDraft(); render(); }
    else if (modus === 'lager') { const l = await lagerDialog({ at: ll }); if (l) toast('Lagerplatz gespeichert'); }
    else if (modus === 'raster') {
      const p = await source.parcelAt(ll).catch(() => null);
      if (!p) { toast(map.getZoom() < 16 ? 'Zoom näher heran und tippe ein Flurstück an.' : 'An dieser Stelle wurde kein Flurstück gefunden.'); return; }
      raster.winkel = null; raster.versatz = 0; waehle(p, false); rasterVorschau(); render();
    }
    else if (modus === 'erkennen' && !erkennt) {
      const p = await source.parcelAt(ll).catch(() => null);
      if (!p) { toast(map.getZoom() < 16 ? 'Zoom näher heran und tippe ein Flurstück an.' : 'An dieser Stelle wurde kein Flurstück gefunden.'); return; }
      waehle(p, false);
    }
  });

  // Gewähltes Flurstück für die Luftbild-Suche: gelb umrandet; aus der Liste gewählt → Karte springt hin
  let wahlP = flaeche;
  let empfindlichkeit = (() => { try { return localStorage.getItem('waldwaechter.gassenEmpf') || 'mittel'; } catch { return 'mittel'; } })();
  const wahlLyr = L.layerGroup().addTo(map);
  function waehle(p, zoomen = true) {
    wahlP = p; vorschlaege = []; zeichneVorschlaege();
    wahlLyr.clearLayers();
    if (p) {
      const pl = L.polygon(polysOf(p), { color: '#FFD400', weight: 4, fillOpacity: 0.08, interactive: false }).addTo(wahlLyr);
      if (zoomen) map.fitBounds(pl.getBounds(), { padding: [20, 20], maxZoom: 18 });
    }
    render();
  }

  // ---------- Verlauf einer bestehenden Gasse bearbeiten ----------
  const editLyr = L.layerGroup().addTo(map);
  const punktIcon = (klein) => L.divIcon({ className: klein ? 'gpunkt gpunkt-mitte' : 'gpunkt', html: '<span></span>', iconSize: klein ? [18, 18] : [26, 26], iconAnchor: klein ? [9, 9] : [13, 13] });
  function verlaufStarten(g) {
    if (edit && edit.g.id === g.id) return;
    if (edit) verlaufEnde(true);
    edit = { g, line: g.line.map((p) => [...p]), original: g.line.map((p) => [...p]), verlaengern: false };
    draft = []; zeichneDraft();
    lyr.neuZeichnen();
    const b = L.latLngBounds(edit.line);
    if (!map.getBounds().contains(b)) map.fitBounds(b, { padding: [40, 40], maxZoom: 19 });
    zeichneEdit(); render();
  }
  function editSpeichern() {
    if (!edit || edit.line.length < 2) return;
    const id = edit.g.id, line = edit.line.map(([a, b]) => [Number(a.toFixed(7)), Number(b.toFixed(7))]);
    speichere((e) => { const x = e.gassen.find((y) => y.id === id); if (x) { x.line = line; x.grad = richtungAusLinie(line); } });
  }
  function verlaufEnde(speichern) {
    if (!edit) return;
    if (speichern) editSpeichern();
    else { const id = edit.g.id, line = edit.original; speichere((e) => { const x = e.gassen.find((y) => y.id === id); if (x) x.line = line; }); toast('Änderungen verworfen'); }
    edit = null; editLyr.clearLayers(); lyr.neuZeichnen(); render();
  }
  async function gasseLoeschen() {
    if (!edit) return;
    if (!(await confirmDialog(`„${edit.g.name || 'Rückegasse'}“ löschen?`, { ok: 'Löschen', danger: true }))) return;
    const id = edit.g.id;
    edit = null; editLyr.clearLayers();
    speichere((e) => { e.gassen = e.gassen.filter((y) => y.id !== id); });
    toast('Gasse gelöscht'); lyr.neuZeichnen(); render();
  }
  function zeichneEdit() {
    editLyr.clearLayers();
    if (!edit) return;
    const L0 = edit.line;
    editLyr.addLayer(L.polyline(L0, { color: '#F26B1D', weight: 6, opacity: 0.9, interactive: false }));
    L0.forEach((p, i) => {
      const m = L.marker(p, { icon: punktIcon(false), draggable: true, zIndexOffset: 800, title: 'Punkt ziehen · antippen zum Löschen' });
      m.on('drag', () => { const ll = m.getLatLng(); L0[i] = [ll.lat, ll.lng]; editLyr.eachLayer((x) => { if (x instanceof L.Polyline) x.setLatLngs(L0); }); });
      m.on('dragend', () => { zeichneEdit(); editSpeichern(); render(); });
      m.on('click', async (e) => {
        L.DomEvent.stop(e);
        if (L0.length <= 2) { toast('Eine Gasse braucht mindestens zwei Punkte.'); return; }
        if (await confirmDialog('Diesen Punkt löschen?', { ok: 'Löschen' })) { L0.splice(i, 1); zeichneEdit(); editSpeichern(); render(); }
      });
      editLyr.addLayer(m);
      if (i < L0.length - 1) {
        const mitte = [(p[0] + L0[i + 1][0]) / 2, (p[1] + L0[i + 1][1]) / 2];
        const mm = L.marker(mitte, { icon: punktIcon(true), draggable: true, zIndexOffset: 700, title: 'Ziehen fügt einen Punkt ein' });
        mm.on('dragstart', () => { L0.splice(i + 1, 0, mitte); });
        mm.on('drag', () => { const ll = mm.getLatLng(); L0[i + 1] = [ll.lat, ll.lng]; editLyr.eachLayer((x) => { if (x instanceof L.Polyline && !(x instanceof L.Polygon)) x.setLatLngs(L0); }); });
        mm.on('dragend', () => { zeichneEdit(); editSpeichern(); render(); });
        mm.on('click', (e) => { L.DomEvent.stop(e); L0.splice(i + 1, 0, mitte); zeichneEdit(); editSpeichern(); render(); });
        editLyr.addLayer(mm);
      }
    });
    // Schiebepfeil: ganze Gasse verschieben (parallel, ohne den Verlauf zu ändern)
    const mitteAll = (() => { let a = 0, b = 0; L0.forEach((p) => { a += p[0]; b += p[1]; }); return [a / L0.length, b / L0.length]; })();
    const anker = L0.length === 2 ? [L0[0][0] + (L0[1][0] - L0[0][0]) * 0.3, L0[0][1] + (L0[1][1] - L0[0][1]) * 0.3] : mitteAll; // neben dem weißen Mittelpunkt
    const pfeil = L.marker(anker, { icon: L.divIcon({ className: 'gschieben', html: '<span><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2v20M2 12h20M12 2l-3 3M12 2l3 3M12 22l-3-3M12 22l3-3M2 12l3-3M2 12l3 3M22 12l-3-3M22 12l-3 3"/></svg></span>', iconSize: [40, 40], iconAnchor: [20, 20] }), draggable: true, zIndexOffset: 900, title: 'Ziehen verschiebt die ganze Gasse' });
    let start = null, startLine = null;
    pfeil.on('dragstart', () => { start = pfeil.getLatLng(); startLine = L0.map((p) => [...p]); });
    pfeil.on('drag', () => {
      const ll = pfeil.getLatLng(), dl = ll.lat - start.lat, dg = ll.lng - start.lng;
      startLine.forEach((p, k) => { L0[k] = [p[0] + dl, p[1] + dg]; });
      editLyr.eachLayer((x) => { if (x instanceof L.Polyline) x.setLatLngs(L0); });
    });
    pfeil.on('dragend', () => { zeichneEdit(); editSpeichern(); render(); });
    pfeil.on('click', (e) => L.DomEvent.stop(e));
    editLyr.addLayer(pfeil);
  }

  function zeichneDraft() {
    draftLyr.clearLayers();
    if (draft.length > 1) draftLyr.addLayer(L.polyline(draft, { color: '#F26B1D', weight: 5, dashArray: '6 6', interactive: false }));
    draft.forEach((p) => draftLyr.addLayer(L.circleMarker(p, { radius: 5, color: '#fff', weight: 2, fillColor: '#F26B1D', fillOpacity: 1, interactive: false })));
  }
  function zeichneVorschlaege() {
    vorLyr.clearLayers();
    vorschlaege.forEach((v) => {
      const pl = L.polyline(v.line, { color: v.an ? '#2E7D32' : '#F26B1D', weight: 6, opacity: v.an ? 0.95 : 0.6, dashArray: v.an ? null : '4 8' });
      pl.on('click', (e) => { L.DomEvent.stop(e); v.an = !v.an; zeichneVorschlaege(); render(); });
      vorLyr.addLayer(pl);
    });
  }
  function rasterVorschau() {
    vorschlaege = []; vorLyr.clearLayers();
    if (!wahlP) { render(); return; }
    const polys = polysOf(wahlP);
    if (raster.winkel == null) raster.winkel = Math.round(hauptRichtung(polys));
    const r = gassenRaster(polys, { abstand: raster.abstand, winkel: raster.winkel, versatz: raster.versatz });
    vorschlaege = r.linien.map((line) => ({ line, an: true, raster: true }));
    zeichneVorschlaege();
    for (const a of r.abstaende) vorLyr.addLayer(abstandsMarke(a));
  }
  function rasterUebernehmen() {
    const an = vorschlaege.filter((v) => v.an);
    if (!an.length) return;
    try { localStorage.setItem('waldwaechter.gassenRaster', JSON.stringify({ abstand: raster.abstand, breite: raster.breite })); } catch { /* egal */ }
    speichere((e) => { for (const v of an) e.gassen.push({ id: uid(), line: v.line, quelle: 'raster', breite: raster.breite, abstand: raster.abstand, grad: richtungAusLinie(v.line), erfasst: Date.now() }); });
    toast(`${an.length} Rückegassen angelegt – einzelne Gassen antippen zum Verschieben oder Ändern.`);
    vorschlaege = []; vorLyr.clearLayers(); modus = 'ansehen'; render();
  }
  function gasseSpeichern() {
    if (draft.length < 2) return;
    const g = { id: uid(), line: draft.map(([a, b]) => [Number(a.toFixed(7)), Number(b.toFixed(7))]), quelle, erfasst: Date.now() };
    g.grad = richtungAusLinie(g.line);
    speichere((e) => { e.gassen.push(g); });
    draft = []; quelle = 'hand'; zeichneDraft(); render();
    gasseDialog(g, { neu: true });
  }
  async function erkennen(p) {
    erkennt = true; render();
    try {
      const r = await erkenneGassen(p, { empfindlichkeit });
      vorschlaege = r.linien.map((line) => ({ line, an: true }));
      zeichneVorschlaege();
      if (vorschlaege.length) map.fitBounds(L.latLngBounds(polysOf(p).flat(2)), { padding: [20, 20] });
      toast(vorschlaege.length ? `${vorschlaege.length} mögliche Gassen gefunden${r.abstandM ? `, Abstand ca. ${r.abstandM} m` : ''} – bitte prüfen` : 'Keine deutlichen Gassen im Luftbild gefunden.');
    } catch (err) { toast(err.message || 'Erkennung fehlgeschlagen'); }
    erkennt = false; render();
  }
  function uebernehmen() {
    const an = vorschlaege.filter((v) => v.an);
    if (!an.length) return;
    speichere((e) => { for (const v of an) e.gassen.push({ id: uid(), line: v.line.map(([a, b]) => [Number(a.toFixed(7)), Number(b.toFixed(7))]), quelle: 'luftbild', erfasst: Date.now() }); });
    toast(`${an.length} Rückegassen übernommen`);
    vorschlaege = []; zeichneVorschlaege(); render();
  }

  function render() {
    const ic = (d) => `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
    const MODI = [
      ['raster', 'Gassen anlegen', 'mit festem Abstand', ic('<path d="M5 3v18M11 3v18M17 3v18"/><path d="M5 12h12" stroke-dasharray="2 2"/>'), 'Lege parallele Rückegassen mit dem gewählten Abstand über ein Flurstück. Danach kannst du jede Gasse einzeln verschieben, ändern oder weitere ergänzen.'],
      ['gasse', 'Gasse zeichnen', 'Punkt für Punkt', ic('<path d="M4 20l5-7 5 3 6-10"/><circle cx="4" cy="20" r="1.5"/><circle cx="20" cy="6" r="1.5"/>'), 'Tippe den Verlauf einer einzelnen Gasse in die Karte – oder lauf sie mit dem GPS ab.'],
      ['erkennen', 'Aus Luftbild', 'Gassen erkennen', ic('<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M8 3v18M15 3v18"/>'), 'Die App sucht Gassen im Luftbild eines Flurstücks und schlägt sie vor.'],
      ['lager', 'Lagerplatz', 'Polter setzen', ic('<circle cx="7" cy="16" r="3"/><circle cx="13" cy="16" r="3"/><circle cx="10" cy="11" r="3"/><path d="M3 21h18"/>'), 'Tippe in die Karte, wo ein Lagerplatz liegt.'],
      ['ansehen', 'Ändern', 'Gassen bearbeiten', ic('<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M14 6l4 4"/>'), 'Tippe eine Gasse oder einen Lagerplatz an, um Angaben oder Verlauf zu ändern oder zu verschieben.'],
    ];
    fill(inhalt.querySelector('.ersch-werkzeuge'), MODI.map(([k, l, sub, svg]) => h('button', { type: 'button', role: 'radio', class: 'ersch-werkzeug', 'aria-checked': String(modus === k), onclick: () => {
      if (k === modus) return;
      if (modus === 'raster' || modus === 'erkennen') { vorschlaege = []; zeichneVorschlaege(); }
      modus = k; if (k !== 'gasse') { umlauf.stop?.(); } if (k === 'erkennen' && base.basemap !== 'dop') base.setBasemap('dop');
      if (k === 'raster') rasterVorschau();
      render();
    } }, h('span', { class: 'ersch-werkzeug-icon', html: svg }), h('span', {}, h('strong', {}, l), h('small', {}, sub)))));
    const aktiv = MODI.find(([k]) => k === modus);
    fill(inhalt.querySelector('.ersch-was'), edit ? 'Du änderst gerade den Verlauf einer Gasse.' : aktiv ? aktiv[4] : '');
    zeichneAbstaende();
    mapEl.classList.toggle('malt', modus === 'gasse' || modus === 'lager');
    if (edit) {
      fill(leiste,
        h('p', { class: 'draw-status' }, `„${edit.g.name || 'Rückegasse'}“ wird bearbeitet: ${edit.line.length} Punkte, ${formatDist(Math.round(laenge(edit.line)))} · Änderungen werden sofort gespeichert`),
        h('ul', { class: 'gassen-hilfe' },
          h('li', {}, h('span', { class: 'gh-pfeil' }, '✥'), 'Schiebepfeil ziehen: ganze Gasse verschieben'),
          h('li', {}, h('span', { class: 'gh-punkt' }), 'Orangen Punkt ziehen: Verlauf ändern · antippen: Punkt löschen'),
          h('li', {}, h('span', { class: 'gh-mitte' }), 'Kleinen weißen Punkt ziehen: neuen Knick einfügen')),
        h('label', { class: 'jk-check' }, h('input', { type: 'checkbox', checked: edit.verlaengern, onchange: (e) => { edit.verlaengern = e.target.checked; } }), h('span', {}, 'Verlängern', h('small', {}, 'Tippen in die Karte hängt einen Punkt am näheren Ende an'))),
        h('div', { class: 'btn-row' },
          h('button', { class: 'btn btn-small', onclick: () => verlaufEnde(false) }, 'Rückgängig'),
          h('button', { class: 'btn btn-small', onclick: async () => { const g = daten().gassen.find((x) => x.id === edit.g.id); if (g) await gasseDialog(g); } }, 'Angaben'),
          h('button', { class: 'btn btn-small btn-danger-ghost', onclick: gasseLoeschen }, 'Löschen'),
          h('button', { class: 'btn btn-small btn-primary', onclick: () => verlaufEnde(true) }, 'Fertig')));
      umlaufHost.hidden = true;
      return;
    }
    const d = daten();
    const kopf = h('div', { class: 'ersch-kopf' },
      h('p', { class: 'muted' }, `${d.gassen.length} Rückegassen (${formatDist(Math.round(d.gassen.reduce((s, g) => s + laenge(g.line || []), 0)))}), ${d.lager.length} Lagerplätze gespeichert.`),
      d.gassen.length > 1 && modus !== 'raster' ? h('label', { class: 'jk-check' }, h('input', { type: 'checkbox', checked: zeigeAbstaende, onchange: (e) => { zeigeAbstaende = e.target.checked; zeichneAbstaende(); } }), h('span', {}, 'Abstände zwischen den Gassen anzeigen')) : null);
    if (modus === 'gasse') {
      fill(leiste, kopf,
        h('p', { class: 'draw-status' }, draft.length ? `${draft.length} Punkte, ${formatDist(Math.round(laenge(draft)))}` : 'Tippe den Verlauf einer neuen Gasse Punkt für Punkt in die Karte – oder lauf sie mit dem GPS ab. Eine bestehende Gasse antippen, um Angaben oder Verlauf zu ändern.'),
        h('div', { class: 'btn-row' },
          h('button', { class: 'btn btn-small', disabled: !draft.length, onclick: () => { draft.pop(); zeichneDraft(); render(); } }, 'Letzten Punkt zurück'),
          h('button', { class: 'btn btn-small', disabled: !draft.length, onclick: () => { draft = []; quelle = 'hand'; zeichneDraft(); render(); } }, 'Verwerfen'),
          h('button', { class: 'btn btn-small btn-primary', disabled: draft.length < 2, onclick: gasseSpeichern }, 'Gasse speichern')));
      umlaufHost.hidden = false; fill(umlaufHost, umlauf.el);
    } else {
      umlaufHost.hidden = true;
    }
    if (modus === 'erkennen') {
      const flaechen = (store.get().parcels || []).filter((p) => polysOf(p).length && passtFlurstueck(p)).sort((a, b) => (a.category === 'Wald' ? -1 : 0) - (b.category === 'Wald' ? -1 : 0));
      if (wahlP && !flaechen.some((p) => p.id === wahlP.id)) flaechen.unshift(wahlP);
      const an = vorschlaege.filter((v) => v.an).length;
      fill(leiste, kopf,
        h('p', { class: 'draw-status' }, 'Tippe ein Flurstück in der Karte an oder wähle eine deiner Flächen aus der Liste.'),
        h('div', { class: 'form' },
          flaechen.length ? h('label', {}, 'Flurstück', h('select', { onchange: (e) => { waehle(flaechen.find((x) => x.id === e.target.value) || null); } },
            wahlP ? null : h('option', { value: '', selected: true }, '– bitte wählen –'),
            flaechen.map((p) => h('option', { value: p.id, selected: p.id === wahlP?.id }, `${p.gemarkung}, Flur ${p.flur}, Flurstück ${p.nr}${store.get().parcels.some((x) => x.id === p.id) ? '' : ' (angetippt)'}`)))) : null,
          h('div', { class: 'fin-feld' }, h('span', { class: 'fin-feld-label' }, 'Empfindlichkeit'),
            h('div', { class: 'segmented', role: 'radiogroup', 'aria-label': 'Empfindlichkeit' }, [['niedrig', 'Nur deutliche'], ['mittel', 'Mittel'], ['hoch', 'Auch schwache']].map(([k, l]) => h('button', { type: 'button', role: 'radio', 'aria-checked': String(empfindlichkeit === k), onclick: () => { empfindlichkeit = k; try { localStorage.setItem('waldwaechter.gassenEmpf', k); } catch { /* egal */ } render(); } }, l))),
            h('small', { class: 'muted' }, 'Zu viele Linien → „Nur deutliche“. Gassen fehlen → „Auch schwache“.')),
          h('button', { class: 'btn btn-primary', disabled: erkennt || !wahlP, onclick: () => { if (wahlP) erkennen(wahlP); } }, erkennt ? 'Luftbild wird ausgewertet …' : wahlP ? `Rückegassen in Flurstück ${wahlP.nr} suchen` : 'Erst ein Flurstück wählen')),
        vorschlaege.length ? h('div', {},
          h('p', {}, `${vorschlaege.length} Vorschläge – grün wird übernommen. Tippe eine Linie an, um sie ab- oder anzuwählen.`),
          h('div', { class: 'btn-row' },
            h('button', { class: 'btn btn-small', onclick: () => { vorschlaege = []; zeichneVorschlaege(); render(); } }, 'Verwerfen'),
            h('button', { class: 'btn btn-small btn-primary', disabled: !an, onclick: uebernehmen }, `${an} übernehmen`))) : null,
        h('p', { class: 'hint' }, 'Die Suche wertet das aktuelle Luftbild (DOP, © GDI-Th) aus: gerade, parallele Lücken im Kronendach. Das ist ein Vorschlag – unter dichtem Kronendach, in Laubholz ohne Laub oder bei Schatten kann sie Gassen übersehen oder Wege und Schneisen für Gassen halten. Bitte vor Ort prüfen.'));
    }
    if (modus === 'raster') {
      const flaechen = (store.get().parcels || []).filter((p) => polysOf(p).length && passtFlurstueck(p)).sort((a, b) => (a.category === 'Wald' ? -1 : 0) - (b.category === 'Wald' ? -1 : 0));
      if (wahlP && !flaechen.some((p) => p.id === wahlP.id)) flaechen.unshift(wahlP);
      const n = vorschlaege.filter((v) => v.an).length;
      const setze = (k, v) => { raster[k] = v; rasterVorschau(); render(); };
      fill(leiste, kopf,
        h('div', { class: 'form raster-form' },
          h('label', {}, 'Flurstück', h('select', { onchange: (e) => { raster.winkel = null; raster.versatz = 0; waehle(flaechen.find((x) => x.id === e.target.value) || null); rasterVorschau(); render(); } },
            wahlP ? null : h('option', { value: '', selected: true }, '– bitte wählen oder in der Karte antippen –'),
            flaechen.map((p) => h('option', { value: p.id, selected: p.id === wahlP?.id }, `${p.gemarkung}, Flur ${p.flur}, Flurstück ${p.nr}`)))),
          h('div', { class: 'fin-feld' }, h('span', { class: 'fin-feld-label' }, `Abstand zwischen den Gassen: ${raster.abstand} m`),
            h('div', { class: 'schnell-chips' }, [20, 25, 30, 40].map((a) => h('button', { type: 'button', class: 'chip', 'aria-pressed': String(raster.abstand === a), onclick: () => setze('abstand', a) }, `${a} m`)),
              h('input', { type: 'number', min: 10, max: 100, step: 1, value: raster.abstand, 'aria-label': 'Eigener Abstand in Metern', class: 'raster-zahl', onchange: (e) => { const v = Math.max(10, Math.min(100, Number(e.target.value) || 30)); setze('abstand', v); } }))),
          wahlP ? h('div', { class: 'fin-feld' }, h('span', { class: 'fin-feld-label' }, `Richtung der Gassen: ${raster.winkel ?? 0}° (${himmelsrichtung(raster.winkel ?? 0)}–${himmelsrichtung((raster.winkel ?? 0) + 180)})`),
            h('div', { class: 'btn-row' },
              h('button', { type: 'button', class: 'btn btn-small', onclick: () => { raster.winkel = Math.round(hauptRichtung(polysOf(wahlP))); rasterVorschau(); render(); } }, 'Längs zur Fläche'),
              h('button', { type: 'button', class: 'btn btn-small', onclick: () => { raster.winkel = (Math.round(hauptRichtung(polysOf(wahlP))) + 90) % 180; rasterVorschau(); render(); } }, 'Quer zur Fläche')),
            h('input', { type: 'range', min: 0, max: 179, step: 1, value: raster.winkel ?? 0, 'aria-label': 'Richtung drehen', oninput: (e) => { raster.winkel = Number(e.target.value); rasterVorschau(); fill(e.target.previousSibling.previousSibling, `Richtung der Gassen: ${raster.winkel}° (${himmelsrichtung(raster.winkel)}–${himmelsrichtung(raster.winkel + 180)})`); } })) : null,
          wahlP ? h('div', { class: 'fin-feld' }, h('span', { class: 'fin-feld-label' }, 'Raster seitlich verschieben'),
            h('input', { type: 'range', min: 0, max: raster.abstand, step: 1, value: raster.versatz, 'aria-label': 'Raster seitlich verschieben', oninput: (e) => { raster.versatz = Number(e.target.value); rasterVorschau(); } })) : null,
          h('label', {}, 'Gassenbreite (m)', h('input', { type: 'number', min: 2, max: 8, step: 0.5, value: raster.breite, onchange: (e) => { raster.breite = Number(e.target.value) || 4; } }))),
        wahlP ? h('p', { class: 'draw-status' }, n ? `${n} Gassen in der Vorschau. Gestrichelte Linien antippen nimmt sie heraus.` : 'Für diesen Abstand passt keine Gasse in die Fläche.') : h('p', { class: 'draw-status' }, 'Wähle ein Flurstück aus der Liste oder tippe es in der Karte an.'),
        h('div', { class: 'btn-row' },
          h('button', { class: 'btn btn-small', disabled: !vorschlaege.length, onclick: () => { vorschlaege = []; zeichneVorschlaege(); vorLyr.clearLayers(); render(); } }, 'Verwerfen'),
          h('button', { class: 'btn btn-primary', disabled: !n, onclick: rasterUebernehmen }, n ? `${n} Gassen anlegen` : 'Gassen anlegen')),
        h('p', { class: 'hint' }, 'Die Gassen enden an der Flurstücksgrenze. Nach dem Anlegen kannst du jede Gasse antippen und ihren Verlauf verschieben, sie löschen oder mit „Gasse zeichnen“ weitere ergänzen.'));
    }
    if (modus === 'lager') fill(leiste, kopf, h('p', { class: 'draw-status' }, 'Tippe in die Karte, wo ein neuer Lagerplatz liegt. Bestehende Lagerplätze antippen zum Bearbeiten, gedrückt halten und ziehen zum Verschieben.'));
    if (modus === 'ansehen') fill(leiste, kopf, h('p', { class: 'draw-status' }, 'Tippe eine Gasse an – dann erscheinen Ziehpunkte und ein Schiebepfeil. Lagerplätze lassen sich mit gedrücktem Finger verschieben, antippen öffnet die Angaben.'));
  }
  render();
  if (modus === 'erkennen') { if (base.basemap !== 'dop') base.setBasemap('dop'); if (flaeche) { waehle(flaeche); erkennen(flaeche); } }
  if (modus === 'raster' && flaeche) { waehle(flaeche); rasterVorschau(); render(); }
  const abo = store.subscribe(() => { if (modus !== 'gasse' || !draft.length) render(); else zeichneAbstaende(); });
  return page;
}
