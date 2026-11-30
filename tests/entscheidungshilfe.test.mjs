// Tests der Entscheidungshilfe (node tests/entscheidungshilfe.test.mjs)
// 1) alle 86 Fälle aus docs/entscheidungshilfe/referenz/testfaelle.json auf ±0,01
// 2) Zwischenwerte der Einzelrechnung, Zählvolumen, Eingriffe
// 3) Mengenzähler-Abläufe Schritt für Schritt gegen die Python-Referenz (entscheidungshilfe_mengenzaehler_ref.json)
import { readFileSync } from 'node:fs';
import * as E from '../js/thinning/eh.js';

const lies = (p, text = false) => { const s = readFileSync(new URL(p, import.meta.url), 'utf8'); return text ? s : JSON.parse(s); };
const ord = '../data/entscheidungshilfe/';
E.setzeDaten({
  baumarten: lies(ord + 'baumarten.json'), reduktionsfaktoren: lies(ord + 'reduktionsfaktoren.json'), formhoehen: lies(ord + 'formhoehen.json'),
  leitkurven: lies(ord + 'leitkurven.json'), feldtabelle: lies(ord + 'feldtabelle.json'), ertragstafelnCsv: lies(ord + 'ertragstafeln.csv', true),
});

let ok = 0, fehler = 0;
const nah = (name, ist, soll, tol = 0.01) => {
  const pass = typeof soll === 'number' ? Number.isFinite(ist) && Math.abs(ist - soll) <= tol : JSON.stringify(ist) === JSON.stringify(soll);
  if (pass) ok++; else { fehler++; console.log(`FEHLER ${name}: ist ${JSON.stringify(ist)}, soll ${JSON.stringify(soll)}`); }
};

// ---------- 1) Abnahme: 86 Fälle ----------
const J = lies('../docs/entscheidungshilfe/referenz/testfaelle.json');
let faelle = 0;
for (const c of J.faelle) {
  const e = c.eingabe, w = c.erwartet, n = c.name || c.typ;
  faelle++;
  if (c.typ === 'einzelrechnung') {
    const r = E.zielmengeEinzel(e.baumart, e.alter, e.hg, e.ho, e.G, e.szenario, e.V ?? null);
    for (const [k, v] of Object.entries(w)) nah(`${n} ${k}`, r[k], v, k === 'u' || k === 'B' || k === 'f_BA' ? 0.001 : 0.01);
  } else if (c.typ === 'feldtabelle') {
    nah(`${n}`, E.zielmengeFeld(e.baumart, e.ho, e.B, e.szenario), w.zielmenge);
  } else if (c.typ === 'eingriffe') {
    const r = E.eingriffe(e.zielmenge);
    nah(`${n} anzahl`, r.anzahl, w.anzahl); nah(`${n} abstand`, r.abstandJahre, w.abstand_jahre); nah(`${n} menge_1`, r.menge1, w.menge_1);
  } else if (c.typ === 'folgeeingriff') {
    nah(n, E.mengeFolgeeingriff(e.zielmenge, e.bisher_gezaehlt, e.verbleibende_eingriffe), w.menge);
  } else if (c.typ === 'zaehlvolumen') {
    const zv = E.zaehlvolumenFuerBestand(e.baumart, e.alter, e.hg);
    w.stufen.forEach((v, i) => nah(`${n} Stufe ${i}`, zv.fuerStufe(i), v));
    nah(`${n} 55 cm`, zv.volumen(55), w.bhd55); nah(`${n} 70 cm`, zv.volumen(70), w.bhd70);
  } else { fehler++; console.log('Unbekannter Typ', c.typ); }
}

// ---------- 2) Spezifikation: Prüfwerte, Regeln ----------
const bsp = E.zielmengeEinzel('Fichte', 70, 26.1, 28.5, 33.0, 2, 430);
nah('6.5 u', bsp.u, 0.235, 0.001); nah('6.5 E_ziel', bsp.zielmenge, 63.67);
nah('B°-Stufen', [0.49, 0.5, 0.59, 0.6, 0.7, 1.19, 1.2].map(E.bstufe), ['<0,5', '0,5', '0,5', '0,6', '0,7', '1,1', '>=1,2']);
nah('Höhenklassen', [24.9, 25, 29.99, 30].map(E.hoehenklasse), ['<25', '25-30', '25-30', '>=30']);
nah('Klassenanteile einschichtig', E.klassenanteile(1, 'einschichtig'), { dick: 1 });
nah('Klassenanteile zweischichtig', E.klassenanteile(3, 'zweischichtig'), { duenn: 0.6, mittel: 0.2, dick: 0.2 });
nah('Raster', [1, 2, 3].map(E.rasterAbstand), [25, 25, 12.5]);
nah('Grundfläche Stufe 1', E.grundflaecheMindestnutzung(1), Math.PI / 4 * 0.15 ** 2, 1e-9);
// Feldtabellen-Modus: Zählvolumen mit u = 0 (Festlegung 1), Vergleich mit vorberechneter Tabelle
const zvTab = lies('../docs/entscheidungshilfe/daten/zaehlvolumen_tabelle.csv', true).trim().split(/\r?\n/).slice(1).map((z) => z.split(';'));
let tabN = 0;
for (const [tafel, u, art, bhd, , , vol] of zvTab) {
  const zv = new E.Zaehlvolumen(tafel, Number(u.replace(',', '.')), 1);
  const d = Number(bhd);
  const v = art === 'Stufe' ? zv.fuerStufe(E.STUFEN.findIndex(([, b]) => b === d)) : zv.volumen(d);
  nah(`Zählvolumentabelle ${tafel} u=${u} ${bhd}`, v, Number(vol.replace(',', '.')), 0.0011); tabN++;
}
// Planung
const pl = E.planung({ art: 'Fichte', ho: 27.5, b: 0.75, sz: 2, schichtung: 'einschichtig', flaecheHa: 0.5 });
nah('Planung Feld Modus', pl.modus, 'feld'); nah('Planung Feld Zielmenge', pl.zielmenge, 55.8); nah('Planung Feld M1', pl.mengeHa, 27.9); nah('Planung Budget', pl.budget, 13.95);
nah('Planung u = 0', pl.zv.u, 0);
const pe = E.planung({ art: 'Fichte', ho: 28.5, b: 0.7, sz: 2, schichtung: 'zweischichtig', flaecheHa: 1, alter: 70, hg: 26.1, G: 33, V: 430 });
nah('Planung Einzel Modus', pe.modus, 'einzel'); nah('Planung Einzel Zielmenge', pe.zielmenge, 63.67); nah('Planung Einzel Stufe 3', pe.stufen[3].v, 3.0901);
const pf = E.planung({ art: 'Fichte', ho: 27.5, b: 0.75, sz: 2, flaecheHa: 0.5, eingriffNr: 2, bisherGezaehltHa: 26.8, zielmengeVorgabe: 55.8 });
nah('Planung Folgeeingriff', pf.mengeHa, 29.0);
nah('Baumart zuordnen', ['Fichte', 'Eiche', 'Lärche', 'Tanne', 'Pappel', 'Robinie', 'Ahorn', 'Strobe'].map(E.baumartZuordnen), ['Fichte', null, 'Europäische Lärche', 'Weißtanne', null, null, 'Bergahorn', null]);
nah('Efm-Faktor', ['Fichte', 'Buche', 'Kiefer', 'Japanische Lärche'].map(E.efmFaktor), [0.8, 0.91, null, 0.8]);

// ---------- 3) Mengenzähler gegen die Referenz ----------
const REF = lies('./entscheidungshilfe_mengenzaehler_ref.json');
for (const r of REF) {
  const zv = E.zaehlvolumenFuerBestand(r.art, r.alter, r.hg);
  const vk = Object.fromEntries(Object.entries(E.KLASSE_REF_BHD).map(([k, d]) => [k, zv.volumen(d)]));
  const z = new E.Zaehler({ budget: r.menge * r.fl, punkte: r.P, anteile: E.klassenanteile(r.sz, r.sch), vKlasse: vk });
  const log = [];
  for (let p = 0; p < r.P; p++) {
    const id = p + 1; z.ankunft(id, p + 1);
    let k = z.vorschlagKlasse(id); const schritte = [];
    const vorgabe = r.log[p];
    while (k != null) {
      const soll = vorgabe[schritte.length]; // gleiche Stufe/BHD wie in der Referenz (dort zufällig gewählt)
      const s = soll ? soll[1] : (k === 'dick' ? null : 0), bhd = soll ? soll[2] : (k === 'dick' ? 60 : null);
      const v = bhd != null ? zv.volumen(bhd) : zv.fuerStufe(s);
      const b = z.auszeichnen({ v, klasse: k, stufe: s ?? undefined, bhd: bhd ?? undefined, punkt: id });
      schritte.push([k, s, bhd, !!b]);
      if (!b) break;
      k = z.vorschlagKlasse(id);
    }
    log.push(schritte);
  }
  nah(`Mengenzähler ${r.art} ${r.sch} Ablauf`, log, r.log);
  nah(`Mengenzähler ${r.art} ${r.sch} gezählt/ha`, z.gezaehlt / r.fl, r.gez, 1e-6);
  nah(`Mengenzähler ${r.art} ${r.sch} Grundfläche`, z.grundflaecheGezaehlt(), r.g, 1e-9);
  nah(`Mengenzähler ${r.art} ${r.sch} Mindestnutzung`, E.mindestnutzungErfuellt(z.grundflaecheGezaehlt(), r.fl), r.mind);
}
// Sperre und Speichern
const zs = new E.Zaehler({ budget: 1, punkte: 2, anteile: { mittel: 1 }, vKlasse: pl.vKlasse });
nah('Sperre Menge', zs.sperre(1.5), 'menge');
for (let i = 0; i < 3; i++) zs.auszeichnen({ v: 0.1, klasse: 'duenn', punkt: 1 });
nah('Sperre Punkt (4. Baum)', zs.sperre(0.1, 1), 'punkt');
nah('ausJSON prüft erneut', E.Zaehler.ausJSON({ ...zs.toJSON(), baeume: [...zs.baeume, { v: 5, klasse: 'dick', bhd: 60, punkt: 2 }] }, 1).baeume.length, 3);

console.log(`${faelle} Testfälle aus testfaelle.json, ${tabN} Zeilen Zählvolumentabelle, ${REF.length} Mengenzähler-Abläufe`);
console.log(`${ok} Prüfungen bestanden, ${fehler} Fehler`);
process.exit(fehler ? 1 : 0);
