import { useEffect, useRef, useState, type FormEvent, type MouseEvent } from "react";
import { ApiFehler, api, datumDE, geld } from "./api";
import { fragen } from "./dialog";
import { DatenListe, zeilenWahl, type Sortierung } from "./liste";
import { AktionsMenue, LinkIntern, darfVerlassen, gehe, useUngespeichert } from "./nav";
import { RechnungStatus, zahlungText } from "./rechnungStatus";
import { PdfVorschau } from "./vorschau";

type Kunde = {
  kunden_id: number;
  name1: string;
  name2: string;
  name3: string;
  email: string | null;
  tel1: string | null;
  tel2: string | null;
  tel3: string | null;
  fax: string | null;
  strasse: string;
  plz: string;
  ort: string;
  stundensatz: string;
  umsatzsteuer_id: string;
  keine_mehrwertsteuer: boolean;
};

type RechnungKurz = {
  rechnungs_id: number;
  datum: string;
  name1: string;
  rechnungs_nr: string | null;
  archiv: boolean;
  storno_zu_rechnung_id: number | null;
  faellig_am?: string | null;
  ueberfaellig?: boolean;
  netto: string;
  brutto: string;
  bezahlt: string;
  bezahlt_am: string | null;
  wiedervorlage_termin: string | null;
  wiederholung_monate: number | null;
};

const leer = (): Kunde => ({
  kunden_id: 0,
  name1: "",
  name2: "",
  name3: "",
  email: "",
  tel1: "",
  tel2: "",
  tel3: "",
  fax: "",
  strasse: "",
  plz: "",
  ort: "",
  stundensatz: "85",
  umsatzsteuer_id: "",
  keine_mehrwertsteuer: false,
});

/** Vergleichbarer Stand der Felder. Leer und nicht gesetzt sind dasselbe. */
function kundenStand(kunde: Kunde | null): string {
  return kunde ? JSON.stringify(Object.entries(kunde).map(([feld, wert]) => [feld, wert ?? ""])) : "";
}

export function KundenSeite({ kundeId, neu, onFehler }: { kundeId: number | null; neu: boolean; onFehler: (text: string) => void }) {
  const [liste, setListe] = useState<Kunde[]>([]);
  const [suche, setSuche] = useState("");
  const [sortierung, setSortierung] = useState<Sortierung | null>(null);
  const [gewaehlt, setGewaehlt] = useState<number[]>([]);
  const [anker, setAnker] = useState(-1);
  const [aktiv, setAktiv] = useState<Kunde | null>(null);
  const [basis, setBasis] = useState("");
  const [rechnungen, setRechnungen] = useState<RechnungKurz[]>([]);
  const [vorschauId, setVorschauId] = useState<number | null>(null);
  const [meldung, setMeldung] = useState("");
  const [tipp, setTipp] = useState<{ x: number; y: number; text: string } | null>(null);
  const tippCache = useRef(new Map<number, string>());

  useUngespeichert(kundenStand(aktiv) !== basis);

  function uebernehmen(kunde: Kunde | null) {
    setAktiv(kunde);
    setBasis(kundenStand(kunde));
  }

  async function laden(q: string) {
    try {
      setListe(await api<Kunde[]>("/api/kunden?q=" + encodeURIComponent(q)));
      onFehler("");
    } catch (exc) {
      onFehler(exc instanceof ApiFehler ? exc.message : "Kunden konnten nicht geladen werden.");
    }
  }

  useEffect(() => {
    const timer = window.setTimeout(() => { void laden(suche); }, 200);
    return () => window.clearTimeout(timer);
  }, [suche]);

  useEffect(() => {
    setVorschauId(null);
    setMeldung("");
  }, [kundeId, neu]);

  useEffect(() => {
    if (neu) {
      uebernehmen(leer());
      setRechnungen([]);
      return;
    }
    if (!kundeId) {
      uebernehmen(null);
      setRechnungen([]);
      return;
    }
    let abbruch = false;
    api<Kunde[]>("/api/kunden")
      .then((alle) => {
        if (abbruch) return;
        const gefunden = alle.find((kunde) => kunde.kunden_id === kundeId);
        if (gefunden) uebernehmen(gefunden);
      })
      .catch((exc) => onFehler(exc instanceof ApiFehler ? exc.message : "Kunde fehlt."));
    api<{ zeilen: RechnungKurz[] }>("/api/rechnungen?ansicht=alle&kunde_id=" + kundeId + "&limit=200")
      .then((daten) => { if (!abbruch) setRechnungen(daten.zeilen); })
      .catch((exc) => onFehler(exc instanceof ApiFehler ? exc.message : "Rechnungen fehlen."));
    return () => { abbruch = true; };
  }, [kundeId, neu]);

  function sucheForm(event: FormEvent) {
    event.preventDefault();
    void laden(suche);
  }

  async function speichern() {
    if (!aktiv) return;
    const body = { ...aktiv, kunden_id: undefined };
    try {
      const gespeichert = aktiv.kunden_id
        ? await api<Kunde>("/api/kunden/" + aktiv.kunden_id, { method: "PUT", body: JSON.stringify(body) })
        : await api<Kunde>("/api/kunden", { method: "POST", body: JSON.stringify(body) });
      uebernehmen(gespeichert);
      await laden(suche);
      await gehe("/kunden/" + gespeichert.kunden_id, true);
      setMeldung("Kunde gespeichert.");
      onFehler("");
    } catch (exc) {
      onFehler(exc instanceof ApiFehler ? exc.message : "Speichern fehlgeschlagen.");
    }
  }

  async function rechnungAnlegen() {
    if (!aktiv?.kunden_id || !(await darfVerlassen())) return;
    try {
      const angelegt = await api<{ rechnungs_id: number }>("/api/rechnungen", {
        method: "POST",
        body: JSON.stringify({ kunde_id: aktiv.kunden_id }),
      });
      void gehe("/rechnungen/" + angelegt.rechnungs_id, true);
    } catch (exc) {
      onFehler(exc instanceof ApiFehler ? exc.message : "Rechnung konnte nicht angelegt werden.");
    }
  }

  async function loeschen() {
    if (!aktiv?.kunden_id) return;
    if (!(await fragen({ titel: `Kunde „${aktiv.name1 || aktiv.kunden_id}“ löschen?`, text: "Das lässt sich nicht rückgängig machen.", ja: "Löschen", gefahr: true }))) return;
    try {
      await api("/api/kunden/" + aktiv.kunden_id, { method: "DELETE" });
      await laden(suche);
      void gehe("/kunden", true);
    } catch (exc) {
      onFehler(exc instanceof ApiFehler ? exc.message : "Löschen fehlgeschlagen.");
    }
  }

  function feld<K extends keyof Kunde>(name: K, wert: Kunde[K]) {
    if (!aktiv) return;
    setAktiv({ ...aktiv, [name]: wert });
  }

  const gefiltert = liste.filter((kunde) => {
    const text = `${kunde.name1} ${kunde.name2} ${kunde.ort} ${kunde.email || ""}`.toLowerCase();
    return text.includes(suche.trim().toLowerCase());
  });
  const sichtbar = sortierung
    ? gefiltert.slice().sort((links, rechts) => {
      const wert = (kunde: Kunde) => sortierung.spalte === "name" ? kunde.name1 : sortierung.spalte === "ort" ? kunde.ort : kunde.kunden_id;
      const faktor = sortierung.richtung === "ab" ? -1 : 1;
      const a = wert(links);
      const b = wert(rechts);
      if (a < b) return -1 * faktor;
      if (a > b) return 1 * faktor;
      return 0;
    })
    : gefiltert;

  const hatDetail = Boolean(kundeId || neu);

  return (
    <div className={`split ${hatDetail ? "hat-detail" : "nur-liste"}`}>
      <div className="spalte liste-spalte master-spalte">
        {vorschauId ? (
          <>
            <div className="vorschau-kopf">
              <button type="button" className="secondary" onClick={() => setVorschauId(null)}>← Zur Kundenliste</button>
              <button type="button" onClick={() => gehe("/rechnungen/" + vorschauId)}>In Rechnungen öffnen</button>
            </div>
            <PdfVorschau url={"/api/rechnungen/" + vorschauId + "/vorschau"} titel="Rechnung" />
            <a className="button secondary datei-link" href={"/api/rechnungen/" + vorschauId + "/vorschau"} target="_blank" rel="noreferrer">PDF in neuem Tab</a>
          </>
        ) : (
          <>
            <div className="liste-werkzeug">
              <h1>Kunden</h1>
              <LinkIntern href="/kunden/neu" className="button">+ Neuer Kunde</LinkIntern>
            </div>
            <form onSubmit={sucheForm} style={{ margin: "0.45rem 0" }}>
              <input
                aria-label="Kunden suchen"
                placeholder="Name, Ort oder E-Mail suchen …"
                value={suche}
                onChange={(event) => setSuche(event.target.value)}
              />
            </form>
            {(suche.trim() || sortierung) && (
              <div className="actions filter-zeile">
                <button type="button" className="secondary kompakt-knopf" onClick={() => { setSuche(""); setSortierung(null); setAnker(-1); }}>
                  Filter leeren
                </button>
              </div>
            )}
            <div className="liste-scroll">
              <DatenListe
                zeilen={sichtbar}
                zeilenId={(kunde) => kunde.kunden_id}
                href={(kunde) => "/kunden/" + kunde.kunden_id}
                aktivId={kundeId}
                gewaehlt={gewaehlt}
                sortierung={sortierung}
                onSort={(spalte) => setSortierung((bisher) => bisher?.spalte === spalte ? { spalte, richtung: bisher.richtung === "ab" ? "auf" : "ab" } : { spalte, richtung: "ab" })}
                karte={(kunde) => ({
                  titel: kunde.name1 || "—",
                  text: [`Nr. ${kunde.kunden_id}`, `${kunde.plz} ${kunde.ort}`.trim()].filter(Boolean).join(" · "),
                })}
                onZeile={async (event, index) => {
                  const ids = sichtbar.map((kunde) => kunde.kunden_id);
                  if (ids[index] !== kundeId && !(await darfVerlassen())) return;
                  const ergebnis = zeilenWahl(event, index, ids, gewaehlt, anker);
                  setGewaehlt(ergebnis.ids);
                  setAnker(ergebnis.anker);
                  void gehe("/kunden/" + ids[index], true);
                }}
                spalten={[
                  { key: "nummer", titel: "Nr.", zelle: (kunde) => kunde.kunden_id, nowrap: true },
                  { key: "name", titel: "Name", zelle: (kunde) => kunde.name1 || "—" },
                  { key: "ort", titel: "Ort", zelle: (kunde) => `${kunde.plz} ${kunde.ort}`.trim() || "—" },
                ]}
              />
            </div>
          </>
        )}
      </div>
      <div className="spalte detail-spalte">
        {!aktiv && <p className="hinweis vorschau-mitte">Kunde links auswählen oder neu anlegen.</p>}
        {aktiv && (
          <div className="detail-inhalt">
            <div className="mobil-zurueck-leiste">
              <LinkIntern href="/kunden" className="button secondary kompakt-knopf">← Alle Kunden</LinkIntern>
            </div>
            <div className="detail-kopf">
              <div>
                <h2>{aktiv.kunden_id ? (aktiv.name1 || `Kunde ${aktiv.kunden_id}`) : "Neuer Kunde"}</h2>
                {aktiv.kunden_id > 0 && <p className="hinweis detail-untertitel">Kunden-Nr. {aktiv.kunden_id}</p>}
              </div>
            </div>
            <div className="werkzeug-leiste klebt">
              <div className="haupt-aktionen">
                <button type="button" onClick={() => void speichern()}>Speichern</button>
                {aktiv.kunden_id > 0 && (
                  <button type="button" className="secondary" onClick={() => void rechnungAnlegen()}>
                    + Neue Rechnung
                  </button>
                )}
              </div>
              {aktiv.kunden_id > 0 && (
                <AktionsMenue titel="Mehr" resetKey={aktiv.kunden_id}>
                  <button type="button" className="menue-gefahr" onClick={() => void loeschen()}>Kunde löschen</button>
                </AktionsMenue>
              )}
            </div>

            {meldung && <p className="erfolg-hinweis" role="status">{meldung}</p>}

            <div className="form-gruppen">
              <fieldset className="block">
                <legend>Name & Konditionen</legend>
                <label>Name 1<input value={aktiv.name1} onChange={(event) => feld("name1", event.target.value)} /></label>
                <label>Name 2<input value={aktiv.name2} onChange={(event) => feld("name2", event.target.value)} /></label>
                <label>Name 3<input value={aktiv.name3} onChange={(event) => feld("name3", event.target.value)} /></label>
                <label>Stundensatz (€)<input inputMode="decimal" value={aktiv.stundensatz} onChange={(event) => feld("stundensatz", event.target.value)} /></label>
              </fieldset>
              <fieldset className="block">
                <legend>Anschrift</legend>
                <label>Straße & Hausnummer<input value={aktiv.strasse} onChange={(event) => feld("strasse", event.target.value)} /></label>
                <div className="plz-ort">
                  <label>PLZ<input value={aktiv.plz} onChange={(event) => feld("plz", event.target.value)} /></label>
                  <label>Ort<input value={aktiv.ort} onChange={(event) => feld("ort", event.target.value)} /></label>
                </div>
              </fieldset>
              <fieldset className="block">
                <legend>Kontakt</legend>
                <label>E-Mail<input type="email" value={aktiv.email || ""} onChange={(event) => feld("email", event.target.value)} /></label>
                <label>Telefon geschäftlich<input type="tel" value={aktiv.tel1 || ""} onChange={(event) => feld("tel1", event.target.value)} /></label>
                <label>Mobil<input type="tel" value={aktiv.tel3 || ""} onChange={(event) => feld("tel3", event.target.value)} /></label>
                <label>Telefon privat<input type="tel" value={aktiv.tel2 || ""} onChange={(event) => feld("tel2", event.target.value)} /></label>
                <label>Fax<input type="tel" value={aktiv.fax || ""} onChange={(event) => feld("fax", event.target.value)} /></label>
              </fieldset>
              <fieldset className="block">
                <legend>Steuer</legend>
                <label className="check">
                  <input type="checkbox" checked={aktiv.keine_mehrwertsteuer} onChange={(event) => feld("keine_mehrwertsteuer", event.target.checked)} />
                  Keine MwSt. berechnen
                </label>
                <label>Umsatzsteuer-ID<input value={aktiv.umsatzsteuer_id} placeholder="z. B. DE123456789" onChange={(event) => feld("umsatzsteuer_id", event.target.value)} /></label>
              </fieldset>
            </div>
            {aktiv.kunden_id > 0 && (
              <div style={{ marginTop: "1.2rem" }}>
                <h3>Bisherige Rechnungen ({rechnungen.length})</h3>
                {rechnungen.length === 0 ? (
                  <p className="hinweis">Noch keine Rechnungen für diesen Kunden vorhanden.</p>
                ) : (
                  <div className="tabelle-scroll">
                    <table className="daten-tabelle">
                      <thead>
                        <tr>
                          <th>Re-Nr.</th>
                          <th>Datum</th>
                          <th className="zelle-rechts nur-desktop-zelle">Netto</th>
                          <th className="zelle-rechts">Brutto</th>
                          <th>Zahlung</th>
                          <th className="nur-desktop-zelle">Serie</th>
                          <th className="nur-desktop-zelle" />
                        </tr>
                      </thead>
                      <tbody>
                        {rechnungen.map((rechnung) => (
                          <tr
                            key={rechnung.rechnungs_id}
                            className="click"
                            onClick={() => {
                              if (window.innerWidth <= 1024) gehe("/rechnungen/" + rechnung.rechnungs_id);
                              else setVorschauId(rechnung.rechnungs_id);
                            }}
                            onDoubleClick={() => gehe("/rechnungen/" + rechnung.rechnungs_id)}
                            onMouseEnter={(event) => void positionenZeigen(event, rechnung.rechnungs_id)}
                            onMouseLeave={() => setTipp(null)}
                          >
                            <td className="zelle-nowrap">{rechnung.archiv ? (rechnung.rechnungs_nr ? `${rechnung.rechnungs_nr} (Archiv)` : "Archiv") : (rechnung.rechnungs_nr || "Entwurf")}</td>
                            <td className="zelle-nowrap">{datumDE(rechnung.datum)}</td>
                            <td className="zelle-rechts zelle-nowrap nur-desktop-zelle">{geld(rechnung.netto)}</td>
                            <td className="zelle-rechts zelle-nowrap">{geld(rechnung.brutto)}</td>
                            <td className="zelle-nowrap"><RechnungStatus rechnung={rechnung} /><span className="status-zusatz nur-desktop-inline">{zahlungText(rechnung)}</span></td>
                            <td className="zelle-nowrap nur-desktop-zelle">{rechnung.wiedervorlage_termin ? `${datumDE(rechnung.wiedervorlage_termin)}${rechnung.wiederholung_monate ? ` (${rechnung.wiederholung_monate} M.)` : ""}` : "—"}</td>
                            <td className="zelle-rechts zelle-nowrap nur-desktop-zelle">
                              <button
                                type="button"
                                className="secondary kompakt-knopf"
                                onClick={(event) => {
                                  event.stopPropagation();
                                  gehe("/rechnungen/" + rechnung.rechnungs_id);
                                }}
                              >
                                Öffnen
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
      {tipp && <div className="tooltip" style={{ left: tipp.x, top: tipp.y }}>{tipp.text}</div>}
    </div>
  );

  async function positionenZeigen(event: MouseEvent, id: number) {
    if (window.innerWidth <= 1024) return;
    const x = event.clientX + 12;
    const y = event.clientY + 16;
    const bekannt = tippCache.current.get(id);
    if (bekannt) {
      setTipp({ x, y, text: bekannt });
      return;
    }
    setTipp({ x, y, text: "Laden …" });
    try {
      const daten = await api<{ positionen?: { menge: string; bezeichnung: string }[] }>("/api/rechnungen/" + id);
      const text = (daten.positionen || []).map((position) => `${position.menge} ${position.bezeichnung}`.trim()).filter(Boolean).join("\n") || "Keine Positionen";
      tippCache.current.set(id, text);
      setTipp({ x, y, text });
    } catch {
      setTipp(null);
    }
  }
}
