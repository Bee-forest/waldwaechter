import { store } from '../store.js';
import { createAmtlicheWegeLayer } from './waldwege.js';
import { createOrtsnamenLayer } from './ortsnamen.js';
// Kartengrundlagen: Basiskarten, Kategoriefarben, OSM-Objektlayer (Overpass).
/* global L */
import { dopLayer, alkisLayer, TH, mitWiederholung, DOP_KACHEL } from './thueringen.js';

export const CATEGORIES = {
  Wald:           { color: '#1F4A2C', label: 'Wald' },
  Landwirtschaft: { color: '#D9A23B', label: 'Landwirtschaft' },
  Gewässer:       { color: '#3F8CA8', label: 'Gewässer' },
  Gebäude:        { color: '#7B7E86', label: 'Bebaut' },
};

export const BASEMAP_LABELS = { osm: 'OSM', dop: 'Luftbild' };

export const BASEMAPS = {
  // Amtliches Thüringer Luftbild (DOP 20 cm), GDI-Th
  dop: () => dopLayer(),
  osm: () => mitWiederholung(L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 21, maxNativeZoom: 19, crossOrigin: 'anonymous', updateWhenIdle: false,
    attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>-Mitwirkende',
  })),
  // Heller Hintergrund (CARTO Positron) – Pflanzpunkte bleiben gut sichtbar
  hell: () => L.tileLayer('https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png', {
    subdomains: 'abcd', maxZoom: 21, maxNativeZoom: 20,
    attribution: '© <a href="https://carto.com/attributions" target="_blank" rel="noopener">CARTO</a>, © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  }),
  // TopPlusOpen des Bundesamts für Kartographie und Geodäsie (amtliche Topokarte)
  topo: () => L.tileLayer('https://sgx.geodatenzentrum.de/wmts_topplus_open/tile/1.0.0/web/default/WEBMERCATOR/{z}/{y}/{x}.png', {
    maxZoom: 21, maxNativeZoom: 18,
    attribution: '© <a href="https://www.bkg.bund.de" target="_blank" rel="noopener">BKG</a> (2026), dl-de/by-2-0',
  }),
};

/** Ortsnamen und Straßennamen über dem Luftbild (CARTO, Daten © OpenStreetMap) */
export const BESCHRIFTUNG_URL = 'https://{s}.basemaps.cartocdn.com/rastertiles/voyager_only_labels/{z}/{x}/{y}{r}.png';
function beschriftungLayer() {
  return L.tileLayer(BESCHRIFTUNG_URL, {
    pane: 'beschriftung', subdomains: 'abcd', minZoom: 16, maxZoom: 21, maxNativeZoom: 20, detectRetina: false, crossOrigin: 'anonymous', updateWhenIdle: false,
    attribution: '© <a href="https://carto.com/attributions" target="_blank" rel="noopener">CARTO</a>, © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  });
}

/** Kachel-URL für das Offline-Speichern (WMS: GetMap mit BBOX in EPSG:3857). */
export function tileUrls(key, z, x, y, { alkis = true, offline = false } = {}) {
  const out = [];
  // Offline-Speicher: dieselben 512er-Luftbildkacheln, die die Karte anfordert (512er-Kachel X,Y bei Zoom z = Fläche der 256er-Kachel bei Zoom z−1)
  if (offline && key === 'dop') {
    out.push(wmsTileUrl(TH.dop, z >= 14 ? 'th_dop' : 'th_dop200rgb', 'image/jpeg', false, z - 1, x >> 1, y >> 1, DOP_KACHEL), `https://a.basemaps.cartocdn.com/rastertiles/voyager_only_labels/${z}/${x}/${y}.png`);
    if (alkis && z >= 16) out.push(wmsTileUrl(TH.alkisGelb, 'adv_alkis_flurstuecke', 'image/png', true, z, x, y));
    return out;
  }
  if (key === 'osm') out.push(`https://tile.openstreetmap.org/${z}/${x}/${y}.png`);
  if (key === 'topo') out.push(`https://sgx.geodatenzentrum.de/wmts_topplus_open/tile/1.0.0/web/default/WEBMERCATOR/${z}/${y}/${x}.png`);
  if (key === 'dop') out.push(wmsTileUrl(TH.dop, z >= 14 ? 'th_dop' : 'th_dop200rgb', 'image/jpeg', false, z, x, y), `https://a.basemaps.cartocdn.com/rastertiles/voyager_only_labels/${z}/${x}/${y}.png`);
  if (alkis && z >= 16) out.push(wmsTileUrl(key === 'dop' ? TH.alkisGelb : TH.alkis, 'adv_alkis_flurstuecke', 'image/png', true, z, x, y));
  return out;
}

export function wmsTileUrl(base, layers, format, transparent, z, x, y, px = 256) {
  const R = 6378137, W = 2 * Math.PI * R, res = W / (256 * 2 ** z);
  const minx = -Math.PI * R + x * 256 * res, maxy = Math.PI * R - y * 256 * res;
  const q = new URLSearchParams({ service: 'WMS', request: 'GetMap', layers, styles: '', format, transparent: String(transparent), version: '1.3.0', width: String(px), height: String(px), crs: 'EPSG:3857', bbox: [minx, maxy - 256 * res, minx + 256 * res, maxy].join(',') });
  return `${base}?${q}`;
}

/** Grundkarte. schalter: Umschalter Luftbild/OSM oben rechts (Wahl wird gemerkt); hell: zusätzlich „Hell“. */
export function createBaseMap(el, { center, zoom = 15, basemap = 'dop', alkis = true, schalter = true, hell = false } = {}) {
  if (!BASEMAPS[basemap]) basemap = 'dop';
  const map = L.map(el, { zoomControl: false, attributionControl: true, tap: true, maxZoom: 21, zoomSnap: 0.5 })
    .setView(center, zoom);
  map.attributionControl.setPrefix(false);
  // Beschriftung über den Fachebenen, aber unter Markern; fängt keine Klicks ab
  map.createPane('beschriftung');
  map.getPane('beschriftung').style.zIndex = 450;
  map.getPane('beschriftung').style.pointerEvents = 'none';
  let labels = null, orte = null;
  const refreshLabels = () => {
    // Ortsnamen kommen aus der eigenen Ortsliste (alle Zoomstufen); die CARTO-Beschriftung nur noch nah heran für Straßen
    if (current === 'dop' && !labels) { labels = beschriftungLayer().addTo(map); orte = createOrtsnamenLayer(map).addTo(map); }
    if (current !== 'dop' && labels) { map.removeLayer(labels); map.removeLayer(orte); labels = null; orte = null; }
  };
  let base = BASEMAPS[basemap]().addTo(map);
  let current = basemap;
  let alkisOn = alkis, alkisLyr = null;
  el.dataset.basemap = basemap;

  function refreshAlkis() {
    if (alkisLyr) { map.removeLayer(alkisLyr); alkisLyr = null; }
    if (alkisOn) { alkisLyr = alkisLayer(current === 'dop').addTo(map); alkisLyr.bringToFront?.(); }
  }
  refreshAlkis();
  refreshLabels();

  // Waldwegenetz (Ebene „Wege“) – in allen Karten, wenn eingeschaltet
  let amtLyr = null;
  const wegeAbgleich = () => {
    const l = store.get().settings?.layers || {};
    if (l.wegeAmtlich && !amtLyr) amtLyr = createAmtlicheWegeLayer().addTo(map);
    else if (!l.wegeAmtlich && amtLyr) { map.removeLayer(amtLyr); amtLyr = null; }
  };
  wegeAbgleich();
  const wegeAbo = store.subscribe(wegeAbgleich);
  map.on('unload', () => wegeAbo());

  const api = {
    map,
    get basemap() { return current; },
    setBasemap(key) {
      if (key === current || !BASEMAPS[key]) return;
      map.removeLayer(base);
      base = BASEMAPS[key]().addTo(map);
      base.bringToBack?.();
      if (base.eachLayer) base.eachLayer((l) => l.bringToBack());
      current = key;
      el.dataset.basemap = key;
      refreshAlkis();
      refreshLabels();
    },
    setAlkis(on) { alkisOn = on; refreshAlkis(); },
  };
  if (schalter) {
    const Schalter = L.Control.extend({
      onAdd() {
        const box = L.DomUtil.create('div', 'segmented compact karten-schalter');
        box.setAttribute('role', 'radiogroup'); box.setAttribute('aria-label', 'Hintergrundkarte');
        const malen = () => box.replaceChildren(...Object.entries(hell ? { dop: 'Luftbild', osm: 'OSM', hell: 'Hell' } : BASEMAP_LABELS).map(([k, l]) => {
          const b = L.DomUtil.create('button', '');
          b.type = 'button'; b.textContent = l; b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(current === k));
          b.onclick = (e) => { e.preventDefault(); e.stopPropagation(); api.setBasemap(k); if (k !== 'hell') store.update((x) => { x.settings.basemap = k; }); malen(); };
          return b;
        }));
        malen();
        api._schalterMalen = malen;
        L.DomEvent.disableClickPropagation(box); L.DomEvent.disableScrollPropagation(box);
        ['pointerdown', 'touchstart', 'mousedown'].forEach((t) => box.addEventListener(t, (e) => e.stopPropagation()));
        return box;
      },
    });
    new Schalter({ position: 'topright' }).addTo(map);
    const set = api.setBasemap;
    api.setBasemap = (k) => { set(k); api._schalterMalen?.(); };
  }
  return api;
}

/**
 * Zeigt OSM-Objekte (Gebäude, Wasser, Wald, Landwirtschaft) ab Zoom 15
 * halbtransparent an. Datenquelle: Overpass API (Fair-Use beachten; für den
 * Echtbetrieb eigene Instanz oder vorberechnete Vektorkacheln nutzen).
 */
export function createOsmFeatureLayer(map, getEnabled) {
  const group = L.layerGroup().addTo(map);
  const renderer = L.canvas({ padding: 0.3 });
  const cache = new Map();
  let timer, lastKey = '', controller;

  const classify = (t = {}) => {
    if (t.building) return 'Gebäude';
    if (t.natural === 'water' || t.waterway) return 'Gewässer';
    if (t.landuse === 'forest' || t.natural === 'wood') return 'Wald';
    if (/farmland|meadow|orchard|grass/.test(t.landuse || '')) return 'Landwirtschaft';
    return null;
  };

  function draw(elements) {
    group.clearLayers();
    const enabled = getEnabled();
    for (const e of elements) {
      const cat = classify(e.tags);
      if (!cat || !enabled[cat] || !e.geometry) continue;
      const pts = e.geometry.map((g) => [g.lat, g.lon]);
      const closed = pts.length > 3 && pts[0][0] === pts.at(-1)[0] && pts[0][1] === pts.at(-1)[1];
      const color = CATEGORIES[cat].color;
      const opts = { renderer, interactive: false, color, weight: cat === 'Gewässer' && !closed ? 3 : 1, opacity: 0.7 };
      group.addLayer(closed ? L.polygon(pts, { ...opts, fillColor: color, fillOpacity: 0.18 }) : L.polyline(pts, opts));
    }
  }

  async function refresh() {
    if (map.getZoom() < 15) { group.clearLayers(); return; }
    const b = map.getBounds().pad(0.15);
    const r = (v) => v.toFixed(3);
    const key = [r(b.getSouth()), r(b.getWest()), r(b.getNorth()), r(b.getEast())].join(',');
    if (cache.has(key)) { draw(cache.get(key)); lastKey = key; return; }
    if (key === lastKey) return;
    lastKey = key;
    controller?.abort();
    controller = new AbortController();
    const q = `[out:json][timeout:20];(
      way["building"](${key});
      way["natural"="water"](${key});way["waterway"~"river|stream|canal|ditch"](${key});
      way["landuse"="forest"](${key});way["natural"="wood"](${key});
      way["landuse"~"farmland|meadow|orchard|grass"](${key});
    );out geom;`;
    try {
      const res = await fetch('https://overpass-api.de/api/interpreter', { method: 'POST', body: 'data=' + encodeURIComponent(q), signal: controller.signal });
      if (!res.ok) return;
      const json = await res.json();
      cache.set(key, json.elements || []);
      draw(json.elements || []);
    } catch { /* offline oder abgebrochen – Layer bleibt leer */ }
  }

  map.on('moveend', () => { clearTimeout(timer); timer = setTimeout(refresh, 700); });
  refresh();
  return { refresh: () => { lastKey = ''; refresh(); }, group };
}
