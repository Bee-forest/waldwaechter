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
