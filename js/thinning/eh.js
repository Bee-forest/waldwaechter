// Entscheidungshilfe Durchforstung – Masterarbeit Beerel, Kapitel 6/7 (Stand 30.11.2026).
// 1:1-Portierung von docs/entscheidungshilfe/referenz/entscheidungshilfe.py, ohne Oberfläche.
// Alle Stammdaten kommen aus data/entscheidungshilfe/ (nicht abgetippt). Tests: node tests/entscheidungshilfe.test.mjs
//
// Festlegungen der Nutzerin (30.11.2026, Abschnitt 9 der Spezifikation):
//  1. Zählvolumen im Feldtabellen-Modus mit u = 0 (beste Bonität, vorsichtig).
//  2. Einzelrechnung automatisch, wenn Alter, Mittelhöhe hg und Grundfläche G angegeben sind; hg wird nicht geschätzt.
//  3. Japanische Lärche wie Europäische Lärche (laut baumarten.json); Pappel/Aspe/Robinie nicht unterstützt.
//  4. Gerechnet in Vfm, zusätzlich Efm angezeigt (Fichte, Lärche, Eiche × 0,8, Buche × 0,91).

export const VERSION = 'Entscheidungshilfe Stand 30.11.2026 (Masterarbeit Kap. 6/7)';
const ORDNER = './data/entscheidungshilfe/';

let D = null;

// ----------------------------------------------------------------------------- Hilfsfunktionen
/** Lineare Interpolation wie numpy.interp: außerhalb gilt der Randwert (keine Extrapolation) */
export function interp(x, xs, ys) {
  if (x <= xs[0]) return ys[0];
  if (x >= xs[xs.length - 1]) return ys[ys.length - 1];
  for (let i = 1; i < xs.length; i++) {
    if (x <= xs[i]) { const w = (x - xs[i - 1]) / (xs[i] - xs[i - 1]); return ys[i - 1] + w * (ys[i] - ys[i - 1]); }
  }
  return ys[ys.length - 1];
}
const zahl = (s) => (s === '' || s == null ? null : Number(s));

// ----------------------------------------------------------------------------- Stammdaten
/** Stammdaten aus den Dateitexten aufbauen (App: fetch, Tests: readFileSync) */
export function setzeDaten({ baumarten, reduktionsfaktoren, formhoehen, leitkurven, feldtabelle, ertragstafelnCsv }) {
  const d = {};
  d.baumarten = Object.fromEntries(baumarten.baumarten.map((b) => [b.baumart, b]));
  d.baumartenListe = baumarten.baumarten;
  d.leitbaumart = baumarten.leitbaumart_je_gruppe;
  d.rf = reduktionsfaktoren; d.fh = formhoehen; d.lk = leitkurven;
  d.feld = new Map(feldtabelle.felder.map((f) => [`${f.gruppe}|${f.hoehenklasse}|${f.bstufe}|${f.szenario}`, f.zielmenge]));
  // Ertragstafeln (Langformat, Semikolon)
  const zeilen = ertragstafelnCsv.replace(/^﻿/, '').split(/\r?\n/).filter((z) => z.trim());
  const kopf = zeilen[0].split(';');
  const raw = new Map(); d.konv = {};
  for (const z of zeilen.slice(1)) {
    const w = z.split(';'); const r = Object.fromEntries(kopf.map((k, i) => [k, w[i] ?? '']));
    const t = r.Tafel; d.konv[t] = r['LjZ-Zuordnung'];
    if (!raw.has(t)) raw.set(t, new Map());
    const bl = raw.get(t);
    if (!bl.has(r['Bonität'])) bl.set(r['Bonität'], []);
    bl.get(r['Bonität']).push(Object.fromEntries(['Alter', 'ho', 'hg', 'dg', 'G', 'V', 'N', 'LjZ'].map((k) => [k, zahl(r[k])])));
  }
  d.T = {}; d.hokey = {};
  for (const [t, bl] of raw) {
    const L = [];
    for (const [b, rows] of bl) {
      rows.sort((x, y) => x.Alter - y.Alter);
      const full = rows.filter((x) => ['hg', 'G', 'V', 'N', 'dg'].every((k) => x[k] != null));
      const lz = rows.filter((x) => x.LjZ != null).map((x) => [x.Alter, x.LjZ]);
      L.push({ lab: b, rows: full, lz });
    }
    d.hokey[t] = L.every((B) => B.rows.every((x) => x.ho != null)) ? 'ho' : 'hg';
    // Bonitätsblöcke nach hg im Alter 100 absteigend: u = 0 beste, u = 1 schlechteste Bonität
    const hg100 = (B) => interp(100, B.rows.map((x) => x.Alter), B.rows.map((x) => x.hg));
    L.sort((A, B) => hg100(B) - hg100(A));
    d.T[t] = L;
  }
  D = d;
  return d;
}
export async function ladeDaten(ordner = ORDNER) {
  if (D) return D;
  const holen = async (n, text = false) => { const r = await fetch(ordner + n); if (!r.ok) throw new Error(`Stammdaten ${n} fehlen`); return text ? r.text() : r.json(); };
  const [baumarten, reduktionsfaktoren, formhoehen, leitkurven, feldtabelle, ertragstafelnCsv] = await Promise.all([
    holen('baumarten.json'), holen('reduktionsfaktoren.json'), holen('formhoehen.json'), holen('leitkurven.json'), holen('feldtabelle.json'), holen('ertragstafeln.csv', true)]);
  return setzeDaten({ baumarten, reduktionsfaktoren, formhoehen, leitkurven, feldtabelle, ertragstafelnCsv });
}
export const daten = () => { if (!D) throw new Error('Stammdaten der Entscheidungshilfe nicht geladen'); return D; };

// ----------------------------------------------------------------------------- Ertragstafel
/** Zugriff auf eine Ertragstafel mit stetiger Bonitätsposition u (0 = beste … 1 = schlechteste) */
export class Tafel {
  constructor(name, d = daten()) { this.d = d; this.t = name; this.L = d.T[name]; if (!this.L) throw new Error(`Ertragstafel ${name} fehlt`); }
  _pair(u) { const n = this.L.length; const x = u * (n - 1); const i = Math.min(Math.floor(x), n - 2); return [i, x - i]; }
  _at(B, a, k) { return interp(a, B.rows.map((x) => x.Alter), B.rows.map((x) => x[k])); }
  wert(u, a, k) { const [i, w] = this._pair(u); return (1 - w) * this._at(this.L[i], a, k) + w * this._at(this.L[i + 1], a, k); }
  altersbereich(u) {
    const [i] = this._pair(u); const A = this.L[i], B = this.L[i + 1];
    return [Math.max(A.rows[0].Alter, B.rows[0].Alter), Math.min(A.rows[A.rows.length - 1].Alter, B.rows[B.rows.length - 1].Alter)];
  }
  /** Formel 1: u, bei dem die Tafelhöhe (Standard hg) im Alter a gleich h ist; begrenzt auf 0…1 */
  bonitaet(h, a, key = 'hg') {
    const f = (u) => this.wert(u, a, key);
    if (h >= f(0)) return 0;
    if (h <= f(1)) return 1;
    let lo = 0, hi = 1;
    for (let k = 0; k < 50; k++) { const m = (lo + hi) / 2; if (f(m) > h) lo = m; else hi = m; }
    return (lo + hi) / 2;
  }
  alterAusHoehe(u, h, key) {
    let [lo, hi] = this.altersbereich(u); const f = (a) => this.wert(u, a, key);
    if (h < f(lo) || h > f(hi)) return null;
    for (let k = 0; k < 60; k++) { const m = (lo + hi) / 2; if (f(m) < h) lo = m; else hi = m; }
    return (lo + hi) / 2;
  }
  /** Σ laufender Zuwachs über a … a+jahre, jahresgenau je Tafelperiode (Zuordnung 'Ende' bzw. 'Anfang') */
  _zuwachsBlock(B, a, jahre) {
    const lz = B.lz; const xs = lz.map(([x]) => x); const ende = this.d.konv[this.t] === 'Ende'; const per = [];
    lz.forEach(([x, v], j) => {
      if (ende) { const s = j > 0 ? xs[j - 1] : x - (xs[1] - xs[0]); per.push([s, x, v]); }
      else { const e = j + 1 < xs.length ? xs[j + 1] : x + (x - xs[j - 1]); per.push([x, e, v]); }
    });
    let z = 0; const t0 = a, t1 = a + jahre;
    for (const [s, e, v] of per) z += Math.max(0, Math.min(e, t1) - Math.max(s, t0)) * v;
    if (t0 < per[0][0]) z += (Math.min(per[0][0], t1) - t0) * per[0][2];
    const l = per[per.length - 1];
    if (t1 > l[1]) z += (t1 - Math.max(l[1], t0)) * l[2];
    return z;
  }
  zuwachs(u, a, jahre = 10) { const [i, w] = this._pair(u); return (1 - w) * this._zuwachsBlock(this.L[i], a, jahre) + w * this._zuwachsBlock(this.L[i + 1], a, jahre); }
}

// ----------------------------------------------------------------------------- Formeln
/** f_BA(B°): Reduktionsfaktor nach Volumenschlussgrad = B° (IFE/ORZ 1986) */
export function reduktionsfaktor(tafel, B) {
  const d = daten(); const zeile = d.rf.zeile_je_tafel[tafel] ?? 'GFI';
  return interp(B, d.rf.B_stuetzstellen, d.rf.faktoren[zeile]);
}
/** Grundflächenleitkurve (FA_035 Anlage 10), Eingang Oberhöhe ho */
export function leitwert(kurve, ho) {
  const k = daten().lk[kurve];
  if ('wie' in k) return leitwert(k.wie, ho) * k.faktor;
  if (ho < k.unter) return k.wert_unter;
  if (k.ab != null && ho >= k.ab) return k.wert_ab;
  return k.koeff_aufsteigend.reduce((s, c, i) => s + c * ho ** i, 0);
}
export function formhoehe(tafel, h) {
  const fh = daten().fh; const col = fh.formhoehe_m[fh.spalte_je_tafel[tafel] ?? tafel];
  const hs = [], ys = [];
  fh.hoehen_m.forEach((x, i) => { if (col[i] != null) { hs.push(x); ys.push(col[i]); } });
  return interp(h, hs, ys);
}

export const N_SZENARIO = { 1: 1.10, 2: 0.60, 3: 0.50 };   // Formel 4
const H_MAX = (nadel) => (nadel ? 80 : 55);                // Formel 6, Vfm/ha je Jahrzehnt
export const MAX_JE_EINGRIFF = 50;                         // Formel 7/9
export const MIN_G = 0.5;                                  // Formel 12, m²/ha je Jahrzehnt
export const MAX_JE_PUNKT = 3;
export const RASTER = { abstand: 25, abstandSz3: 12.5, pruefkreis: 10, ausweichen: 15 };

/** Formeln 4–6: Zielmenge je Jahrzehnt (Vfm/ha) */
export function regel(G, Get, VdurchG, Z10, B, szenario, LW, nadel) {
  const N = N_SZENARIO[szenario] * Z10;
  const E1 = G > LW ? Math.max(N, (G - LW) * VdurchG) : N * G / LW; // Formel 5
  const H = H_MAX(nadel) * Math.min(1, B / 0.8);                  // Formel 6
  return Math.min(E1, H);
}

// ----------------------------------------------------------------------------- Baumarten
export const baumart = (name) => daten().baumarten[name] || null;
export const baumartenListe = () => daten().baumartenListe;
/** Baumarten ohne Ertragstafel (Festlegung 3): nicht unterstützt */
export const NICHT_UNTERSTUETZT = /pappel|aspe|zitterpappel|robinie|akazie/i;
/**
 * Name aus Waldverzeichnis/Eingabe auf eine Baumart aus baumarten.json abbilden.
 * Nur eindeutige Kurzformen; alles andere muss die Nutzerin aus der Liste wählen (gibt null zurück).
 */
export function baumartZuordnen(name) {
  const a = String(name || '').trim();
  if (!a) return null;
  if (baumart(a)) return a;
  const n = a.toLowerCase();
  const exakt = baumartenListe().find((b) => b.baumart.toLowerCase() === n);
  if (exakt) return exakt.baumart;
  if (NICHT_UNTERSTUETZT.test(n)) return null;
  const kurz = [[/^(gemeine |gewöhnliche |rot)?fichte$/, 'Fichte'], [/^(weiß|weiss)?tanne$/, 'Weißtanne'], [/^douglas/, 'Douglasie'], [/^(gemeine |wald)?kiefer$/, 'Kiefer'],
    [/^(europäische |europaeische )?lärche$|^laerche$/, 'Europäische Lärche'], [/^japan/, 'Japanische Lärche'], [/^trauben/, 'Traubeneiche'], [/^stiel/, 'Stieleiche'], [/^rot-?eiche$/, 'Roteiche'],
    [/^(rot)?buche$/, 'Buche'], [/^hainbuche$/, 'Hainbuche'], [/^(winter|sommer)?linde$/, 'Linde'], [/^(berg)?ahorn$/, 'Bergahorn'], [/^(gemeine )?esche$/, 'Esche'], [/^(berg)?ulme$/, 'Bergulme'],
    [/^(vogel)?kirsche$/, 'Vogelkirsche'], [/^elsbeere$/, 'Elsbeere'], [/^(sand|hänge)?birke$/, 'Sandbirke'], [/^eberesche$/, 'Eberesche'], [/^(rot|schwarz)?erle$/, 'Roterle']];
  for (const [re, ba] of kurz) if (re.test(n) && baumart(ba)) return ba;
  return null;
}
export const gruppe = (name) => baumart(name)?.gruppe ?? null;

// ----------------------------------------------------------------------------- Modus Feldtabelle
export const BSTUFEN = ['<0,5', '0,5', '0,6', '0,7', '0,8', '0,9', '1,0', '1,1', '>=1,2'];
export const hoehenklasse = (ho) => (ho < 25 ? '<25' : ho < 30 ? '25-30' : '>=30');
export function bstufe(B) {
  if (B < 0.5) return '<0,5';
  if (B >= 1.2) return '>=1,2';
  // wie Python: floor(round((B − 0,5)·10, 9))
  return BSTUFEN[1 + Math.floor(Math.round((B - 0.5) * 10 * 1e9) / 1e9)];
}
export function zielmengeFeld(name, ho, B, szenario) {
  const g = gruppe(name);
  return daten().feld.get(`${g}|${hoehenklasse(ho)}|${bstufe(B)}|${Number(szenario)}`) ?? null;
}

// ----------------------------------------------------------------------------- Modus Einzelrechnung
/** Formeln 1–6 mit den Werten des Bestandes. V optional (sonst G · Formhöhe(hg)), B optional (sonst G / G_ET) */
export function zielmengeEinzel(name, alter, hg, ho, G, szenario, V = null, B = null) {
  const ba = baumart(name); const t = ba.ertragstafel; const tf = new Tafel(t);
  const u = tf.bonitaet(hg, alter, 'hg');                                   // Formel 1
  const [lo, hi] = tf.altersbereich(u); const ac = Math.min(Math.max(alter, lo), hi);
  const Get = tf.wert(u, ac, 'G');
  const Brech = G / Get;                                                   // Formel 2
  const f = reduktionsfaktor(t, Brech);
  const Z10 = tf.zuwachs(u, alter) * f;                                    // Formel 3
  const LW = leitwert(ba.leitkurve_einzelrechnung, ho);
  const Vv = V == null ? G * formhoehe(t, hg) : V;
  const Bh = B != null ? B : Brech;
  const E = regel(G, Get, Vv / G, Z10, Bh, Number(szenario), LW, ba.nadelholz);
  return { u, G_ET: Get, B: Brech, f_BA: f, Z10, LW, V: Vv, zielmenge: E };
}

// ----------------------------------------------------------------------------- Eingriffe
/** Kapitel 6.4.1: Anzahl, Abstand und Menge des ersten Eingriffs (Formel 7) */
export function eingriffe(zielmenge) {
  const E = zielmenge < 40 ? 1 : zielmenge < 100 ? 2 : 3;
  return { anzahl: E, abstandJahre: 10 / E, menge1: Math.min(MAX_JE_EINGRIFF, zielmenge / E) };
}
/** Formel 9 */
export const mengeFolgeeingriff = (zielmenge, bisherGezaehlt, verbleibend) => Math.min(MAX_JE_EINGRIFF, Math.max(0, (zielmenge - bisherGezaehlt) / verbleibend));
export const rasterAbstand = (sz) => (Number(sz) === 3 ? RASTER.abstandSz3 : RASTER.abstand);
/** Festlegung 6.1: einschichtig 100 % aus der Hauptklasse, sonst 60/20/20 */
export function klassenanteile(szenario, schichtung) {
  const haupt = { 1: 'dick', 2: 'mittel', 3: 'duenn' }[Number(szenario)];
  if (schichtung === 'einschichtig') return { [haupt]: 1 };
  return Object.fromEntries(['duenn', 'mittel', 'dick'].map((k) => [k, k === haupt ? 0.6 : 0.2]));
}

// ----------------------------------------------------------------------------- Zählvolumen
export const STUFEN = [[7, 15], [15, 25], [25, 35], [35, 50]]; // nach Augenmaß; ab 50 cm gemessen
export const STUFEN_INFO = STUFEN.map(([von, bis], id) => ({ id, name: `${von}–${bis} cm`, von, bis, klasse: bis <= 25 ? 'duenn' : 'mittel' }));
export const KLASSE_NAME = { duenn: 'dünn', mittel: 'mittel', dick: 'dick' };
export const KLASSE_REF_BHD = { duenn: 16, mittel: 37.5, dick: 60 }; // nur zur Priorisierung der Klassen

/** Formeln 10/11: v(d) = π/4·(d/100)²·FH(h(d)·k_h), h(d) = hg der Tafel im Alter mit dg = d */
export class Zaehlvolumen {
  constructor(tafel, u, kh = 1) { this.t = tafel; this.tf = new Tafel(tafel); this.u = u; this.kh = kh; }
  _alterBeiDg(dd) {
    let [lo, hi] = this.tf.altersbereich(this.u);
    if (this.tf.wert(this.u, lo, 'dg') >= dd) return lo;
    if (this.tf.wert(this.u, hi, 'dg') <= dd) return hi;
    for (let k = 0; k < 50; k++) { const m = (lo + hi) / 2; if (this.tf.wert(this.u, m, 'dg') < dd) lo = m; else hi = m; }
    return (lo + hi) / 2;
  }
  hoehe(dd) { return this.tf.wert(this.u, this._alterBeiDg(dd), 'hg') * this.kh; }
  volumen(dd) { return Math.PI / 4 * (dd / 100) ** 2 * formhoehe(this.t, this.hoehe(dd)); }
  /** Angesprochener Baum: Volumen an der Stufenobergrenze (15/25/35/50 cm) */
  fuerStufe(i) { return this.volumen(STUFEN[i][1]); }
  toJSON() { return { tafel: this.t, u: this.u, kh: this.kh }; }
}
/** Formel 12: angesprochene Bäume mit der Stufenuntergrenze (7/15/25/35 cm), gemessene mit BHD */
export function grundflaecheMindestnutzung(stufe = null, bhd = null) {
  const dd = bhd != null && stufe == null ? bhd : STUFEN[stufe][0];
  return Math.PI / 4 * (dd / 100) ** 2;
}
/** Ohne Alter/hg (Feldtabellen-Modus): u = uStandard (Festlegung 1: u = 0) */
export function zaehlvolumenFuerBestand(name, alter = null, hg = null, uStandard = 0) {
  const t = baumart(name).ertragstafel; const tf = new Tafel(t);
  if (alter == null || hg == null) return new Zaehlvolumen(t, uStandard, 1);
  const u = tf.bonitaet(hg, alter, 'hg');
  const [lo, hi] = tf.altersbereich(0); const a0 = Math.min(Math.max(alter, lo), hi);
  const kh = Math.max(1, hg / tf.wert(0, a0, 'hg'));                      // Formel 11
  return new Zaehlvolumen(t, u, kh);
}

// ----------------------------------------------------------------------------- Efm (Festlegung 4)
/** Umrechnung Vfm → Efm nach Ertragstafel (Skript Forsteinrichtung); andere Tafeln: keine Umrechnung hinterlegt */
const EFM_FAKTOR = { Fichte: 0.8, 'Europäische Lärche': 0.8, Eiche: 0.8, 'Rot-Eiche': 0.8, Buche: 0.91 };
export const efmFaktor = (name) => EFM_FAKTOR[baumart(name)?.ertragstafel] ?? null;

// ----------------------------------------------------------------------------- Hilfen für Stufen/BHD
/** Zählstufe zu einem BHD unter 50 cm (genau 50 cm gehört noch zur Stufe 35–50) */
export function stufeZuBhd(bhd) {
  if (!(bhd >= STUFEN[0][0]) || bhd > 50) return null;
  const i = STUFEN.findIndex(([, bis]) => bhd < bis);
  return i < 0 ? STUFEN.length - 1 : i;
}
export const klasseAusBhd = (bhd) => (!(bhd >= STUFEN[0][0]) ? null : bhd <= 25 ? 'duenn' : bhd <= 50 ? 'mittel' : 'dick');
/** Grundfläche eines gezählten Baums (m²): Stufe → Untergrenze, sonst gemessener BHD */
export function grundflaecheBaum(b) {
  if (b.klasse !== 'dick' && b.stufe != null) return grundflaecheMindestnutzung(Number(b.stufe));
  const d = Number(b.bhd);
  return d > 0 ? Math.PI / 4 * (d / 100) ** 2 : 0;
}
export const mindestnutzungErfuellt = (gezaehltG, flaecheHa) => gezaehltG >= MIN_G * flaecheHa - 1e-12;

// ----------------------------------------------------------------------------- Planung (alles, was die App anzeigt)
/** Zählvolumen-Objekt aus der gespeicherten Planung */
export const zvAus = (pl) => new Zaehlvolumen(pl.zv.tafel, pl.zv.u, pl.zv.kh);
/** Zählvolumen eines Baums mit gemessenem BHD (dicke Bäume, ab 50 cm) */
export const zaehlvolumenBhd = (pl, bhd) => zvAus(pl).volumen(bhd);

/**
 * Planung eines Eingriffs.
 * f: { art, ho, b, sz, schichtung, flaecheHa, eingriffNr, bisherGezaehltHa, zielmengeVorgabe?, alter?, hg?, G?, V? }
 * Einzelrechnung, wenn Alter, hg und G angegeben sind (Festlegung 2); sonst Feldtabelle.
 * Im Folgeeingriff gilt die Zielmenge des ersten Eingriffs weiter (zielmengeVorgabe).
 */
export function planung({ art, ho, b, sz, schichtung = 'einschichtig', flaecheHa, eingriffNr = 1, bisherGezaehltHa = 0, zielmengeVorgabe = null, alter = null, hg = null, G = null, V = null }) {
  const ba = baumart(art);
  if (!ba) return { feld: null, fehler: 'baumart', art };
  const einzelMoeglich = alter > 0 && hg > 0 && G > 0;
  let modus, zielmenge, einzel = null;
  if (einzelMoeglich) {
    einzel = zielmengeEinzel(art, Number(alter), Number(hg), Number(ho), Number(G), Number(sz), V > 0 ? Number(V) : null);
    modus = 'einzel'; zielmenge = einzel.zielmenge;
  } else {
    modus = 'feld'; zielmenge = zielmengeFeld(art, ho, b, sz);
  }
  if (zielmengeVorgabe != null && eingriffNr > 1) zielmenge = zielmengeVorgabe;
  const g = ba.gruppe, hk = hoehenklasse(ho), bs = bstufe(modus === 'einzel' ? einzel.B : b);
  if (zielmenge == null) return { feld: null, fehler: 'feld', gruppe: g, hoehenklasse: hk, bstufe: bs, szenario: Number(sz) };
  const ei = eingriffe(zielmenge);
  const E = ei.anzahl;
  const mengeHa = eingriffNr <= 1 ? ei.menge1 : mengeFolgeeingriff(zielmenge, bisherGezaehltHa, Math.max(1, E - eingriffNr + 1));
  const zv = modus === 'einzel' ? zaehlvolumenFuerBestand(art, Number(alter), Number(hg)) : zaehlvolumenFuerBestand(art, null, null, 0);
  const stufen = STUFEN_INFO.map((s) => ({ ...s, v: zv.fuerStufe(s.id) }));
  const vKlasse = Object.fromEntries(Object.entries(KLASSE_REF_BHD).map(([k, d]) => [k, zv.volumen(d)]));
  const anteile = klassenanteile(sz, schichtung);
  const reihenfolge = Object.entries(anteile).sort((x, y) => y[1] - x[1]).map(([k]) => k);
  return {
    methode: 'eh', version: VERSION, modus, einzel,
    art, gruppe: g, ertragstafel: ba.ertragstafel, nadelholz: ba.nadelholz,
    hoehenklasse: hk, bstufe: bs, szenario: Number(sz), schichtung,
    feld: { gruppe: g, hoehenklasse: hk, bstufe: bs, szenario: Number(sz), zielmenge },
    zielmenge, eingriffe: E, eingriffNr, abstandJahre: ei.abstandJahre,
    mengeHa, budget: mengeHa * flaecheHa, flaecheHa, bisherGezaehltHa,
    anteile, hauptklasse: reihenfolge[0], reihenfolge,
    zv: zv.toJSON(), stufen, vKlasse, kleinstesStufenVolumen: Math.min(...stufen.map((s) => s.v)),
    obergrenzeBestand: MAX_JE_EINGRIFF * flaecheHa, mindestG: MIN_G * flaecheHa,
    letzterEingriff: eingriffNr >= E, rasterAbstand: rasterAbstand(sz),
    efmFaktor: efmFaktor(art),
  };
}

// ----------------------------------------------------------------------------- Mengenzähler (je Eingriff)
const KLASSEN = ['duenn', 'mittel', 'dick'];
/**
 * Mengenzähler eines Eingriffs (Kapitel 6.4.2, Klasse Mengenzaehler der Referenz) mit Speicher- und Rückgängig-Funktion.
 * Die Sperre „gezählt + v ≤ Budget“ ist die einzige Stelle, an der Bäume hinzukommen – auch beim Laden (ausJSON).
 */
export class Zaehler {
  constructor({ budget, punkte, anteile, vKlasse, obergrenze = null, maxJePunkt = MAX_JE_PUNKT }) {
    this.budget = budget; this.obergrenze = obergrenze ?? budget; this.maxJePunkt = maxJePunkt;
    this.mindest = false; this.punkte = punkte; this.anteile = anteile; this.vk = vKlasse;
    this.baeume = []; this.defizit = Object.fromEntries(Object.keys(anteile).map((k) => [k, 0]));
    this.angekommen = []; this.nr = 0;
  }
  get gezaehlt() { return this.baeume.reduce((a, b) => a + b.v, 0); }
  get rest() { return Math.max(0, this.budget - this.gezaehlt); }
  /** Budget; bei der Mindestnutzung insgesamt höchstens 50 Vfm/ha × Fläche */
  get grenze() { return this.mindest ? Math.max(this.budget, this.obergrenze) : this.budget; }
  amPunkt(punkt) { return punkt == null ? 0 : this.baeume.filter((b) => b.punkt === punkt).length; }
  grundflaecheGezaehlt() { return this.baeume.reduce((a, b) => a + grundflaecheBaum(b), 0); }
  /** 'menge' | 'punkt' | null */
  sperre(v, punkt = null) {
    if (!(v > 0) || this.gezaehlt + v > this.grenze + 1e-9) return 'menge';
    if (punkt != null && this.amPunkt(punkt) >= this.maxJePunkt) return 'punkt';
    return null;
  }
  darfAuszeichnen(v, punkt = null) { return this.sperre(v, punkt) === null; }
  /** Baum melden (Schritt 3): angenommen nur, wenn gezählt + v ≤ Budget; Defizit der Klasse −= v */
  auszeichnen(baum) {
    const v = Number(baum.v);
    if (!this.darfAuszeichnen(v, baum.punkt ?? null)) return null;
    const b = { ...baum, v, id: baum.id || `b${++this.nr}`, t: baum.t || Date.now() };
    this.baeume.push(b);
    if (b.klasse in this.defizit) this.defizit[b.klasse] -= v;
    return b;
  }
  rueckgaengig(id) {
    const i = this.baeume.findIndex((b) => b.id === id);
    if (i < 0) return null;
    const [b] = this.baeume.splice(i, 1);
    if (b.klasse in this.defizit) this.defizit[b.klasse] += b.v;
    return b;
  }
  /** Schritt 1: Zuteilung = (Budget − gezählt) / verbleibende Punkte inkl. aktuellem; Defizit_k += Zuteilung · Anteil_k */
  ankunft(punktId, j) {
    if (this.angekommen.includes(punktId)) return this.vorschlag(punktId);
    const zut = (this.budget - this.gezaehlt) / Math.max(1, this.punkte - j + 1);
    for (const [k, s] of Object.entries(this.anteile)) this.defizit[k] += zut * s;
    this.angekommen.push(punktId);
    return this.vorschlag(punktId);
  }
  /** Eine Klasse vorschlagen (Schritt 2) oder null = weiter zum nächsten Punkt */
  static _klasse(defizit, vk, gez, budget, jePunkt) {
    if (jePunkt >= MAX_JE_PUNKT) return null;
    let k = null;
    for (const c of Object.keys(defizit)) if (k == null || defizit[c] / vk[c] > defizit[k] / vk[k]) k = c;
    if (k == null || defizit[k] < 0.5 * vk[k] || gez + vk[k] > budget + 1e-9) return null;
    return k;
  }
  vorschlagKlasse(punkt = null) { return Zaehler._klasse(this.defizit, this.vk, this.gezaehlt, this.budget, this.amPunkt(punkt)); }
  /**
   * Vorschau „Hier etwa n Bäume …“: Schritt 2 wiederholt, als ob jeweils ein Baum mit v_ref der Klasse ausgezeichnet würde
   * (nach jedem Baum wird der Vorschlag neu bestimmt, wie in der Referenz) – höchstens 3 Bäume je Punkt.
   */
  vorschlag(punkt = null) {
    const d = { ...this.defizit }, n = {};
    let gez = this.gezaehlt, je = this.amPunkt(punkt);
    for (;;) {
      const k = Zaehler._klasse(d, this.vk, gez, this.budget, je);
      if (!k) break;
      n[k] = (n[k] || 0) + 1; d[k] -= this.vk[k]; gez += this.vk[k]; je++;
    }
    return KLASSEN.filter((k) => n[k]).map((k) => ({ klasse: k, anzahl: n[k] }));
  }
  kopie() {
    const z = new Zaehler({ budget: this.budget, punkte: this.punkte, anteile: this.anteile, vKlasse: this.vk, obergrenze: this.obergrenze, maxJePunkt: this.maxJePunkt });
    z.mindest = this.mindest; z.baeume = this.baeume.map((b) => ({ ...b })); z.defizit = { ...this.defizit }; z.angekommen = [...this.angekommen]; z.nr = this.nr;
    return z;
  }
  /** Vorschau: welche der noch anzulaufenden Punkte bekommen nach der Menge keinen Baum? (nach jedem Punkt neu gerechnet) */
  leerePunkte(ids) {
    const z = this.kopie(), leer = new Set();
    for (const id of ids) {
      if (z.angekommen.includes(id)) continue;
      const vs = z.ankunft(id, z.angekommen.length + 1);
      if (!vs.length) { leer.add(id); continue; }
      for (const { klasse, anzahl } of vs) for (let i = 0; i < anzahl; i++) z.auszeichnen({ v: z.vk[klasse], klasse, punkt: id });
    }
    return leer;
  }
  toJSON() { return { methode: 'eh', mindest: this.mindest, budget: this.budget, punkte: this.punkte, anteile: this.anteile, vKlasse: this.vk, baeume: this.baeume, defizit: this.defizit, angekommen: this.angekommen, nr: this.nr }; }
  /** Gespeicherten Stand laden – Budget und Obergrenze kommen aus dem Plan, jeder Baum durchläuft erneut die Sperre */
  static ausJSON(o, budgetVorgabe = null, obergrenzeVorgabe = null) {
    const budget = budgetVorgabe ?? o.budget;
    // abgeschlossene Eingriffe der alten Fassung 4 (Haupt-/Nebenklasse) weiter anzeigen können
    const anteile = o.anteile || (o.hauptklasse ? { [o.hauptklasse]: o.anteilHaupt ?? 1, ...(o.nebenklasse ? { [o.nebenklasse]: 1 - (o.anteilHaupt ?? 1) } : {}) } : { mittel: 1 });
    const z = new Zaehler({ budget, punkte: o.punkte, anteile, vKlasse: o.vKlasse || {}, obergrenze: obergrenzeVorgabe ?? budget });
    z.mindest = !!o.mindest; z.nr = o.nr || 0;
    for (const b of o.baeume || []) z.auszeichnen(b);
    z.defizit = { ...z.defizit, ...(o.defizit || {}) };
    z.angekommen = [...(o.angekommen || [])];
    return z;
  }
}
