#!/usr/bin/env python3
"""Erzeugt aus dem landesweiten DGM25 (TLBG, © GDI-Th, dl-de/by-2-0) Höhenkacheln im Terrarium-Format
(Web-Mercator, 256 px, PNG: Höhe = R·256 + G + B/256 − 32768) unter data/dgm25/{z}/{x}/{y}.png.
Die App rechnet daraus Hangneigung, Exposition und Höhenlage – amtliches Geländemodell (Boden, ohne Bäume)
statt SRTM/EU-DEM. Höhe auf 0,1 m gerundet (bessere Kompression).
Aufruf: python3 tools/dgm25_kacheln.py dgm25_landesweit_th_2026-01.tif"""
import math, os, sys
import numpy as np, rasterio
from rasterio.warp import reproject, Resampling
from rasterio.transform import from_bounds
from scipy import ndimage
from PIL import Image

SRC = sys.argv[1]
OUT = os.path.join(os.path.dirname(__file__), '..', 'data', 'dgm25')
R = 6378137.0
def tile_bounds(z, x, y):
    n = 2 ** z; size = 2 * math.pi * R / n; x0 = -math.pi * R + x * size; y1 = math.pi * R - y * size
    return x0, y1 - size, x0 + size, y1
def lonlat2tile(lon, lat, z):
    n = 2 ** z; return int((lon + 180) / 360 * n), int((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n)

with rasterio.open(SRC) as ds:
    a = ds.read(1).astype(np.float32); nod = ds.nodata
    gueltig = a > -1000 if nod is None else (a != nod) & (a > -1000)
    # Lücken (außerhalb Thüringens) mit dem nächsten Wert füllen, damit an der Landesgrenze keine Steilkanten entstehen
    _, (iy, ix) = ndimage.distance_transform_edt(~gueltig, return_indices=True)
    voll = a[iy, ix]
    tr, crs = ds.transform, ds.crs
    from rasterio.warp import transform_bounds
    lon0, lat0, lon1, lat1 = transform_bounds(crs, 'EPSG:4326', *ds.bounds)
n_ges = 0; bytes_ges = 0
for z in (11, 12):
    tx0, ty0 = lonlat2tile(lon0, lat1, z); tx1, ty1 = lonlat2tile(lon1, lat0, z)
    for x in range(tx0, tx1 + 1):
        for y in range(ty0, ty1 + 1):
            b = tile_bounds(z, x, y)
            dst = np.zeros((256, 256), np.float32); maske = np.zeros((256, 256), np.float32)
            reproject(voll, dst, src_transform=tr, src_crs=crs, dst_transform=from_bounds(*b, 256, 256), dst_crs='EPSG:3857', resampling=Resampling.bilinear)
            reproject(gueltig.astype(np.float32), maske, src_transform=tr, src_crs=crs, dst_transform=from_bounds(*b, 256, 256), dst_crs='EPSG:3857', resampling=Resampling.nearest)
            if maske.max() < 0.5: continue  # Kachel ohne Thüringer Daten
            v = np.round(dst * 10) / 10 + 32768.0
            r = np.floor(v / 256); g = np.floor(v - r * 256); bl = np.round((v - r * 256 - g) * 256)
            img = np.stack([r, g, np.clip(bl, 0, 255)], -1).astype(np.uint8)
            os.makedirs(os.path.join(OUT, str(z), str(x)), exist_ok=True)
            p = os.path.join(OUT, str(z), str(x), f'{y}.png')
            Image.fromarray(img, 'RGB').save(p, optimize=True)
            n_ges += 1; bytes_ges += os.path.getsize(p)
print(f'{n_ges} Kacheln, {bytes_ges / 1e6:.1f} MB')
open(os.path.join(OUT, 'quelle.txt'), 'w', encoding='utf-8').write('DGM25 Thüringen (landesweit, Stand 2026-01), TLBG – © GDI-Th, dl-de/by-2-0. Terrarium-Kodierung, Zoom 11 und 12.\n')
