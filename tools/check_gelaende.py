"""Prüft die offenen Darstellungs- und Downloaddienste des Geoportals Thüringen auf Geländedaten
(DGM, Hangneigung, Exposition, Schummerung, Höhe): Liste von der Geoportal-Seite lesen, Capabilities,
GetMap/GetFeatureInfo/WCS mit CORS-Kopf testen. Ergebnis: data/geodienste/gelaende.txt"""
import re, urllib.request, urllib.parse, os, html
OUT = os.path.join(os.path.dirname(__file__), '..', 'data', 'geodienste')
SEITE = 'https://geoportal.thueringen.de/gdi-th/download-offene-geodaten/darstellungs-und-downloaddienste'
log = []
def get(url, binary=False, timeout=60):
    r = urllib.request.urlopen(urllib.request.Request(url, headers={'Origin': 'https://bee-forest.github.io', 'User-Agent': 'Waldwaechter'}), timeout=timeout)
    b = r.read()
    return r, (b if binary else b.decode('utf-8', 'replace'))

# 1) Dienste von der Seite
urls = set()
try:
    _, s = get(SEITE)
    s = html.unescape(s)
    for u in re.findall(r'https?://[^\s"\'<>]+', s):
        if 'geoproxy' in u or 'geoportal-th' in u or 'download' in u.lower():
            urls.add(u.rstrip('.,);'))
    # Zeilen mit Geländebezug samt Umfeld
    txt = re.sub(r'<[^>]+>', ' ', s); txt = re.sub(r'\s+', ' ', txt)
    for m in re.finditer(r'(?i)(gel[äa]nde|dgm|hang|neigung|exposition|schummer|relief|h[öo]he)', txt):
        log.append('SEITE … ' + txt[max(0, m.start() - 150): m.end() + 200])
        if len(log) > 60: break
    log.append(f'== {len(urls)} Dienst-URLs auf der Seite')
    for u in sorted(urls): log.append('URL ' + u)
except Exception as e:
    log.append(f'Seite Fehler: {e}')

# 2) WMS/WCS mit Geländebezug prüfen
GP = 'https://www.geoproxy.geoportal-th.de/geoproxy/services'
kand = {u.split('?')[0] for u in urls if re.search(r'(?i)dgm|hang|gel|relief|hoehe|höhe|schumm|expo|dom|inspireel|el\b', u)}
kand |= {GP + '/' + n for n in ('DGM', 'DGMWMS', 'DGM_WMS', 'DGMHANG', 'HANG', 'RELIEF', 'INSPIREEL', 'INSPIREel', 'DOM', 'HOEHE')}
from pyproj import Transformer
ZIEL = Transformer.from_crs(4326, 25832, always_xy=True).transform(10.9085, 50.6505)  # Kickelhahn, Steilhang
for base in sorted(kand):
    for svc in ('WMS', 'WCS'):
        try:
            r, cap = get(f'{base}?SERVICE={svc}&REQUEST=GetCapabilities', timeout=40)
            if '<ServiceException' in cap[:2000] or len(cap) < 300:
                log.append(f'-- {base} {svc}: {re.sub(chr(10), " ", cap[:200])}'); continue
            namen = re.findall(r'<Name>([^<]+)</Name>', cap) if svc == 'WMS' else re.findall(r'<(?:wcs:)?(?:CoverageId|Identifier|name)>([^<]+)<', cap)
            log.append(f'== {base} {svc} CORS={r.headers.get("Access-Control-Allow-Origin")} Ebenen: {namen[:40]}')
            if svc == 'WMS':
                for n in namen[1:12]:
                    x, y = ZIEL
                    for req, extra in (('GetMap', {'FORMAT': 'image/png'}), ('GetFeatureInfo', {'QUERY_LAYERS': n, 'I': 50, 'J': 50, 'INFO_FORMAT': 'text/plain'})):
                        q = {'SERVICE': 'WMS', 'VERSION': '1.3.0', 'REQUEST': req, 'LAYERS': n, 'STYLES': '', 'CRS': 'EPSG:25832', 'BBOX': f'{x-50},{y-50},{x+50},{y+50}', 'WIDTH': 101, 'HEIGHT': 101, **extra}
                        try:
                            r2, b = get(base + '?' + urllib.parse.urlencode(q), True, 40)
                            ok = not b[:300].lstrip().startswith(b'<ServiceException') and b'ServiceException' not in b[:400]
                            log.append(f'   {n} {req}: {r2.headers.get("Content-Type")} {len(b)} B ok={ok} CORS={r2.headers.get("Access-Control-Allow-Origin")}' + ('' if req == 'GetMap' else ' » ' + re.sub(r'\s+', ' ', b[:300].decode('utf-8', 'replace'))))
                            if req == 'GetMap' and ok: open(os.path.join(OUT, f'gelaende_{re.sub(r"[^A-Za-z0-9]", "_", base.split("/")[-1])}_{re.sub(r"[^A-Za-z0-9]", "_", n)}.png'), 'wb').write(b)
                        except Exception as e:
                            log.append(f'   {n} {req} Fehler: {e}')
            else:
                log.append('   ' + re.sub(r'\s+', ' ', cap[:1500]))
        except Exception as e:
            log.append(f'-- {base} {svc} Fehler: {e}')
open(os.path.join(OUT, 'gelaende.txt'), 'w', encoding='utf-8').write('\n'.join(log) + '\n')
print('\n'.join(log)[:20000])
