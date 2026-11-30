"""Referenzimplementierung der Entscheidungshilfe (Masterarbeit Beerel, Kapitel 6/7, Stand 30.11.2026).

Reines Python ohne Zusatzpakete. Liest die Dateien aus ../daten. Dient als Vorlage für die App:
jede Funktion entspricht einer Formel aus Kapitel 6 (Nummer im Kommentar). Die Testfälle in
testfaelle.json müssen von jeder Portierung (z. B. TypeScript/Kotlin/Swift) exakt reproduziert werden.

Modi
- Feldtabelle (Standard): Eingaben Baumart, Oberhöhe-Klasse, B°-Stufe, Szenario -> Zielmenge aus feldtabelle.json
- Einzelrechnung: zusätzlich Alter, Mittelhöhe hg, Grundfläche G (und optional Vorrat V) -> Formeln 1-6
"""
import csv, json, math, os
from collections import defaultdict

HIER = os.path.dirname(os.path.abspath(__file__))
DATEN = os.path.join(HIER, '..', 'daten')


def _interp(x, xs, ys):
    """Lineare Interpolation wie numpy.interp: außerhalb gilt der Randwert (keine Extrapolation)."""
    if x <= xs[0]:
        return ys[0]
    if x >= xs[-1]:
        return ys[-1]
    for i in range(1, len(xs)):
        if x <= xs[i]:
            w = (x - xs[i - 1]) / (xs[i] - xs[i - 1])
            return ys[i - 1] + w * (ys[i] - ys[i - 1])
    return ys[-1]


def _zahl(s):
    return None if s in ('', None) else float(s)


# ----------------------------------------------------------------------------- Stammdaten
class Daten:
    def __init__(self, ordner=DATEN):
        j = lambda n: json.load(open(os.path.join(ordner, n), encoding='utf-8'))
        self.baumarten = {b['baumart']: b for b in j('baumarten.json')['baumarten']}
        self.leitbaumart = j('baumarten.json')['leitbaumart_je_gruppe']
        self.rf = j('reduktionsfaktoren.json')
        self.fh = j('formhoehen.json')
        self.lk = j('leitkurven.json')
        self.feld = {(f['gruppe'], f['hoehenklasse'], f['bstufe'], f['szenario']): f['zielmenge']
                     for f in j('feldtabelle.json')['felder']}
        self._lade_tafeln(os.path.join(ordner, 'ertragstafeln.csv'))

    def _lade_tafeln(self, pfad):
        raw = defaultdict(lambda: defaultdict(list)); self.konv = {}
        for r in csv.DictReader(open(pfad, encoding='utf-8'), delimiter=';'):
            t = r['Tafel']; self.konv[t] = r['LjZ-Zuordnung']
            raw[t][r['Bonität']].append({k: _zahl(r[k]) for k in ('Alter', 'ho', 'hg', 'dg', 'G', 'V', 'N', 'LjZ')})
        self.T, self.hokey = {}, {}
        for t, bl in raw.items():
            L = []
            for b, rows in bl.items():
                rows.sort(key=lambda x: x['Alter'])
                full = [x for x in rows if all(x[k] is not None for k in ('hg', 'G', 'V', 'N', 'dg'))]
                lz = [(x['Alter'], x['LjZ']) for x in rows if x['LjZ'] is not None]
                L.append(dict(lab=b, rows=full, lz=lz))
            self.hokey[t] = 'ho' if all(x['ho'] is not None for B in L for x in B['rows']) else 'hg'
            # Bonitätsblöcke nach hg im Alter 100 absteigend: u = 0 beste, u = 1 schlechteste Bonität
            L.sort(key=lambda B: -_interp(100, [x['Alter'] for x in B['rows']], [x['hg'] for x in B['rows']]))
            self.T[t] = L


# ----------------------------------------------------------------------------- Ertragstafel
class Tafel:
    """Zugriff auf eine Ertragstafel mit stetiger Bonitätsposition u (0 = beste … 1 = schlechteste)."""

    def __init__(self, d: Daten, name: str):
        self.d, self.t, self.L = d, name, d.T[name]

    def _pair(self, u):
        n = len(self.L); x = u * (n - 1); i = min(int(math.floor(x)), n - 2); return i, x - i

    def _at(self, B, a, k):
        return _interp(a, [x['Alter'] for x in B['rows']], [x[k] for x in B['rows']])

    def wert(self, u, a, k):
        i, w = self._pair(u)
        return (1 - w) * self._at(self.L[i], a, k) + w * self._at(self.L[i + 1], a, k)

    def altersbereich(self, u):
        i, _ = self._pair(u); A, B = self.L[i], self.L[i + 1]
        return max(A['rows'][0]['Alter'], B['rows'][0]['Alter']), min(A['rows'][-1]['Alter'], B['rows'][-1]['Alter'])

    def bonitaet(self, h, a, key='hg'):
        """Formel 1: u, bei dem die Tafelhöhe (Standard: Mittelhöhe hg) im Alter a gleich h ist; begrenzt auf 0…1."""
        f = lambda u: self.wert(u, a, key)
        if h >= f(0): return 0.0
        if h <= f(1): return 1.0
        lo, hi = 0.0, 1.0
        for _ in range(50):
            m = (lo + hi) / 2
            if f(m) > h: lo = m
            else: hi = m
        return (lo + hi) / 2

    def alter_aus_hoehe(self, u, h, key):
        lo, hi = self.altersbereich(u); f = lambda a: self.wert(u, a, key)
        if h < f(lo) or h > f(hi): return None
        for _ in range(60):
            m = (lo + hi) / 2
            if f(m) < h: lo = m
            else: hi = m
        return (lo + hi) / 2

    def _zuwachs_block(self, B, a, jahre):
        """Σ des laufenden Zuwachses über die Jahre a … a+jahre, jahresgenau je Tafelperiode.
        Zuordnung 'Ende': Wert in Zeile x gilt für (x−Schritt, x]; 'Anfang' (Eiche): für [x, x+Schritt).
        Vor dem ersten / nach dem letzten Tafelwert gilt der erste / letzte Wert."""
        lz = B['lz']; xs = [x for x, _ in lz]; ende = self.d.konv[self.t] == 'Ende'; per = []
        for j, (x, v) in enumerate(lz):
            if ende:
                s = xs[j - 1] if j > 0 else x - (xs[1] - xs[0]); per.append((s, x, v))
            else:
                e = xs[j + 1] if j + 1 < len(xs) else x + (x - xs[j - 1]); per.append((x, e, v))
        z, t0, t1 = 0.0, a, a + jahre
        for s, e, v in per:
            z += max(0.0, min(e, t1) - max(s, t0)) * v
        if t0 < per[0][0]: z += (min(per[0][0], t1) - t0) * per[0][2]
        if t1 > per[-1][1]: z += (t1 - max(per[-1][1], t0)) * per[-1][2]
        return z

    def zuwachs(self, u, a, jahre=10.0):
        i, w = self._pair(u)
        return (1 - w) * self._zuwachs_block(self.L[i], a, jahre) + w * self._zuwachs_block(self.L[i + 1], a, jahre)


# ----------------------------------------------------------------------------- Hilfsfunktionen
def reduktionsfaktor(d: Daten, tafel, B):
    """f_BA(B°): Reduktionsfaktor nach Volumenschlussgrad = B° (IFE/ORZ 1986)."""
    zeile = d.rf['zeile_je_tafel'].get(tafel, 'GFI')
    return _interp(B, d.rf['B_stuetzstellen'], d.rf['faktoren'][zeile])


def leitwert(d: Daten, kurve, ho):
    """Grundflächenleitkurve (FA_035 Anlage 10), Eingang Oberhöhe ho."""
    k = d.lk[kurve]
    if 'wie' in k: return leitwert(d, k['wie'], ho) * k['faktor']
    if ho < k['unter']: return k['wert_unter']
    if k['ab'] is not None and ho >= k['ab']: return k['wert_ab']
    return sum(c * ho ** i for i, c in enumerate(k['koeff_aufsteigend']))


def formhoehe(d: Daten, tafel, h):
    col = d.fh['formhoehe_m'][d.fh['spalte_je_tafel'].get(tafel, tafel)]
    hs = [x for x, y in zip(d.fh['hoehen_m'], col) if y is not None]; ys = [y for y in col if y is not None]
    return _interp(h, hs, ys)


N_SZENARIO = {1: 1.10, 2: 0.60, 3: 0.50}   # Formel 4
H_MAX = {True: 80.0, False: 55.0}          # Formel 6, Vfm/ha je Jahrzehnt (Nadelholz / Laubholz)
MAX_JE_EINGRIFF = 50.0                     # Formel 7/9
MIN_G = 0.5                                # Formel 12, m²/ha je Jahrzehnt


def regel(G, G_et, V_durch_G, Z10, B, szenario, LW, nadel):
    """Formeln 4-6: Zielmenge je Jahrzehnt (Vfm/ha)."""
    N = N_SZENARIO[szenario] * Z10
    E1 = max(N, (G - LW) * V_durch_G) if G > LW else N * G / LW     # Formel 5
    H = H_MAX[nadel] * min(1.0, B / 0.8)                              # Formel 6
    return min(E1, H)


# ----------------------------------------------------------------------------- Modus Feldtabelle
HOEHENKLASSEN = {'<25': 20.0, '25-30': 27.5, '>=30': 32.5}
BSTUFEN = ['<0,5', '0,5', '0,6', '0,7', '0,8', '0,9', '1,0', '1,1', '>=1,2']
BSTUFEN_MITTE = [0.45, 0.55, 0.65, 0.75, 0.85, 0.95, 1.05, 1.15, 1.25]


def hoehenklasse(ho):
    return '<25' if ho < 25 else ('25-30' if ho < 30 else '>=30')


def bstufe(B):
    if B < 0.5: return '<0,5'
    if B >= 1.2: return '>=1,2'
    return BSTUFEN[1 + int(math.floor(round((B - 0.5) * 10, 9)))]


def zielmenge_feld(d: Daten, baumart, ho, B, szenario):
    g = d.baumarten[baumart]['gruppe']
    return d.feld[(g, hoehenklasse(ho), bstufe(B), int(szenario))]


def feldtabelle_neu_berechnen(d: Daten):
    """Erzeugt die 324 Felder (Kapitel 6.3.5). Nur nötig, wenn Faktoren geändert werden."""
    out = {}
    for g, leit in d.leitbaumart.items():
        tf = Tafel(d, leit); nadel = g in ('Fi/Ta/Dgl', 'Ki/Lä')
        for hk, ho in HOEHENKLASSEN.items():
            for bs, B in zip(BSTUFEN, BSTUFEN_MITTE):
                for sz in (1, 2, 3):
                    w = []
                    for u in (0, .25, .5, .75, 1):
                        a = tf.alter_aus_hoehe(u, ho, d.hokey[leit])   # Feld wird über die Oberhöhe angesetzt
                        if a is None: continue
                        Get = tf.wert(u, a, 'G'); VG = tf.wert(u, a, 'V') / Get
                        Z10 = tf.zuwachs(u, a) * reduktionsfaktor(d, leit, B)
                        w.append(regel(B * Get, Get, VG, Z10, B, sz, leitwert(d, leit, ho), nadel))
                    w.sort()
                    out[(g, hk, bs, sz)] = (w[len(w) // 2] if len(w) % 2 else (w[len(w) // 2 - 1] + w[len(w) // 2]) / 2) if w else None
        for bs in BSTUFEN:   # leere Felder: Wert der nächsten Höhenklasse derselben Zeile
            for sz in (1, 2, 3):
                ks = list(HOEHENKLASSEN); v = [out[(g, h, bs, sz)] for h in ks]
                for j, h in enumerate(ks):
                    if v[j] is None:
                        nb = [x for x in v[j + 1:] if x is not None] + [x for x in v[:j][::-1] if x is not None]
                        out[(g, h, bs, sz)] = nb[0]
    return out


# ----------------------------------------------------------------------------- Modus Einzelrechnung
def zielmenge_einzel(d: Daten, baumart, alter, hg, ho, G, szenario, V=None, B=None):
    """Formeln 1-6 mit den Werten des Bestandes. V optional (sonst G · Formhöhe(hg)),
    B optional (sonst B° = G / G_ET, Formel 2). Gibt ein Dict mit allen Zwischenwerten zurück."""
    ba = d.baumarten[baumart]; t = ba['ertragstafel']; tf = Tafel(d, t)
    u = tf.bonitaet(hg, alter, 'hg')                                    # Formel 1
    lo, hi = tf.altersbereich(u); ac = min(max(alter, lo), hi)
    G_et = tf.wert(u, ac, 'G')
    B_rech = G / G_et                                                   # Formel 2
    f = reduktionsfaktor(d, t, B_rech)
    Z10 = tf.zuwachs(u, alter) * f                                      # Formel 3
    LW = leitwert(d, ba['leitkurve_einzelrechnung'], ho)
    if V is None: V = G * formhoehe(d, t, hg)
    Bh = B if B is not None else B_rech
    E = regel(G, G_et, V / G, Z10, Bh, int(szenario), LW, ba['nadelholz'])
    return dict(u=u, G_ET=G_et, B=B_rech, f_BA=f, Z10=Z10, LW=LW, V=V, zielmenge=E)


# ----------------------------------------------------------------------------- Eingriffe
def eingriffe(zielmenge):
    """Kapitel 6.4.1: Anzahl, Abstand und Menge des ersten Eingriffs (Formel 7)."""
    E = 1 if zielmenge < 40 else (2 if zielmenge < 100 else 3)
    return dict(anzahl=E, abstand_jahre=10.0 / E, menge_1=min(MAX_JE_EINGRIFF, zielmenge / E))


def menge_folgeeingriff(zielmenge, bisher_gezaehlt, verbleibende_eingriffe):
    """Formel 9."""
    return min(MAX_JE_EINGRIFF, max(0.0, (zielmenge - bisher_gezaehlt) / verbleibende_eingriffe))


def rasterabstand(szenario):
    return 12.5 if int(szenario) == 3 else 25.0


def klassenanteile(szenario, schichtung):
    """Festlegung 6.1: einschichtig 100 % aus der Hauptklasse, sonst 60/20/20. Klassen: 'duenn','mittel','dick'."""
    haupt = {1: 'dick', 2: 'mittel', 3: 'duenn'}[int(szenario)]
    if schichtung == 'einschichtig': return {haupt: 1.0}
    return {k: (0.6 if k == haupt else 0.2) for k in ('duenn', 'mittel', 'dick')}


# ----------------------------------------------------------------------------- Zählvolumen
STUFEN = [(7, 15), (15, 25), (25, 35), (35, 50)]   # Stufen nach Augenmaß; ab 50 cm wird gemessen


class Zaehlvolumen:
    """Formeln 10/11: v(d) = π/4·(d/100)²·FH(h(d)·k_h), h(d) = hg der Tafel im Alter mit dg = d."""

    def __init__(self, d: Daten, tafel, u, k_h=1.0):
        self.d, self.t, self.tf, self.u, self.kh = d, tafel, Tafel(d, tafel), u, k_h

    def _alter_bei_dg(self, dd):
        lo, hi = self.tf.altersbereich(self.u)
        if self.tf.wert(self.u, lo, 'dg') >= dd: return lo
        if self.tf.wert(self.u, hi, 'dg') <= dd: return hi
        for _ in range(50):
            m = (lo + hi) / 2
            if self.tf.wert(self.u, m, 'dg') < dd: lo = m
            else: hi = m
        return (lo + hi) / 2

    def hoehe(self, dd):
        return self.tf.wert(self.u, self._alter_bei_dg(dd), 'hg') * self.kh

    def volumen(self, dd):
        return math.pi / 4 * (dd / 100) ** 2 * formhoehe(self.d, self.t, self.hoehe(dd))

    def fuer_stufe(self, stufe_index):
        """Angesprochener Baum: Volumen an der Stufenobergrenze (15/25/35/50 cm)."""
        return self.volumen(STUFEN[stufe_index][1])

    @staticmethod
    def grundflaeche_mindestnutzung(stufe_index=None, bhd=None):
        """Formel 12: angesprochene Bäume mit der Stufenuntergrenze (7/15/25/35 cm), gemessene mit BHD."""
        dd = bhd if bhd is not None else STUFEN[stufe_index][0]
        return math.pi / 4 * (dd / 100) ** 2


def zaehlvolumen_fuer_bestand(d: Daten, baumart, alter=None, hg=None, u_standard=0.0):
    """Ohne Alter/hg (Feldtabellen-Modus): Bonität unbekannt -> u_standard (siehe Spezifikation, offene Entscheidung)."""
    t = d.baumarten[baumart]['ertragstafel']; tf = Tafel(d, t)
    if alter is None or hg is None:
        return Zaehlvolumen(d, t, u_standard, 1.0)
    u = tf.bonitaet(hg, alter, 'hg')
    lo, hi = tf.altersbereich(0.0); a0 = min(max(alter, lo), hi)
    kh = max(1.0, hg / tf.wert(0.0, a0, 'hg'))                          # Formel 11
    return Zaehlvolumen(d, t, u, kh)


# ----------------------------------------------------------------------------- Mengenzähler (je Eingriff)
class Mengenzaehler:
    """Zählt im Wald mit (Kapitel 6.4.2). Bestand in ha-Werten; Fläche des Bestandes in ha für die Umrechnung.

    Ablauf je Rasterpunkt:
      1. zuteilung = (budget − gezählt) / verbleibende Punkte; je Klasse defizit += zuteilung · anteil
      2. vorgeschlagene Klasse = die mit größtem defizit / Zählvolumen der Klasse
      3. ein Baum wird angenommen, wenn gezählt + v ≤ budget; höchstens 3 Bäume je Punkt
      4. nach dem letzten Punkt: Rückweg-Auffüllen; nach dem letzten Eingriff: Mindestnutzung prüfen
    """
    KLASSE_STUFEN = {'duenn': (0, 1), 'mittel': (2, 3), 'dick': ()}
    KLASSE_REF_BHD = {'duenn': 16.0, 'mittel': 37.5, 'dick': 60.0}   # nur zur Priorisierung der Klassen

    def __init__(self, zv: Zaehlvolumen, menge_ha, flaeche_ha, punkte, anteile, g_vorher_ha=0.0):
        self.zv, self.budget, self.fl, self.P, self.anteile = zv, menge_ha * flaeche_ha, flaeche_ha, punkte, anteile
        self.gez = 0.0; self.g = 0.0; self.g_vorher = g_vorher_ha * flaeche_ha; self.n = 0
        self.defizit = {k: 0.0 for k in anteile}; self.punkt = -1; self.je_punkt = 0
        self.vref = {k: zv.volumen(self.KLASSE_REF_BHD[k]) for k in anteile}

    def naechster_punkt(self):
        self.punkt += 1; self.je_punkt = 0
        rest = max(1, self.P - self.punkt)
        zut = (self.budget - self.gez) / rest
        for k, s in self.anteile.items(): self.defizit[k] += zut * s
        return self.vorschlag()

    def vorschlag(self):
        """Welche Klasse soll am aktuellen Punkt ausgezeichnet werden? None = weiter zum nächsten Punkt."""
        if self.je_punkt >= 3: return None
        k = max(self.defizit, key=lambda c: self.defizit[c] / self.vref[c])
        if self.defizit[k] < 0.5 * self.vref[k] or self.gez + self.vref[k] > self.budget + 1e-9: return None
        return k

    def baum(self, klasse, stufe_index=None, bhd=None):
        """Nutzer meldet einen Baum: Stufe (0-3) oder gemessener BHD (dick). Gibt True zurück, wenn angenommen."""
        v = self.zv.volumen(bhd) if bhd is not None else self.zv.fuer_stufe(stufe_index)
        if self.gez + v > self.budget + 1e-9 or self.je_punkt >= 3: return False
        self.gez += v; self.n += 1; self.je_punkt += 1
        self.g += Zaehlvolumen.grundflaeche_mindestnutzung(stufe_index, bhd)
        if klasse in self.defizit: self.defizit[klasse] -= v
        return True

    def gezaehlt_ha(self): return self.gez / self.fl
    def mindestnutzung_erreicht(self): return (self.g + self.g_vorher) / self.fl >= MIN_G - 1e-12


if __name__ == '__main__':
    d = Daten()
    r = zielmenge_einzel(d, 'Fichte', alter=70, hg=26.1, ho=28.5, G=33.0, szenario=2, V=430)
    print('Rechenbeispiel Einzelrechnung:', {k: round(v, 2) for k, v in r.items()})
    print('Feldtabelle Fi 27,5 m, B° 0,75, Sz 2:', round(zielmenge_feld(d, 'Fichte', 27.5, 0.75, 2), 1))
    zv = zaehlvolumen_fuer_bestand(d, 'Fichte', 70, 26.1)
    print('Zählvolumen Stufen:', [round(zv.fuer_stufe(i), 2) for i in range(4)], '55/70 cm:', round(zv.volumen(55), 2), round(zv.volumen(70), 2))
    print('Eingriffe:', eingriffe(55.8))
