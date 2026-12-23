import { useEffect, useState, type ReactNode } from "react";
import { ApiFehler, api, geld } from "./api";
import { LinkIntern } from "./nav";

type Posten = { anzahl: number; summe: string };

type Zahlen = {
  offen: Posten;
  ueberfaellig: Posten;
  entwuerfe: Posten;
  serie: number;
  umsaetze_ungeprueft: number;
  umsaetze_ohne_beleg: number;
  belege_ohne_umsatz: number;
};

function Kachel({ href, titel, anzahl, text, ton = "" }: { href: string; titel: string; anzahl: number; text: ReactNode; ton?: "" | "gefahr" }) {
  return (
    <LinkIntern href={href} className={`kachel ${anzahl ? ton : "leer"}`}>
      <span className="kachel-titel">{titel}</span>
      <strong className="kachel-zahl">{anzahl}</strong>
      <span className="kachel-text">{text}</span>
    </LinkIntern>
  );
}

export function UebersichtSeite({ onFehler }: { onFehler: (text: string) => void }) {
  const [zahlen, setZahlen] = useState<Zahlen | null>(null);

  useEffect(() => {
    function laden() {
      api<Zahlen>("/api/uebersicht")
        .then((daten) => { setZahlen(daten); onFehler(""); })
        .catch((exc) => onFehler(exc instanceof ApiFehler ? exc.message : "Übersicht nicht geladen."));
    }
    laden();
    window.addEventListener("buchhaltung:belege-aktualisiert", laden);
    return () => window.removeEventListener("buchhaltung:belege-aktualisiert", laden);
  }, []);

  return (
    <div className="optionen-seite">
      <header className="optionen-kopf">
        <h1>Übersicht</h1>
      </header>
      {!zahlen ? (
        <p className="hinweis" role="status">Laden …</p>
      ) : (
        <>
          <h2 className="kachel-gruppe">Rechnungen</h2>
          <div className="kacheln">
            <Kachel
              href="/rechnungen?ansicht=ueberfaellig"
              titel="Überfällig"
              anzahl={zahlen.ueberfaellig.anzahl}
              text={zahlen.ueberfaellig.anzahl ? geld(zahlen.ueberfaellig.summe) : "Nichts überfällig"}
              ton="gefahr"
            />
            <Kachel
              href="/rechnungen?ansicht=offen"
              titel="Offen"
              anzahl={zahlen.offen.anzahl}
              text={zahlen.offen.anzahl ? `${geld(zahlen.offen.summe)}${zahlen.ueberfaellig.anzahl ? " inkl. überfällig" : ""}` : "Alles bezahlt"}
            />
            <Kachel
              href="/rechnungen?ansicht=entwuerfe"
              titel="Entwürfe"
              anzahl={zahlen.entwuerfe.anzahl}
              text={zahlen.entwuerfe.anzahl ? geld(zahlen.entwuerfe.summe) : "Keine Entwürfe"}
            />
            {zahlen.serie > 0 && (
              <Kachel href="/rechnungen?ansicht=serie" titel="Serie fällig" anzahl={zahlen.serie} text="Neuer Entwurf mit dem nächsten Serienlauf" />
            )}
          </div>
          <h2 className="kachel-gruppe">Umsätze und Belege</h2>
          <div className="kacheln">
            <Kachel
              href="/umsaetze?ungeprueft=ja"
              titel="Umsätze ungeprüft"
              anzahl={zahlen.umsaetze_ungeprueft}
              text={zahlen.umsaetze_ungeprueft ? "Beleg zuordnen und abhaken" : "Alles geprüft"}
            />
            <Kachel
              href="/umsaetze?ohne_beleg=ja"
              titel="Umsätze ohne Beleg"
              anzahl={zahlen.umsaetze_ohne_beleg}
              text={zahlen.umsaetze_ohne_beleg ? "Beleg fehlt oder ist nicht zugeordnet" : "Alle belegt"}
            />
            <Kachel
              href="/belege?ohne_umsatz=ja"
              titel="Belege ohne Umsatz"
              anzahl={zahlen.belege_ohne_umsatz}
              text={zahlen.belege_ohne_umsatz ? "Noch keinem Umsatz zugeordnet" : "Alle zugeordnet"}
            />
          </div>
        </>
      )}
    </div>
  );
}
