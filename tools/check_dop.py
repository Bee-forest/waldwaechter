"""Misst die Ladezeit des Thüringer Luftbilds (WMS DOP): 256/512/1024 px, CORS, HTTP-Version, WMTS-Angebot.
Ergebnis: data/geodienste/dop_messung.txt"""
import math, time, urllib.request, urllib.parse, os, subprocess, statistics
OUT = os.path.join(os.path.dirname(__file__), '..', 'data', 'geodienste', 'dop_messung.txt')
GP = 'https://www.geoproxy.geoportal-th.de/geoproxy/services/DOP'
log = []
def merc(lat, lon):
    R = 6378137; return math.radians(lon) * R, math.log(math.tan(math.pi / 4 + math.radians(lat) / 2)) * R
def kachel(lat, lon, z, px):
    x, y = merc(lat, lon); s = 40075016.686 / 2 ** z * px / 256
    x0 = math.floor(x / s) * s; y0 = math.floor(y / s) * s
    return {'SERVICE': 'WMS', 'REQUEST': 'GetMap', 'VERSION': '1.3.0', 'LAYERS': 'th_dop' if z >= 14 else 'th_dop200rgb', 'STYLES': '', 'FORMAT': 'image/jpeg', 'TRANSPARENT': 'false',
            'CRS': 'EPSG:3857', 'BBOX': f'{x0},{y0},{x0+s},{y0+s}', 'WIDTH': px, 'HEIGHT': px}
def hole(q):
    t = time.time()
    r = urllib.request.urlopen(urllib.request.Request(GP + '?' + urllib.parse.urlencode(q), headers={'Origin': 'https://bee-forest.github.io', 'User-Agent': 'Mozilla/5.0 (Linux; Android 14)'}), timeout=60)
    b = r.read(); return time.time() - t, len(b), r.headers
ORTE = [(50.6505, 10.9085), (50.95, 11.03), (50.56, 11.75), (50.68, 12.17)]
for z in (13, 15, 17, 19):
    for px in (256, 512, 1024):
        zeiten, groesse = [], []
        for i, (la, lo) in enumerate(ORTE):
            try:
                dt, n, hd = hole(kachel(la + 0.003 * i, lo, z, px)); zeiten.append(dt); groesse.append(n)
            except Exception as e:
                log.append(f'z{z} {px}px Fehler {e}')
        if zeiten:
            log.append(f'z{z} {px:4d}px: Median {statistics.median(zeiten):.2f} s, max {max(zeiten):.2f} s, je Fläche einer 256er-Kachel {statistics.median(zeiten)/(px/256)**2:.2f} s, {int(statistics.median(groesse)/1024)} KB')
try:
    dt, n, hd = hole(kachel(50.65, 10.9, 17, 256))
    log.append('Header: ' + ', '.join(f'{k}: {v}' for k, v in hd.items() if k.lower() in ('access-control-allow-origin', 'cache-control', 'expires', 'content-type', 'server', 'etag', 'last-modified')))
except Exception as e: log.append(f'Header Fehler {e}')
try:
    v = subprocess.run(['curl', '-sI', '--http2', '-o', '/dev/null', '-w', '%{http_version}', GP + '?SERVICE=WMS&REQUEST=GetCapabilities'], capture_output=True, text=True, timeout=60).stdout
    log.append(f'HTTP-Version: {v}')
except Exception as e: log.append(f'curl Fehler {e}')
for svc in ('WMTS',):
    for base in (GP, GP + '/wmts', 'https://www.geoproxy.geoportal-th.de/geoproxy/services/DOP_WMTS', 'https://www.geoproxy.geoportal-th.de/geoproxy/services/dop_wmts'):
        try:
            r = urllib.request.urlopen(base + f'?SERVICE={svc}&REQUEST=GetCapabilities', timeout=40); t = r.read(2000).decode('utf-8', 'replace')
            log.append(f'{svc} {base}: {t[:300]}')
        except Exception as e: log.append(f'{svc} {base}: {e}')
# parallel: 16 Kacheln 256 gleichzeitig vs 4 Kacheln 512
from concurrent.futures import ThreadPoolExecutor
for px, n in ((256, 16), (512, 4)):
    qs = []
    la, lo = 50.70, 11.00
    for i in range(n): qs.append(kachel(la + 0.0012 * (i // 4), lo + 0.0018 * (i % 4), 17, px))
    t = time.time()
    with ThreadPoolExecutor(6) as ex: list(ex.map(hole, qs))
    log.append(f'gleiche Fläche, 6 parallel: {n}× {px}px → {time.time()-t:.2f} s')
# Weite Zoomstufen: liefert th_dop200rgb ein Bild? (Varianz der Pixel)
from PIL import Image
import io
for z in (8, 9, 10, 11, 12, 13):
    for px in (256, 512):
        for lay in ('th_dop200rgb', 'th_dop'):
            q = kachel(50.85, 11.2, z, px); q['LAYERS'] = lay
            try:
                dt, n, hd = hole(q)
                r = urllib.request.urlopen(urllib.request.Request(GP + '?' + urllib.parse.urlencode(q), headers={'User-Agent': 'x'}), timeout=60).read()
                im = Image.open(io.BytesIO(r)).convert('L'); ext = im.getextrema()
                log.append(f'weit z{z} {px}px {lay}: {dt:.2f} s, {n//1024} KB, Helligkeit {ext}')
            except Exception as e:
                log.append(f'weit z{z} {px}px {lay}: Fehler {e}')
# Last: 24 Kacheln 512 gleichzeitig (12 parallel) bei z17/z18 – Fehlerquote
fehler = 0; t = time.time(); zeiten = []
def h2(q):
    try: return hole(q)[0]
    except Exception: return None
qs = [kachel(50.70 + 0.0009 * (i // 6), 11.0 + 0.0014 * (i % 6), 18, 512) for i in range(24)]
with ThreadPoolExecutor(12) as ex: res = list(ex.map(h2, qs))
log.append(f'Last z18 24×512 (12 parallel): {time.time()-t:.1f} s gesamt, Fehler {sum(r is None for r in res)}, langsamste {max(r for r in res if r):.1f} s')
open(OUT, 'w', encoding='utf-8').write('\n'.join(log) + '\n'); print('\n'.join(log))
