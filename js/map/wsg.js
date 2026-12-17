// Wasser- und Heilquellenschutzgebiete (TLUBN) für Punkt und Fläche.
// Der Dienst WSG_HQSG erlaubt keine Sachabfrage (GetFeatureInfo/WFS gesperrt). Deshalb wird das Kartenbild
// (GetMap, CORS freigegeben) für die Fläche geholt und Pixel für Pixel nach den Legendenfarben ausgewertet.
// Ergebnis: Zonen (I, II, IIA … IIIC, HQSG) und ob festgesetzt oder in Planung – Gebietsnamen liefert der Dienst nicht.
const URL_WSG = 'https://www.geoproxy.geoportal-th.de/geoproxy/services/WSG_HQSG';

// Flächenfarben der festgesetzten Zonen (RGB laut Legende des Dienstes)
const FUELLUNG = [
  { rgb: [255, 153, 153], zone: 'I', art: 'wsg' },
  { rgb: [153, 255, 153], zone: 'II', art: 'wsg' },
  { rgb: [150, 233, 145], zone: 'IIA', art: 'wsg' },
  { rgb: [150, 250, 150], zone: 'IIB', art: 'wsg' },
  { rgb: [205, 255, 205], zone: 'IIC', art: 'wsg' },
  { rgb: [153, 204, 255], zone: 'III', art: 'wsg' }, // III und IIIA haben dieselbe Farbe
  { rgb: [106, 153, 206], zone: 'IIIB', art: 'wsg' },
  { rgb: [205, 255, 255], zone: 'IIIC', art: 'wsg' },
  { rgb: [152, 0, 152], zone: 'I', art: 'hqsg' },
  { rgb: [218, 218, 252], zone: 'II', art: 'hqsg' },
  { rgb: [255, 152, 255], zone: 'III', art: 'hqsg' },
  { rgb: [242, 175, 0], zone: 'A', art: 'hqsg-quant' },
  { rgb: [255, 234, 190], zone: 'B', art: 'hqsg-quant' },
];
// Linienfarben (Umrisse und Schraffur der Gebiete in Planung)
const LINIE = [
  { rgb: [255, 51, 51], zone: 'I', art: 'wsg' },
  { rgb: [0, 204, 0], zone: 'II', art: 'wsg' },
  { rgb: [0, 153, 204], zone: 'III', art: 'wsg' },
];
const TOL = 20;
const nah = (r, g, b, c) => Math.abs(r - c[0]) <= TOL && Math.abs(g - c[1]) <= TOL && Math.abs(b - c[2]) <= TOL;

const RANG = { I: 1, II: 2, IIA: 2, IIB: 2.3, IIC: 2.6, III: 3, IIIA: 3, IIIB: 3.3, IIIC: 3.6, A: 2, B: 3 };
export const ART_NAME = { wsg: 'Wasserschutzgebiet', hqsg: 'Heilquellenschutzgebiet', 'hqsg-quant': 'Heilquellenschutzgebiet (quantitativ)' };
const TEXT = {
  I: 'Fassungsbereich: im Grunde jede Nutzung verboten, Betreten nur für den Wasserversorger.',
  II: 'Engere Schutzzone: strenge Auflagen – u. a. kein Kahlschlag, keine Pflanzenschutz- und Düngemittel, kein Betanken und keine Lagerung wassergefährdender Stoffe, Rückegassen und Wegebau oft genehmigungspflichtig.',
  III: 'Weitere Schutzzone: Auflagen v. a. für wassergefährdende Stoffe (Betankung, Öle, Bio-Kettenöl), Pflanzenschutzmittel und großflächige Kahlschläge.',
};
const zonenText = (z) => TEXT[z.startsWith('III') ? 'III' : z.startsWith('II') ? 'II' : 'I'];

const merc = ([lat, lng]) => [lng * 20037508.34 / 180, Math.log(Math.tan((90 + lat) * Math.PI / 360)) * 6378137];

async function bild(bbox, w, h) {
  const q = new URLSearchParams({ SERVICE: 'WMS', VERSION: '1.3.0', REQUEST: 'GetMap', LAYERS: 'wsg_hqsg', STYLES: '', CRS: 'EPSG:3857', BBOX: bbox.join(','), WIDTH: w, HEIGHT: h, FORMAT: 'image/png', TRANSPARENT: 'true' });
  const r = await fetch(`${URL_WSG}?${q}`, { mode: 'cors' });
  if (!r.ok || !(r.headers.get('content-type') || '').includes('image')) throw new Error('WSG-Dienst nicht erreichbar');
  const bmp = await createImageBitmap(await r.blob());
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bmp, 0, 0, w, h);
  return ctx.getImageData(0, 0, w, h).data;
}

function auswerten(px, maske) {
  const fl = new Map(), li = new Map(); let n = 0;
  for (let i = 0; i < maske.length; i++) {
    if (!maske[i]) continue; n++;
    const o = i * 4; if (px[o + 3] < 40) continue;
    const r = px[o], g = px[o + 1], b = px[o + 2];
    const f = FUELLUNG.find((c) => nah(r, g, b, c.rgb));
    if (f) { const k = `${f.art}|${f.zone}`; fl.set(k, (fl.get(k) || 0) + 1); continue; }
    const l = LINIE.find((c) => nah(r, g, b, c.rgb));
    if (l) { const k = `${l.art}|${l.zone}`; li.set(k, (li.get(k) || 0) + 1); }
  }
  const out = [];
  const min = Math.max(2, n * 0.003);
  for (const [k, z] of fl) if (z >= min) { const [art, zone] = k.split('|'); out.push({ art, zone, status: 'festgesetzt', anteil: z / n }); }
  // Linien ohne Füllung derselben Zone: schraffiert = in Planung (einzelne Grenzlinien zählen nicht)
  for (const [k, z] of li) {
    const [art, zone] = k.split('|');
    if (z >= Math.max(6, n * 0.01) && !out.some((x) => x.art === art && x.zone.startsWith(zone) && !x.zone.startsWith(`${zone}I`))) out.push({ art, zone, status: 'in Planung / im Verfahren', anteil: null });
  }
  return out.sort((a, b) => (RANG[a.zone] || 9) - (RANG[b.zone] || 9));
}

const eintrag = (x) => {
  const name = `${ART_NAME[x.art]}, Schutzzone ${x.zone}${x.zone === 'III' && x.art === 'wsg' ? ' bzw. IIIA' : ''}`;
  return {
    key: 'wsg', layer: 'wsg', url: URL_WSG, label: name, short: x.art === 'wsg' ? `WSG ${x.zone}` : `HQSG ${x.zone}`,
    level: x.zone === 'I' || x.zone.startsWith('II') && !x.zone.startsWith('III') ? 2 : 1,
    text: `${x.status === 'festgesetzt' ? 'Festgesetzt' : 'In Planung bzw. im Verfahren'}${x.anteil != null && x.anteil < 0.98 ? ` – etwa ${Math.max(1, Math.round(x.anteil * 100))} % der Fläche` : ''}. ${x.art === 'wsg' ? zonenText(x.zone) : 'Auflagen nach der Heilquellenschutzgebietsverordnung, v. a. für Eingriffe in den Untergrund und wassergefährdende Stoffe.'} Die genauen Regeln stehen in der Schutzgebietsverordnung – erhältlich bei der Unteren Wasserbehörde des Landkreises.`,
    props: { zone: x.zone, status: x.status, art: x.art, anteil: x.anteil },
  };
};

/** Zonen am Punkt (Umkreis ca. 10 m) */
export async function wsgAmPunkt(latlng) {
  const [x, y] = merc([latlng.lat ?? latlng[0], latlng.lng ?? latlng[1]]);
  const px = await bild([x - 10, y - 10, x + 10, y + 10], 9, 9);
  const maske = new Uint8Array(81); for (let i = 0; i < 81; i++) { const cx = i % 9, cy = Math.floor(i / 9); maske[i] = Math.abs(cx - 4) <= 2 && Math.abs(cy - 4) <= 2 ? 1 : 0; }
  return auswerten(px, maske).map(eintrag);
}

/** Zonen auf einer Fläche (polys: [[ring], …] in [lat, lng]) */
export async function wsgInFlaeche(polys) {
  const ringe = polys.flatMap((p) => p).map((r) => r.map(merc));
  const xs = ringe.flat().map((p) => p[0]), ys = ringe.flat().map((p) => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const m = Math.max(x1 - x0, y1 - y0);
  const res = Math.max(2, m / 400); // ca. 2 m je Pixel, höchstens 400 Pixel
  const w = Math.max(8, Math.ceil((x1 - x0) / res)), h = Math.max(8, Math.ceil((y1 - y0) / res));
  const px = await bild([x0, y0, x0 + w * res, y0 + h * res], w, h);
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#fff'; ctx.beginPath();
  for (const r of ringe) r.forEach(([x, y], i) => { const X = (x - x0) / res, Y = h - (y - y0) / res; if (i) ctx.lineTo(X, Y); else ctx.moveTo(X, Y); });
  ctx.fill('evenodd');
  const md = ctx.getImageData(0, 0, w, h).data; const maske = new Uint8Array(w * h);
  for (let i = 0; i < maske.length; i++) maske[i] = md[i * 4 + 3] > 128 ? 1 : 0;
  return auswerten(px, maske).map(eintrag);
}
