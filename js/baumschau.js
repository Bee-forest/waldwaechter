// Protokoll Baumschau (Verkehrssicherung) nach der Vorlage der FBG Dürrbachgrund.
// In der App ausfüllen (Felder, Auswahlknöpfe, Bäume, Unterschrift), gespeichert an der Maßnahme (m.baumschau),
// als PDF im Design der Vorlage: Seite 1 Kopfdaten, ab Seite 2 die Baumtabelle (20 Bäume je Seite).
import { h, fill, openPage, toast, confirmDialog } from './ui.js';
import { store, uid } from './store.js';
import { Pdf, herunterladen, breite } from './pdf.js';

const VITALITAET = ['0 – vital', '1 – leicht geschwächt', '2 – geschwächt', '3 – stark geschwächt', '4 – absterbend/abgestorben'];
const DRINGLICHKEIT = ['sofort', 'kurzfristig (bis 4 Wochen)', 'mittelfristig (bis 6 Monate)', 'bis zur nächsten Kontrolle', 'beobachten', 'keine Maßnahme'];
const BEMERKUNG_VORSCHLAG = ['Fällung', 'Kronenpflege', 'Totholz entfernen', 'Kronensicherung', 'Rückschnitt Lichtraumprofil', 'Stammfuß untersuchen', 'Pilzbefall', 'Riss/Höhlung', 'Schrägstand', 'Wurzelschaden'];
const BAUMARTEN = ['Fichte', 'Kiefer', 'Lärche', 'Douglasie', 'Tanne', 'Buche', 'Eiche', 'Ahorn', 'Esche', 'Birke', 'Erle', 'Pappel', 'Aspe', 'Linde', 'Hainbuche', 'Kirsche', 'Weide', 'Robinie', 'Eberesche'];

const heute = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const jetzt = () => { const d = new Date(); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const datumDe = (iso) => (iso ? iso.split('-').reverse().join('.') : '');
const messung = () => store.get().measures;

/** Schlüssel des Kontrolltermins (wie measures.js: winter-2026/27 bzw. sommer-2027) */
function terminKey(iso, witterung) {
  const d = iso ? new Date(iso) : new Date(); const y = d.getFullYear(), mo = d.getMonth() + 1;
  if (witterung === 'belaubt') return `sommer-${y}`;
  return mo >= 7 ? `winter-${y}/${String(y + 1).slice(2)}` : `winter-${y - 1}/${String(y).slice(2)}`;
}

async function vorschlag(m) {
  const s = store.get();
  const { source } = await import('./data/source.js');
  const p = m.parcelId ? await source.parcelById(m.parcelId).catch(() => null) : null;
  let waldbesitzer = s.profile?.name || '';
  try {
    const { eigentuemerVon, istProfi } = await import('./profi.js');
    const e = istProfi() && p ? eigentuemerVon(p) : null;
    const n = e ? (e.waldbesitzer || [e.vorname, e.nachname].filter(Boolean).join(' ')) : '';
    if (n) waldbesitzer = n;
  } catch { /* ohne Profimodus */ }
  const mo = new Date().getMonth() + 1;
  const letzte = (m.baumschau || []).at(-1);
  return {
    id: uid(), datum: heute(), uhrzeit: jetzt(), waldbesitzer,
    gemarkung: p?.gemarkung || '', flur: p?.flur != null ? String(p.flur) : '', flurstueck: p?.nr != null ? String(p.nr) : '',
    abschnitt: letzte?.abschnitt || '', witterung: mo >= 5 && mo <= 10 ? 'belaubt' : 'unbelaubt', kontrolle: 'regel', grund: '',
    bemerkungen: '', protokollant: letzte?.protokollant || s.profile?.name || '', unterschrift: null,
    // Bäume der letzten Kontrolle als Ausgangspunkt (Nr., Art, Maße), Zustand neu ansprechen
    baeume: (letzte?.baeume || []).map((b) => ({ baumart: b.baumart, h: b.h, d: b.d, alter: b.alter, vitalitaet: '', bemerkung: '', dringlichkeit: '' })),
  };
}

/** Liste der Protokolle einer Verkehrssicherungs-Maßnahme */
export function openBaumschauListe(mid) {
  const body = h('div', { class: 'form bs-liste' });
  const seite = openPage('Protokoll Baumschau', body);
  const render = () => {
    const m = messung().find((x) => x.id === mid);
    if (!m) { seite.close(); return; }
    const liste = [...(m.baumschau || [])].reverse();
    fill(body,
      h('p', { class: 'muted' }, 'Bei jeder Kontrolle ein Protokoll ausfüllen: Kopfdaten, auffällige Bäume mit Maßnahme und Dringlichkeit, Unterschrift. Das PDF entspricht der Vorlage der FBG Dürrbachgrund.'),
      h('button', { class: 'btn btn-primary btn-block', onclick: async () => openBaumschau(mid, await vorschlag(m), render) }, '+ Neues Protokoll'),
      liste.length ? h('ul', { class: 'bs-protokolle' }, liste.map((p) => h('li', {},
        h('div', {}, h('strong', {}, `${datumDe(p.datum)} · ${p.kontrolle === 'zusatz' ? 'Zusatzkontrolle' : 'Regelkontrolle'} (${p.witterung})`),
          h('small', { class: 'muted' }, `${p.baeume.length} ${p.baeume.length === 1 ? 'Baum' : 'Bäume'}${p.baeume.filter((b) => b.dringlichkeit === 'sofort').length ? ` · ${p.baeume.filter((b) => b.dringlichkeit === 'sofort').length} sofort` : ''}${p.abschnitt ? ` · ${p.abschnitt}` : ''}`)),
        h('div', { class: 'bs-knoepfe' },
          h('button', { class: 'btn btn-small', onclick: () => openBaumschau(mid, structuredClone(p), render) }, 'Bearbeiten'),
          h('button', { class: 'btn btn-small btn-primary', onclick: () => baumschauPdf(p) }, 'PDF'))))) : h('p', { class: 'muted' }, 'Noch kein Protokoll.'));
  };
  render();
}

/** Formular */
export function openBaumschau(mid, p, nachher) {
  const body = h('div', { class: 'form aa-form bs-form' });
  let gespeichert = false;
  const seite = openPage('Protokoll Baumschau', body, { onClose: () => { if (!gespeichert) nachher?.(); } });
  const feld = (k, label, { typ = 'text', lang = false, ph = '' } = {}) => h('label', {}, label,
    lang ? h('textarea', { rows: 4, placeholder: ph, oninput: (e) => { p[k] = e.target.value; } }, p[k] || '')
      : h('input', { type: typ, value: p[k] || '', placeholder: ph, oninput: (e) => { p[k] = e.target.value; } }));
  const wahl = (k, paare, nachWahl) => h('div', { class: 'bs-wahl', role: 'radiogroup' }, paare.map(([v, l]) =>
    h('button', { type: 'button', role: 'radio', 'aria-checked': String(p[k] === v), class: `bs-radio ${p[k] === v ? 'an' : ''}`, onclick: () => { p[k] = v; nachWahl?.(); render(); } }, h('span', { class: 'bs-punkt' }), l)));
  const kopf = (t) => h('h3', { class: 'aa-kopf' }, t);
  const liste = (id, werte) => h('datalist', { id }, werte.map((w) => h('option', { value: w })));
  const baumKarte = (b, i) => h('div', { class: 'bs-baum' },
    h('div', { class: 'bs-baum-kopf' }, h('strong', {}, `Baum ${i + 1}`),
      h('button', { type: 'button', class: 'link-btn', onclick: () => { p.baeume.splice(i, 1); render(); } }, 'Entfernen')),
    h('div', { class: 'bs-zeile' },
      h('label', { class: 'bs-breit' }, 'Baumart', h('input', { list: 'bs-arten', value: b.baumart || '', oninput: (e) => { b.baumart = e.target.value; } })),
      h('label', {}, 'h (m)', h('input', { type: 'number', inputmode: 'decimal', step: 0.5, value: b.h ?? '', oninput: (e) => { b.h = e.target.value; } })),
      h('label', {}, 'd (cm)', h('input', { type: 'number', inputmode: 'decimal', step: 1, value: b.d ?? '', oninput: (e) => { b.d = e.target.value; } })),
      h('label', {}, 'Alter', h('input', { type: 'number', inputmode: 'numeric', step: 1, value: b.alter ?? '', oninput: (e) => { b.alter = e.target.value; } }))),
    h('label', {}, 'Vitalität', h('select', { onchange: (e) => { b.vitalitaet = e.target.value; } }, h('option', { value: '' }, '–'), VITALITAET.map((v) => h('option', { value: v, selected: b.vitalitaet === v }, v)))),
    h('label', {}, 'Bemerkungen / Maßnahme', h('input', { list: 'bs-bem', value: b.bemerkung || '', placeholder: 'z. B. Totholz entfernen', oninput: (e) => { b.bemerkung = e.target.value; } })),
    h('div', { class: 'bs-label' }, 'Dringlichkeit'),
    h('div', { class: 'bs-wahl bs-wahl-klein' }, DRINGLICHKEIT.map((v) => h('button', { type: 'button', class: `bs-radio ${b.dringlichkeit === v ? 'an' : ''} ${v === 'sofort' ? 'bs-rot' : ''}`, onclick: () => { b.dringlichkeit = b.dringlichkeit === v ? '' : v; render(); } }, h('span', { class: 'bs-punkt' }), v))));

  // Unterschrift
  const canvas = h('canvas', { class: 'bs-unterschrift', width: 600, height: 200 });
  const ctx = canvas.getContext('2d');
  const leeren = () => { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height); };
  leeren();
  let zeichnet = false, gezeichnet = false;
  if (p.unterschrift) { const im = new Image(); im.onload = () => ctx.drawImage(im, 0, 0, canvas.width, canvas.height); im.src = p.unterschrift; gezeichnet = true; }
  const pos = (e) => { const r = canvas.getBoundingClientRect(); return [(e.clientX - r.left) * canvas.width / r.width, (e.clientY - r.top) * canvas.height / r.height]; };
  canvas.addEventListener('pointerdown', (e) => { zeichnet = true; canvas.setPointerCapture(e.pointerId); const [x, y] = pos(e); ctx.beginPath(); ctx.moveTo(x, y); e.preventDefault(); });
  canvas.addEventListener('pointermove', (e) => { if (!zeichnet) return; const [x, y] = pos(e); ctx.lineTo(x, y); ctx.strokeStyle = '#123'; ctx.lineWidth = 3.5; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.stroke(); gezeichnet = true; e.preventDefault(); });
  const ende = () => { if (zeichnet) { zeichnet = false; p.unterschrift = gezeichnet ? canvas.toDataURL('image/jpeg', 0.8) : null; } };
  canvas.addEventListener('pointerup', ende); canvas.addEventListener('pointercancel', ende);
  canvas.style.touchAction = 'none';

  async function speichern({ pdf = false } = {}) {
    p.baeume = p.baeume.filter((b) => b.baumart || b.h || b.d || b.bemerkung || b.vitalitaet || b.dringlichkeit);
    let neu = false;
    store.update((s) => {
      const m = s.measures.find((x) => x.id === mid); if (!m) return;
      m.baumschau ||= [];
      const i = m.baumschau.findIndex((x) => x.id === p.id);
      if (i >= 0) m.baumschau[i] = structuredClone(p); else { m.baumschau.push(structuredClone(p)); neu = true; }
    });
    gespeichert = true;
    const m = messung().find((x) => x.id === mid);
    const key = terminKey(p.datum, p.witterung);
    if (neu && p.kontrolle === 'regel' && m?.serie && !m.erledigt?.[key]
      && await confirmDialog('Kontrolle als erledigt eintragen?', { ok: 'Ja, erledigt', cancel: 'Nein', body: `Die Kontrolle ${p.witterung === 'belaubt' ? 'in der Vegetationsperiode' : 'im unbelaubten Zustand'} wird im Kalender abgehakt.` })) {
      store.update((s) => { const x = s.measures.find((y) => y.id === mid); x.erledigt = { ...(x.erledigt || {}), [key]: Date.now() }; });
    }
    toast('Protokoll gespeichert.');
    if (pdf) await baumschauPdf(p);
    seite.close(); nachher?.();
  }

  function render() {
    fill(body,
      liste('bs-arten', BAUMARTEN), liste('bs-bem', BEMERKUNG_VORSCHLAG),
      kopf('Kontrolle'),
      h('div', { class: 'bs-zeile' }, feld('datum', 'Datum', { typ: 'date' }), feld('uhrzeit', 'Uhrzeit', { typ: 'time' })),
      kopf('Ort'),
      feld('waldbesitzer', 'Waldbesitzer'),
      h('div', { class: 'bs-zeile' }, h('div', { class: 'bs-breit' }, feld('gemarkung', 'Gemarkung')), feld('flur', 'Flur'), feld('flurstueck', 'Flurstück')),
      feld('abschnitt', 'Straßenabschnitt', { ph: 'z. B. K 512 zwischen … und …, km 1,2–1,6' }),
      h('div', { class: 'bs-label' }, 'Witterung'),
      wahl('witterung', [['belaubt', 'Belaubt'], ['unbelaubt', 'Unbelaubt']]),
      h('div', { class: 'bs-label' }, 'Art der Kontrolle'),
      wahl('kontrolle', [['regel', 'Regelkontrolle'], ['zusatz', 'Zusatzkontrolle']]),
      p.kontrolle === 'zusatz' ? feld('grund', 'Grund der Zusatzkontrolle', { ph: 'z. B. nach Sturm am …' }) : null,
      kopf(`Bäume (${p.baeume.length})`),
      h('p', { class: 'muted' }, 'Nur auffällige Bäume aufnehmen, mit Maßnahme und Dringlichkeit. h = Höhe, d = Durchmesser in Brusthöhe.'),
      p.baeume.map(baumKarte),
      h('button', { type: 'button', class: 'btn btn-block', onclick: () => { p.baeume.push({ baumart: p.baeume.at(-1)?.baumart || '', h: '', d: '', alter: '', vitalitaet: '', bemerkung: '', dringlichkeit: '' }); render(); [...body.querySelectorAll('.bs-baum')].at(-1)?.scrollIntoView({ behavior: 'smooth' }); } }, '+ Baum hinzufügen'),
      kopf('Bemerkungen'),
      feld('bemerkungen', 'Bemerkungen', { lang: true }),
      kopf('Unterschrift'),
      feld('protokollant', 'Protokollant (Name)'),
      canvas,
      h('button', { type: 'button', class: 'link-btn', onclick: () => { leeren(); gezeichnet = false; p.unterschrift = null; } }, 'Unterschrift löschen'),
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn', onclick: () => speichern() }, 'Speichern'),
        h('button', { class: 'btn btn-primary', onclick: () => speichern({ pdf: true }) }, 'Speichern und PDF')));
  }
  render();
}

// ----------------------------------------------------------------------------- PDF
async function jpegLaden(url) {
  const r = await fetch(url); if (!r.ok) throw new Error('Vorlage fehlt');
  return { jpeg: new Uint8Array(await r.arrayBuffer()), w: 1241, h: 1755 };
}
async function dataUrlJpeg(url) {
  const im = new Image(); im.src = url; await im.decode();
  const c = document.createElement('canvas'); c.width = im.naturalWidth; c.height = im.naturalHeight;
  const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(im, 0, 0);
  const blob = await new Promise((res) => c.toBlob(res, 'image/jpeg', 0.85));
  return { jpeg: new Uint8Array(await blob.arrayBuffer()), w: c.width, h: c.height };
}
const kuerzen = (s, maxB, size, bold = false) => { s = String(s ?? ''); if (breite(s, bold, size) <= maxB) return s; while (s && breite(s + '…', bold, size) > maxB) s = s.slice(0, -1); return s + '…'; };

/** Koordinaten aus der Vorlage (pt, y von oben) */
const TAB_X = [59.0, 90.8, 170.5, 194.7, 219.7, 258.8, 338.4, 433.7, 536.3];
const TAB_Y = [229.0, 255.0, 281.2, 307.5, 333.7, 360.4, 386.7, 413.7, 440.0, 466.2, 492.5, 518.7, 545.0, 571.3, 597.5, 621.9, 648.2, 674.4, 700.7, 726.9, 753.2];
const DUNKEL = [17, 58, 34];
const V = 7.8; // die Vorlage hat eine um 7,83 pt verschobene Seitenbox – alle y-Werte der Vorlage + V
const VIT_KURZ = { '0 – vital': '0 vital', '1 – leicht geschwächt': '1 leicht geschwächt', '2 – geschwächt': '2 geschwächt', '3 – stark geschwächt': '3 stark geschwächt', '4 – absterbend/abgestorben': '4 absterbend' };

export async function baumschauPdf(p) {
  const [s1, st] = await Promise.all([jpegLaden('./data/vorlagen/baumschau_seite1.jpg'), jpegLaden('./data/vorlagen/baumschau_tabelle.jpg')]);
  const doc = new Pdf();
  const t = (x, y, s, o = {}) => doc.text(x, y + V, s, { size: 10, farbe: DUNKEL, ...o });
  const haken = (x, y) => { y += V; doc.linie(x + 3, y + 6.5, x + 5.5, y + 9.5, { w: 1.8, farbe: DUNKEL }); doc.linie(x + 5.5, y + 9.5, x + 10, y + 2.5, { w: 1.8, farbe: DUNKEL }); };
  // Seite 1
  doc.bild(0, 0, doc.B, doc.H, s1);
  t(310, 163, datumDe(p.datum), { bold: true }); t(310, 187, p.uhrzeit ? `${p.uhrzeit} Uhr` : '', { bold: true });
  const zeilen = [[p.waldbesitzer, 228], [p.gemarkung, 252], [p.flur, 276], [p.flurstueck, 300], [p.abschnitt, 324]];
  zeilen.forEach(([w, y]) => t(185, y, kuerzen(w, 345, 10, true), { bold: true }));
  if (p.witterung === 'belaubt') haken(87.4, 372.2); else if (p.witterung === 'unbelaubt') haken(221.6, 372.2);
  if (p.kontrolle === 'regel') haken(87.4, 417.9); else if (p.kontrolle === 'zusatz') haken(87.4, 441.7);
  if (p.kontrolle === 'zusatz' && p.grund) doc.umbrechen(p.grund, 258, { size: 9 }).slice(0, 3).forEach((z, i) => t(266, 433 + i * 11, z, { size: 9 }));
  const bem = doc.umbrechen(p.bemerkungen || '', 472, { size: 10 });
  const sofort = p.baeume.filter((b) => b.dringlichkeit === 'sofort').length;
  const zusatz = [`${p.baeume.length} ${p.baeume.length === 1 ? 'Baum' : 'Bäume'} aufgenommen${sofort ? `, davon ${sofort} mit sofortigem Handlungsbedarf` : ''}${p.baeume.length ? ' (Seite 2 ff.)' : ''}.`];
  [...bem, ...(bem.join('').trim() ? [''] : []), ...zusatz].slice(0, 13).forEach((z, i) => t(62, 545 + i * 14, z));
  if (p.protokollant) t(232, 757, p.protokollant, { size: 9 });
  if (p.unterschrift) { try { doc.bild(380, 720 + V - 8, 150, 50, await dataUrlJpeg(p.unterschrift)); } catch { /* ohne Bild */ } }
  // Tabellenseiten (20 Bäume je Seite, mindestens eine Seite)
  const seiten = Math.max(1, Math.ceil(p.baeume.length / 20));
  for (let sNr = 0; sNr < seiten; sNr++) {
    doc.neueSeite();
    doc.bild(0, 0, doc.B, doc.H, st);
    doc.text(549, 815 + V, String(sNr + 2), { bold: true, size: 11, farbe: [255, 255, 255] });
    p.baeume.slice(sNr * 20, sNr * 20 + 20).forEach((b, i) => {
      const y0 = TAB_Y[i] + V, y1 = TAB_Y[i + 1] + V, mitte = (y0 + y1) / 2 - V; // t() addiert V wieder
      const zelle = (k, wert, { size = 8, zentriert = false } = {}) => {
        const x0 = TAB_X[k] + 3, w = TAB_X[k + 1] - TAB_X[k] - 6;
        const alle = doc.umbrechen(String(wert ?? ''), w, { size });
        const z = alle.slice(0, 2);
        if (alle.length > 2) z[1] = kuerzen(`${z[1]} ${alle.slice(2).join(' ')}`, w, size);
        z.forEach((s, j) => {
          const yy = z.length === 1 ? mitte + size * 0.35 : mitte - 1.5 + j * (size + 1);
          const xx = zentriert ? TAB_X[k] + (TAB_X[k + 1] - TAB_X[k] - breite(s, false, size)) / 2 : x0;
          t(xx, yy, kuerzen(s, w, size), { size });
        });
      };
      const zahl = (v) => (v === '' || v == null ? '' : String(v).replace('.', ','));
      zelle(0, sNr * 20 + i + 1, { zentriert: true }); zelle(1, b.baumart); zelle(2, zahl(b.h), { zentriert: true }); zelle(3, zahl(b.d), { zentriert: true });
      zelle(4, zahl(b.alter), { zentriert: true }); zelle(5, VIT_KURZ[b.vitalitaet] || b.vitalitaet, { size: 7 }); zelle(6, b.bemerkung, { size: 7 });
      zelle(7, b.dringlichkeit, { size: 7 });
      if (b.dringlichkeit === 'sofort') doc.rechteck(TAB_X[7] + 1, y0 + 1, TAB_X[8] - TAB_X[7] - 2, y1 - y0 - 2, { stroke: [190, 40, 40], w: 1.2 });
    });
  }
  const name = `Protokoll_Baumschau_${(p.gemarkung || 'Flurstueck').replace(/\s+/g, '_')}_${datumDe(p.datum).replace(/\./g, '-')}.pdf`;
  herunterladen(doc.blob(), name, { titel: 'Protokoll Baumschau ist fertig' });
}
