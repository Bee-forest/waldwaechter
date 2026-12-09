// Forstliche Wuchseinheiten Thüringens – amtliche Abgrenzung und Bezeichnung (Open Data ThüringenForst, dl-de/by-2-0).
// Genaue Punktabfrage in den Polygonen statt im 150-m-Raster.
// Wichtig: Das BZT-Tabellenwerk (2015) nummeriert im Osten anders als die heutige amtliche Gliederung:
//   amtlich 6.2.0 Ronneburger Schieferplatte = Tabellenwerk 10.1.0 „Unteres Vogtland“
//   amtlich 10.1.0 Unteres Vogtland          = Tabellenwerk 10.2.0 „Mittleres Vogtland“
//   amtlich 10.2.0 Oberes Vogtland           = Tabellenwerk 10.3.0 „Oberes Vogtland“
// Angezeigt wird immer die amtliche Bezeichnung; für die Baumartenempfehlung wird auf die Tabellenwerk-Nummer umgeschlüsselt.
import { toUTM32 } from './geo.js';

export const TABELLENWERK_NR = { '6.2.0': '10.1.0', '10.1.0': '10.2.0', '10.2.0': '10.3.0' };

// Schreibweisen der Open-Data-Attribute bereinigen (Leerzeichen um Bindestriche, Tippfehler)
const KORREKTUR = { 'Nordthüringsches Trias-Hügelland': 'Nordthüringisches Trias-Hügelland', 'Südthüringisches-Oberfränkisches Trias-Hügelland': 'Südthüringisch-Oberfränkisches Trias-Hügelland', 'Westhüringischer Buntsandstein': 'Westthüringischer Buntsandstein', 'Altenburg-Zeitzer Löß-Hügelland': 'Altenburg-Zeitzer Lösshügelland' };
const sauber = (s) => { const t = String(s || '').replace(/\s+-\s+/g, '-').replace(/\s+,/g, ',').replace(/\s{2,}/g, ' ').trim(); return KORREKTUR[t] || t; };

let laden = null;
function daten() {
  laden ??= fetch('data/bzt/wuchseinheiten.json').then((r) => r.json()).then((liste) => liste.map((x) => {
    const nr = x.we; const name = sauber(String(x.name).replace(/^[\d.]+\s*/, ''));
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const r of x.rings) for (const [e, n] of r) { if (e < x0) x0 = e; if (e > x1) x1 = e; if (n < y0) y0 = n; if (n > y1) y1 = n; }
    return { nr, name, gebiet: sauber(x.gebiet), rings: x.rings, bb: [x0, y0, x1, y1] };
  }));
  laden.catch(() => { laden = null; });
  return laden;
}
function inRing([e, n], ring) {
  let inn = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > n) !== (yj > n) && e < ((xj - xi) * (n - yi)) / (yj - yi) + xi) inn = !inn;
  }
  return inn;
}
/** Ringe einer Einheit (Gerade-Ungerade-Regel: Löcher und Inseln werden richtig behandelt) */
const inEinheit = (p, w) => p[0] >= w.bb[0] && p[0] <= w.bb[2] && p[1] >= w.bb[1] && p[1] <= w.bb[3] && w.rings.reduce((a, r) => a !== inRing(p, r), false);

/**
 * Amtliche Wuchseinheit am Punkt.
 * @returns {Promise<null | { nr, wuchsgebiet, wuchsgebietNr, wuchsbezirk, wuchsbezirkNr, teilwuchsbezirk, teilwuchsbezirkNr, tabellenwerkNr }>}
 */
export async function wuchseinheitAm(latlng, katalog = null) {
  const liste = await daten();
  const p = toUTM32(latlng);
  let w = liste.find((x) => inEinheit(p, x));
  if (!w) { // Grenzlage/Lücke durch Vereinfachung: nächstgelegene Einheit bis 200 m
    let best = null;
    for (const x of liste) for (const r of x.rings) for (const [e, n] of r) { const d = Math.hypot(e - p[0], n - p[1]); if (d < 200 && (!best || d < best.d)) best = { d, x }; }
    w = best?.x;
  }
  if (!w) return null;
  return beschreibe(w, liste, katalog);
}

function beschreibe(w, liste, katalog) {
  const [a, b, c] = w.nr.split('.');
  const teil = c && c !== '0';
  const bezNr = `${a}.${b}.0`;
  let bezirk = teil ? liste.find((x) => x.nr === bezNr)?.name : w.name;
  if (!bezirk && katalog?.wuchseinheiten?.[w.nr]?.name) { // z. B. 9.1.0 Frankenwald: nur im Tabellenwerk benannt
    const kn = katalog.wuchseinheiten[w.nr].name;
    const rest = (kn.startsWith(`${w.gebiet}, `) ? kn.slice(w.gebiet.length + 2) : kn).split(', ');
    bezirk = rest.length > 1 ? rest[0] : null;
  }
  return {
    nr: w.nr,
    wuchsgebiet: w.gebiet, wuchsgebietNr: a,
    wuchsbezirk: bezirk || w.name, wuchsbezirkNr: `${a}.${b}`,
    teilwuchsbezirk: teil ? w.name : null, teilwuchsbezirkNr: teil ? `${a}.${b}.${c}` : null,
    tabellenwerkNr: TABELLENWERK_NR[w.nr] || w.nr,
  };
}

const GEBIETE = { 1: 'Harz', 2: 'Nordthüringisches Trias-Hügelland', 3: 'Mitteldeutsches Trias-Berg- und Hügelland', 4: 'Thüringer Becken', 5: 'Ostthüringisches Trias-Hügelland',
  6: 'Sächsisch-Thüringisches Löss-Hügelland', 7: 'Leipziger Sandlöss-Ebene', 8: 'Thüringer Gebirge', 9: 'Frankenwald, Fichtelgebirge, Steinwald', 10: 'Vogtland',
  11: 'Südthüringisch-Oberfränkisches Trias-Hügelland', 12: 'Rhön', 13: 'Fränkische Platte', 14: 'Fränkischer Keuper und Albvorland' };
/**
 * Bezeichnung nach dem Tabellenwerk (Karten Anhang A/B) – so wie sie die Forstpraxis in Thüringen verwendet.
 * Nummern immer dreistellig wie in der Karte (z. B. 5.5.0).
 */
export function tabellenwerkBezeichnung(x, katalog) {
  if (!x) return null;
  const nr = x.tabellenwerkNr; const [a, b, c] = nr.split('.');
  const gebiet = GEBIETE[a] || x.wuchsgebiet;
  const kn = katalog?.wuchseinheiten?.[nr]?.name || '';
  const kurz = kn.replace(/\(und /, 'und ').replace(/\)/, '');
  const rest = (kurz.startsWith(`${gebiet}, `) ? kurz.slice(gebiet.length + 2) : kurz.split(', ').slice(1).join(', ')).split(', ').filter(Boolean);
  const teil = c && c !== '0';
  const bezirk = teil ? rest.slice(0, -1).join(', ') : rest.join(', ');
  return { nr, gebiet, gebietNr: a, bezirk: bezirk || x.wuchsbezirk, bezirkNr: `${a}.${b}.0`, teil: teil ? rest[rest.length - 1] : null, teilNr: teil ? nr : null,
    abweichend: nr !== x.nr ? `amtliche Gliederung heute: ${x.wuchsgebiet}, ${x.teilwuchsbezirk || x.wuchsbezirk} (${x.nr})` : null };
}

/** Kurztext, z. B. „Vogtland (10), Wuchsbezirk Oberes Vogtland (10.2)“ */
export function wuchseinheitText(x) {
  if (!x) return '';
  return `${x.wuchsgebiet} (${x.wuchsgebietNr}), Wuchsbezirk ${x.wuchsbezirk} (${x.wuchsbezirkNr})${x.teilwuchsbezirk ? `, Teilwuchsbezirk ${x.teilwuchsbezirk} (${x.teilwuchsbezirkNr})` : ''}`;
}
