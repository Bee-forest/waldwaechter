// Bestandeseinrichtung „Informationen zu Ihrem Wald“ (Vorlage WPV der FBG Dürrbachgrund) – nur im Profimodus.
// Je Fläche (ganzes Flurstück, Bestand aus dem Waldverzeichnis oder eingezeichnete Teilfläche) ein Formular.
// Was sich aus Karten ableiten lässt, wird vorbelegt (live abgefragt, nicht gespeichert außer im Formular selbst):
// Wuchsgebiet/-bezirk und Klimabereich (Tabellenwerk BZT), Standort und Geländeform (Standortskarte ThüringenForst),
// Hangneigung und Exposition (Geländemodell), Waldfunktionen, Schutzgebiete, Biotope, Zuständigkeit (Geoportal),
// Baumarten und Alter (Waldverzeichnis), Oberhöhe (LiDAR) und daraus geschätzte Ertragsklasse, Hg, Dg, Vorrat und
// Zuwachs (Thüringer Ertragstafeln, wie in der Entscheidungshilfe). Alle Werte bleiben änderbar.
import { h, fill, openPage, toast, confirmDialog } from './ui.js';
import { store, uid } from './store.js';
import { Pdf, herunterladen, breite } from './pdf.js';
import { amtlicheFlaecheHa } from './map/thueringen.js';
import { polysOf, areaHa, areaM2Polys, formatHa, centroid, generateGrid } from './geo.js';

const GELAENDE = ['eben', 'flach geneigt', 'Hang', 'Oberhang', 'Mittelhang', 'Unterhang', 'Steilhang', 'Kuppe', 'Rücken', 'Plateau', 'Mulde', 'Talsohle', 'Senke'];
const EXPOSITION = ['eben (ohne)', 'Nord', 'Nordost', 'Ost', 'Südost', 'Süd', 'Südwest', 'West', 'Nordwest'];
const WALDFUNKTIONEN = ['Bodenschutzwald', 'Erholungswald', 'Erholungsfunktion', 'Klimaschutzwald', 'Immissionsschutzwald', 'Lärmschutzwald', 'Sichtschutzwald', 'Wasserschutz', 'Naturschutz/Biotopschutz', 'Landschaftsbild'];
const ERSCHLIESSUNG = ['gut erschlossen', 'ausreichend erschlossen', 'mangelhaft erschlossen', 'nicht erschlossen'];
const ENTSTEHUNG = ['Naturverjüngung', 'Pflanzung', 'Saat', 'Naturverjüngung und Pflanzung', 'Voranbau/Unterbau', 'Stockausschlag', 'Sukzession'];
const SCHAEDEN = ['keine', 'Borkenkäfer', 'Trockenheit', 'Sturm/Bruch', 'Schneebruch', 'Verbiss', 'Schäle', 'Pilze/Fäule', 'Rückeschäden', 'sonstige Insekten'];
const BAUMARTEN = ['Fichte', 'Kiefer', 'Lärche', 'Douglasie', 'Tanne', 'Buche', 'Eiche', 'Roteiche', 'Ahorn', 'Esche', 'Birke', 'Erle', 'Hainbuche', 'Linde', 'Kirsche', 'Pappel', 'Aspe', 'Robinie', 'sonstiges Laubholz', 'sonstiges Nadelholz'];
const PFLEGE = ['Jungwuchspflege', 'Läuterung', 'Durchforstung', 'Vorratspflege', 'Zielstärkennutzung', 'Endnutzung', 'Voranbau/Unterbau', 'Pflanzung', 'Kulturpflege', 'Wertästung', 'Schadholzaufarbeitung', 'Borkenkäferkontrolle', 'Verkehrssicherung', 'Wegepflege', 'Zaunbau/Einzelschutz', 'Bodenschutzkalkung'];
const ZEITRAUM = ['sofort', 'in 1–2 Jahren', 'in 3–5 Jahren', 'in 6–10 Jahren', 'laufend'];
const FARBEN = ['#E07A1F', '#2F7FC1', '#8E44AD', '#C0392B', '#16A085', '#D4AC0D', '#6D4C41', '#E84393'];
const KURZ = { Fichte: 'Fi', Kiefer: 'Ki', Lärche: 'Lä', Douglasie: 'Dgl', Tanne: 'Ta', Buche: 'Bu', Eiche: 'Ei', Roteiche: 'REi', Ahorn: 'Ah', Esche: 'Es', Birke: 'Bi', Erle: 'Er', Hainbuche: 'HBu', Linde: 'Li', Kirsche: 'Ki(K)', Pappel: 'Pa', Aspe: 'As', Robinie: 'Rob', 'sonstiges Laubholz': 'sLh', 'sonstiges Nadelholz': 'sNh' };
// Waldverzeichnis-/Kurzname → Baumart der Ertragstafeln (nur zum Schätzen)
const ET_ART = { Fichte: 'Fichte', Kiefer: 'Kiefer', Lärche: 'Europäische Lärche', Douglasie: 'Douglasie', Tanne: 'Weißtanne', Buche: 'Buche', Eiche: 'Traubeneiche', Roteiche: 'Roteiche', Ahorn: 'Bergahorn', Esche: 'Esche', Birke: 'Sandbirke', Erle: 'Roterle', Hainbuche: 'Hainbuche', Linde: 'Linde', Kirsche: 'Vogelkirsche' };

const zahl = (v, d = 1) => (v == null || v === '' || Number.isNaN(Number(v)) ? '' : Number(v).toLocaleString('de-DE', { maximumFractionDigits: d, minimumFractionDigits: 0 }));
const num = (v) => { const n = Number(String(v ?? '').replace(',', '.')); return Number.isFinite(n) && String(v ?? '').trim() !== '' ? n : null; };
const parcelVon = (id) => store.get().parcels.find((x) => x.id === id) || null;
const flstText = (p) => (p ? `${p.gemarkung || ''}, Flur ${p.flur ?? '–'}, Flst. ${p.nr ?? '–'}` : '');
const mitZeit = (pr, ms) => Promise.race([pr, new Promise((r) => setTimeout(() => r(null), ms))]);

// ----------------------------------------------------------------------------- Liste je Flurstück
export function openWpvListe(parcelId) {
  const body = h('div', { class: 'form bs-liste' });
  const seite = openPage('Bestandeseinrichtung', body);
  const render = () => {
    const p = parcelVon(parcelId);
    if (!p) { seite.close(); return; }
    const liste = [...(p.wpv || [])].reverse();
    fill(body,
      h('p', { class: 'muted' }, `Informationen zu Ihrem Wald für ${flstText(p)} – für das ganze Flurstück, einen Bestand aus dem Waldverzeichnis oder eine eingezeichnete Teilfläche. Werte aus den Karten werden vorbelegt.`),
      h('button', { class: 'btn btn-primary btn-block', onclick: async () => { const fl = await flaecheWaehlen(p); if (fl) neuAnlegen(p, fl, render); } }, '+ Neue Bestandeseinrichtung'),
      liste.length ? h('ul', { class: 'bs-protokolle' }, liste.map((f) => h('li', {},
        h('div', {}, h('strong', {}, `${f.teilflaeche || 'Fläche'} · ${f.groesse || ''}`),
          h('small', { class: 'muted' }, `${new Date(f.geaendert || f.erstellt).toLocaleDateString('de-DE')} · ${f.vorraete.filter((r) => r.baumart).map((r) => r.baumart).join(', ') || 'ohne Vorräte'}`)),
        h('div', { class: 'bs-knoepfe' },
          h('button', { class: 'btn btn-small', onclick: () => openWpv(parcelId, structuredClone(f), render) }, 'Bearbeiten'),
          h('button', { class: 'btn btn-small btn-primary', onclick: () => wpvPdf(f) }, 'PDF'),
          h('button', { class: 'btn btn-small', 'aria-label': 'Löschen', onclick: async () => {
            if (!await confirmDialog('Bestandeseinrichtung löschen?', { ok: 'Löschen', cancel: 'Abbrechen' })) return;
            store.update((s) => { const x = s.parcels.find((y) => y.id === parcelId); if (x) x.wpv = (x.wpv || []).filter((y) => y.id !== f.id); });
            render();
          } }, '✕'))))) : h('p', { class: 'muted' }, 'Noch keine Bestandeseinrichtung für dieses Flurstück.'));
  };
  render();
}

/** Fläche wählen: ganzes Flurstück, Bestand aus dem Waldverzeichnis oder Teilfläche einzeichnen */
function flaecheWaehlen(p) {
  return new Promise((resolve) => {
    let fertig = false, karte = null;
    const ende = (fl) => { fertig = true; seite.close(); resolve(fl); };
    const polys = polysOf(p);
    const haFl = amtlicheFlaecheHa(p) || areaM2Polys(polys) / 10000;
    const bestaende = h('div', { class: 'wpv-bestaende' }, h('p', { class: 'muted' }, 'Suche Bestände im Waldverzeichnis …'));
    const body = h('div', { class: 'form' },
      h('p', {}, 'Für welche Fläche soll die Bestandeseinrichtung gelten?'),
      h('button', { class: 'btn btn-block', onclick: () => ende({ art: 'flurstueck', name: `Flst. ${p.nr}`, polys, ha: haFl }) }, `Ganzes Flurstück ${p.nr} (${formatHa(haFl)})`),
      h('h3', { class: 'aa-kopf' }, 'Bestand aus dem Waldverzeichnis'), bestaende,
      h('h3', { class: 'aa-kopf' }, 'Teilfläche'),
      h('button', { class: 'btn btn-block', onclick: async () => {
        const { flaecheAufKarte } = await import('./flaechekarte.js');
        const r = await flaecheAufKarte({ titel: 'Teilfläche einzeichnen', frage: 'Teilfläche einzeichnen (oder ein Flurstück antippen)', parcelId: p.id, knopf: 'Übernehmen' });
        if (!r) return;
        if (r.parcel) { const pp = polysOf(r.parcel); ende({ art: 'flurstueck', name: `Flst. ${r.parcel.nr}`, polys: pp, ha: areaM2Polys(pp) / 10000 }); return; }
        const pp = (r.ringe || [r.ring]).filter(Boolean).map((x) => [x]);
        if (pp.length) ende({ art: 'teil', name: `Teilfläche ${((p.wpv || []).filter((x) => x.flaecheArt === 'teil').length || 0) + 1}`, polys: pp, ha: areaM2Polys(pp) / 10000 });
      } }, 'Teilfläche in der Karte einzeichnen'));
    const seite = openPage('Fläche wählen', body, { onClose: () => { try { karte?.remove(); } catch { /* */ } if (!fertig) resolve(null); } });
    import('./map/bestand.js').then((b) => b.bestaendeImFlurstueck(p)).then(async (liste) => {
      if (!liste.length) { fill(bestaende, h('p', { class: 'muted' }, 'Im Waldverzeichnis ist für dieses Flurstück kein Bestand hinterlegt.')); return; }
      const knoepfe = liste.map((s, i) => h('button', { class: 'btn btn-block wpv-bestand', onclick: () => ende({ art: 'bestand', name: s.name, polys: s.polys, ha: s.anteilHa ?? areaHa(s.ring), bestandText: `${s.label}${s.age != null ? `, ca. ${s.age} J.` : ''}` }) },
        h('span', { class: 'wpv-farbe', style: `background:${FARBEN[i % FARBEN.length]}` }),
        h('span', {}, h('strong', {}, s.name), ` ${s.label}${s.age != null ? `, ca. ${s.age} Jahre` : ''}${s.anteilHa != null ? ` · ca. ${formatHa(s.anteilHa)} im Flurstück` : ''}`)));
      const kartenEl = h('div', { class: 'wpv-karte' });
      fill(bestaende, h('p', { class: 'hint' }, 'Die Bestände laut Baumartenkarte (Waldverzeichnis) – farbig in der Karte, das Flurstück ist umrandet. Bestand in der Karte antippen, um ihn in der Liste zu finden.'), kartenEl, ...knoepfe);
      try {
        const { miniKarte } = await import('./flaeche.js');
        karte = miniKarte(kartenEl, p, { zoom: 16 });
        const lyrs = liste.map((s, i) => {
          const f = FARBEN[i % FARBEN.length];
          const lyr = L.polygon(s.polys, { color: f, weight: 2, fillColor: f, fillOpacity: 0.35 }).addTo(karte.map);
          lyr.bindTooltip(`${s.name}: ${s.label}`, { sticky: true });
          lyr.on('click', () => {
            lyrs.forEach((l, j) => l.setStyle({ weight: j === i ? 4 : 2, fillOpacity: j === i ? 0.55 : 0.25 }));
            knoepfe.forEach((k, j) => k.classList.toggle('wpv-aktiv', j === i));
            knoepfe[i].scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          });
          return lyr;
        });
        L.polygon(polys, { color: '#10261A', weight: 3, dashArray: '8 5', fill: false, interactive: false }).addTo(karte.map); // Flurstück obenauf
        // Beschriftung in der Fläche (Nummer wie in der Liste)
        liste.forEach((s, i) => { try { const c = lyrs[i].getBounds().getCenter(); L.marker(c, { interactive: false, icon: L.divIcon({ className: 'wpv-nr', html: `<span>${s.name}</span>`, iconSize: [60, 20], iconAnchor: [30, 10] }) }).addTo(karte.map); } catch { /* */ } });
      } catch (e) { console.warn(e); kartenEl.remove(); }
    }).catch(() => fill(bestaende, h('p', { class: 'muted' }, 'Waldverzeichnis nicht erreichbar.')));
  });
}

// ----------------------------------------------------------------------------- Vorbelegung aus Karten
async function neuAnlegen(p, fl, nachher) {
  const body = h('div', { class: 'form' }, h('p', { class: 'muted', 'aria-live': 'polite' }, 'Lese Werte aus den Karten …'));
  const seite = openPage('Bestandeseinrichtung', body);
  const status = (t) => fill(body, h('p', { class: 'muted', 'aria-live': 'polite' }, t));
  let f;
  try { f = await vorbelegen(p, fl, status); } catch (e) { console.warn(e); f = leer(p, fl); toast('Einige Kartenwerte konnten nicht geladen werden.'); }
  seite.close();
  openWpv(p.id, f, nachher);
}

function leer(p, fl) {
  return {
    id: uid(), erstellt: Date.now(), flaecheArt: fl.art, polys: fl.art === 'flurstueck' ? null : fl.polys,
    forstbetrieb: '', teilflaeche: fl.name, groesse: `${fl.ha.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ha`, flurstueck: flstText(p), forstamt: '', revier: '',
    wuchsgebiet: '', wuchsbezirk: '', klimastufe: '', standorttyp: '', gelaendeform: '', hangneigung: '', exposition: '',
    waldfunktionen: [], erschliessung: '', erschliessungText: '', bemerkungen: '', entstehung: '', entstehungText: '',
    vorraete: [], planung: [], planungText: '', quellen: {},
  };
}

async function vorbelegen(p, fl, status) {
  const f = leer(p, fl);
  const polys = fl.polys;
  const mitte = centroid(polys[0][0]);
  const q = f.quellen;
  // Forstbetrieb = Waldbesitzer
  try {
    const { eigentuemerVon, etName } = await import('./profi.js');
    const e = eigentuemerVon(p);
    const n = e ? (e.waldbesitzer || etName(e)) : '';
    if (n) { f.forstbetrieb = n; q.forstbetrieb = 'Eigentümerliste'; }
  } catch { /* */ }
  if (p.flaecheAmtlich && fl.art === 'flurstueck') q.groesse = 'ALKIS (amtlich)';
  status('Frage Geoportal ab (Zuständigkeit, Waldfunktionen, Schutzgebiete) …');
  const geo = await import('./map/geoinfo.js');
  const info = await mitZeit(geo.queryPoint(mitte).catch(() => null), 12000);
  if (info?.zustaendig) {
    const z = info.zustaendig;
    f.forstamt = String(z.Forstamt || z.forstamt || '').trim(); f.revier = String(z.Revier || z.revier || '').trim();
    if (f.forstamt) q.forstamt = q.revier = 'Geoportal (ThüringenForst)';
  }
  if (info) {
    const wf = [...new Set((info.funktion || []).map((x) => x.label))];
    f.waldfunktionen = wf.filter((x) => WALDFUNKTIONEN.includes(x));
    if (wf.length) q.waldfunktionen = 'Waldfunktionenkarte (Flächenmitte)';
    const bes = [];
    for (const s of info.schutz || []) bes.push(`${s.label}${s.props?.NAME || s.props?.Name || s.props?.name ? ` „${s.props.NAME || s.props.Name || s.props.name}“` : ''}`);
    for (const w of info.wald || []) bes.push(w.label);
    if (bes.length) { f.bemerkungen = [...new Set(bes)].join(', ') + '.'; q.bemerkungen = 'Geoportal (Flächenmitte)'; }
  }
  try {
    const { wuchseinheitAm, tabellenwerkBezeichnung } = await import('./wuchsgebiet.js');
    const bzt = await import('./bzt.js');
    const { katalog } = await bzt.bztDaten();
    const tw = tabellenwerkBezeichnung(await wuchseinheitAm(mitte, katalog), katalog);
    if (tw) {
      f.wuchsgebiet = `${tw.gebiet} (${tw.gebietNr})`;
      f.wuchsbezirk = tw.teil ? `${tw.teil} (${tw.teilNr}) im Wuchsbezirk ${tw.bezirk}` : `${tw.bezirk} (${tw.bezirkNr})`;
      q.wuchsgebiet = 'Wuchsgebietsgrenzen ThüringenForst, Bezeichnung nach Tabellenwerk (Flächenmitte)';
      q.wuchsbezirk = tw.abweichend ? `Tabellenwerk; ${tw.abweichend}` : q.wuchsgebiet;
    }
    const kl = await bzt.klimabereicheAm(mitte);
    if (kl?.heute || kl?.kuenftig) {
      f.klimastufe = [kl.heute && `${kl.heute.nr} ${kl.heute.name}`, kl.kuenftig && `künftig (2041–2070): ${kl.kuenftig.nr} ${kl.kuenftig.name}`].filter(Boolean).join('; ');
      q.klimastufe = 'Forstliche Klimabereiche 1971–2000 (Anhang B) und 2041–2070 (Anhang A), Tabellenwerk ThüringenForst';
    }
  } catch (e) { console.warn(e); }
  status('Prüfe Standorte auf der Fläche …');
  try {
    const { standorteInFlaeche } = await import('./standortflaechen.js');
    const res = await mitZeit(standorteInFlaeche(polys, { maxPunkte: 20 }), 25000);
    const mitSt = (res?.gruppen || []).filter((g) => g.standort);
    if (mitSt.length) {
      const haupt = mitSt[0];
      const r = haupt.r || mitSt.find((g) => g.r)?.r;
      f.standorttyp = mitSt.slice(0, 3).map((g) => `${g.einheit}${mitSt.length > 1 ? ` (${Math.round(g.anteil * 100)} %)` : ''}`).join(', ')
        + (haupt.standort.Beschreibung ? ` – ${geo.umlaut(haupt.standort.Beschreibung)}` : '');
      q.standorttyp = 'Standortskarte ThüringenForst';
      const relief = haupt.standort.Reliefform ? geo.umlaut(String(haupt.standort.Reliefform)) : '';
      if (relief) { f.gelaendeform = relief; q.gelaendeform = 'Standortskarte (Reliefform)'; }
      const klima = Object.entries(haupt.standort).find(([k, v]) => /klima/i.test(k) && v)?.[1];
      if (klima && !f.klimastufe) { f.klimastufe = geo.umlaut(String(klima)); q.klimastufe = 'Standortskarte'; }
    }
  } catch (e) { console.warn(e); }
  status('Berechne Hangneigung und Exposition …');
  try {
    const hn = await import('./map/hangneigung.js');
    const a = await mitZeit(hn.analysiereFlaeche(polys), 20000);
    if (a) {
      f.hangneigung = `Ø ${Math.round(a.mittel)} % (${hn.grad(a.mittel)}°), stellenweise bis ${Math.round(a.p98)} %${a.hoehe ? `; Höhenlage ${Math.round(a.hoehe.min)}–${Math.round(a.hoehe.max)} m ü. NN` : ''}`;
      f.exposition = a.exposition || (a.mittel < 5 ? 'eben (ohne)' : '');
      if (!f.gelaendeform) f.gelaendeform = a.mittel < 5 ? 'eben' : a.mittel < 15 ? 'flach geneigt' : a.mittel < 35 ? 'Hang' : 'Steilhang';
      const bf = hn.befahrbarkeit(a);
      f.erschliessungText = `Befahrbarkeit nach Hangneigung: ${bf.titel}.`;
      q.hangneigung = q.exposition = 'Geländemodell DGM25 (TLBG)';
    }
  } catch (e) { console.warn(e); }
  // eigene Rückegassen und Lagerplätze in der Fläche
  try {
    const { inPolys } = await import('./geo.js');
    const E = store.get().erschliessung || {};
    const gassen = (E.gassen || []).filter((g) => g.line?.some((ll) => inPolys(ll, polys)));
    const lager = (E.lager || []).filter((l) => l.at && inPolys(l.at, polys));
    if (gassen.length || lager.length) f.erschliessungText += ` ${gassen.length ? `${gassen.length} Rückegasse${gassen.length > 1 ? 'n' : ''} eingezeichnet` : ''}${gassen.length && lager.length ? ', ' : ''}${lager.length ? `${lager.length} Lagerplatz${lager.length > 1 ? 'plätze' : ''}` : ''}.`;
    if (gassen.length) f.erschliessung = 'gut erschlossen';
  } catch { /* */ }
  status('Lese Baumarten (Waldverzeichnis) und Oberhöhe (LiDAR) …');
  try { f.vorraete = await vorraeteSchaetzen(polys, fl.ha, q); } catch (e) { console.warn(e); }
  // Nutzungs- und Pflegeplanung aus offenen Maßnahmen des Flurstücks
  try {
    const { MEASURE_TYPES } = await import('./measures.js');
    const offen = store.get().measures.filter((m) => m.parcelId === p.id && m.status !== 'erledigt' && !m.finishedAt);
    f.planung = offen.slice(0, 10).map((m) => ({ massnahme: MEASURE_TYPES[m.type]?.label?.replace(' nach Masterarbeit', '') || m.type, zeitraum: m.date ? new Date(m.date).toLocaleDateString('de-DE', { month: '2-digit', year: 'numeric' }) : '', bemerkung: m.note || '' }));
    if (f.planung.length) q.planung = 'geplante Maßnahmen in der App';
  } catch { /* */ }
  return f;
}

/** Baumarten und Alter aus dem Waldverzeichnis (Punktraster), Oberhöhe aus LiDAR, Rest aus den Ertragstafeln geschätzt */
async function vorraeteSchaetzen(polys, haGes, q) {
  const { bestandAt, oberhoeheFlaeche } = await import('./map/bestand.js');
  const m2 = areaM2Polys(polys);
  const pts = generateGrid(polys[0][0], Math.max(10, Math.sqrt(m2 / 250)), { polys }).slice(0, 400);
  const treffer = await Promise.all(pts.map((pt) => bestandAt(pt).catch(() => null)));
  const gruppen = new Map();
  for (const b of treffer.filter(Boolean)) {
    const art = BAUMARTEN.includes(b.art) ? b.art : (b.art || b.text || 'sonstiges Laubholz');
    const g = gruppen.get(art) || { n: 0, alter: [] };
    g.n++; if (b.alter != null) g.alter.push(b.alter);
    gruppen.set(art, g);
  }
  if (!gruppen.size) return [];
  q.vorraete = 'Waldverzeichnis (Baumart, Alter, Anteil)';
  let ho = null;
  try { ho = (await oberhoeheFlaeche(polys[0][0], polys))?.oberhoehe ?? null; } catch { /* */ }
  let flug = null;
  try { flug = await (await import('./map/befliegung.js')).befliegungAm(centroid(polys[0][0])); } catch { /* */ }
  if (ho) q.vorraete += `, LiDAR-Oberhöhe ${zahl(ho, 1)} m${flug ? ` (Befliegung ${flug.text})` : ''}; EKl, Hg, Dg, V und zV aus den Thüringer Ertragstafeln geschätzt`;
  const rows = [...gruppen.entries()].sort((a, b) => b[1].n - a[1].n).slice(0, 6).map(([art, g]) => {
    const anteil = g.n / pts.length;
    const al = g.alter.length ? g.alter.reduce((s, x) => s + x, 0) / g.alter.length : null;
    const r = { baumart: art, alter: al != null ? String(Math.round(al)) : '', spanne: g.alter.length > 1 && Math.max(...g.alter) - Math.min(...g.alter) >= 5 ? `${Math.min(...g.alter)}–${Math.max(...g.alter)}` : '',
      ekl: '', hg: '', dg: '', bgrad: '1,0', ha: zahl(haGes * anteil, 2), prozent: String(Math.round(anteil * 100)), vha: '', vges: '', zv: '', schaeden: [] };
    r.ho = ho; // Grundlage der Schätzung (nicht im PDF)
    return r;
  });
  await Promise.all(rows.map((r) => schaetzen(r)));
  return rows;
}

/** Ertragstafel-Schätzung für eine Zeile (EKl, Hg, Dg, V/ha, Vges, zV) aus Alter und Oberhöhe; B° aus der Zeile */
async function schaetzen(r) {
  const EH = await import('./thinning/eh.js');
  await EH.ladeDaten();
  const name = ET_ART[r.baumart]; const ba = name && EH.baumart(name);
  const a = num(r.alter), ho = num(r.ho), B = num(r.bgrad) ?? 1;
  if (!ba || !a || !ho) { r.et = null; return r; }
  const tf = new EH.Tafel(ba.ertragstafel);
  const key = EH.daten().hokey[ba.ertragstafel];
  const u = tf.bonitaet(key === 'ho' ? ho : ho * 0.92, a, key); // ohne ho-Spalte: hg ≈ 0,92 · ho (grobe Näherung)
  const [lo, hi] = tf.altersbereich(u); const ac = Math.min(Math.max(a, lo), hi);
  r.et = { tafel: ba.ertragstafel, u };
  r.ekl = ekl(tf, u);
  r.hg = zahl(tf.wert(u, ac, 'hg'), 1);
  r.dg = zahl(tf.wert(u, ac, 'dg'), 0);
  const vEt = tf.wert(u, ac, 'V');
  r._vha = vEt * B;
  r.vha = zahl(vEt * B, 0);
  const ha = num(r.ha);
  r.vges = ha != null ? zahl(vEt * B * ha, 0) : '';
  r.zv = zahl(tf.zuwachs(u, a, 1) * EH.reduktionsfaktor(ba.ertragstafel, B), 1);
  return r;
}
/** Ertragsklasse aus der Bonitätsposition u, zwischen den Tafelbonitäten interpoliert */
function ekl(tf, u) {
  const L = tf.L; const [i, w] = tf._pair(u);
  const ROM = { 0: 0, I: 1, II: 2, III: 3, IV: 4, V: 5 };
  const wert = (lab) => { const m = String(lab).match(/(\d+(?:\.\d+)?)\s*$/); if (m) return { p: String(lab).slice(0, m.index).replace(/^(Bon(ität)?\s*)/i, ''), v: Number(m[1]) }; const r = String(lab).match(/(0|I{1,3}|IV|V)\s*$/); return r ? { p: '', v: ROM[r[1]] } : null; };
  const A = wert(L[i].lab), B = wert(L[i + 1].lab);
  if (!A || !B) return w < 0.5 ? L[i].lab : L[i + 1].lab;
  const v = A.v + w * (B.v - A.v);
  return `${A.p}${v.toLocaleString('de-DE', { maximumFractionDigits: 1 })}`;
}

/** Vorrat je ha einer Fläche (Vfm m. R.) – Mischung der Baumarten aus dem Waldverzeichnis, Ertragstafel mit LiDAR-Oberhöhe */
export async function vorratHaSchaetzen(polys) {
  const rows = await vorraeteSchaetzen(polys, 1, {});
  const mit = rows.filter((r) => r._vha);
  if (!mit.length) return null;
  const ant = mit.reduce((s, r) => s + Number(r.prozent), 0) || 1;
  return mit.reduce((s, r) => s + r._vha * Number(r.prozent), 0) / ant;
}

// ----------------------------------------------------------------------------- Formular
export function openWpv(parcelId, f, nachher) {
  const body = h('div', { class: 'form aa-form bs-form wpv-form' });
  let gespeichert = false;
  const seite = openPage('Informationen zu Ihrem Wald', body, { onClose: () => { if (!gespeichert) nachher?.(); } });
  const quelle = (k) => (f.quellen?.[k] ? h('small', { class: 'wpv-quelle' }, `aus: ${f.quellen[k]}`) : null);
  const feld = (k, label, { lang = false, ph = '' } = {}) => h('label', {}, label,
    lang ? h('textarea', { rows: 3, placeholder: ph, oninput: (e) => { f[k] = e.target.value; } }, f[k] || '')
      : h('input', { value: f[k] || '', placeholder: ph, oninput: (e) => { f[k] = e.target.value; } }), quelle(k));
  const auswahl = (k, label, optionen, { frei = true } = {}) => {
    const wert = f[k] || '';
    const opts = wert && !optionen.includes(wert) ? [wert, ...optionen] : optionen;
    return h('label', {}, label, h('select', { onchange: (e) => { if (e.target.value === '__frei') { const n = prompt(label); if (n != null) f[k] = n.trim(); render(); } else f[k] = e.target.value; } },
      h('option', { value: '' }, '–'), opts.map((o) => h('option', { value: o, selected: o === wert }, o)), frei ? h('option', { value: '__frei' }, 'Andere Angabe …') : null), quelle(k));
  };
  /** Dropdown mit Mehrfachauswahl (Häkchen) */
  const mehrfach = (obj, k, optionen, platzhalter) => {
    obj[k] ||= [];
    const anzeige = () => (obj[k].length ? obj[k].join(', ') : platzhalter);
    const knopf = h('summary', { class: 'bs-dd-knopf' }, h('span', {}, anzeige()));
    const dd = h('details', { class: 'bs-dd' }, knopf, h('div', { class: 'bs-dd-liste' },
      [...new Set([...optionen, ...obj[k]])].map((o) => h('label', { class: 'bs-dd-zeile' }, h('input', { type: 'checkbox', checked: obj[k].includes(o), onchange: (e) => {
        obj[k] = e.target.checked ? [...obj[k], o] : obj[k].filter((x) => x !== o);
        knopf.firstChild.textContent = anzeige();
      } }), o)),
      h('button', { type: 'button', class: 'btn btn-small', onclick: () => { dd.open = false; } }, 'Auswahl übernehmen')));
    return dd;
  };
  const kopf = (t) => h('h3', { class: 'aa-kopf' }, t);
  let offen = null;
  const zeileKurz = (r, i) => h('div', { class: 'bs-baum-kurz', role: 'button', tabindex: 0, onclick: () => { offen = i; render(); } },
    h('span', { class: 'bs-nr' }, KURZ[r.baumart] || '?'),
    h('span', { class: 'bs-kurz-text' }, h('strong', {}, [r.baumart || 'Baumart fehlt', r.alter ? `${r.alter} J.` : '', r.prozent ? `${r.prozent} %` : ''].filter(Boolean).join(' · ')),
      h('small', {}, [r.ekl && `EKl ${r.ekl}`, r.hg && `Hg ${r.hg} m`, r.vha && `${r.vha} Vfm/ha`, r.schaeden?.length && r.schaeden.join(', ')].filter(Boolean).join(' · ') || 'antippen zum Ausfüllen')));
  const zfeld = (r, k, label, { neu = false } = {}) => h('label', {}, label, h('input', { inputmode: 'decimal', value: r[k] ?? '', oninput: (e) => { r[k] = e.target.value; },
    onchange: neu ? async () => { await schaetzen(r); render(); } : null }));
  const zeileOffen = (r, i) => h('div', { class: 'bs-baum' },
    h('div', { class: 'bs-baum-kopf' }, h('strong', {}, `Baumart ${i + 1}`),
      h('span', {}, h('button', { type: 'button', class: 'link-btn', onclick: () => { f.vorraete.splice(i, 1); offen = null; render(); } }, 'Entfernen'), ' ',
        h('button', { type: 'button', class: 'btn btn-small btn-primary', onclick: () => { offen = null; render(); } }, 'Fertig'))),
    h('label', {}, 'Baumart', h('select', { onchange: async (e) => { r.baumart = e.target.value; await schaetzen(r); render(); } }, h('option', { value: '' }, 'bitte wählen'),
      [...new Set([...(r.baumart && !BAUMARTEN.includes(r.baumart) ? [r.baumart] : []), ...BAUMARTEN])].map((a) => h('option', { value: a, selected: a === r.baumart }, a)))),
    h('div', { class: 'bs-zeile' }, zfeld(r, 'alter', 'Alter Ø', { neu: true }), zfeld(r, 'spanne', 'Spanne'), zfeld(r, 'ekl', 'EKl')),
    h('div', { class: 'bs-zeile' }, zfeld(r, 'hg', 'Hg (m)'), zfeld(r, 'dg', 'Dg (cm)'), zfeld(r, 'bgrad', 'B°', { neu: true })),
    h('div', { class: 'bs-zeile' }, zfeld(r, 'ha', 'Fläche (ha)', { neu: true }), zfeld(r, 'prozent', 'Anteil %'), zfeld(r, 'vha', 'V/ha (Vfm)')),
    h('div', { class: 'bs-zeile' }, zfeld(r, 'vges', 'Vges (Vfm)'), zfeld(r, 'zv', 'zV/ha/a (Vfm)'), zfeld(r, 'ho', 'Oberhöhe ho (m)', { neu: true })),
    r.et ? h('p', { class: 'hint' }, `EKl, Hg, Dg, V und zV geschätzt aus der Ertragstafel ${r.et.tafel} (Alter und Oberhöhe; Bonität u = ${zahl(r.et.u, 2)}). Ändern Sie Alter, Oberhöhe, B° oder Fläche, wird neu gerechnet.`) : null,
    h('div', { class: 'bs-label' }, 'Schäden'), mehrfach(r, 'schaeden', SCHAEDEN, 'Schäden wählen'));
  const planZeile = (z, i) => h('div', { class: 'bs-baum wpv-plan' },
    h('div', { class: 'bs-zeile' },
      h('label', { class: 'bs-breit' }, 'Maßnahme', h('select', { onchange: (e) => { z.massnahme = e.target.value; } }, h('option', { value: '' }, '–'),
        [...new Set([...(z.massnahme && !PFLEGE.includes(z.massnahme) ? [z.massnahme] : []), ...PFLEGE])].map((o) => h('option', { value: o, selected: o === z.massnahme }, o)))),
      h('label', {}, 'Zeitraum', h('select', { onchange: (e) => { z.zeitraum = e.target.value; } }, h('option', { value: '' }, '–'),
        [...new Set([...(z.zeitraum && !ZEITRAUM.includes(z.zeitraum) ? [z.zeitraum] : []), ...ZEITRAUM])].map((o) => h('option', { value: o, selected: o === z.zeitraum }, o))))),
    h('label', {}, 'Bemerkung', h('input', { value: z.bemerkung || '', oninput: (e) => { z.bemerkung = e.target.value; } })),
    h('button', { type: 'button', class: 'link-btn', onclick: () => { f.planung.splice(i, 1); render(); } }, 'Entfernen'));

  function speichern({ pdf = false } = {}) {
    f.vorraete = f.vorraete.filter((r) => r.baumart || r.alter || r.vha);
    f.geaendert = Date.now();
    store.update((s) => { const p = s.parcels.find((x) => x.id === parcelId); if (!p) return; p.wpv ||= []; const i = p.wpv.findIndex((x) => x.id === f.id); if (i >= 0) p.wpv[i] = structuredClone(f); else p.wpv.push(structuredClone(f)); });
    gespeichert = true; toast('Bestandeseinrichtung gespeichert.');
    if (pdf) wpvPdf(f);
    seite.close(); nachher?.();
  }

  function render() {
    fill(body,
      h('p', { class: 'muted' }, 'Vorbelegte Werte stammen aus den Karten (Quelle jeweils darunter) – bitte vor Ort prüfen und ergänzen.'),
      kopf('Kopf'),
      feld('forstbetrieb', 'Forstbetrieb (Waldbesitzer)'),
      h('div', { class: 'bs-zeile' }, h('div', { class: 'bs-breit' }, feld('teilflaeche', 'Teilfläche')), feld('groesse', 'Größe')),
      feld('flurstueck', 'Gemarkung, Flur, Flurstück'),
      h('div', { class: 'bs-zeile' }, feld('forstamt', 'Zuständiges staatl. Forstamt'), feld('revier', 'Zuständiges staatl. Revier')),
      kopf('Standort und Gelände'),
      feld('wuchsgebiet', 'Wuchsgebiet'), feld('wuchsbezirk', 'Wuchsbezirk'), feld('klimastufe', 'Klimastufe'),
      feld('standorttyp', 'Standorttyp (vorh.)'),
      auswahl('gelaendeform', 'Geländeform', GELAENDE),
      feld('hangneigung', 'Hangneigung'),
      auswahl('exposition', 'Exposition', EXPOSITION, { frei: false }),
      h('div', { class: 'bs-label' }, 'Waldfunktionen'), mehrfach(f, 'waldfunktionen', WALDFUNKTIONEN, 'Waldfunktionen wählen'), quelle('waldfunktionen'),
      auswahl('erschliessung', 'Erschließung', ERSCHLIESSUNG, { frei: false }),
      feld('erschliessungText', 'Erschließung – Details', { ph: 'z. B. LKW-fähiger Weg am Nordrand, Rückegassen 20 m' }),
      feld('bemerkungen', 'Bemerkungen / Besonderheiten', { lang: true }),
      auswahl('entstehung', 'Entstehung', ENTSTEHUNG),
      feld('entstehungText', 'Entstehung – Details', { ph: 'z. B. Pflanzung 1998, Buchen-Voranbau 2015' }),
      kopf(`Vorräte (${f.vorraete.length} von höchstens 6 Baumarten)`), quelle('vorraete'),
      f.vorraete.map((r, i) => (i === offen ? zeileOffen(r, i) : zeileKurz(r, i))),
      f.vorraete.length < 6 ? h('button', { type: 'button', class: 'btn btn-block', onclick: () => { f.vorraete.push({ baumart: '', alter: '', spanne: '', ekl: '', hg: '', dg: '', bgrad: '1,0', ha: '', prozent: '', vha: '', vges: '', zv: '', schaeden: [], ho: f.vorraete[0]?.ho ?? '' }); offen = f.vorraete.length - 1; render(); } }, '+ Baumart hinzufügen') : null,
      kopf('Nutzungs- und Pflegeplanung (Seite 2)'), quelle('planung'),
      f.planung.map(planZeile),
      h('button', { type: 'button', class: 'btn btn-block', onclick: () => { f.planung.push({ massnahme: '', zeitraum: '', bemerkung: '' }); render(); } }, '+ Maßnahme hinzufügen'),
      feld('planungText', 'Weitere Hinweise zur Planung', { lang: true }),
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn', onclick: () => speichern() }, 'Speichern'),
        h('button', { class: 'btn btn-primary', onclick: () => speichern({ pdf: true }) }, 'Speichern und PDF')));
  }
  render();
}

// ----------------------------------------------------------------------------- PDF im Design der Vorlage
async function jpeg(url) { const r = await fetch(url); if (!r.ok) throw new Error('Vorlage fehlt'); return { jpeg: new Uint8Array(await r.arrayBuffer()), w: 1241, h: 1755 }; }
const V = 7.8; // die Vorlage hat eine um 7,83 pt verschobene Seitenbox
const DUNKEL = [17, 58, 34];
const kuerzen = (s, maxB, size, bold = false) => { s = String(s ?? ''); if (breite(s, bold, size) <= maxB) return s; while (s && breite(s + '…', bold, size) > maxB) s = s.slice(0, -1); return s + '…'; };
/** Text in eine Breite setzen: erst kleiner (bis min), dann kürzen */
const passend = (s, maxB, size, min = 7, bold = false) => { s = String(s ?? ''); let z = size; while (z > min && breite(s, bold, z) > maxB) z -= 0.5; return { s: kuerzen(s, maxB, z, bold), z }; };

export async function wpvPdf(f) {
  const [s1, s2] = await Promise.all([jpeg('./data/vorlagen/wpv_seite1.jpg'), jpeg('./data/vorlagen/wpv_seite2.jpg')]);
  const doc = new Pdf();
  const t = (x, y, s, o = {}) => doc.text(x, y + V, s, { size: 9, farbe: DUNKEL, ...o });
  const tp = (x, y, s, maxB, size = 9, o = {}) => { const p = passend(s, maxB, size, 6.5, !!o.bold); t(x, y, p.s, { ...o, size: p.z }); };
  const kopfdaten = () => {
    const n = passend(f.forstbetrieb || '', 225, 22, 12, true); t(330, 186, n.s, { size: n.z, bold: true, farbe: [0, 0, 0] });
    tp(112, 216.5, f.teilflaeche, 52, 9); tp(206, 217.5, f.groesse, 118, 9);
    tp(207, 233, f.flurstueck, 120, 8.5);
    tp(492, 214.5, f.forstamt, 75, 8.5); tp(478, 232, f.revier, 89, 8.5);
  };
  // Seite 1
  doc.bild(0, 0, doc.B, doc.H, s1);
  kopfdaten();
  const links = [[f.wuchsgebiet, 264.2, 148], [f.wuchsbezirk, 281.7, 148], [f.klimastufe, 299.3, 148], [f.standorttyp, 316.8, 178], [f.gelaendeform, 334.4, 148],
    [f.hangneigung, 351.9, 148], [f.exposition, 369.8, 148], [(f.waldfunktionen || []).join(', '), 387, 162], [[f.erschliessung, f.erschliessungText].filter(Boolean).join('; '), 405, 148]];
  for (const [w, y, x] of links) tp(x, y, w, 289 - x, 8.5);
  // Bemerkungen: erste Zeile neben „Besonderheiten:“, dann darunter
  const bem = doc.umbrechen(f.bemerkungen || '', 150, { size: 8 });
  if (bem[0]) t(390, 286.3, kuerzen(bem[0], 150, 8), { size: 8 });
  doc.umbrechen(bem.slice(1).join(' '), 245, { size: 8 }).slice(0, 5).forEach((z, i) => t(297, 297 + i * 10, z, { size: 8 }));
  const ent = [f.entstehung, f.entstehungText].filter(Boolean).join(': ');
  const entZ = doc.umbrechen(ent, 180, { size: 8 });
  if (entZ[0]) t(365, 361.5, entZ[0], { size: 8 });
  doc.umbrechen(entZ.slice(1).join(' '), 245, { size: 8 }).slice(0, 3).forEach((z, i) => t(297, 373 + i * 10, z, { size: 8 }));
  // Vorräte
  const SP = [[67, 52, (r) => r.baumart], [121, 25, (r) => r.alter], [148, 25, (r) => r.spanne], [175, 33, (r) => r.ekl], [211, 30, (r) => r.hg], [244, 26, (r) => r.dg], [272, 28, (r) => r.bgrad],
    [302, 24, (r) => r.ha], [327.4, 25, (r) => r.prozent], [358, 34, (r) => r.vha], [396, 40, (r) => r.vges], [446, 36, (r) => r.zv], [484, 62, (r) => (r.schaeden || []).filter((x) => x !== 'keine').join(', ') || ((r.schaeden || []).includes('keine') ? 'keine' : '')]];
  f.vorraete.slice(0, 6).forEach((r, i) => {
    const y = 500 + i * 13.2;
    for (const [x, w, wert] of SP) tp(x, y, wert(r) ?? '', w - 2, 8);
  });
  const geschaetzt = f.vorraete.some((r) => r.et);
  if (geschaetzt) t(67, 574 - 2, 'EKl, Hg, Dg, V und zV: Schätzung aus den Thüringer Ertragstafeln (Alter, LiDAR-Oberhöhe).', { size: 6.5 });
  // Seite 2
  doc.neueSeite();
  doc.bild(0, 0, doc.B, doc.H, s2);
  kopfdaten();
  let y = 290;
  if (f.planung.length) {
    t(68, y, 'Maßnahme', { bold: true, size: 9.5 }); t(240, y, 'Zeitraum', { bold: true, size: 9.5 }); t(330, y, 'Bemerkung', { bold: true, size: 9.5 });
    doc.linie(66, y + V + 4, 538, y + V + 4, { w: 0.6, farbe: DUNKEL });
    y += 18;
    for (const z of f.planung) {
      if (y > 720) break;
      tp(68, y, z.massnahme, 165, 9); tp(240, y, z.zeitraum, 85, 9);
      const bz = doc.umbrechen(z.bemerkung || '', 205, { size: 8.5 }).slice(0, 2);
      bz.forEach((zz, i) => t(330, y + i * 10, zz, { size: 8.5 }));
      y += Math.max(1, bz.length) * 10 + 8;
    }
    y += 8;
  }
  doc.umbrechen(f.planungText || '', 466, { size: 9 }).forEach((z) => { if (y <= 735) { t(68, y, z); y += 12; } });
  const name = `Informationen_zu_Ihrem_Wald_${(f.teilflaeche || 'Flaeche').replace(/[^\wäöüÄÖÜß-]+/g, '_')}.pdf`;
  herunterladen(doc.blob(), name, { titel: 'Informationen zu Ihrem Wald' });
}
