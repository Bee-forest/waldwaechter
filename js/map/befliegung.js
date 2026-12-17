// Wann wurde eine Stelle beim Laserscanning (LiDAR, Zyklus 2020–2025) beflogen? Grundlage: Erfassungs-Footprint des TLBG
// (data/lidar_befliegung.json, © GDI-Th, dl-de/by-2-0). Sagt, wie aktuell Baumhöhen (Oberhöhe) und Geländemodell sind.
const MONATE = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
let daten = null;
const laden = () => (daten ||= fetch('data/lidar_befliegung.json').then((r) => (r.ok ? r.json() : null)).catch(() => { daten = null; return null; }));
function inRing([la, lo], ring) {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ya, xa] = ring[i], [yb, xb] = ring[j];
    if ((ya > la) !== (yb > la) && lo < ((xb - xa) * (la - ya)) / (yb - ya) + xa) c = !c;
  }
  return c;
}
/** @returns {Promise<null | { erfass: '2024-02', text: 'Februar 2024', jahre: number }>} */
export async function befliegungAm(latlng) {
  const d = await laden(); if (!d) return null;
  const p = [latlng.lat ?? latlng[0], latlng.lng ?? latlng[1]];
  const g = d.gebiete.find((x) => x.rings.reduce((a, r) => a !== inRing(p, r), false));
  if (!g) return null;
  const [j, m] = g.erfass.split('-').map(Number);
  return { erfass: g.erfass, text: `${MONATE[m - 1]} ${j}`, jahre: (Date.now() - new Date(j, m - 1, 15)) / 3.156e10 };
}
