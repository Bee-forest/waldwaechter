"""Prüft den WMS 'Wasser- und Heilquellenschutzgebiete' (TLUBN) im Geoproxy: Ebenen, GetMap, GetFeatureInfo, CORS, Legenden.
Ergebnis: data/geodienste/wsg.txt"""
import math, re, os, urllib.request, urllib.parse
OUT = os.path.join(os.path.dirname(__file__), '..', 'data', 'geodienste')
BASE = 'https://www.geoproxy.geoportal-th.de/geoproxy/services/WSG_HQSG'
log = []
def get(url, binary=False):
    r = urllib.request.urlopen(urllib.request.Request(url, headers={'Origin': 'https://bee-forest.github.io', 'User-Agent': 'Waldwaechter'}), timeout=60)
    b = r.read(); return r, (b if binary else b.decode('utf-8', 'replace'))
r, cap = get(BASE + '?SERVICE=WMS&REQUEST=GetCapabilities&VERSION=1.3.0')
log.append(f'CORS Capabilities: {r.headers.get("Access-Control-Allow-Origin")}')
for m in re.finditer(r'<Layer[^>]*>\s*<Name>([^<]+)</Name>\s*<Title>([^<]*)</Title>(.*?)(?=<Layer|</Layer>)', cap, re.S):
    n, t, rest = m.groups()
    sd = re.search(r'<MaxScaleDenominator>([^<]+)', rest); mi = re.search(r'<MinScaleDenominator>([^<]+)', rest)
    lg = re.search(r'<LegendURL.*?xlink:href="([^"]+)"', rest, re.S)
    q = 'queryable="1"' in m.group(0)
    log.append(f'EBENE {n} | {t} | queryable={q} | Maßstab {mi.group(1) if mi else "-"}–{sd.group(1) if sd else "-"} | Legende {lg.group(1) if lg else "-"}')
    if lg:
        try:
            _, b = get(lg.group(1).replace('&amp;', '&'), True); open(os.path.join(OUT, f'legende_wsg_{re.sub(r"[^A-Za-z0-9]", "_", n)}.png'), 'wb').write(b)
        except Exception as e: log.append(f'  Legende Fehler {e}')
log.append('FORMATE GFI: ' + ', '.join(re.findall(r'<GetFeatureInfo>(.*?)</GetFeatureInfo>', cap, re.S)[0:1] and re.findall(r'<Format>([^<]+)</Format>', re.findall(r'<GetFeatureInfo>(.*?)</GetFeatureInfo>', cap, re.S)[0]) or []))
namen = [m.group(1) for m in re.finditer(r'<Name>([^<]+)</Name>', cap)][1:]
# Testpunkte: Ohrdruf/Tambach-Dietharz Talsperre, Schmalwasser; Weimar; Erfurt Süd
def merc(lat, lon):
    R = 6378137; return math.radians(lon) * R, math.log(math.tan(math.pi / 4 + math.radians(lat) / 2)) * R
for name, (lat, lon) in [('Tambach-Dietharz', (50.79, 10.62)), ('Ohra-Talsperre', (50.735, 10.72)), ('Weimar', (50.98, 11.33)), ('Schleiz', (50.58, 11.81))]:
    x, y = merc(lat, lon); h = 2000
    for nm in namen[:12]:
        q = {'SERVICE': 'WMS', 'VERSION': '1.3.0', 'REQUEST': 'GetMap', 'LAYERS': nm, 'STYLES': '', 'CRS': 'EPSG:3857', 'BBOX': f'{x-h},{y-h},{x+h},{y+h}', 'WIDTH': 256, 'HEIGHT': 256, 'FORMAT': 'image/png', 'TRANSPARENT': 'true'}
        try:
            r2, b = get(BASE + '?' + urllib.parse.urlencode(q), True)
            log.append(f'{name} GetMap {nm}: {r2.headers.get("Content-Type")} {len(b)} B CORS={r2.headers.get("Access-Control-Allow-Origin")}')
            if name == 'Tambach-Dietharz': open(os.path.join(OUT, f'wsg_{re.sub(r"[^A-Za-z0-9]", "_", nm)}.png'), 'wb').write(b)
        except Exception as e: log.append(f'{name} GetMap {nm} Fehler {e}')
    for fmt in ('application/vnd.ogc.gml', 'text/xml', 'text/html'):
        q = {'SERVICE': 'WMS', 'VERSION': '1.3.0', 'REQUEST': 'GetFeatureInfo', 'LAYERS': ','.join(namen), 'QUERY_LAYERS': ','.join(namen), 'STYLES': '', 'CRS': 'EPSG:3857',
             'BBOX': f'{x-50},{y-50},{x+50},{y+50}', 'WIDTH': 101, 'HEIGHT': 101, 'I': 50, 'J': 50, 'INFO_FORMAT': fmt, 'FEATURE_COUNT': 10}
        try:
            r3, t = get(BASE + '?' + urllib.parse.urlencode(q))
            log.append(f'{name} GFI {fmt}: CORS={r3.headers.get("Access-Control-Allow-Origin")} » {re.sub(chr(10), " ", re.sub(r"[ ]+", " ", t))[:2500]}')
        except Exception as e: log.append(f'{name} GFI {fmt} Fehler {e}')
# WFS
for v in ('2.0.0', '1.1.0'):
    try:
        r4, t = get(BASE + f'?SERVICE=WFS&REQUEST=GetCapabilities&VERSION={v}')
        log.append(f'WFS {v} CORS={r4.headers.get("Access-Control-Allow-Origin")}: Typen {re.findall(r"<(?:wfs:)?Name>([^<]+)</(?:wfs:)?Name>", t)[:10]} » {re.sub(chr(10), " ", t)[:400]}')
    except Exception as e: log.append(f'WFS {v} Fehler {e}')
for tn in ('wsg_hqsg', 'WSG_HQSG:wsg_hqsg'):
    x0, y0 = 50.79, 10.62
    for q in ({'SERVICE': 'WFS', 'VERSION': '2.0.0', 'REQUEST': 'GetFeature', 'TYPENAMES': tn, 'COUNT': 3, 'BBOX': f'{x0-0.01},{y0-0.01},{x0+0.01},{y0+0.01},urn:ogc:def:crs:EPSG::4326'},
              {'SERVICE': 'WFS', 'VERSION': '1.1.0', 'REQUEST': 'GetFeature', 'TYPENAME': tn, 'MAXFEATURES': 3, 'BBOX': f'{y0-0.01},{x0-0.01},{y0+0.01},{x0+0.01},EPSG:4326'}):
        try:
            r5, t = get(BASE + '?' + urllib.parse.urlencode(q))
            log.append(f'WFS GetFeature {tn} {q["VERSION"]}: CORS={r5.headers.get("Access-Control-Allow-Origin")} {len(t)} Z. » {re.sub(r"<gml:posList>[^<]{200,}</gml:posList>", "<gml:posList>…</gml:posList>", re.sub(chr(10), " ", t))[:3000]}')
        except Exception as e: log.append(f'WFS GetFeature {tn} {q["VERSION"]} Fehler {e}')
open(os.path.join(OUT, 'wsg.txt'), 'w', encoding='utf-8').write('\n'.join(log) + '\n'); print('\n'.join(log)[:20000])
