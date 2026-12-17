"""Prüft, welche LiDAR-/Höhendienste in Thüringen gerade erreichbar sind (WMS/WCS im Geoproxy, ATOM-Download).
Ergebnis: data/geodienste/lidar.txt"""
import os, re, urllib.request
OUT = os.path.join(os.path.dirname(__file__), '..', 'data', 'geodienste')
log = []
def get(url, n=1500):
    try:
        r = urllib.request.urlopen(urllib.request.Request(url, headers={'Origin': 'https://bee-forest.github.io', 'User-Agent': 'Waldwaechter'}), timeout=60)
        b = r.read(); t = b[:200000].decode('utf-8', 'replace')
        return f'{r.status} {r.headers.get("Content-Type")} {len(b)} B CORS={r.headers.get("Access-Control-Allow-Origin")}', t
    except Exception as e: return f'Fehler {e}', ''
GP = 'https://www.geoproxy.geoportal-th.de/geoproxy/services'
for s in ([] if os.environ.get('NUR_DOWNLOAD') else ['DOM', 'NDOM', 'DGM', 'DGM1', 'DOM1', 'HOEHE', 'Hoehe', 'INSPIREel', 'INSPIREel_wcs', 'INSPIREel_WCS', 'DGM_WCS', 'DOM_WCS', 'gelaende/hangneigung', 'hangneigung', 'LIDAR', 'lidar', 'Laserscan']):
    for svc in ('WMS', 'WCS'):
        st, t = get(f'{GP}/{s}?SERVICE={svc}&REQUEST=GetCapabilities')
        namen = re.findall(r'<(?:wcs:)?(?:Name|CoverageId|Identifier)>([^<]+)<', t)[:30]
        titel = re.findall(r'<Title>([^<]+)<', t)[:3]
        log.append(f'{s} {svc}: {st} | Titel {titel} | Ebenen/Coverages {namen}')
for u in ['https://geoportal.geoportal-th.de/dienste/atom_th_hoehendaten_dom?type=service&id=597871e8-45ef-4436-b747-ddba363251e8',
          'https://geoportal.geoportal-th.de/dienste/atom_th_hoehendaten_dgm?type=service&id=076b4473-7334-4ce5-bee4-13651807b58b',
          'https://www.geoportal-th.de/de-de/Downloadbereiche/Download-Offene-Geodaten-Th%C3%BCringen/Download-H%C3%B6hendaten',
          'https://geoportal.geoportal-th.de/hoehendaten/uebersicht.html',
          'https://geoportal.thueringen.de/gdi-th/download-offene-geodaten/download-hoehendaten',
          'https://geoportal.thueringen.de/dienste/atom_th_hoehendaten_dom?type=service&id=597871e8-45ef-4436-b747-ddba363251e8',
          'https://geoportal.thueringen.de/dienste/atom_th_hoehendaten_dgm?type=service&id=076b4473-7334-4ce5-bee4-13651807b58b',
          'https://geoportal.thueringen.de/dienste/atom_th_hoehendaten_dom?type=dataset&id=3b5d8d9c-775d-4617-8dfe-71480d6472a6',
          'https://geoportal.thueringen.de/hoehendaten/uebersicht.html',
          'https://www.geoproxy.geoportal-th.de/download-service/opendata/hoehendaten/',
          'https://geoportal.thueringen.de/geoproxy/services/DGM?SERVICE=WMS&REQUEST=GetCapabilities']:
    st, t = get(u)
    log.append(f'{u}: {st} | {re.sub(r"\\s+", " ", t)[:600]}')
    for l in sorted(set(re.findall(r'https?://[^"\'<>\s]+(?:zip|tif|xml|json|atom)[^"\'<>\s]*', t)))[:25]: log.append(f'   Link {l}')
open(os.path.join(OUT, 'lidar.txt'), 'w', encoding='utf-8').write('\n'.join(log) + '\n'); print('\n'.join(log))

# Luftbild: Probe-Kacheln speichern (Prüfung auf Hinweis-/Werbebilder)
import math
def merc(lat, lon):
    R = 6378137; return math.radians(lon) * R, math.log(math.tan(math.pi / 4 + math.radians(lat) / 2)) * R
x, y = merc(50.578, 11.81)
for nm, hh in (('th_dop', 300), ('th_dop200rgb', 3000)):
    for host in ('https://www.geoproxy.geoportal-th.de/geoproxy/services/DOP', 'https://geoportal.thueringen.de/geoproxy/services/DOP'):
        q = f'SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS={nm}&STYLES=&CRS=EPSG:3857&BBOX={x-hh},{y-hh},{x+hh},{y+hh}&WIDTH=512&HEIGHT=512&FORMAT=image/jpeg'
        try:
            r = urllib.request.urlopen(urllib.request.Request(f'{host}?{q}', headers={'User-Agent': 'Waldwaechter'}), timeout=60); b = r.read()
            fn = f'dop_probe_{nm}_{"neu" if "thueringen.de" in host else "alt"}.{"jpg" if b[:2] == bytes([255, 216]) else "bin"}'
            open(os.path.join(OUT, fn), 'wb').write(b)
            log.append(f'DOP {nm} {host}: {r.status} {r.headers.get("Content-Type")} {len(b)} B -> {fn}')
        except Exception as e: log.append(f'DOP {nm} {host}: Fehler {e}')
open(os.path.join(OUT, 'lidar.txt'), 'w', encoding='utf-8').write('\n'.join(log) + '\n')
