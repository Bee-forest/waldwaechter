"""Prüft die amtliche Beschriftung (ALKISV: Straßen-, Orts-, Gewässernamen) als Ebene über dem Luftbild. Ergebnis: data/geodienste/alkisv.txt + PNG"""
import math, os, urllib.request
OUT = os.path.join(os.path.dirname(__file__), '..', 'data', 'geodienste')
B = 'https://www.geoproxy.geoportal-th.de/geoproxy/services/ALKISV'
log = []
def merc(lat, lon):
    R = 6378137; return math.radians(lon) * R, math.log(math.tan(math.pi / 4 + math.radians(lat) / 2)) * R
x, y = merc(50.578, 11.81)
for name, hh in (('z17', 300), ('z15', 1200)):
    for lay in ('VerkehrsBeschriftung,SiedlungsName,GewaesserName,VegetationsName', 'VerkehrsBeschriftung', 'AngabenZurLage'):
        q = f'SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS={lay}&STYLES=&CRS=EPSG:3857&BBOX={x-hh},{y-hh},{x+hh},{y+hh}&WIDTH=512&HEIGHT=512&FORMAT=image/png&TRANSPARENT=true'
        try:
            r = urllib.request.urlopen(urllib.request.Request(f'{B}?{q}', headers={'User-Agent': 'Waldwaechter', 'Origin': 'https://bee-forest.github.io'}), timeout=60); b = r.read()
            fn = f'alkisv_{name}_{lay.split(",")[0]}{"_alle" if "," in lay else ""}.png'
            open(os.path.join(OUT, fn), 'wb').write(b)
            log.append(f'{name} {lay}: {r.status} {r.headers.get("Content-Type")} {len(b)} B CORS={r.headers.get("Access-Control-Allow-Origin")} -> {fn}')
        except Exception as e: log.append(f'{name} {lay}: Fehler {e}')
try:
    r = urllib.request.urlopen(f'{B}?SERVICE=WMS&REQUEST=GetCapabilities', timeout=60); t = r.read().decode('utf-8', 'replace')
    import re; log.append('Ebenen: ' + ', '.join(re.findall(r'<Name>([^<]+)</Name>', t)[:80]))
    log.append('Maßstäbe: ' + ' | '.join(f'{a}:{b}' for a, b in re.findall(r'<Name>([^<]+)</Name>.*?<MaxScaleDenominator>([^<]+)<', t, re.S)[:40]))
except Exception as e: log.append(f'Capabilities Fehler {e}')
open(os.path.join(OUT, 'alkisv.txt'), 'w', encoding='utf-8').write('\n'.join(log) + '\n'); print('\n'.join(log))
