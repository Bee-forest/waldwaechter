// Schutzgebiete: Verordnungen als Info, FFH-Prüfung einer Fläche, Brut- und Setzzeit.
import { h, dialog } from './ui.js';
import { gfiUrl, parseFeatures, SCHUTZ, umlaut } from './map/geoinfo.js';
import { generateGrid, polysOf, centroid } from './geo.js';

// Brut- und Setzzeit: gesetzlich 1. März bis 30. September (§ 39 Abs. 5 BNatSchG). Weicht die
// Schutzgebietsverordnung ab, wird der Zeitraum je Maßnahme übernommen (thinning.schutzzeit).
export const BRUTZEIT_GESETZ = { von: [3, 1], bis: [9, 30], quelle: '§ 39 Abs. 5 BNatSchG' };
export const BRUTZEIT = { ...BRUTZEIT_GESETZ, text: '1. März bis 30. September' };
const MONATE = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
export const schutzzeitText = (sz = BRUTZEIT_GESETZ) => `${sz.von[1]}. ${MONATE[sz.von[0] - 1]} bis ${sz.bis[1]}. ${MONATE[sz.bis[0] - 1]}`;
export const schutzzeitVon = (m) => m?.thinning?.schutzzeit || m?.schutzzeit || BRUTZEIT_GESETZ;
export function inBrutzeit(ts, sz = BRUTZEIT_GESETZ) {
  const d = new Date(ts); const m = d.getMonth() + 1, t = d.getDate();
  const nach = (a) => m > a[0] || (m === a[0] && t >= a[1]);
  const vor = (b) => m < b[0] || (m === b[0] && t <= b[1]);
  return nach(sz.von) && vor(sz.bis);
}
/** Erster Tag nach der Schutzzeit (bei Termin in der Schutzzeit im selben Jahr) */
export function nachBrutzeit(ts = Date.now(), sz = BRUTZEIT_GESETZ) {
  const d = new Date(ts);
  let n = new Date(d.getFullYear(), sz.bis[0] - 1, sz.bis[1] + 1, 9);
  if (n.getTime() < ts) n = new Date(d.getFullYear() + 1, sz.bis[0] - 1, sz.bis[1] + 1, 9);
  return n.getTime();
}
export const datumText = (ts) => new Date(ts).toLocaleDateString('de-DE', { day: 'numeric', month: 'long', year: 'numeric' });

const GEBIETS_ART = {
  nsg: 'Naturschutzgebiet', lsg: 'Landschaftsschutzgebiet', ffh_geb: 'FFH-Gebiet', spa: 'Vogelschutzgebiet',
  naturpark: 'Naturpark', nationalpark: 'Nationalpark', biosreserv: 'Biosphärenreservat',
};

/** FFH-, Vogelschutz- und Naturschutzgebiete, die eine Fläche berühren – Stichprobe über die Fläche, live */
export async function natura2000InFlaeche(sel, { layers = ['ffh_geb', 'spa', 'nsg'], meldeErreichbar = null } = {}) {
  const polys = polysOf(sel);
  const pts = [centroid(sel.ring), ...generateGrid(sel.ring, 60, { polys }).filter((_, i) => i % 2 === 0).slice(0, 8)];
  const found = new Map();
  let ok = 0;
  await Promise.all(layers.filter((l) => l !== 'wsg').flatMap((layer) => pts.map(async (pt) => {
    try {
      const res = await fetch(gfiUrl(SCHUTZ, layer, pt), { mode: 'cors' });
      if (!res.ok) return;
      ok++;
      for (const f of parseFeatures(await res.text())) {
        const name = umlaut(f.siteName || f.name || f.NAME || '');
        const key = `${layer}|${name || f.localId || ''}`;
        if (!found.has(key)) found.set(key, { layer, art: GEBIETS_ART[layer], name, code: gebietsCode(f), props: f });
      }
    } catch { /* Punkt nicht abfragbar */ }
  })));
  if (layers.includes('wsg')) {
    try { const { wsgInFlaeche } = await import('./map/wsg.js'); for (const x of await wsgInFlaeche(polys)) found.set(`wsg|${x.label}`, { layer: 'wsg', art: x.label, name: '', code: null, props: x.props, text: x.text }); } catch { /* Dienst nicht erreichbar */ }
  }
  meldeErreichbar?.(ok > 0);
  return [...found.values()];
}

// ---------- Schutzgebiete für alle Maßnahmen ----------
export const ALLE_SCHUTZ = ['ffh_geb', 'spa', 'nsg', 'nationalpark', 'biosreserv', 'lsg', 'naturpark', 'wsg'];
/** Alle Schutzgebiete auf einer Fläche (Natura 2000, NSG, LSG, Naturpark …) */
export const schutzgebieteInFlaeche = (sel, o = {}) => natura2000InFlaeche(sel, { ...o, layers: ALLE_SCHUTZ });
/** Gebiete, in denen ein Eingriff in der Brut- und Setzzeit eine Vorprüfung braucht */
export const STRENG = ['ffh_geb', 'spa', 'nsg', 'nationalpark', 'biosreserv'];
export const strengeGebiete = (g) => (g || []).filter((x) => STRENG.includes(x.layer));
/** Maßnahmen, die in den Bestand eingreifen (Fällung, Pflege) */
export const EINGRIFF = ['durchforstung', 'holzernte_df', 'gassenaufhieb', 'holzernte_bs', 'pflege', 'raeumung', 'mulchen', 'bodenverwundung'];
/** Schutzgebiete einer Maßnahme (GPS-Durchforstung: aus dem Assistenten, sonst aus der Hintergrundprüfung) */
export const gebieteVon = (m) => m?.thinning?.natura2000 || m?.schutzgebiete || [];
/** Braucht dieser Termin eine Verträglichkeits-Vorprüfung? */
export const vorpruefungNoetig = (m, ts = m?.date) => EINGRIFF.includes(m?.type) && ts && strengeGebiete(gebieteVon(m)).length && inBrutzeit(ts, schutzzeitVon(m)) && !m.anhaenge?.some((a) => a.typ === 'vertraeglichkeit');
export const gebieteText = (g) => g.map((x) => (x.layer === 'wsg' ? x.art : `${x.art} „${x.name || 'ohne Namen'}“`)).join(', ');

export function gebietsCode(props = {}) {
  for (const v of Object.values(props)) { const m = String(v).match(/\bDE[ _-]?(\d{4})[ _-]?(\d{3})\b/); if (m) return `DE${m[1]}${m[2]}`; }
  return null;
}

// Direkte Links zu den Verordnungen (data/schutzgebiet-verordnungen.json, wird vierteljährlich per GitHub Action
// aus den Einzelnachweisen der Wikipedia-Artikel gesammelt)
let voDaten = null;
const ladeVoDaten = () => (voDaten ||= fetch('data/schutzgebiet-verordnungen.json').then((r) => (r.ok ? r.json() : null)).catch(() => null));
const voNorm = (t) => String(t || '').toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
  .replace(/\(.*?\)/g, '').replace(/^(naturschutzgebiet|landschaftsschutzgebiet|naturpark|ffh-gebiet|vogelschutzgebiet)\s+/, '').replace(/[^a-z0-9]+/g, '');
export async function verordnungsLinks(layer, name) {
  const d = await ladeVoDaten();
  const g = d?.gebiete?.[layer === 'nationalpark' || layer === 'biosreserv' ? 'nsg' : layer];
  if (!g || !name) return null;
  const n = voNorm(name);
  if (g[n]) return g[n];
  // Schreibweisen weichen ab (z. B. „Kernberge - Wöllmisse“ / „Kernberge und Wöllmisse bei Jena“)
  const kandidaten = Object.entries(g).filter(([k]) => k.length >= 6 && n.length >= 6 && (k.includes(n) || n.includes(k)));
  return kandidaten.length === 1 ? kandidaten[0][1] : null;
}
const domain = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };

/** Info-Dialog zur Schutzgebietsverordnung – mit direkten Links, die im Standardbrowser öffnen */
export async function zeigeVerordnung(x) {
  if (x.layer === 'wsg') return zeigeWsg(x);
  const name = x.props?.siteName ? umlaut(x.props.siteName) : x.label;
  const vo = x.props?.legalFoundationDocument ? umlaut(x.props.legalFoundationDocument) : null;
  const datum = x.props?.legalFoundationDate || null;
  const natura = x.layer === 'ffh_geb' || x.layer === 'spa';
  const code = gebietsCode(x.props);
  const treffer = await verordnungsLinks(x.layer, name);
  const links = [];
  if (treffer?.tlubn) links.push([`Steckbrief NSG ${treffer.nr} mit Verordnung (Lesefassung)`, treffer.tlubn, 'TLUBN']);
  for (const v of treffer?.vo || []) links.push([v.text && v.text.length > 8 ? v.text : `Verordnung (${domain(v.url)})`, v.url, domain(v.url)]);
  if (natura) {
    links.push(['Thüringer Natura 2000-Erhaltungsziele-Verordnung (ThürNat2000ErhZVO)', 'https://umwelt-online.de/recht/natursch/laender/th/natura.htm', 'umwelt-online.de']);
    if (code) links.push([`Standarddatenbogen ${code} – Lebensräume und Arten`, `https://natura2000.eea.europa.eu/Natura2000/SDF.aspx?site=${code}`, 'Europäische Umweltagentur']);
  }
  if (treffer?.wiki) links.push([`Gebietsbeschreibung „${treffer.name}“`, treffer.wiki, 'Wikipedia']);
  const direkt = !!treffer?.tlubn || (treffer?.vo || []).length > 0;
  if (x.layer === 'nsg') links.push(['Alle Naturschutzgebiete Thüringens mit Verordnungen', 'https://tlubn.thueringen.de/naturschutz/schutzgebiete/naturschutzgebiet', 'TLUBN']);
  const suche = `https://www.google.com/search?q=${encodeURIComponent(`${natura ? `${name} Managementplan Thüringen` : `"${name}" ${x.label} Verordnung Thüringen`}`)}`;
  dialog({
    title: `${x.label}: ${name}`,
    body: h('div', { class: 'legend-box' },
      h('p', {}, x.text),
      vo ? h('p', {}, h('strong', {}, 'Rechtsgrundlage: '), vo, datum ? ` (${datum})` : '') : null,
      natura ? h('p', {}, 'Für Natura 2000-Gebiete gelten die Erhaltungsziele der ThürNat2000ErhZVO und der Managementplan. Maßnahmen, die das Gebiet erheblich beeinträchtigen könnten, brauchen eine Verträglichkeitsprüfung (§ 34 BNatSchG).') : null,
      links.length ? h('ul', { class: 'link-list' }, links.map(([t, u, q]) => h('li', {}, h('a', { href: u, target: '_blank', rel: 'noopener' }, t), q ? h('small', { class: 'muted' }, ` · ${q}`) : null))) : null,
      !direkt && !natura ? h('p', { class: 'hint' }, 'Für dieses Gebiet ist noch kein direkter Link zum Verordnungstext hinterlegt. Die Untere Naturschutzbehörde des Landkreises schickt dir die Verordnung auf Anfrage.') : null,
      h('p', { class: 'muted small' }, h('a', { href: suche, target: '_blank', rel: 'noopener' }, natura ? 'Managementplan im Internet suchen' : 'Weitere Fundstellen im Internet suchen')),
      h('p', { class: 'hint' }, 'Verbindlich ist der amtlich veröffentlichte Text der Verordnung. Im Zweifel bei der Unteren Naturschutzbehörde des Landkreises oder beim Forstamt nachfragen.'),
    ),
    actions: [{ label: 'Schließen', value: true, primary: true }],
  });
}

/** Info zu Wasser- und Heilquellenschutzgebieten (der Dienst liefert keine Namen, deshalb Hinweise und Wege zur Verordnung) */
function zeigeWsg(x) {
  const z = x.props?.zone || '';
  dialog({
    title: x.label || x.art || 'Wasserschutzgebiet',
    body: h('div', { class: 'legend-box' },
      h('p', {}, x.text || ''),
      h('p', {}, h('strong', {}, 'Typische Auflagen für die Forstwirtschaft'), ' (Muster-Verordnung; im Einzelfall gilt die Verordnung des Gebiets):'),
      h('ul', {},
        z === 'I' ? h('li', {}, 'Zone I: Betreten und Bewirtschaften nur mit Zustimmung des Wasserversorgers.') : null,
        z.startsWith('II') && !z.startsWith('III') ? [h('li', {}, 'Kein Kahlschlag, keine Rodung, keine Neuanlage von Wegen und Rückegassen ohne Genehmigung.'), h('li', {}, 'Kein Betanken, keine Wartung und kein Abstellen von Maschinen; kein Lagern von Öl, Kraftstoff, Holzschutz- oder Pflanzenschutzmitteln.')] : null,
        h('li', {}, 'Biologisch schnell abbaubare Hydrauliköle und Kettenhaftöle verwenden; Ölbindemittel mitführen.'),
        h('li', {}, 'Keine Pflanzenschutzmittel (auch nicht an Holzpoltern) und keine Düngung ohne Genehmigung.'),
        h('li', {}, 'Holzlager- und Polterplätze möglichst außerhalb der engeren Zonen.')),
      h('p', {}, 'Name des Gebiets und Verordnung: bei der Unteren Wasserbehörde des Landkreises oder im Thüringen-Viewer (Thema Wasser).'),
      h('ul', { class: 'link-list' },
        h('li', {}, h('a', { href: 'https://tlubn.thueringen.de/', target: '_blank', rel: 'noopener' }, 'Thüringer Landesamt für Umwelt, Bergbau und Naturschutz'), h('small', { class: 'muted' }, ' · TLUBN')),
        h('li', {}, h('a', { href: 'https://thueringenviewer.thueringen.de/thviewer/', target: '_blank', rel: 'noopener' }, 'Thüringen-Viewer (Gebietsabgrenzung mit Namen)'), h('small', { class: 'muted' }, ' · GDI-Th'))),
      h('p', { class: 'hint' }, 'Die Zone wird aus dem Kartenbild des TLUBN-Dienstes bestimmt. Liegt die Fläche nahe einer Zonengrenze, bitte in der Karte (Ebene „Wasserschutzgebiete“) nachsehen.')),
    actions: [{ label: 'Schließen', value: true, primary: true }],
  });
}
