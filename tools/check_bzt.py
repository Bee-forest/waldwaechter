"""Prüft die Baumartenempfehlung (Tabellenwerk BZT) an zufälligen Beständen des Waldverzeichnisses:
Standortskarte live abfragen (GetFeatureInfo standort_fl), Empfehlung wie in js/bzt.js bestimmen, Gründe zählen.
Ergebnis: data/geodienste/bzt_pruefung.txt"""
import json, math, os, random, re, glob, urllib.request, urllib.parse, collections
from concurrent.futures import ThreadPoolExecutor
from PIL import Image
from pyproj import Transformer

HIER = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.join(HIER, '..')
OUT = os.path.join(ROOT, 'data', 'geodienste', 'bzt_pruefung.txt')
FORST = 'https://www.geoproxy.geoportal-th.de/geoproxy/services/forst/FORST'
katalog = json.load(open(os.path.join(ROOT, 'data/bzt/katalog.json'), encoding='utf-8'))
meta = json.load(open(os.path.join(ROOT, 'data/bzt/klimabereiche.json'), encoding='utf-8'))
kb = Image.open(os.path.join(ROOT, 'data/bzt/klimabereiche.png')).convert('RGB').split()[0].load()
we = Image.open(os.path.join(ROOT, 'data/bzt/wuchseinheiten.png')).convert('RGB').split()[0].load()
utm = Transformer.from_crs(4326, 25832, always_xy=True)
B, H = meta['breite'], meta['hoehe']

def at(c, r):
    return (0, 0) if c < 0 or r < 0 or c >= B or r >= H else (kb[c, r], we[c, r])
def gruppe_aus(code=''):
    m = re.match(r'^([WNOBÜX]?)([ARKMZ])[A-Za-z]*?([0-9X])', re.sub(r'^Q', '', code))
    return ''.join(m.groups()) if m else ''
def basis(code):
    return re.sub(r'\*$', '', re.sub(r'[UBPKv]+$', '', code))

def empfehlung(lat, lon, einheit='', gruppe=''):
    E, N = utm.transform(lon, lat)
    col, row = math.floor((E - meta['E0']) / meta['zelle']), math.floor((meta['N0'] - N) / meta['zelle'])
    k_hier, we_idx = at(col, row)
    we_nr = meta['wuchseinheiten'][we_idx - 1] if we_idx else None
    if not we_nr: return {'status': 'ausserhalb'}
    wd = katalog['wuchseinheiten'].get(we_nr)
    grp = gruppe or gruppe_aus(einheit)
    def suche(tab):
        if not tab: return None
        if einheit and einheit in tab: return (einheit, 'genau')
        b = basis(einheit)
        g = next((c for c in tab if basis(c) == b), None)
        if b and g: return (g, 'zusatz')
        a = [c for c in tab if gruppe_aus(c) == grp]
        if grp and a: return (a[0], 'gruppe')
        return None
    nah = {}
    for r in range(-10, 11):
        for c in range(-10, 11):
            k, w = at(col + c, row + r)
            if not k or w != we_idx or k == k_hier: continue
            d = math.hypot(r, c) * meta['zelle']
            if k not in nah or nah[k] > d: nah[k] = d
    kbl = [str(k_hier)] + [str(k) for k, _ in sorted(nah.items(), key=lambda x: x[1])]
    kbl = [k for i, k in enumerate(kbl) if kbl.index(k) == i]
    def ersatz_we():
        gesehen = {we_idx}
        for rad in range(1, math.ceil(5000 / meta['zelle']) + 1):
            for r in range(-rad, rad + 1):
                for c in range(-rad, rad + 1):
                    if max(abs(r), abs(c)) != rad: continue
                    _, w = at(col + c, row + r)
                    if not w or w in gesehen: continue
                    gesehen.add(w)
                    w2 = katalog['wuchseinheiten'].get(meta['wuchseinheiten'][w - 1])
                    if not w2: continue
                    for k in [str(k_hier)] + [x for x in w2['kb'] if x != str(k_hier)]:
                        s = suche(w2['kb'].get(k))
                        if s: return {'status': 'ok', 'treffer': s[1], 'ersatzWE': True, 'abstand': round(rad * meta['zelle'])}
        return None
    if not wd: return ersatz_we() or {'status': 'keineDaten', 'we': we_nr}
    wahl = None
    for k in kbl:
        s = suche(wd['kb'].get(k))
        if s and (not wahl or (s[1] == 'genau' and wahl[0][1] != 'genau')):
            wahl = (s, k)
            if s[1] == 'genau' or k == str(k_hier): break
    if not wahl:
        for k in wd['kb']:
            s = suche(wd['kb'][k])
            if s: wahl = (s, k); break
    if not wahl: return ersatz_we() or {'status': 'keinEintrag', 'we': we_nr, 'kb': str(k_hier)}
    return {'status': 'ok', 'treffer': wahl[0][1], 'kbAnders': wahl[1] != str(k_hier), 'we': we_nr}

ROH = []
def gfi(lat, lon):
    R = 6378137; x = math.radians(lon) * R; y = math.log(math.tan(math.pi / 4 + math.radians(lat) / 2)) * R; half = 100 / math.cos(math.radians(lat))
    q = {'SERVICE': 'WMS', 'VERSION': '1.3.0', 'REQUEST': 'GetFeatureInfo', 'LAYERS': 'standort_fl', 'QUERY_LAYERS': 'standort_fl', 'STYLES': '', 'CRS': 'EPSG:3857',
         'BBOX': f'{x-half},{y-half},{x+half},{y+half}', 'WIDTH': 101, 'HEIGHT': 101, 'I': 50, 'J': 50, 'INFO_FORMAT': 'application/vnd.ogc.gml', 'FEATURE_COUNT': 3}
    for _ in range(3):
        try:
            t = urllib.request.urlopen(urllib.request.Request(FORST + '?' + urllib.parse.urlencode(q), headers={'User-Agent': 'Waldwaechter', 'Origin': 'https://bee-forest.github.io'}), timeout=30).read().decode('utf-8', 'replace')
            if len(ROH) < 4: ROH.append(f'{lat:.5f},{lon:.5f}: ' + re.sub(r'\s+', ' ', t)[:5000])
            e = re.search(r'<[^>]*(?:Standortseinheiten|Kurzform_der_Standortseinheit)>([^<]*)<', t); g = re.search(r'<[^>]*(?:Standortsguppe|Standortsgruppe|Kurzform_der_Standortsgruppe)>([^<]*)<', t)
            return ((e.group(1).strip() if e else ''), (g.group(1).strip() if g else ''))
        except Exception:
            continue
    return None

# Zufällige Bestände (Mittelpunkt des ersten Rings)
random.seed(7)
dateien = glob.glob(os.path.join(ROOT, 'data/baumarten/14/*/*.json'))
proben = []
for f in random.sample(dateien, min(400, len(dateien))):
    try: L = json.load(open(f, encoding='utf-8'))
    except Exception: continue
    if not L: continue
    s = random.choice(L); r = s['r'][0]
    lat, lon = r[0], r[1]; pts = [(lat, lon)]
    for i in range(2, len(r) - 1, 2): lat += r[i]; lon += r[i + 1]; pts.append((lat, lon))
    proben.append((sum(p[0] for p in pts) / len(pts) / 1e6, sum(p[1] for p in pts) / len(pts) / 1e6, s.get('t', ''), s.get('q', 0)))
proben.insert(0, (50.56, 11.75, 'Bekannter Punkt (MG2 laut Prüfung 11/2026)', 0))
with ThreadPoolExecutor(8) as ex:
    sp = list(ex.map(lambda p: gfi(p[0], p[1]), proben))
zaehl = collections.Counter(); beispiele = collections.defaultdict(list); einheiten_ohne = collections.Counter()
for (lat, lon, t, q), s in zip(proben, sp):
    if s is None: key = 'Abfrage fehlgeschlagen'
    elif not s[0] and not s[1]: key = 'keine Standortskartierung am Punkt'
    else:
        r = empfehlung(lat, lon, *s)
        key = r['status'] + ('' if r['status'] != 'ok' else f" ({r['treffer']}{', andere WE' if r.get('ersatzWE') else ''}{', anderer Klimabereich' if r.get('kbAnders') else ''})")
        if r['status'] != 'ok': einheiten_ohne[(s[0], s[1], r.get('we'))] += 1
    zaehl[key] += 1
    if len(beispiele[key]) < 6: beispiele[key].append(f'{lat:.5f},{lon:.5f} {t} {s}')
log = ['Rohantworten:'] + ROH + [f'{len(proben)} zufällige Bestände (Waldverzeichnis, {len(dateien)} Kacheln)']
for k, n in zaehl.most_common(): log.append(f'{n:4d}  {100*n/len(proben):5.1f} %  {k}')
log.append('\nStandortseinheiten ohne Eintrag (Einheit, Gruppe, Wuchseinheit):')
for k, n in einheiten_ohne.most_common(40): log.append(f'  {n}× {k}')
log.append('\nBeispiele:')
for k, v in beispiele.items(): log.append(f'-- {k}'); log += ['   ' + x for x in v]
# Einheiten-Statistik des Tabellenwerks
alle = collections.Counter(c for w in katalog['wuchseinheiten'].values() for t in w['kb'].values() for c in t)
log.append(f'\nTabellenwerk: {len(alle)} verschiedene Standortseinheiten, {sum(len(t) for w in katalog["wuchseinheiten"].values() for t in w["kb"].values())} Einträge')
open(OUT, 'w', encoding='utf-8').write('\n'.join(log) + '\n'); print('\n'.join(log))
