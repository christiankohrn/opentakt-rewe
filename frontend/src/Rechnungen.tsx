import { useEffect, useState, type FocusEvent, type FormEvent, type KeyboardEvent, type MouseEvent } from "react";
import { ApiFehler, api, datumDE, geld, heuteISO, pdfSpeichern } from "./api";
import { fragen } from "./dialog";
import { DatenListe, zeilenWahl, type Sortierung } from "./liste";
import { AktionsMenue, LinkIntern, darfVerlassen, gehe, useUngespeichert, useUrlWahl } from "./nav";
import { RechnungStatus, cent, rechnungStatus } from "./rechnungStatus";
import { DateiLink, PdfVorschau } from "./vorschau";

type Kunde = { kunden_id: number; name1: string };

type Position = {
  positionen_id: number | null;
  menge: string;
  preis: string;
  naechster_preis: string | null;
  naechste_menge: string | null;
  einmalig: boolean;
  bezeichnung: string;
  freitext: string;
  mengeneinheit: string;
  pos_nr: number | null;
};

type Rechnung = {
  rechnungs_id: number;
  datum: string;
  kunde_id: number | null;
  name1: string;
  name2: string;
  name3: string;
  strasse: string;
  plz: string;
  ort: string;
  rechnungs_nr: string | null;
  leistungszeitraum: string;
  umsatzsteuer_id: string;
  keine_mehrwertsteuer: boolean;
  storno_zu_rechnung_id: number | null;
  storno_zu_nr?: string | null;
  archiv: boolean;
  wiedervorlage_termin: string | null;
  wiederholung_monate: number | null;
  notizen_intern: string | null;
  brutto: string;
  netto: string;
  bezahlt: string;
  bezahlt_am: string | null;
  datev_gesendet?: string | null;
  email?: string | null;
  faellig_am?: string | null;
  ueberfaellig?: boolean;
  positionen?: Position[];
};

function nummerText(rechnung: Rechnung): string {
  if (rechnung.archiv) return rechnung.rechnungs_nr ? `${rechnung.rechnungs_nr} (Archiv)` : "Archiv";
  return rechnung.rechnungs_nr || "Entwurf";
}

type Summen = { offen: string; zu_berechnen: string; ueberfaellig: { anzahl: number; summe: string } };
const REITER = [["aktuell", "Aktuell"], ["alle", "Alle"], ["archiv", "Archiv"]] as const;
// Engere Auswahl innerhalb von „Aktuell“. Serie steht nur da, wenn die Übersicht dorthin führt.
const AUSWAHL = [["aktuell", "Letzte 3 Monate + offene"], ["offen", "Offen"], ["ueberfaellig", "Überfällig"], ["entwuerfe", "Entwürfe"], ["serie", "Serie fällig"]] as const;
const LISTENARTEN = ["aktuell", "offen", "ueberfaellig", "entwuerfe", "serie", "alle", "archiv"] as const;
type Listenart = (typeof LISTENARTEN)[number];
type Seite = { zeilen: Rechnung[]; gesamt: number; sichtbar_summe: string; sichtbar_offen: string };
type Marke = { id: number; brutto: string; bezahlt: string };
const SEITE = 40;

export function RechnungenSeite({ rechnungId, onFehler }: { rechnungId: number | null; onFehler: (text: string) => void }) {
  const [liste, setListe] = useState<Rechnung[]>([]);
  const [name, setName] = useState("");
  const [position, setPosition] = useState("");
  const [listenart, setListenart] = useUrlWahl<Listenart>("ansicht", LISTENARTEN, "aktuell");
  const [summen, setSummen] = useState<Summen>({ offen: "0", zu_berechnen: "0", ueberfaellig: { anzahl: 0, summe: "0" } });
  const [sichtbar, setSichtbar] = useState({ summe: "0", offen: "0" });
  const [gesamt, setGesamt] = useState(0);
  const [seite, setSeite] = useState(0);
  const [sortierung, setSortierung] = useState<Sortierung | null>(null);
  const [markiert, setMarkiert] = useState<Marke[]>([]);
  const [anker, setAnker] = useState(-1);
  const [menu, setMenu] = useState<{ x: number; y: number; rechnung: Rechnung } | null>(null);

  async function laden(kundenname: string, positionsText: string, art: Listenart, blatt: number, sort: Sortierung | null, signal?: AbortSignal) {
    const query = new URLSearchParams({
      ansicht: art,
      name: kundenname,
      position: positionsText,
      offset: String(blatt * SEITE),
      limit: String(SEITE),
    });
    if (sort) {
      query.set("spalte", sort.spalte);
      query.set("richtung", sort.richtung);
    }
    try {
      const [daten, fuss] = await Promise.all([
        api<Seite>("/api/rechnungen?" + query.toString(), { signal }),
        api<Summen>("/api/rechnungen/summen?" + new URLSearchParams({ name: kundenname, position: positionsText }).toString(), { signal }),
      ]);
      setListe(daten.zeilen);
      setGesamt(daten.gesamt);
      setSichtbar({ summe: daten.sichtbar_summe, offen: daten.sichtbar_offen });
      setSummen(fuss);
      onFehler("");
    } catch (exc) {
      if (exc instanceof Error && exc.name === "AbortError") return;
      onFehler(exc instanceof ApiFehler ? exc.message : "Rechnungen konnten nicht geladen werden.");
    }
  }

  useEffect(() => {
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => { void laden(name, position, listenart, seite, sortierung, ctrl.signal); }, 200);
    return () => { window.clearTimeout(timer); ctrl.abort(); };
  }, [name, position, listenart, seite, sortierung]);

  useEffect(() => {
    function zu() { setMenu(null); }
    window.addEventListener("click", zu);
    return () => window.removeEventListener("click", zu);
  }, []);

  const markierteZeilen = markiert;
  const markiertSumme = markierteZeilen.reduce((acc, rechnung) => acc + Number(rechnung.brutto || 0), 0);
  const markiertOffen = markierteZeilen.reduce((acc, rechnung) => acc + Number(rechnung.brutto || 0) - Number(rechnung.bezahlt || 0), 0);

  async function neu() {
    if (!(await darfVerlassen())) return;
    try {
      const rechnung = await api<Rechnung>("/api/rechnungen", {
        method: "POST",
        body: JSON.stringify({ kunde_id: null }),
      });
      void gehe("/rechnungen/" + rechnung.rechnungs_id, true);
    } catch (exc) {
      onFehler(exc instanceof ApiFehler ? exc.message : "Rechnung konnte nicht angelegt werden.");
    }
  }

  async function alsBezahlt(rechnung: Rechnung) {
    try {
      await api("/api/rechnungen/" + rechnung.rechnungs_id + "/zahlung", {
        method: "POST",
        body: JSON.stringify({ betrag: rechnung.brutto, datum: heuteISO() }),
      });
      await laden(name, position, listenart, seite, sortierung);
      setMenu(null);
    } catch (exc) {
      onFehler(exc instanceof ApiFehler ? exc.message : "Zahlung fehlgeschlagen.");
    }
  }

  async function rechnungenAnDatev(zielRechnung: Rechnung) {
    setMenu(null);
    const ids = markiert.some((m) => m.id === zielRechnung.rechnungs_id) && markiert.length > 1
      ? markiert.map((m) => m.id)
      : [zielRechnung.rechnungs_id];
    try {
      for (const id of ids) {
        await api("/api/rechnungen/" + id + "/datev", { method: "POST" });
      }
      await laden(name, position, listenart, seite, sortierung);
      onFehler("");
    } catch (exc) {
      onFehler(exc instanceof ApiFehler ? exc.message : "DATEV-Versand fehlgeschlagen.");
    }
  }

  function sucheForm(event: FormEvent) {
    event.preventDefault();
    setSeite(0);
    void laden(name, position, listenart, 0, sortierung);
  }

  async function waehlen(event: MouseEvent<HTMLElement>, index: number) {
    const ids = liste.map((rechnung) => rechnung.rechnungs_id);
    if (ids[index] !== rechnungId && !(await darfVerlassen())) return;
    const ergebnis = zeilenWahl(event, index, ids, markiert.map((eintrag) => eintrag.id), anker);
    const bekannt = new Map(markiert.map((eintrag) => [eintrag.id, eintrag]));
    for (const rechnung of liste) bekannt.set(rechnung.rechnungs_id, { id: rechnung.rechnungs_id, brutto: rechnung.brutto, bezahlt: rechnung.bezahlt });
    setMarkiert(ergebnis.ids.map((id) => bekannt.get(id)).filter((eintrag): eintrag is Marke => Boolean(eintrag)));
    setAnker(ergebnis.anker);
    void gehe("/rechnungen/" + ids[index], true);
  }

  async function loeschen(einzelId?: number) {
    const ids = einzelId ? [einzelId] : markiert.length ? markiert.map((eintrag) => eintrag.id) : rechnungId ? [rechnungId] : [];
    if (!ids.length) return;
    const frage = ids.length === 1 ? "Soll diese Rechnung gelöscht werden?" : `Sollen ${ids.length} Rechnungen gelöscht werden?`;
    if (!(await fragen({ titel: frage, text: "Das lässt sich nicht rückgängig machen.", ja: "Löschen", gefahr: true }))) return;
    try {
      for (const id of ids) await api("/api/rechnungen/" + id, { method: "DELETE" });
      setMarkiert([]);
      if (rechnungId && ids.includes(rechnungId)) void gehe("/rechnungen", true);
      await laden(name, position, listenart, seite, sortierung);
    } catch (exc) {
      onFehler(exc instanceof ApiFehler ? exc.message : "Löschen fehlgeschlagen.");
    }
  }

  function sortieren(spalte: string) {
    setSeite(0);
    setAnker(-1);
    setSortierung((bisher) => bisher?.spalte === spalte
      ? { spalte, richtung: bisher.richtung === "ab" ? "auf" : "ab" }
      : { spalte, richtung: "ab" });
  }

  function zeigen(art: Listenart) {
    setSeite(0);
    setAnker(-1);
    setListenart(art);
  }

  const inAktuell = listenart !== "alle" && listenart !== "archiv";
  const hatFilter = Boolean(name.trim() || position.trim() || sortierung);
  const von = gesamt === 0 ? 0 : seite * SEITE + 1;
  const bis = Math.min(gesamt, (seite + 1) * SEITE);
  const aktivIndex = rechnungId ? liste.findIndex((r) => r.rechnungs_id === rechnungId) : -1;
  const vorigeId = aktivIndex > 0 ? liste[aktivIndex - 1].rechnungs_id : null;
  const naechsteId = aktivIndex >= 0 && aktivIndex + 1 < liste.length ? liste[aktivIndex + 1].rechnungs_id : null;

  return (
    <div className={`split ${rechnungId ? "hat-detail" : "nur-liste"}`}>
      <div className="spalte liste-spalte master-spalte dicht">
        <div className="liste-werkzeug">
          <h1>Rechnungen</h1>
          <button type="button" onClick={() => void neu()}>+ Neue Rechnung</button>
        </div>
        <div className="reiter kompakt-reiter" role="tablist" aria-label="Rechnungsansicht">
          {REITER.map(([art, titel]) => {
            const gewaehlt = art === listenart || (art === "aktuell" && inAktuell);
            return (
              <button
                key={art}
                type="button"
                role="tab"
                aria-selected={gewaehlt}
                className={gewaehlt ? "reiter-knopf aktiv" : "reiter-knopf"}
                onClick={() => zeigen(art)}
              >
                {titel}
              </button>
            );
          })}
        </div>
        {inAktuell && (
          <div className="chip-leiste" role="group" aria-label="Aktuelle Rechnungen eingrenzen">
            {AUSWAHL.filter(([art]) => art !== "serie" || listenart === "serie").map(([art, titel]) => (
              <button key={art} type="button" aria-pressed={listenart === art} className={listenart === art ? "" : "secondary"} onClick={() => zeigen(art)}>
                {titel}{art === "ueberfaellig" && summen.ueberfaellig.anzahl > 0 ? ` (${summen.ueberfaellig.anzahl})` : ""}
              </button>
            ))}
          </div>
        )}
        <form className="suche-paar" onSubmit={sucheForm}>
          <input
            aria-label="Kunde oder Rechnungsnummer suchen"
            placeholder="Kunde oder Nr. …"
            value={name}
            onChange={(event) => { setSeite(0); setAnker(-1); setName(event.target.value); }}
          />
          <input
            aria-label="Nach Positionen suchen"
            placeholder="Positionstext …"
            value={position}
            onChange={(event) => { setSeite(0); setAnker(-1); setPosition(event.target.value); }}
          />
        </form>
        {(hatFilter || markiert.length > 1) && (
          <div className="actions filter-zeile">
            {hatFilter && (
              <button
                type="button"
                className="secondary kompakt-knopf"
                onClick={() => {
                  setSeite(0);
                  setAnker(-1);
                  setName("");
                  setPosition("");
                  setSortierung(null);
                }}
              >
                Filter leeren
              </button>
            )}
            {markiert.length > 1 && (
              <button type="button" className="danger kompakt-knopf" onClick={() => void loeschen()}>
                {markiert.length} löschen
              </button>
            )}
          </div>
        )}
        <div className="liste-scroll">
          <DatenListe
            zeilen={liste}
            zeilenId={(rechnung) => rechnung.rechnungs_id}
            href={(rechnung) => "/rechnungen/" + rechnung.rechnungs_id}
            aktivId={rechnungId}
            gewaehlt={markiert.map((eintrag) => eintrag.id)}
            sortierung={sortierung}
            onSort={sortieren}
            onZeile={(event, index) => void waehlen(event, index)}
            onKontext={(event, index) => setMenu({ x: event.clientX, y: event.clientY, rechnung: liste[index] })}
            klasse={(rechnung) => ({ gedaempft: "archiv", ok: "", entwurf: "entwurf", offen: "offen", ueberfaellig: "ueberfaellig" })[rechnungStatus(rechnung).ton]}
            karte={(rechnung) => ({
              titel: rechnung.name1 || "Kein Kunde",
              wert: geld(rechnung.brutto),
              text: [rechnung.rechnungs_nr, datumDE(rechnung.datum)].filter(Boolean).join(" · "),
              marken: <RechnungStatus rechnung={rechnung} mitText />,
            })}
            spalten={[
              { key: "nummer", titel: "Nummer", zelle: nummerText, nowrap: true },
              { key: "datum", titel: "Datum", zelle: (rechnung) => datumDE(rechnung.datum), nowrap: true },
              { key: "kunde", titel: "Kunde", zelle: (rechnung) => rechnung.name1 || "—" },
              { key: "brutto", titel: "Brutto", zelle: (rechnung) => geld(rechnung.brutto), ausrichtung: "rechts", nowrap: true },
              { key: "bezahlt", titel: "Zahlung", zelle: (rechnung) => rechnung.rechnungs_nr ? <div className="status-stapel"><RechnungStatus rechnung={rechnung} mitText /></div> : "—", nowrap: true },
              { key: "stb", titel: "An StB", zelle: (rechnung) => rechnung.datev_gesendet ? datumDE(rechnung.datev_gesendet) : (rechnung.rechnungs_nr ? "nein" : "—"), nowrap: true, sortierbar: false },
            ]}
          />
        </div>
        {gesamt > SEITE && (
          <div className="seiten">
            <button type="button" className="secondary kompakt-knopf" disabled={seite === 0} onClick={() => { setAnker(-1); setSeite((wert) => wert - 1); }}>← Zurück</button>
            <span className="hinweis">{von}–{bis} von {gesamt}</span>
            <button type="button" className="secondary kompakt-knopf" disabled={bis >= gesamt} onClick={() => { setAnker(-1); setSeite((wert) => wert + 1); }}>Weiter →</button>
          </div>
        )}
        <footer className="liste-fuss fuss-block">
          <div className="fuss-zeile">
            <fieldset className="block kpi-kasten">
              <legend>Sichtbar ({gesamt})</legend>
              <div><strong>{geld(sichtbar.summe)}</strong> <span className="hinweis">offen {geld(sichtbar.offen)}</span></div>
            </fieldset>
            <fieldset className="block kpi-kasten">
              <legend>Offen gesamt</legend>
              <div><strong>{geld(summen.offen)}</strong> {summen.ueberfaellig.anzahl > 0 && <span className="hinweis">überfällig {geld(summen.ueberfaellig.summe)}</span>}</div>
            </fieldset>
            <fieldset className="block kpi-kasten">
              <legend>Entwürfe</legend>
              <div><strong>{geld(summen.zu_berechnen)}</strong></div>
            </fieldset>
            {markiert.length > 1 && (
              <fieldset className="block kpi-kasten">
                <legend>Markiert ({markiert.length})</legend>
                <div><strong>{geld(markiertSumme)}</strong> <span className="hinweis">offen {geld(markiertOffen)}</span></div>
              </fieldset>
            )}
          </div>
        </footer>
        {menu && (
          <div className="menu" style={{ left: menu.x, top: menu.y }} onClick={(event) => event.stopPropagation()}>
            <button type="button" onClick={() => void alsBezahlt(menu.rechnung)}>Als bezahlt markieren</button>
            {menu.rechnung.rechnungs_nr && (
              <button type="button" onClick={() => void rechnungenAnDatev(menu.rechnung)}>
                An DATEV senden ({markiert.some((m) => m.id === menu.rechnung.rechnungs_id) && markiert.length > 1 ? `${markiert.length} Rechnungen` : menu.rechnung.rechnungs_nr})
              </button>
            )}
          </div>
        )}
      </div>
      <div className="spalte detail-spalte">
        {rechnungId ? (
          <RechnungEditor
            id={rechnungId}
            vorigeId={vorigeId}
            naechsteId={naechsteId}
            onFehler={onFehler}
            onLoeschen={() => void loeschen(rechnungId)}
            onGeaendert={() => laden(name, position, listenart, seite, sortierung)}
          />
        ) : (
          <p className="hinweis vorschau-mitte">Rechnung links auswählen oder neue Rechnung anlegen.</p>
        )}
      </div>
    </div>
  );
}

function leerPos(posNr: number): Position {
  return { positionen_id: null, menge: "1", preis: "0", naechster_preis: null, naechste_menge: null, einmalig: false, bezeichnung: "", freitext: "", mengeneinheit: "", pos_nr: posNr };
}

function istLeer(position: Position): boolean {
  return !position.positionen_id && !position.bezeichnung.trim() && !position.freitext.trim() && !position.mengeneinheit.trim()
    && (position.preis === "" || position.preis === "0")
    && (position.menge === "" || position.menge === "0" || position.menge === "1");
}

function mitLeer(positionen: Position[]): Position[] {
  return positionen.some(istLeer) ? positionen : [...positionen, leerPos(positionen.length)];
}

const POS_FELDER = ["menge", "einheit", "bezeichnung", "preis", "npreis", "nmenge", "einmalig"];

function ganzMarkiert(el: HTMLInputElement): boolean {
  if (el.type === "checkbox") return true;
  const start = el.selectionStart;
  const ende = el.selectionEnd;
  if (start === null || ende === null) return true;
  return start === 0 && ende === el.value.length;
}

function fokus(event: FocusEvent<HTMLInputElement>) {
  if (event.currentTarget.type !== "checkbox") event.currentTarget.select();
}

function taste(event: KeyboardEvent<HTMLInputElement>, index: number, feld: string) {
  if (event.key === "ArrowUp" || event.key === "ArrowDown") {
    event.preventDefault();
    const ziel = index + (event.key === "ArrowDown" ? 1 : -1);
    document.querySelector<HTMLElement>(`[data-pos="${ziel}"][data-feld="${feld}"]`)?.focus();
    return;
  }
  if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
  if (!ganzMarkiert(event.currentTarget)) return;
  const naechstes = POS_FELDER.indexOf(feld) + (event.key === "ArrowLeft" ? -1 : 1);
  if (naechstes < 0 || naechstes >= POS_FELDER.length) return;
  event.preventDefault();
  document.querySelector<HTMLElement>(`[data-pos="${index}"][data-feld="${POS_FELDER[naechstes]}"]`)?.focus();
}

/** Was „Speichern“ überträgt. Der Vergleich mit dem geladenen Stand zeigt, ob etwas offen ist. */
function speicherDaten(rechnung: Rechnung) {
  return {
    datum: rechnung.datum,
    kunde_id: rechnung.kunde_id,
    name1: rechnung.name1,
    name2: rechnung.name2,
    name3: rechnung.name3,
    strasse: rechnung.strasse,
    plz: rechnung.plz,
    ort: rechnung.ort,
    leistungszeitraum: rechnung.leistungszeitraum,
    umsatzsteuer_id: rechnung.umsatzsteuer_id,
    keine_mehrwertsteuer: rechnung.keine_mehrwertsteuer,
    archiv: rechnung.archiv,
    notizen_intern: rechnung.notizen_intern,
    positionen: (rechnung.positionen || []).filter((position) => !istLeer(position)).map((position, index) => ({
      ...position,
      menge: position.menge || "0",
      preis: position.preis || "0",
      naechster_preis: position.naechster_preis || null,
      naechste_menge: position.naechste_menge || null,
      pos_nr: index,
    })),
  };
}

function RechnungEditor({
  id,
  vorigeId,
  naechsteId,
  onFehler,
  onLoeschen,
  onGeaendert,
}: {
  id: number;
  vorigeId: number | null;
  naechsteId: number | null;
  onFehler: (text: string) => void;
  onLoeschen: () => void;
  onGeaendert: () => void;
}) {
  const [rechnung, setRechnung] = useState<Rechnung | null>(null);
  const [kunden, setKunden] = useState<Kunde[]>([]);
  const [ansicht, setAnsicht] = useState<"felder" | "vorschau">("felder");
  const [betrag, setBetrag] = useState("");
  const [bezahltAm, setBezahltAm] = useState(heuteISO());
  const [termin, setTermin] = useState("");
  const [monate, setMonate] = useState("");
  const [stand, setStand] = useState(0);
  const [meldung, setMeldung] = useState("");
  // Zuletzt geladener Stand: Kopf und Positionen, daneben die Felder für Zahlung und Serie.
  const [basis, setBasis] = useState("");
  const [nebenBasis, setNebenBasis] = useState("");

  const geaendert = Boolean(rechnung && basis && JSON.stringify(speicherDaten(rechnung)) !== basis);
  const nebenGeaendert = Boolean(nebenBasis && JSON.stringify([betrag, bezahltAm, termin, monate]) !== nebenBasis);
  useUngespeichert(geaendert || nebenGeaendert);

  function uebernehmen(daten: Rechnung) {
    const neu = { ...daten, positionen: mitLeer(daten.positionen || []) };
    setRechnung(neu);
    setBasis(JSON.stringify(speicherDaten(neu)));
  }

  /** Lädt neu. Angefangene Felder für Zahlung und Serie bleiben stehen, außer den gerade gespeicherten. */
  async function laden(erledigt: "alles" | "zahlung" | "serie" | null) {
    const daten = await api<Rechnung>("/api/rechnungen/" + id);
    const neben = [daten.brutto, daten.bezahlt_am || heuteISO(), daten.wiedervorlage_termin || "", daten.wiederholung_monate ? String(daten.wiederholung_monate) : ""];
    const alt: string[] = nebenBasis ? JSON.parse(nebenBasis) : neben;
    const gezeigt = [betrag, bezahltAm, termin, monate].map((wert, i) => {
      const gespeichert = erledigt === "alles" || (erledigt === "zahlung" && i < 2) || (erledigt === "serie" && i >= 2);
      return gespeichert || wert === alt[i] ? neben[i] : wert;
    });
    uebernehmen(daten);
    setBetrag(gezeigt[0]);
    setBezahltAm(gezeigt[1]);
    setTermin(gezeigt[2]);
    setMonate(gezeigt[3]);
    setNebenBasis(JSON.stringify(neben));
    setAnsicht(daten.rechnungs_nr && !daten.archiv ? "vorschau" : "felder");
    setStand((wert) => wert + 1);
  }

  useEffect(() => {
    setMeldung("");
    laden("alles").catch((exc) => onFehler(exc instanceof ApiFehler ? exc.message : "Rechnung fehlt."));
    api<Kunde[]>("/api/kunden").then(setKunden).catch(() => undefined);
  }, [id]);

  if (!rechnung) return <div className="vorschau-mitte" role="status"><span className="kreis" aria-label="Laden" /></div>;

  function setKopf<K extends keyof Rechnung>(feld: K, wert: Rechnung[K]) {
    setRechnung({ ...rechnung!, [feld]: wert });
  }
  function setPos(index: number, feld: keyof Position, wert: string | boolean | null) {
    const positionen = [...(rechnung!.positionen || [])];
    positionen[index] = { ...positionen[index], [feld]: wert };
    setRechnung({ ...rechnung!, positionen: mitLeer(positionen) });
  }
  async function speichern(still = false): Promise<Rechnung> {
    const gespeichert = await api<Rechnung>("/api/rechnungen/" + id, { method: "PUT", body: JSON.stringify(speicherDaten(rechnung!)) });
    uebernehmen(gespeichert);
    if (!nebenGeaendert) {
      setBetrag(gespeichert.brutto);
      setNebenBasis(JSON.stringify([gespeichert.brutto, bezahltAm, termin, monate]));
    }
    setStand((wert) => wert + 1);
    onGeaendert();
    onFehler("");
    if (!still) setMeldung("Rechnung gespeichert.");
    return gespeichert;
  }
  /** Aktionen laden die Rechnung neu. Offene Eingaben vorher sichern, sonst gingen sie dabei verloren. */
  async function sichern() {
    if (geaendert) await speichern(true);
  }
  async function kundeWechseln(value: string) {
    const gewaehlt = value ? Number(value) : null;
    const ueberschreiben = !rechnung!.name1.trim() || await fragen({
      titel: "Anschrift ersetzen?",
      text: "In der Rechnung steht schon eine Anschrift. Sie kann bleiben oder durch die des Kunden ersetzt werden.",
      ja: "Ersetzen",
      nein: "Behalten",
    });
    if (ueberschreiben === null) return;
    try {
      await sichern();
      const gespeichert = await api<Rechnung>("/api/rechnungen/" + id + "/kunde", {
        method: "POST",
        body: JSON.stringify({ kunde_id: gewaehlt, ueberschreiben }),
      });
      uebernehmen(gespeichert);
    } catch (exc) {
      onFehler(exc instanceof ApiFehler ? exc.message : "Kunde konnte nicht gesetzt werden.");
    }
  }
  async function drucken() {
    try {
      await speichern(true);
      let datumAufHeute = false;
      if (!rechnung!.rechnungs_nr) {
        const monat = new Intl.DateTimeFormat("de-DE", { month: "long" }).format(new Date()).toLowerCase();
        if (!rechnung!.leistungszeitraum.toLowerCase().includes(monat) && !(await fragen({
          titel: "Leistungszeitraum geprüft?",
          text: rechnung!.leistungszeitraum.trim() ? `Eingetragen ist „${rechnung!.leistungszeitraum.trim()}“.` : "Es ist keiner eingetragen.",
          ja: "Passt so",
        }))) return;
        if (rechnung!.datum !== heuteISO()) {
          const antwort = await fragen({
            titel: "Rechnungsdatum auf heute setzen?",
            text: `Eingetragen ist der ${datumDE(rechnung!.datum)}.`,
            ja: "Auf heute setzen",
            nein: "Datum behalten",
          });
          if (antwort === null) return;
          datumAufHeute = antwort;
        }
      }
      await pdfSpeichern("/api/rechnungen/" + id + "/drucken", { datum_auf_heute: datumAufHeute }, "Rechnung.pdf");
      await laden(null);
      onGeaendert();
      setMeldung("PDF erstellt.");
    } catch (exc) {
      onFehler(exc instanceof ApiFehler ? exc.message : "Druck fehlgeschlagen.");
    }
  }
  async function aktion(pfad: string, body?: unknown, erfolgText = "") {
    try {
      await sichern();
      if (body === undefined) await api(pfad, { method: "POST" });
      else await api(pfad, { method: "POST", body: JSON.stringify(body) });
      await laden(pfad.endsWith("/zahlung") ? "zahlung" : pfad.endsWith("/wiedervorlage") ? "serie" : null);
      onGeaendert();
      onFehler("");
      if (erfolgText) setMeldung(erfolgText);
    } catch (exc) {
      onFehler(exc instanceof ApiFehler ? exc.message : "Aktion fehlgeschlagen.");
    }
  }

  async function perMailSenden() {
    const an = (rechnung!.email || "").trim();
    if (an && !(await fragen({ titel: "Rechnung per E-Mail senden?", text: `Rechnung ${rechnung!.rechnungs_nr} geht an ${an}.`, ja: "Senden" }))) return;
    await aktion("/api/rechnungen/" + id + "/senden", { art: "rechnung" }, "Rechnung per E-Mail gesendet.");
  }
  async function abgeleitet(pfad: "kopie" | "storno", fehlerText: string) {
    try {
      await sichern();
      if (!(await darfVerlassen())) return;
      const neu = await api<Rechnung>("/api/rechnungen/" + id + "/" + pfad, { method: "POST" });
      onGeaendert();
      void gehe("/rechnungen/" + neu.rechnungs_id, true);
    } catch (exc) {
      onFehler(exc instanceof ApiFehler ? exc.message : fehlerText);
    }
  }

  const hatNummer = Boolean(rechnung.rechnungs_nr);
  const istOffen = hatNummer && !rechnung.archiv && cent(rechnung.bezahlt) < cent(rechnung.brutto);
  // Hauptknopf ist, was als Nächstes ansteht: beim Bearbeiten Speichern, in der Vorschau der Versand.
  const bearbeitet = ansicht === "felder" || geaendert;

  return (
    <div className="detail-inhalt">
      <div className="mobil-zurueck-leiste">
        <LinkIntern href="/rechnungen" className="button secondary kompakt-knopf">← Rechnungen</LinkIntern>
        <div className="actions" style={{ margin: 0 }}>
          {vorigeId && <button type="button" className="secondary kompakt-knopf" onClick={() => gehe("/rechnungen/" + vorigeId)} title="Vorige Rechnung">‹</button>}
          {naechsteId && <button type="button" className="secondary kompakt-knopf" onClick={() => gehe("/rechnungen/" + naechsteId)} title="Nächste Rechnung">›</button>}
        </div>
      </div>

      <div className="detail-kopf">
        <div>
          <div className="detail-titel-zeile">
            <h2>{rechnung.rechnungs_nr ? `Rechnung ${rechnung.rechnungs_nr}` : "Rechnungsentwurf"}</h2>
            <RechnungStatus rechnung={rechnung} mitText />
            {rechnung.datev_gesendet && <span className="status-badge gedaempft">an StB {datumDE(rechnung.datev_gesendet)}</span>}
          </div>
          <p className="hinweis detail-untertitel">
            {rechnung.name1 || "Kein Kunde gewählt"} · Netto {geld(rechnung.netto)} · <strong>Brutto {geld(rechnung.brutto)}</strong>
          </p>
        </div>
      </div>

      <div className="reiter kompakt-reiter" role="tablist" aria-label="Editor-Ansicht">
        <button type="button" role="tab" aria-selected={ansicht === "felder"} className={ansicht === "felder" ? "reiter-knopf aktiv" : "reiter-knopf"} onClick={() => setAnsicht("felder")}>
          Felder bearbeiten
        </button>
        <button type="button" role="tab" aria-selected={ansicht === "vorschau"} className={ansicht === "vorschau" ? "reiter-knopf aktiv" : "reiter-knopf"} onClick={() => setAnsicht("vorschau")}>
          PDF-Vorschau
        </button>
      </div>

      <div className="werkzeug-leiste">
        <div className="haupt-aktionen">
          {bearbeitet && (
            <button type="button" onClick={() => speichern().catch((exc) => onFehler(exc instanceof ApiFehler ? exc.message : "Speichern fehlgeschlagen."))}>
              Speichern
            </button>
          )}
          {hatNummer && (
            <button type="button" className={bearbeitet ? "secondary nur-desktop-inline" : undefined} onClick={() => void perMailSenden()}>
              Per E-Mail senden
            </button>
          )}
          <button type="button" className={hatNummer || bearbeitet ? "secondary" : undefined} onClick={() => void drucken()}>
            {hatNummer ? "PDF laden" : "Nummer & PDF"}
          </button>
        </div>
        <AktionsMenue titel="Weitere Aktionen" resetKey={id}>
          {hatNummer && bearbeitet && (
            <button type="button" className="nur-mobil-inline" onClick={() => void perMailSenden()}>
              Per E-Mail senden
            </button>
          )}
          {istOffen && (
            <button type="button" onClick={() => void aktion("/api/rechnungen/" + id + "/zahlung", { betrag: rechnung.brutto, datum: heuteISO() }, "Als bezahlt markiert.")}>
              Als bezahlt markieren ({geld(rechnung.brutto)})
            </button>
          )}
          {hatNummer && (
            <button type="button" onClick={() => void aktion("/api/rechnungen/" + id + "/datev", undefined, "An DATEV gesendet.")}>
              An DATEV senden
            </button>
          )}
          <button type="button" onClick={() => void abgeleitet("kopie", "Kopie fehlgeschlagen.")}>Als neuen Entwurf kopieren</button>
          {hatNummer && (
            <button type="button" onClick={() => sichern().then(() => pdfSpeichern("/api/rechnungen/" + id + "/mahnung", {}, "Mahnung.pdf")).catch((exc) => onFehler(exc instanceof Error ? exc.message : "Mahnung fehlgeschlagen."))}>
              Mahnung als PDF laden
            </button>
          )}
          {hatNummer && (
            <button type="button" onClick={async () => {
              if (await fragen({ titel: "Rechnung stornieren?", text: "Es entsteht ein Storno-Entwurf, und diese Rechnung gilt als ausgeglichen.", ja: "Stornieren" })) await abgeleitet("storno", "Storno fehlgeschlagen.");
            }}>Stornorechnung erstellen</button>
          )}
          <hr />
          <button type="button" className="menue-gefahr" onClick={onLoeschen}>Rechnung löschen</button>
        </AktionsMenue>
      </div>

      {meldung && <p className="erfolg-hinweis" role="status">{meldung}</p>}

      {ansicht === "vorschau" ? (
        <div className="vorschau-box">
          <PdfVorschau url={"/api/rechnungen/" + id + "/vorschau?stand=" + stand} titel="Rechnung" />
          <DateiLink url={"/api/rechnungen/" + id + "/vorschau?stand=" + stand} />
        </div>
      ) : (
        <>
          {rechnung.storno_zu_rechnung_id && <p className="hinweis">Storno zu {rechnung.storno_zu_nr || rechnung.storno_zu_rechnung_id}</p>}
          <div className="form-gruppen">
            <fieldset className="block anschrift">
              <legend>Anschrift</legend>
              <label>Kunde auswählen
                <select value={rechnung.kunde_id || ""} onChange={(event) => void kundeWechseln(event.target.value)}>
                  <option value="">— kein Stammkunde —</option>
                  {kunden.map((kunde) => <option key={kunde.kunden_id} value={kunde.kunden_id}>{kunde.name1}</option>)}
                </select>
              </label>
              <label>Name 1<input value={rechnung.name1} onChange={(event) => setKopf("name1", event.target.value)} /></label>
              <label>Name 2<input value={rechnung.name2} onChange={(event) => setKopf("name2", event.target.value)} /></label>
              <label>Name 3<input value={rechnung.name3} onChange={(event) => setKopf("name3", event.target.value)} /></label>
              <label>Straße & Hausnummer<input value={rechnung.strasse} onChange={(event) => setKopf("strasse", event.target.value)} /></label>
              <div className="plz-ort">
                <label>PLZ<input value={rechnung.plz} onChange={(event) => setKopf("plz", event.target.value)} /></label>
                <label>Ort<input value={rechnung.ort} onChange={(event) => setKopf("ort", event.target.value)} /></label>
              </div>
            </fieldset>
            <div className="optionen-stapel">
              <fieldset className="block">
                <legend>Rechnungsdaten</legend>
                <label>Rechnungsdatum<input type="date" value={rechnung.datum} onChange={(event) => setKopf("datum", event.target.value)} /></label>
                <label>Leistungszeitraum<input value={rechnung.leistungszeitraum} placeholder="z. B. November 2026" onChange={(event) => setKopf("leistungszeitraum", event.target.value)} /></label>
                <label className="check" style={{ marginTop: "0.5rem" }}><input type="checkbox" checked={rechnung.archiv} onChange={(event) => setKopf("archiv", event.target.checked)} /> Im Archiv ablegen</label>
              </fieldset>
              <fieldset className="block">
                <legend>Steuer</legend>
                <label className="check"><input type="checkbox" checked={rechnung.keine_mehrwertsteuer} onChange={(event) => setKopf("keine_mehrwertsteuer", event.target.checked)} /> Keine Mehrwertsteuer berechnen</label>
                <label>Umsatzsteuer-ID<input value={rechnung.umsatzsteuer_id} placeholder="z. B. DE123456789" onChange={(event) => setKopf("umsatzsteuer_id", event.target.value)} /></label>
              </fieldset>
            </div>
          </div>

          <div className="abschnitt-kopf">
            <h3>Positionen</h3>
            <button
              type="button"
              className="secondary kompakt-knopf"
              onClick={() => setRechnung({ ...rechnung, positionen: [...(rechnung.positionen || []), leerPos((rechnung.positionen || []).length)] })}
            >
              + Position
            </button>
          </div>
          <table className="pos">
            <thead>
              <tr>
                <th style={{ width: "4.5rem" }}>Menge</th>
                <th style={{ width: "5rem" }}>Einheit</th>
                <th>Bezeichnung & Beschreibung</th>
                <th style={{ width: "6.5rem" }}>Einzelpreis</th>
                <th style={{ width: "5.5rem" }}>n. Preis</th>
                <th style={{ width: "5rem" }}>n. Menge</th>
                <th style={{ width: "4.5rem" }}>einmalig</th>
                <th style={{ width: "2.8rem" }} />
              </tr>
            </thead>
            <tbody>
              {(rechnung.positionen || []).map((position, index) => (
                <tr key={position.positionen_id || "neu-" + index}>
                  <td data-label="Menge">
                    <input inputMode="decimal" data-pos={index} data-feld="menge" value={position.menge} onFocus={fokus} onKeyDown={(event) => taste(event, index, "menge")} onChange={(event) => setPos(index, "menge", event.target.value)} />
                  </td>
                  <td data-label="Einheit">
                    <input data-pos={index} data-feld="einheit" placeholder="Std." value={position.mengeneinheit} onFocus={fokus} onKeyDown={(event) => taste(event, index, "einheit")} onChange={(event) => setPos(index, "mengeneinheit", event.target.value)} />
                  </td>
                  <td data-label="Bezeichnung" className="pos-bezeichnung">
                    <input data-pos={index} data-feld="bezeichnung" placeholder="Leistungsbezeichnung" value={position.bezeichnung} onFocus={fokus} onKeyDown={(event) => taste(event, index, "bezeichnung")} onChange={(event) => setPos(index, "bezeichnung", event.target.value)} />
                    <textarea tabIndex={-1} value={position.freitext} placeholder="Optionale Zusatzbeschreibung" onChange={(event) => setPos(index, "freitext", event.target.value)} />
                  </td>
                  <td data-label="Einzelpreis (€)">
                    <input inputMode="decimal" data-pos={index} data-feld="preis" value={position.preis} onFocus={fokus} onKeyDown={(event) => taste(event, index, "preis")} onChange={(event) => setPos(index, "preis", event.target.value)} />
                  </td>
                  <td data-label="Nächster Preis">
                    <input inputMode="decimal" data-pos={index} data-feld="npreis" placeholder="—" value={position.naechster_preis || ""} onFocus={fokus} onKeyDown={(event) => taste(event, index, "npreis")} onChange={(event) => setPos(index, "naechster_preis", event.target.value || null)} />
                  </td>
                  <td data-label="Nächste Menge">
                    <input inputMode="decimal" data-pos={index} data-feld="nmenge" placeholder="—" value={position.naechste_menge || ""} onFocus={fokus} onKeyDown={(event) => taste(event, index, "nmenge")} onChange={(event) => setPos(index, "naechste_menge", event.target.value || null)} />
                  </td>
                  <td data-label="Einmalig" className="pos-check-zelle">
                    <input data-pos={index} data-feld="einmalig" type="checkbox" checked={position.einmalig} onKeyDown={(event) => taste(event, index, "einmalig")} onChange={(event) => setPos(index, "einmalig", event.target.checked)} />
                  </td>
                  <td className="pos-entfernen-zelle">
                    {!istLeer(position) && (
                      <button
                        type="button"
                        className="danger kompakt-knopf"
                        title="Position entfernen"
                        aria-label="Position entfernen"
                        onClick={() => setRechnung({ ...rechnung, positionen: mitLeer((rechnung.positionen || []).filter((_, item) => item !== index)) })}
                      >
                        ×
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="actions" style={{ marginTop: "0.75rem", marginBottom: "1rem" }}>
            <button type="button" onClick={() => speichern().catch((exc) => onFehler(exc instanceof ApiFehler ? exc.message : "Speichern fehlgeschlagen."))}>
              Rechnung speichern
            </button>
            <button type="button" className="secondary" onClick={() => { void speichern(true).then(() => setAnsicht("vorschau")).catch((exc) => onFehler(exc instanceof ApiFehler ? exc.message : "Speichern fehlgeschlagen.")); }}>
              Speichern & Vorschau
            </button>
          </div>

          {(rechnung.notizen_intern || "").trim() && (
            <label style={{ marginBottom: "0.8rem" }}>Interne Notizen<textarea value={rechnung.notizen_intern || ""} onChange={(event) => setKopf("notizen_intern", event.target.value)} /></label>
          )}

          <div className="form-gruppen">
            <div className="card" style={{ marginBottom: 0 }}>
              <h3 style={{ marginTop: 0 }}>Zahlungseingang</h3>
              <div className="row">
                <label style={{ flex: 1, minWidth: "7rem" }}>Betrag (€)<input inputMode="decimal" value={betrag} onChange={(event) => setBetrag(event.target.value)} /></label>
                <label style={{ flex: 1, minWidth: "9rem" }}>Bezahlt am<input type="date" value={bezahltAm} onChange={(event) => setBezahltAm(event.target.value)} /></label>
              </div>
              <div className="actions" style={{ marginBottom: 0 }}>
                <button type="button" className="secondary" onClick={() => void aktion("/api/rechnungen/" + id + "/zahlung", { betrag, datum: bezahltAm }, "Zahlung gespeichert.")}>
                  Zahlung speichern
                </button>
              </div>
            </div>

            <div className="card" style={{ marginBottom: 0 }}>
              <h3 style={{ marginTop: 0 }}>Serienlauf / Wiedervorlage</h3>
              <div className="row">
                <label style={{ flex: 1, minWidth: "9rem" }}>Nächster Termin<input type="date" value={termin} onChange={(event) => setTermin(event.target.value)} /></label>
                <label style={{ flex: 1, minWidth: "7rem" }}>Intervall (Monate)<input inputMode="numeric" value={monate} onChange={(event) => setMonate(event.target.value)} placeholder="leer = einmalig" /></label>
              </div>
              <div className="actions" style={{ marginBottom: 0 }}>
                <button type="button" className="secondary" onClick={() => void aktion("/api/rechnungen/" + id + "/wiedervorlage", { termin: termin || null, monate: monate ? Number(monate) : null }, "Wiedervorlage gespeichert.")}>
                  Wiedervorlage speichern
                </button>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
