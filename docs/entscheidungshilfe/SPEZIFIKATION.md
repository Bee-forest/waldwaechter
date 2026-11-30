# Entscheidungshilfe Durchforstung – Spezifikation für die App

Stand 30.11.2026 · Grundlage: Masterarbeit Beerel, Kapitel 6 (Herleitung) und 7 (Untersuchung), Fassung mit korrigierten Ertragstafeln (Nicke 1997) und Bonitierung über die Mittelhöhe hg.

Diese Datei beschreibt **was** die App rechnen und anzeigen soll. Die Referenzimplementierung `referenz/entscheidungshilfe.py` zeigt **wie**, und `referenz/testfaelle.json` legt fest, welche Zahlen herauskommen müssen.

---

## 1 Überblick

Das Verfahren hat zwei Teile:

1. **Planung (vor dem Waldbegang):** Aus wenigen Angaben wird die **Zielmenge je Jahrzehnt** (Vfm/ha) bestimmt, daraus die Zahl der Eingriffe und die Menge des ersten Eingriffs.
2. **Ausführung (im Wald):** Ein Raster wird abgelaufen. An jedem Punkt schlägt die App eine Stärkeklasse vor. Jeder ausgezeichnete Baum wird mit seinem **Zählvolumen** im **Mengenzähler** addiert. Ist die Menge des Eingriffs erreicht, nimmt der Zähler keine weiteren Bäume an. Am Ende wird die **Mindestnutzung** geprüft.

```
Eingaben ──► Zielmenge (Feldtabelle ODER Einzelrechnung) ──► Eingriffe (Anzahl, Menge M1)
                                                                   │
                         Zählvolumen je Stufe  ◄── Baumart, Bonität ┘
                                   │
          Raster ablaufen ──► Vorschlag je Punkt ──► Baum melden ──► Mengenzähler
                                                                   │
                                          Ende Eingriff: Rückweg auffüllen, Mindestnutzung prüfen
```

---

## 2 Eingaben

| Eingabe | Pflicht | Quelle | Werte |
|---|---|---|---|
| Hauptbaumart | ja | Baumartenlayer / Auswahl | Liste in `daten/baumarten.json` |
| Oberhöhe ho (m) | ja | LiDAR / Schätzung | Zahl |
| Bestockungsgrad B° | ja | Schätzung (Bildvergleich) | Stufe `<0,5`, `0,5` … `1,1`, `>=1,2` |
| Szenario | ja | Schätzung | 1 = viele dicke, 2 = viele mittlere, 3 = viele dünne Bäume |
| Schichtung | ja | Schätzung | einschichtig, zweischichtig, mehrschichtig |
| Bestandesfläche (ha) | ja | Karte | Zahl |
| Alter A (Jahre) | nein | Forsteinrichtung / Revierbuch | Zahl |
| Mittelhöhe hg (m) | nein | Messung / Forsteinrichtung | Zahl |
| Grundfläche G (m²/ha) | nein | Winkelzählprobe | Zahl |
| Vorrat V (Vfm/ha) | nein | Forsteinrichtung | Zahl; fehlt er, gilt V = G · Formhöhe(hg) |

**Modus-Wahl:** Sind **Alter, hg und G** bekannt, rechnet die App die **Einzelrechnung** (genauer). Sonst gilt die **Feldtabelle**. *(Wunsch der Verfasserin; bitte bestätigen, siehe Abschnitt 9.)*

---

## 3 Stammdaten (Ordner `daten/`)

| Datei | Inhalt |
|---|---|
| `baumarten.json` | Baumart → Ertragstafel, Leitkurve (Einzelrechnung), Baumartengruppe, Nadelholz ja/nein; Leitbaumart je Gruppe |
| `ertragstafeln.csv` | korrigierte Ertragstafeln (verbleibender Bestand) im Langformat: Tafel, Bonität, Alter, ho, hg, dg, G, V, N, LjZ, LjZ-Zuordnung |
| `feldtabelle.json` / `.csv` | 324 Zielmengen: Gruppe × Höhenklasse × B°-Stufe × Szenario |
| `reduktionsfaktoren.json` | Reduktionsfaktoren für den Zuwachs nach B° (IFE/ORZ 1986) |
| `leitkurven.json` | Grundflächenleitkurven (FA_035 Anlage 10) als Polynome der Oberhöhe |
| `formhoehen.json` | Formhöhentarif Laer & Speidel 1959 nach Mittelhöhe |
| `zaehlvolumen_tabelle.csv` | vorberechnete Zählvolumen je Tafel, Bonität u (0 / 0,25 / 0,5 / 0,75 / 1), Stufe und gemessenem BHD 50–100 cm |

**Interpolation überall:** linear; außerhalb der Tabelle gilt der Randwert (keine Extrapolation).

---

## 4 Zielmenge

### 4.1 Feldtabelle (Standard)

1. Gruppe aus der Hauptbaumart (`baumarten.json`): `Fi/Ta/Dgl`, `Ki/Lä`, `Bu/Laub`, `Eiche`.
2. Höhenklasse aus ho: `<25` (ho < 25), `25-30` (25 ≤ ho < 30), `>=30`.
3. B°-Stufe: `<0,5` (B° < 0,5), `0,5` (0,50–0,59), … `1,1` (1,10–1,19), `>=1,2`.
4. Zielmenge = `feldtabelle[gruppe][höhenklasse][B°-Stufe][szenario]`.

### 4.2 Einzelrechnung (wenn Alter, hg und G bekannt)

| Schritt | Formel (Nr. in Kap. 6) |
|---|---|
| Bonität u | Tafel-hg(u, A) = hg (1); u ∈ [0, 1], 0 = beste Bonität; Bisektion |
| Tafelgrundfläche | G_ET = G des verbleibenden Bestandes bei (u, A); A begrenzt auf den Tafelbereich |
| Bestockungsgrad | B° = G / G_ET (2) |
| Zehnjahreszuwachs | Z10 = f_BA(B°) · Σ LjZ jahresgenau von A bis A+10 (3) |
| Nutzung | N = n_S · Z10 mit n₁ = 1,10, n₂ = 0,60, n₃ = 0,50 (4) |
| Leitkurve | LW = Leitkurve der Baumart (Spalte `leitkurve_einzelrechnung`) bei ho |
| Korrektur | E′ = max(N; (G − LW) · V/G) wenn G > LW, sonst N · G/LW (5) |
| Höchstmenge | H = H_max · min(1; B°/0,8) mit H_max = 80 (Nadelholz) bzw. 55 (Laubholz) (6) |
| Zielmenge | E_ziel = min(E′; H) (6) |

**Jahresgenauer Zuwachs:** Jedes Jahr erhält den LjZ der Tafelperiode, in die es fällt. Bei `LjZ-Zuordnung = Ende` gilt der Wert in Zeile x für die Jahre vor x (Zeile 70 = 60–70), bei `Anfang` (Eiche) für die Jahre ab x. Vor dem ersten bzw. nach dem letzten Tafelwert gilt der erste bzw. letzte Wert. Beispiel Alter 63, 5-Jahres-Perioden: 2 · LjZ(65) + 5 · LjZ(70) + 3 · LjZ(75).

**Bonitäts-Interpolation:** Die Bonitätsblöcke einer Tafel werden nach hg im Alter 100 absteigend sortiert (bester zuerst). u wird auf die Blöcke verteilt: bei n Blöcken liegt Block i bei u = i/(n−1); dazwischen linear.

**Prüfwerte (Rechenbeispiel 6.5):** Fichte, A = 70, hg = 26,1, ho = 28,5, G = 33,0, V = 430, Szenario 2 → u = 0,235, G_ET = 45,51, B° = 0,725, f_BA = 0,725, Z10 = 110,5, LW = 34,36, **E_ziel = 63,67 Vfm/ha**.

---

## 5 Eingriffe

| Regel | Wert |
|---|---|
| Anzahl E | E_ziel < 40 → 1; 40 ≤ E_ziel < 100 → 2; ≥ 100 → 3 |
| Abstand | 10/E Jahre (bei 2 Eingriffen 5 Jahre) |
| Menge 1. Eingriff | M₁ = min(50; E_ziel / E) (7) |
| Menge Folgeeingriff | Mₑ = min(50; (E_ziel − bisher gezählt) / verbleibende Eingriffe) (9) |
| Raster | 25 m; Szenario 3: 12,5 m; bei jedem Eingriff neu und zufällig versetzt; Ablauf in Schlangenlinie |
| Bäume je Punkt | höchstens 3 |
| Suchkreis | 10 m; ohne passenden Baum 15 m; sonst der Baum mit den ähnlichsten Eigenschaften |
| Klassenanteile | einschichtig: 100 % Hauptklasse; zwei-/mehrschichtig: Hauptklasse 60 %, andere je 20 %. Hauptklasse: Sz 1 dick, Sz 2 mittel, Sz 3 dünn |

Die App speichert nach jedem Eingriff die gezählte Menge und Grundfläche, damit der Folgeeingriff (Formel 9) und die Mindestnutzung über das Jahrzehnt richtig gerechnet werden.

---

## 6 Zählvolumen

Der Anwender meldet je Baum entweder eine **Stufe nach Augenmaß** oder einen **gemessenen BHD** (ab 50 cm):

| Stufe | BHD | Klasse | gezählt mit (Volumen) | Mindestnutzung mit (Grundfläche) |
|---|---|---|---|---|
| 0 | 7 bis unter 15 cm | dünn | 15 cm | 7 cm |
| 1 | 15 bis unter 25 cm | dünn | 25 cm | 15 cm |
| 2 | 25 bis unter 35 cm | mittel | 35 cm | 25 cm |
| 3 | 35 bis unter 50 cm | mittel | 50 cm | 35 cm |
| – | ab 50 cm, gemessen | dick | gemessener BHD | gemessener BHD |

**Formel (10/11):** v(d) = π/4 · (d/100)² · FH(h(d) · k_h)

- h(d) = Tafel-hg im Alter, in dem der Tafel-dg = d ist (bei Bonität u; Bisektion über das Alter, begrenzt auf den Tafelbereich)
- FH = Formhöhe der Tafelbaumart aus `formhoehen.json` (Douglasie → Spalte Fichte)
- k_h = max(1; hg / Tafel-hg(u = 0, A)); nur in der Einzelrechnung, sonst 1

**Bonität für das Zählvolumen:**
- Einzelrechnung: u aus Formel 1.
- Feldtabelle (Bonität unbekannt): **u = 0, also die beste Bonität (vorsichtig, größte Volumen)**. Das ist ein **Vorschlag**, siehe Abschnitt 9.

Beispiel Fichte, u = 0,235: 0,14 / 0,58 / 1,37 / 3,09 Vfm für die Stufen 0–3; 3,74 Vfm bei 55 cm, 6,06 Vfm bei 70 cm.

Das Zählvolumen wird im Folgeeingriff **nicht** pauschal erhöht. Gewachsene Bäume werden in der Stufe angesprochen, in der sie dann stehen.

---

## 7 Mengenzähler (je Eingriff)

Budget = Menge des Eingriffs (Vfm/ha) × Bestandesfläche (ha). Je Rasterpunkt:

1. **Zuteilung:** zut = (Budget − gezählt) / (verbleibende Punkte inkl. aktuellem); für jede Klasse k: Defizit_k += zut · Anteil_k.
2. **Vorschlag:** Klasse k mit größtem Defizit_k / v_ref(k), wobei v_ref = Zählvolumen bei 16 / 37,5 / 60 cm (dünn/mittel/dick). Kein Vorschlag (→ weiter zum nächsten Punkt), wenn Defizit_k < 0,5 · v_ref(k), wenn gezählt + v_ref(k) > Budget oder wenn am Punkt schon 3 Bäume ausgezeichnet sind.
3. **Baum melden:** Die App rechnet v des Baumes (Stufe oder BHD). Sie nimmt ihn nur an, wenn gezählt + v ≤ Budget. Bei Annahme: gezählt += v, Defizit_k −= v, Grundfläche_Mindest += g (Tabelle Abschnitt 6).
4. **Rückweg:** Ist nach dem letzten Punkt noch Budget übrig, werden die Punkte rückwärts abgelaufen. An Punkten mit weniger als 3 Bäumen wird ein Baum der Klassen nach absteigendem Anteil ausgezeichnet, solange einer in die Restmenge passt. Schluss, sobald das Restbudget kleiner ist als das kleinste Zählvolumen.
5. **Mindestnutzung (nur nach dem letzten Eingriff des Jahrzehnts):** Ist Σ Grundfläche (alle Eingriffe) < 0,5 m²/ha, werden reihum an den Rasterpunkten weitere Bäume ausgezeichnet, je Punkt der schwächste passende (dünn vor mittel vor dick). Grenzen: 3 Bäume je Punkt; insgesamt gezählt ≤ 50 Vfm/ha.

**Anzeige im Wald (Vorschlag):** aktueller Punkt und Weg zum nächsten · vorgeschlagene Klasse · Anzahl bisher am Punkt (max. 3) · Balken gezählt/Menge · Hinweis „Menge erreicht“ · am Ende Mindestnutzung erreicht ja/nein.

---

## 8 Ausgaben

- Planung: Zielmenge je Jahrzehnt, Modus (Feldtabelle/Einzelrechnung), Anzahl Eingriffe, Abstand, Menge 1. Eingriff, Rasterabstand, Klassenanteile, Zählvolumen je Stufe.
- Nach dem Eingriff: gezählte Menge (Vfm/ha), Zahl der Bäume, Grundfläche, Mindestnutzung erreicht, Restmenge für den Folgeeingriff, Datum des Folgeeingriffs.
- Hinweis an den Anwender: Die gezählte Menge ist bewusst vorsichtig. Tatsächlich entnommen werden erfahrungsgemäß etwa 70–75 % des Gezählten (Kapitel 7).

---

## 9 Offene Entscheidungen (bitte vor der Umsetzung festlegen)

1. **Bonität für das Zählvolumen im Feldtabellen-Modus:** Vorschlag u = 0 (vorsichtig). In Kapitel 7 wurde mit der tatsächlichen Bonität jedes Bestandes simuliert; mit u = 0 werden die Bäume größer gezählt, die Entnahme fällt also etwas geringer aus (bei Kiefer bis zu 30 % größere Zählvolumen als bei u = 0,5). Alternative: u = 0,5 (passt zum Median der Feldtabelle).
2. **Einzelrechnung, wenn Alter, hg und G bekannt sind:** gewünscht? Ohne hg ist sie nicht möglich, da die Bonität über hg bestimmt wird. Soll hg sonst aus ho geschätzt oder abgefragt werden?
3. **Baumarten ohne eigene Tafel:** Japanische Lärche (hier: Europäische Lärche), Pappel/Aspe und Robinie (nicht unterstützt).
4. **Anzeige Vfm oder Efm:** Die Arbeit rechnet in Vfm. Für Waldbesitzende kann zusätzlich Efm angezeigt werden (Fichte, Lärche, Eiche × 0,8, Buche × 0,91, Skript Forsteinrichtung).

---

## 10 Abnahme

Eine Umsetzung gilt als korrekt, wenn alle 86 Fälle in `referenz/testfaelle.json` auf ±0,01 reproduziert werden (`python referenz/test_referenz.py` zeigt das für die Referenz).
