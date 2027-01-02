# Changelog

Format angelehnt an [Keep a Changelog](https://keepachangelog.com/de/1.1.0/), Versionierung nach [SemVer](https://semver.org/lang/de/).

## [Unreleased]

- Der Dienst startet nach einem Update zügig neu, auch wenn ein KI-Programm über MCP verbunden ist. Bisher wartete er bis zu 90 Sekunden auf dessen offene Verbindung, jetzt höchstens 10
- Eigenes Briefpapier: Unter Einstellungen → Stammdaten lassen sich ein Hintergrund (PDF, JPG oder PNG in A4) und die Farbe der Fußzeile hinterlegen. Beides erscheint auf Rechnungen und Mahnungen an Kunden, liegt in der Datenbank und damit im Backup. Steuerberater und DATEV bekommen weiter die kleine Fassung ohne Bild und Farbe
- Rechnungs-PDF: Lange Freitexte laufen auf der nächsten Seite weiter, statt unten hinauszuragen. Leerzeilen im Freitext bleiben erhalten. Folgeseiten an Kunden haben einen kurzen Kopf und damit mehr Platz
- „Aktuell“ in der Rechnungsliste zeigt alle Rechnungen der letzten 3 Monate, dazu ältere offene und alle Entwürfe
- MCP-Server unter `/api/mcp`: KI-Programme können Rechnungen, Kunden, Belege, Umsätze, Abrechnungen, DATEV-Übergabe und Einstellungen lesen und bearbeiten. Tokens lassen sich unter Einstellungen → MCP-Zugriff erzeugen, benennen und widerrufen, wahlweise nur zum Lesen; gespeichert wird nur ein Hash. Schreibende Aufrufe stehen im Audit-Protokoll
- `POST /api/import/belege` nimmt neben dem Upload-Token auch Zugriffstokens mit Schreibrecht an
- Benutzer lassen sich auch löschen, wenn sie sich schon einmal angemeldet haben. Ihre Einträge im Audit-Protokoll bleiben mit dem Benutzernamen erhalten; Passkeys, Backup-Codes und offene Einmal-Links verschwinden mit dem Konto
- Auf einer neuen, leeren PostgreSQL-Datenbank endet der erste Aufruf der Stammdaten nicht mehr mit einem Fehler
- Belege und Abrechnungen zeigen in der Übersicht die Dateigröße. Die Belegliste lässt sich danach sortieren
- Belege werden beim Import für die Archivierung verkleinert: Scans in Graustufen, in anderen PDFs kleinere Bilder und gekürzte Schriften. PDFs mit eingebettetem XML und signierte PDFs bleiben unverändert, ebenso alles, was nach dem Verkleinern anders aussähe. Vorhandene Belege verkleinert `python -m app.cli verkleinern --anwenden`; ohne `--anwenden` wird nur gerechnet
- Neue Startseite „Übersicht“: überfällige und offene Rechnungen, Entwürfe, ungeprüfte Umsätze, Umsätze ohne Beleg und Belege ohne Umsatz. Jede Kachel öffnet die passend gefilterte Liste
- Überfällige Rechnungen sind in Liste, Kundenakte und Rechnung rot und mit Text gekennzeichnet. Fällig wird eine Rechnung nach dem Zahlungsziel aus den Stammdaten; Entwürfe, Stornos und Archiv zählen nicht. Die Rechnungsliste lässt sich auf offen, überfällig und Entwürfe eingrenzen
- Ungespeicherte Änderungen an Kunden, Rechnungen und Belegen gehen nicht mehr still verloren: Beim Wechsel, bei Zurück und beim Schließen des Tabs fragt die App nach. Aktionen in einer Rechnung (senden, bezahlen, stornieren, Kunde wechseln) sichern offene Eingaben vorher
- Rückfragen erscheinen im eigenen Design und sagen, was passiert. „Per E-Mail senden“ nennt vorher den Empfänger
- Auf dem Handy sind Rechnungen, Kunden, Belege und Umsätze Karten mit Betrag und Status ohne seitliches Scrollen. Die untere Leiste zeigt sechs lesbare Punkte, Kunden und Einstellungen liegen unter „Mehr“
- Einheitliche Begriffe: „Belege“ statt Belegbearbeitung, „Umsätze“ statt Kontozeilen (Adresse jetzt `/umsaetze`, `/kontozeilen` führt weiter dorthin). Zahlung und Übergabe an den Steuerberater stehen in getrennten Spalten, das Häkchen bei den Umsätzen heißt „Geprüft“
- Hauptknopf ist, was als Nächstes ansteht: beim Bearbeiten „Speichern“, in der PDF-Vorschau „Per E-Mail senden“. Löschen liegt unter „Mehr“
- Der gewählte Reiter der Einstellungen steht in der Adresse und bleibt beim Neuladen erhalten, auch nach einem Update
- Größere Schrift an den kleinsten Stellen und kräftigere Farben für bessere Lesbarkeit, hell und dunkel
- Der Update-Bereich zeigt oben nur noch, ob etwas zu tun ist, und den passenden Knopf. Versionen, Zeiten und Quelle stehen unter Details. Nach einem Update bleibt kein altes Prüfergebnis mehr stehen, und die Seite lädt nach dem Neustart des Dienstes zuverlässig neu
- Beim Postfach-Import lassen sich Anhänge je Geschäftspartner nach Dateiname ausschließen (Muster unter Einstellungen → Partner); z. B. Zins-/Saldo-PDFs neben der eigentlichen Rechnung
- Passkey-Anmeldung mit 1Password & Synchronized Passkeys repariert (`allowCredentials: []` für Discoverable Credentials statt zufälliger Dummy-IDs, `residentKey: required`, gespeicherte `transports`), serverseitige PDF-/Textvorschau via PyMuPDF gegen iOS-Safari-Speicherabstürze bei Brother-JBIG2-Scans, direkter Abrechnungs-Aufruf auf dem iPhone, ruhiges Tabellendesign ohne Sonderformatierung der ersten Spalte sowie aufgeräumte Einstellungen (Stammdaten, Benutzer, Verbindungen)
- Benutzerführung und Touch-Bedienung für iPhone und Desktop überarbeitet: echtes Master-Detail mit Zurück-Leiste und Vor/Zurück-Navigation auf schmalen Bildschirmen, volle Breite für Belege und Kontozeilen, Rechnungspositionen mobil als Karten, Datei-Import im mobilen Kopf und direkt erreichbare Aktionen ohne Doppel-/Rechtsklick-Zwang
- Mobile Oberfläche wie in Opentakt Zeit (bis 1024px, also auch iPhone quer): Kopfzeile mit Icon-Knöpfen (Farbschema, Abmelden, Konto) oben, fixierte Icon-Leiste mit sechs Hauptbereichen und Scroll-Pfeilen unten; Listen scrollen seitlich statt zu quetschen
- Benutzerverwaltung als Reiter in den Einstellungen (nur Admin, überall) statt eigenem Menüpunkt
- Belegbearbeitung ohne die Datei-Auswahlkarte oben (Belege kommen per Scannen, Postfach oder Drag & Drop hinein)
- Update-Check und One-Button-Update in den Einstellungen (eigener Reiter, nur Admin, Quelle ist GitHub): Stand prüfen, per Knopf installieren — der Server sichert die Datenbank per pg_dump, holt den Code, baut neu und startet den Dienst. Manueller Weg bleibt als Ersatz. Funktioniert auf jedem Server mit Update-Unit, auch auf Dev-Servern.
- Schriften und Navigationskopf wie in Opentakt Zeit: Überschriften in mittlerem Schnitt und ruhigeren Stufen, tabellarische Ziffern, Produkt- und Benutzername oben links im gleichen Stil
- Navigation und Konto an Opentakt Zeit angeglichen: Icons in der linken Leiste, Farbschema als Icon-Knopf, „Passwort ändern“ unten führt auf die neue Konto-Seite mit Passwortformular und darunter den Sicherheitseinstellungen (2FA, Passkeys); der eigene Menüpunkt Sicherheit entfällt
- Einstellungen mit Tab-Leiste (Stammdaten, Rechnungen & Konten, E-Mail & KI, Erkennung, Partner) statt Button-Reihe
- Automatischer Belegimport aus einem eigenen Postfach (IMAP): alle Mails im Eingangsordner (gelesen und ungelesen) werden abgerufen, Anhänge als Belege importiert, Mails als gelesen markiert oder in einen Erledigt-Ordner sortiert; Abruf per Timer alle 15 Minuten, von Hand in den Einstellungen oder per `python -m app.cli mailimport`
- Lokale Texterkennung (OCR) für alle Belege: Textteil wird beim Import geprüft, textlose PDFs und Bilder werden automatisch gelesen (Tesseract, Deutsch/Englisch); Status steht am Beleg, OCR lässt sich in der Belegbearbeitung erneut anstoßen
- Scan-Seite fürs Smartphone: Beleg fotografieren, Umrisse werden automatisch gesucht und lassen sich an Ecken nachziehen, mehrseitige Scans werden als PDF importiert
- Mobil angepasste Oberfläche (Navigation oben, Spalten untereinander, größere Trefferflächen) und App-Icons für Homescreen und PWA
- Zwei-Faktor per Authenticator-App (TOTP) mit Backup-Codes und eigenem MFA-Login-Schritt
- Passkeys (WebAuthn) zum Registrieren und passwortlosen Anmelden
- Optionale Anmeldung gegen LDAP/Active Directory
- Einladungen und Passwort-Resets per E-Mail mit Einmal-Links
- Audit-Protokoll (`audit_ereignisse`) für Anmeldungen, Konten und Sicherheitsänderungen
- Rate-Limits an anonymen Auth-Endpunkten

## [0.1.0] - 2026-11-10

Erste öffentliche Version von **Opentakt Rewe**.

- Rechnungen mit Positionen, Serienrechnungen, Storno, Mahnungen und Mailversand
- Kundenverwaltung
- Belegimport (PDF, Bild, CSV, camt) mit Erkennung von Partner, Betrag, Datum und Rechnungsnummer
- Kontoauszüge (N26, Amex, Miles & More, Volksbank) und automatische Zuordnung von Belegen zu Umsätzen
- E-Rechnung (ZUGFeRD/XRechnung) und EPC-QR-Code auf Rechnungen
- DATEV-Export (ZIP mit Belegen, Weiterverarbeitungsdatei Dok.-Nr. 9226961) und DATEV-Versand per E-Mail
- Stammdaten, Konten, Abrechnungskriterien und Geschäftspartner in den Einstellungen pflegbar
- Optionale Azure-KI zur Belegerkennung (nur auf Knopfdruck)
- Benutzerkonten mit Rollen (Admin, Benutzer); Seed-Admin muss beim ersten Login ein eigenes Passwort vergeben
- Opentakt-Farbwelt mit Hell- und Dunkelmodus
- Debian-Deploy (systemd, nginx, PostgreSQL-Backups)
- AGPL-3.0-or-later
