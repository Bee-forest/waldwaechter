# App-Paket Entscheidungshilfe (Kapitel 6/7) – Stand 30.11.2026

| Datei | Wofür |
|---|---|
| `PROMPT_fuer_Claude.md` | Anleitung und Text zum Einfügen in die Claude-Sitzung, die die App ändert |
| `SPEZIFIKATION.md` | vollständige Beschreibung: Eingaben, Formeln, Eingriffe, Zählvolumen, Mengenzähler, Ausgaben, offene Entscheidungen |
| `daten/` | alle Stammdaten als CSV/JSON (korrigierte Ertragstafeln, Feldtabelle, Reduktionsfaktoren, Leitkurven, Formhöhen, Baumarten, Zählvolumen) |
| `referenz/entscheidungshilfe.py` | Referenzimplementierung in reinem Python |
| `referenz/testfaelle.json` | 86 Testfälle mit Sollwerten (Rechenbeispiel aus 6.5, 40 KI-Bestände in Einzelrechnung und Feldtabelle, Eingriffe, Zählvolumen) |
| `referenz/test_referenz.py` | prüft die Referenz gegen die Testfälle: `python referenz/test_referenz.py` |

Geprüft: Die Referenz reproduziert die Feldtabelle aus Kapitel 6 exakt (324 Felder) und die Einzelrechnung aus Kapitel 7 für alle Bestände ohne Abweichung.

Hinweis zur Arbeit: Im Rechenbeispiel 6.5 ergibt die Einzelrechnung 63,67 Vfm/ha. In der Arbeit steht 63,6, richtig gerundet wäre 63,7.
