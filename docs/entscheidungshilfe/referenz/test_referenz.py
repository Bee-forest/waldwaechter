"""Prüft die Referenzimplementierung gegen testfaelle.json:  python test_referenz.py"""
import json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import entscheidungshilfe as M
d = M.Daten(); J = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'testfaelle.json'), encoding='utf-8'))
fehler = 0
for c in J['faelle']:
    e, w = c['eingabe'], c['erwartet']
    if c['typ'] == 'einzelrechnung':
        ist = M.zielmenge_einzel(d, e['baumart'], e['alter'], e['hg'], e['ho'], e['G'], e['szenario'], V=e.get('V'))['zielmenge']; soll = w['zielmenge']
    elif c['typ'] == 'feldtabelle':
        ist = M.zielmenge_feld(d, e['baumart'], e['ho'], e['B'], e['szenario']); soll = w['zielmenge']
    elif c['typ'] == 'eingriffe':
        ist = M.eingriffe(e['zielmenge'])['menge_1']; soll = w['menge_1']
    elif c['typ'] == 'folgeeingriff':
        ist = M.menge_folgeeingriff(e['zielmenge'], e['bisher_gezaehlt'], e['verbleibende_eingriffe']); soll = w['menge']
    elif c['typ'] == 'zaehlvolumen':
        zv = M.zaehlvolumen_fuer_bestand(d, e['baumart'], e['alter'], e['hg']); ist = zv.fuer_stufe(3); soll = w['stufen'][3]
    if abs(ist - soll) > 0.01:
        fehler += 1; print('FEHLER', c.get('name', c['typ']), ist, soll)
print(len(J['faelle']), 'Fälle,', fehler, 'Fehler')
