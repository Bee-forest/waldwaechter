// Holzmengen aus anderen Maßnahmen in eine Holzernte buchen:
// – Rückegassen anlegen (Gassenaufhieb): Länge der verknüpften Gassen × Breite × Vorrat je ha
// – Verkehrssicherung: Bäume mit Maßnahme „Fällung“ aus den Baumschau-Protokollen, Volumen aus BHD und Höhe
// Die Quelle bleibt eine eigene Maßnahme und wird live verknüpft: ändern sich Gassen oder Protokolle,
// ändert sich auch die gebuchte Menge in der Holzernte.
import { h, fill, openPage, toast, dialog } from './ui.js';
import { store, uid } from './store.js';
import { distance, inPolys, polysOf, formatHa, formatDist, centroid } from './geo.js';

export const HOLZERNTE = ['holzernte_df', 'holzernte_bs'];
export const EFM = 0.8; // Vfm m.R. → Efm o.R. (Rinde und Ernteverlust, wie beim Auszeichnen)
export const GASSE_BREITE = 4;
const fm = (v, d = 1) => Number(v || 0).toLocaleString('de-DE', { maximumFractionDigits: d });
const num = (v) => { const t = String(v ?? '').trim(); const n = Number(/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(t) ? t.replace(/\./g, '').replace(',', '.') : t.replace(',', '.')); return Number.isFinite(n) && String(v ?? '').trim() !== '' ? n : null; };
const messung = () => store.get().measures || [];
const byIdM = (id) => messung().find((x) => x.id === id) || null;

/** Holzernte mit Auszeichnen (sonst: nur Fläche und Menge) */
export const zeichnetAus = (m) => HOLZERNTE.includes(m?.type) && !m.ohneAuszeichnen;

// ----------------------------------------------------------------------------- Einzelbaum (Baumschau)
// Derbholzformzahlen (mit Rinde), grobe Mittelwerte je Baumart
const FORMZAHL = { Fichte: 0.48, Kiefer: 0.46, Lärche: 0.45, Douglasie: 0.47, Tanne: 0.5, Buche: 0.52, Eiche: 0.5, Roteiche: 0.5, Ahorn: 0.5, Esche: 0.5, Birke: 0.45, Erle: 0.47, Linde: 0.5, Hainbuche: 0.52, Pappel: 0.45, Robinie: 0.45, Kirsche: 0.48 };
const formzahl = (art) => { const k = Object.keys(FORMZAHL).find((x) => String(art || '').toLowerCase().includes(x.toLowerCase())); return k ? FORMZAHL[k] : 0.5; };
/** Volumen eines Baums in Vfm m.R. aus BHD (cm) und Höhe (m): V = π/4 · d² · h · f */
export function baumVfm(art, dCm, hM) {
  const d = num(dCm), hh = num(hM);
  if (!d || !hh || d < 7) return null;
  return (Math.PI / 4) * (d / 100) ** 2 * hh * formzahl(art);
}
const istFaellung = (b) => (b.massnahmen || []).some((x) => /fällung/i.test(x));

/** Entnahme aus den Baumschau-Protokollen einer Verkehrssicherung (alle oder ausgewählte Protokolle) */
export function baumschauEntnahme(m, protokolle = null) {
  const pr = (m?.baumschau || []).filter((p) => !p.dateien && (!protokolle || protokolle.includes(p.id)));
  let baeume = 0, vfm = 0, ohne = 0; const arten = {};
  for (const p of pr) for (const b of p.baeume || []) {
    if (!istFaellung(b)) continue;
    baeume++;
    const v = baumVfm(b.baumart, b.d, b.h);
    if (v == null) { ohne++; continue; }
    vfm += v; arten[b.baumart || 'unbekannt'] = (arten[b.baumart || 'unbekannt'] || 0) + v;
  }
  return { baeume, vfm, efm: vfm * EFM, ohneMasse: ohne, protokolle: pr.length, arten };
}

// ----------------------------------------------------------------------------- Rückegassen
const linieLaenge = (line) => line.slice(1).reduce((s, p, i) => s + distance(line[i], p), 0);
/** Länge einer Linie innerhalb der Fläche (abgetastet alle ~2 m) */
export function laengeIn(line, polys) {
  if (!polys?.length) return linieLaenge(line);
  let L = 0;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1], b = line[i]; const d = distance(a, b); const n = Math.max(1, Math.ceil(d / 2));
    for (let k = 0; k < n; k++) { const t = (k + 0.5) / n; if (inPolys([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], polys)) L += d / n; }
  }
  return L;
}
export const gassenInFlaeche = (polys) => (store.get().erschliessung?.gassen || []).map((g) => ({ g, m: laengeIn(g.line, polys) })).filter((x) => x.m >= 5);

/** Gassenaufhieb: Länge, Fläche und Menge der verknüpften Gassen */
export function gassenEntnahme(m, parcel = null) {
  const polys = m.flaeche?.ringe ? m.flaeche.ringe.map((r) => [r]) : parcel ? polysOf(parcel) : null;
  const alle = store.get().erschliessung?.gassen || [];
  const gassen = (m.gassen || []).map((id) => alle.find((g) => g.id === id)).filter(Boolean);
  let laenge = 0, ha = 0;
  for (const g of gassen) { const l = polys ? laengeIn(g.line, polys) : linieLaenge(g.line); laenge += l; ha += (l * (Number(g.breite) || num(m.details?.breite) || GASSE_BREITE)) / 10000; }
  const vorrat = num(m.details?.vorrat); // Vfm/ha
  const vfm = vorrat ? ha * vorrat : null;
  return { gassen: gassen.length, fehlen: (m.gassen || []).length - gassen.length, laenge, ha, vorrat, vfm, efm: vfm != null ? vfm * EFM : null };
}

// ----------------------------------------------------------------------------- Mengen der Holzernte
/** Was aus einer Quell-Maßnahme gebucht wird (live berechnet) */
export function zubuchungWert(z, parcels = store.get().parcels) {
  const q = byIdM(z.measureId);
  if (!q) return { label: 'Maßnahme gelöscht', efm: 0, baeume: 0, fehlt: true };
  if (q.type === 'gassenaufhieb') {
    const e = gassenEntnahme(q, parcels.find((p) => p.id === q.parcelId));
    return { label: `Rückegassen anlegen (${e.gassen} Gasse${e.gassen === 1 ? '' : 'n'}, ${formatDist(Math.round(e.laenge))}, ${formatHa(e.ha)})`, efm: e.efm || 0, baeume: num(q.details?.baeume) || 0, quelle: q, unvollstaendig: e.efm == null };
  }
  if (q.type === 'verkehrssicherung') {
    const zus = num(z.zusatz) || 0, zusB = num(z.zusatzBaeume) || 0;
    if (z.modus === 'eigen') {
      const b = num(z.baeume) || 0;
      return { label: `Verkehrssicherung (Menge eingegeben${b ? `, ${b} Bäume` : ''}${z.text ? `: ${z.text}` : ''})`, efm: num(z.menge) || 0, baeume: b, quelle: q };
    }
    const e = z.protokolle?.length === 0 ? { baeume: 0, efm: 0, ohneMasse: 0 } : baumschauEntnahme(q, z.protokolle || null);
    return { label: `Verkehrssicherung (${e.baeume} Fällung${e.baeume === 1 ? '' : 'en'}${e.ohneMasse ? `, ${e.ohneMasse} ohne BHD/Höhe` : ''}${zus ? ` + ${fm(zus)} Fm ${z.text || 'zusätzlich'}` : ''})`, efm: e.efm + zus, baeume: e.baeume + zusB, quelle: q, unvollstaendig: !!e.ohneMasse };
  }
  return { label: q.type, efm: num(q.details?.menge) || 0, baeume: num(q.details?.baeume) || 0, quelle: q };
}
/** Eigene Menge (ausgezeichnet bzw. eingetragen) und zugebuchte Mengen einer Holzernte */
export function holzMengen(m) {
  const eigen = num(m.details?.menge) || 0, eigenB = num(m.details?.baeume) || 0;
  const zu = (m.zubuchungen || []).map((z) => ({ z, ...zubuchungWert(z) }));
  return { eigen, eigenB, zu, gesamt: eigen + zu.reduce((s, x) => s + x.efm, 0), baeume: eigenB + zu.reduce((s, x) => s + x.baeume, 0) };
}
/** Zeile für die Maßnahmenkarte der Holzernte */
export function holzMengenZeile(m, { oeffneQuelle } = {}) {
  const r = holzMengen(m);
  if (!r.zu.length) return null;
  return h('div', { class: 'measure-details hb-zubuchung' },
    h('strong', {}, `Entnahme gesamt ca. ${fm(r.gesamt)} Fm${r.baeume ? ` (${r.baeume} Bäume)` : ''}`),
    h('ul', {},
      h('li', {}, `${m.ohneAuszeichnen ? 'Eingetragen' : 'Ausgezeichnet'}: ${fm(r.eigen)} Fm`),
      r.zu.map((x) => h('li', {}, `+ ${x.label}: ${fm(x.efm)} Fm${x.unvollstaendig ? ' (unvollständig)' : ''} `,
        x.quelle ? h('button', { type: 'button', class: 'link-btn', onclick: () => oeffneQuelle?.(x.quelle) }, 'öffnen') : null, ' ',
        h('button', { type: 'button', class: 'link-btn', onclick: () => zubuchungLoesen(m.id, x.z.measureId) }, 'lösen')))));
}
export function zubuchungLoesen(zielId, quellId) {
  store.update((s) => {
    const z = s.measures.find((x) => x.id === zielId); if (z) z.zubuchungen = (z.zubuchungen || []).filter((y) => y.measureId !== quellId);
    const q = s.measures.find((x) => x.id === quellId); if (q?.gebuchtAuf === zielId) delete q.gebuchtAuf;
  });
  toast('Verknüpfung gelöst');
}
/** Für die Quell-Maßnahme: Hinweis „gebucht auf …“ */
export function gebuchtAufText(q) {
  const z = q.gebuchtAuf && byIdM(q.gebuchtAuf);
  if (!z) return null;
  const p = store.get().parcels.find((x) => x.id === z.parcelId);
  return `Menge gebucht auf: Holzernte${p ? ` Flst. ${p.nr} (${p.gemarkung})` : ''}${z.status === 'fertig' ? ', abgeschlossen' : ''}`;
}

// ----------------------------------------------------------------------------- Buchen
/** Menge einer Gassen- oder Verkehrssicherungs-Maßnahme in eine Holzernte buchen (bestehende oder neue) */
export async function aufHolzernteBuchen(quellId) {
  const q = byIdM(quellId); if (!q) return;
  let protokolle = null, eingabe = null;
  if (q.type === 'verkehrssicherung') {
    const r = await vspMengeDialog(q);
    if (!r) return;
    ({ protokolle, eingabe } = r);
  }
  const ziele = messung().filter((m) => HOLZERNTE.includes(m.type) && m.id !== q.id)
    .sort((a, b) => (a.status === 'fertig') - (b.status === 'fertig') || (b.parcelId === q.parcelId) - (a.parcelId === q.parcelId) || (b.createdAt || 0) - (a.createdAt || 0));
  const parcels = store.get().parcels;
  const pText = (m) => { const p = parcels.find((x) => x.id === m.parcelId); return p ? `Flst. ${p.nr}, ${p.gemarkung}` : (m.ort || 'Fläche'); };
  const wahl = await dialog({ title: 'Auf welche Holzernte buchen?', body: h('div', { class: 'form' },
    h('p', { class: 'muted' }, 'Die Menge zählt dann in diese Holzernte (Fläche, Arbeitsauftrag, Abrechnung). Sie bleibt mit dieser Maßnahme verknüpft und rechnet sich bei Änderungen neu.')),
    actions: [
      ...ziele.slice(0, 6).map((m) => ({ label: `${m.status === 'fertig' ? 'Vollzug: ' : ''}Holzernte ${pText(m)}${m.date ? ` (${new Date(m.date).toLocaleDateString('de-DE')})` : ''}`, value: m.id })),
      { label: 'Neue Holzernte anlegen (nur Fläche und Menge)', value: '__neu', primary: !ziele.length },
      { label: 'Abbrechen', value: null }] });
  if (!wahl) return;
  let zielId = wahl;
  store.update((s) => {
    if (wahl === '__neu') {
      zielId = uid();
      s.measures.push({ id: zielId, type: 'holzernte_df', ohneAuszeichnen: true, parcelId: q.parcelId || null, ...(q.flurstueck ? { flurstueck: q.flurstueck } : {}), ...(q.ort && !q.parcelId ? { ort: q.ort } : {}),
        date: null, status: 'geplant', createdAt: Date.now(), note: '', details: { verfahren: q.details?.verfahren || 'motormanuell', species: q.details?.species || '', baeume: '', menge: '', area: '' }, zubuchungen: [] });
    }
    const z = s.measures.find((x) => x.id === zielId); if (!z) return;
    // alte Buchung derselben Quelle lösen
    for (const x of s.measures) if (x.zubuchungen) x.zubuchungen = x.zubuchungen.filter((y) => y.measureId !== q.id);
    (z.zubuchungen ||= []).push({ id: uid(), measureId: q.id, ...(protokolle ? { protokolle } : {}), ...(eingabe || {}), at: Date.now() });
    const qq = s.measures.find((x) => x.id === q.id); if (qq) qq.gebuchtAuf = zielId;
  });
  const z = byIdM(zielId);
  toast(`Auf Holzernte gebucht – zusammen ca. ${fm(holzMengen(z).gesamt)} Fm`);
}

/**
 * Menge einer Verkehrssicherung: berechnet aus den Fällungen der Baumschau-Protokolle (optional plus zusätzliche Menge,
 * z. B. Kronenrückschnitt oder Totholz) oder selbst eingegeben bzw. ausgewählt.
 */
async function vspMengeDialog(q) {
  const alt = messung().flatMap((m) => m.zubuchungen || []).find((z) => z.measureId === q.id) || {};
  const pr = (q.baumschau || []).filter((p) => !p.dateien && (p.baeume || []).some(istFaellung));
  const w = { modus: alt.modus || (pr.length ? 'berechnet' : 'eigen'), menge: alt.menge || '', baeume: alt.baeume || '', zusatz: alt.zusatz || '', zusatzBaeume: alt.zusatzBaeume || '', text: alt.text || '' };
  const gewaehlt = new Set(alt.protokolle || pr.map((p) => p.id));
  const body = h('div', { class: 'form hb-vsp' });
  const SCHNELL = [0.5, 1, 2, 3, 5, 10, 20];
  const ARTEN = ['Fällungen', 'Kronenrückschnitt', 'Totholz', 'Starkäste', 'Windwurf / Bruch', 'Lichtraumprofil'];
  const summe = () => {
    if (w.modus === 'eigen') return num(w.menge) || 0;
    return baumschauEntnahme(q, [...gewaehlt]).efm + (num(w.zusatz) || 0);
  };
  const render = () => {
    const e = baumschauEntnahme(q, [...gewaehlt]);
    const mengeFeld = (k, ph) => h('input', { inputmode: 'decimal', value: w[k], placeholder: ph, oninput: (ev) => { w[k] = ev.target.value; ges.textContent = `Gebucht werden ca. ${fm(summe())} Fm`; } });
    const schnell = (k) => h('div', { class: 'hb-schnell' }, SCHNELL.map((v) => h('button', { type: 'button', class: `chip ${num(w[k]) === v ? 'chip-an' : ''}`, onclick: () => { w[k] = String(v).replace('.', ','); render(); } }, `${String(v).replace('.', ',')} Fm`)));
    const ges = h('p', { class: 'hb-gesamt' }, `Gebucht werden ca. ${fm(summe())} Fm`);
    fill(body,
      h('div', { class: 'hb-erfassung', role: 'radiogroup' },
        [['berechnet', 'Aus dem Baumschau-Protokoll berechnen', pr.length ? 'Fällungen: Volumen je Baum aus BHD und Höhe – auf Wunsch plus weitere Menge' : 'noch keine Fällung mit BHD und Höhe im Protokoll'], ['eigen', 'Menge selbst eingeben', 'Fm eintippen oder auswählen, z. B. geschätzt vor Ort']].map(([k, l, sub]) =>
          h('label', { class: 'hb-wahl' }, h('input', { type: 'radio', name: 'hbvsp', checked: w.modus === k, disabled: k === 'berechnet' && !pr.length, onchange: () => { w.modus = k; render(); } }), h('span', {}, h('strong', {}, l), h('small', {}, sub))))),
      w.modus === 'berechnet' ? [
        h('div', { class: 'bs-label' }, 'Protokolle'),
        pr.map((p) => h('label', { class: 'bs-dd-zeile' }, h('input', { type: 'checkbox', checked: gewaehlt.has(p.id), onchange: (ev) => { if (ev.target.checked) gewaehlt.add(p.id); else gewaehlt.delete(p.id); render(); } }),
          `${new Date(p.datum).toLocaleDateString('de-DE')} – ${(p.baeume || []).filter(istFaellung).length} Fällung(en)${p.abschnitt ? `, ${p.abschnitt}` : ''}`)),
        h('p', {}, h('strong', {}, `${e.baeume} Fällungen ≈ ${fm(e.vfm)} Vfm m. R. = ${fm(e.efm)} Fm o. R.`)),
        e.ohneMasse ? h('p', { class: 'warn-line' }, `${e.ohneMasse} ${e.ohneMasse === 1 ? 'Baum' : 'Bäume'} ohne BHD oder Höhe – nicht mitgerechnet, ggf. unten als Menge ergänzen.`) : null,
        h('div', { class: 'bs-label' }, 'Weitere Menge (optional)'),
        h('label', {}, 'Wofür', h('select', { onchange: (ev) => { w.text = ev.target.value; } }, h('option', { value: '' }, '–'), ARTEN.slice(1).map((a) => h('option', { selected: a === w.text }, a)))),
        h('div', { class: 'bs-zeile' }, h('label', {}, 'Menge (Fm)', mengeFeld('zusatz', 'z. B. 1,5')), h('label', {}, 'Bäume (optional)', h('input', { inputmode: 'numeric', value: w.zusatzBaeume, oninput: (ev) => { w.zusatzBaeume = ev.target.value; } }))),
        schnell('zusatz'),
      ] : [
        h('div', { class: 'bs-zeile' }, h('label', {}, 'Menge (Fm o. R.)', mengeFeld('menge', 'z. B. 4')), h('label', {}, 'Anzahl Bäume (optional)', h('input', { inputmode: 'numeric', value: w.baeume, oninput: (ev) => { w.baeume = ev.target.value; } }))),
        schnell('menge'),
        h('label', {}, 'Was fällt an?', h('select', { onchange: (ev) => { w.text = ev.target.value; } }, h('option', { value: '' }, '–'), ARTEN.map((a) => h('option', { selected: a === w.text }, a)))),
      ],
      ges);
  };
  render();
  for (;;) {
    const ok = await dialog({ title: 'Menge der Verkehrssicherung buchen', body, actions: [{ label: 'Abbrechen', value: false }, { label: 'Weiter', value: true, primary: true }] });
    if (!ok) return null;
    if (summe() > 0) break;
    toast('Bitte eine Menge eingeben oder Fällungen mit BHD und Höhe im Protokoll erfassen.');
  }
  if (w.modus === 'eigen') return { protokolle: null, eingabe: { modus: 'eigen', menge: w.menge, baeume: w.baeume, text: w.text } };
  return { protokolle: [...gewaehlt], eingabe: { modus: 'berechnet', zusatz: w.zusatz, zusatzBaeume: w.zusatzBaeume, text: w.text } };
}

// ----------------------------------------------------------------------------- Rückegassen anlegen (Maßnahme)
/**
 * Maßnahme „Rückegassen anlegen“: Flurstück wählen, Gassen im Modul Rückegassen anlegen/zeichnen und
 * die Gassen auf dem Flurstück verknüpfen. Menge = Gassenfläche × Vorrat je ha.
 */
export async function openGassenaufhieb({ parcelId = null, measureId = null, onSaved = null } = {}) {
  const alt = measureId ? byIdM(measureId) : null;
  let p = store.get().parcels.find((x) => x.id === (alt?.parcelId || parcelId)) || null;
  if (!p) {
    const { flaecheAufKarte } = await import('./flaechekarte.js');
    const r = await flaecheAufKarte({ titel: 'Rückegassen anlegen', frage: 'Auf welchem Flurstück sollen Rückegassen angelegt werden?', nurFlurstueck: true, knopf: 'Weiter' });
    if (!r?.parcel) return;
    p = store.get().parcels.find((x) => x.id === r.parcel.id) || r.parcel;
  }
  const polys = polysOf(p);
  const w = alt ? structuredClone(alt) : { id: uid(), type: 'gassenaufhieb', parcelId: p.id, status: 'geplant', createdAt: Date.now(), date: null, note: '', gassen: null, details: { verfahren: 'Harvester', species: '', breite: String(GASSE_BREITE), vorrat: '', baeume: '' } };
  const body = h('div', { class: 'form hb-gassen' });
  let vorratQuelle = '';
  const seite = openPage('Rückegassen anlegen', body);
  // Vorrat je ha vorbelegen: aus der Bestandeseinrichtung, sonst aus Waldverzeichnis + LiDAR schätzen
  if (!w.details.vorrat) {
    const wpv = (p.wpv || []).slice(-1)[0];
    const ausWpv = wpv?.vorraete?.reduce((s, r) => s + (num(r.vha) || 0) * ((num(r.prozent) || 0) / 100), 0);
    if (ausWpv) { w.details.vorrat = String(Math.round(ausWpv)); vorratQuelle = 'aus der Bestandeseinrichtung'; }
    else import('./wpv.js').then((x) => x.vorratHaSchaetzen(polys)).then((v) => { if (v && !w.details.vorrat) { w.details.vorrat = String(Math.round(v)); vorratQuelle = 'geschätzt aus Waldverzeichnis, LiDAR-Oberhöhe und Ertragstafel'; render(); } }).catch(() => {});
  }
  const render = () => {
    const inFl = gassenInFlaeche(polys);
    if (w.gassen == null) w.gassen = inFl.map((x) => x.g.id); // neu: alle Gassen auf dem Flurstück
    const e = gassenEntnahme(w, p);
    const feld = (k, label, attrs = {}) => h('label', {}, label, h('input', { value: w.details[k] || '', inputmode: 'decimal', ...attrs, oninput: (ev) => { w.details[k] = ev.target.value; }, onchange: render }));
    fill(body,
      h('p', {}, `Flurstück ${p.nr}, ${p.gemarkung}, Flur ${p.flur}`),
      h('p', { class: 'muted' }, 'Die Gassen selbst legen Sie im Modul Rückegassen an (mit festem Abstand, einzeln zeichnen, per GPS ablaufen oder aus dem Luftbild). Hier werden sie mit der Maßnahme verknüpft – die Entnahme auf den Gassen zählt dann in die Holzernte.'),
      h('button', { class: 'btn btn-block btn-primary', onclick: async () => {
        const { openErschliessungEditor } = await import('./map/erschliessung.js');
        const vorher = new Set((store.get().erschliessung?.gassen || []).map((g) => g.id));
        openErschliessungEditor({ center: centroid(p.ring || polys[0][0]), zoom: 17, modus: 'raster', onClose: () => {
          // neu angelegte Gassen auf dem Flurstück automatisch verknüpfen
          for (const x of gassenInFlaeche(polys)) if (!vorher.has(x.g.id) && !w.gassen.includes(x.g.id)) w.gassen.push(x.g.id);
          render();
        } });
      } }, inFl.length ? 'Rückegassen bearbeiten / ergänzen' : 'Rückegassen anlegen (Karte)'),
      inFl.length ? h('div', {}, h('div', { class: 'bs-label' }, `Gassen auf dem Flurstück (${inFl.length}) – zur Maßnahme gehören:`),
        inFl.map(({ g, m }) => h('label', { class: 'bs-dd-zeile' }, h('input', { type: 'checkbox', checked: w.gassen.includes(g.id), onchange: (ev) => { w.gassen = ev.target.checked ? [...w.gassen, g.id] : w.gassen.filter((x) => x !== g.id); render(); } }),
          `${g.name || 'Rückegasse'} · ${formatDist(Math.round(m))} im Flurstück${g.breite ? ` · ${String(g.breite).replace('.', ',')} m breit` : ''}`)))
        : h('p', { class: 'hint' }, 'Auf diesem Flurstück sind noch keine Rückegassen eingezeichnet.'),
      h('div', { class: 'bs-zeile' }, feld('breite', 'Gassenbreite (m), wenn bei der Gasse nichts steht'), feld('vorrat', 'Vorrat (Vfm/ha)')),
      vorratQuelle ? h('small', { class: 'wpv-quelle' }, `Vorrat ${vorratQuelle} – bitte prüfen.`) : null,
      h('div', { class: 'bs-zeile' },
        h('label', {}, 'Hauptbaumart', h('input', { value: w.details.species || '', oninput: (ev) => { w.details.species = ev.target.value; } })),
        feld('baeume', 'Anzahl Bäume (optional)', { inputmode: 'numeric' })),
      h('label', {}, 'Verfahren', h('select', { onchange: (ev) => { w.details.verfahren = ev.target.value; } }, ['Harvester', 'motormanuell', 'Harvester und motormanuell'].map((o) => h('option', { selected: o === w.details.verfahren }, o)))),
      h('div', { class: 'lrt-hinweis ok' },
        h('strong', {}, e.gassen ? `${e.gassen} Gasse${e.gassen === 1 ? '' : 'n'} · ${formatDist(Math.round(e.laenge))} · Gassenfläche ${formatHa(e.ha)}` : 'Noch keine Gasse verknüpft'),
        h('p', {}, e.vfm != null ? `Entnahme ca. ${fm(e.vfm)} Vfm m. R. = ${fm(e.efm)} Fm o. R. (Gassenfläche × Vorrat)` : 'Für die Menge bitte den Vorrat je ha eintragen.')),
      h('label', {}, 'Geplanter Termin', h('input', { type: 'date', value: w.date ? new Date(w.date).toISOString().slice(0, 10) : '', onchange: (ev) => { w.date = ev.target.value ? new Date(ev.target.value).getTime() : null; } })),
      h('label', {}, 'Notiz', h('textarea', { rows: 2, oninput: (ev) => { w.note = ev.target.value; } }, w.note || '')),
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn', onclick: () => speichern(false) }, 'Speichern'),
        h('button', { class: 'btn btn-primary', onclick: () => speichern(true) }, alt?.gebuchtAuf ? 'Speichern' : 'Speichern und auf Holzernte buchen')));
  };
  const speichern = (buchen) => {
    if (!w.gassen?.length) { toast('Bitte mindestens eine Rückegasse anlegen bzw. auswählen.'); return; }
    const e = gassenEntnahme(w, p);
    w.details = { ...w.details, laenge: String(Math.round(e.laenge)), area: (Math.round(e.ha * 100) / 100).toLocaleString('de-DE'), menge: e.efm != null ? fm(e.efm) : '' };
    store.update((s) => { const i = s.measures.findIndex((x) => x.id === w.id); if (i >= 0) s.measures[i] = structuredClone(w); else s.measures.push(structuredClone(w)); });
    toast('Rückegassen-Maßnahme gespeichert');
    seite.close();
    onSaved?.(w.id);
    if (buchen && !alt?.gebuchtAuf) setTimeout(() => aufHolzernteBuchen(w.id), 250);
  };
  render();
}
