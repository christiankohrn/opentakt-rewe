import { useSyncExternalStore, type MouseEvent, type ReactNode } from "react";

export type Sortierung = { spalte: string; richtung: "auf" | "ab" };

export type Spalte<T> = {
  key: string;
  titel: string;
  zelle: (zeile: T) => ReactNode;
  ausrichtung?: "links" | "rechts";
  nowrap?: boolean;
  sortierbar?: boolean;
};

/** Inhalt einer Zeile auf dem Handy: Titel und Wert oben, darunter Text und Marken. */
export type Karte = {
  titel: ReactNode;
  wert?: ReactNode;
  text?: ReactNode;
  marken?: ReactNode;
};

const schmal = window.matchMedia("(max-width: 768px)");

function useSchmal(): boolean {
  return useSyncExternalStore(
    (neu) => {
      schmal.addEventListener("change", neu);
      return () => schmal.removeEventListener("change", neu);
    },
    () => schmal.matches,
  );
}

export function zeilenWahl(
  event: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean },
  index: number,
  ids: number[],
  gewaehlt: number[],
  anker: number,
): { ids: number[]; anker: number } {
  if (event.shiftKey && anker >= 0) {
    const von = Math.min(anker, index);
    const bis = Math.max(anker, index);
    return { ids: ids.slice(von, bis + 1), anker };
  }
  const id = ids[index];
  if (event.ctrlKey || event.metaKey) {
    return {
      ids: gewaehlt.includes(id) ? gewaehlt.filter((wert) => wert !== id) : [...gewaehlt, id],
      anker: index,
    };
  }
  return { ids: [id], anker: index };
}

export function DatenListe<T>({
  zeilen,
  zeilenId,
  href,
  spalten,
  karte,
  aktivId,
  gewaehlt,
  sortierung,
  onSort,
  onZeile,
  onDoppel,
  onKontext,
  vorn,
  vornTitel,
  klasse,
  leerText = "Keine Einträge vorhanden.",
}: {
  zeilen: T[];
  zeilenId: (zeile: T) => number;
  href?: (zeile: T) => string;
  spalten: Spalte<T>[];
  karte?: (zeile: T) => Karte;
  aktivId: number | null;
  gewaehlt: number[];
  sortierung: Sortierung | null;
  onSort?: (spalte: string) => void;
  onZeile: (event: MouseEvent<HTMLElement>, index: number) => void;
  onDoppel?: (index: number) => void;
  onKontext?: (event: MouseEvent<HTMLElement>, index: number) => void | false;
  vorn?: (zeile: T) => ReactNode;
  vornTitel?: string;
  klasse?: (zeile: T) => string;
  leerText?: string;
}) {
  const gesamtSpalten = spalten.length + (vorn ? 1 : 0);
  const alsKarten = useSchmal() && Boolean(karte);

  function zeilenProps(zeile: T, index: number) {
    const id = zeilenId(zeile);
    return {
      className: [
        "click",
        aktivId === id ? "aktiv" : "",
        gewaehlt.includes(id) ? "markiert" : "",
        klasse ? klasse(zeile) : "",
      ].filter(Boolean).join(" "),
      onMouseDown: (event: MouseEvent<HTMLElement>) => { if (event.shiftKey) event.preventDefault(); },
      onClick: (event: MouseEvent<HTMLElement>) => onZeile(event, index),
      onDoubleClick: () => onDoppel?.(index),
      onContextMenu: (event: MouseEvent<HTMLElement>) => {
        if (!onKontext || onKontext(event, index) === false) return;
        event.preventDefault();
      },
    };
  }

  if (alsKarten && karte) {
    return (
      <>
        {onSort && zeilen.length > 1 && (
          <div className="karten-sortierung">
            <select aria-label="Sortieren nach" value={sortierung?.spalte || ""} onChange={(event) => onSort(event.target.value)}>
              <option value="" disabled>Sortieren nach …</option>
              {spalten.filter((spalte) => spalte.sortierbar !== false).map((spalte) => <option key={spalte.key} value={spalte.key}>{spalte.titel}</option>)}
            </select>
            {sortierung && (
              <button type="button" className="secondary" onClick={() => onSort(sortierung.spalte)}>
                {sortierung.richtung === "ab" ? "↓ absteigend" : "↑ aufsteigend"}
              </button>
            )}
          </div>
        )}
        <ul className="karten-liste">
          {zeilen.length === 0 && <li className="tabelle-leer">{leerText}</li>}
          {zeilen.map((zeile, index) => {
            const { className, ...props } = zeilenProps(zeile, index);
            const inhalt = karte(zeile);
            return (
              <li key={zeilenId(zeile)} className={`karte ${className}`} {...props}>
                {vorn && !vornTitel && <div className="karte-vorn">{vorn(zeile)}</div>}
                <div className="karte-inhalt">
                  <div className="karte-zeile">
                    {href ? (
                      <a className="karte-titel" href={href(zeile)} onClick={(event) => event.preventDefault()}>{inhalt.titel}</a>
                    ) : (
                      <span className="karte-titel">{inhalt.titel}</span>
                    )}
                    {inhalt.wert !== undefined && <span className="karte-wert">{inhalt.wert}</span>}
                  </div>
                  {inhalt.text && <div className="karte-text">{inhalt.text}</div>}
                  {(inhalt.marken || (vorn && vornTitel)) && (
                    <div className="karte-zeile">
                      <span className="karte-marken">{inhalt.marken}</span>
                      {vorn && vornTitel && (
                        <label className="check" onClick={(event) => event.stopPropagation()}>{vorn(zeile)}{vornTitel}</label>
                      )}
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </>
    );
  }

  return (
    <table className="daten-tabelle">
      <thead>
        <tr>
          {vorn && <th className="zelle-vorn">{vornTitel}</th>}
          {spalten.map((spalte) => {
            const rechts = spalte.ausrichtung === "rechts";
            const aktivSort = sortierung?.spalte === spalte.key;
            return (
              <th key={spalte.key} className={rechts ? "zelle-rechts" : undefined}>
                {onSort && spalte.sortierbar !== false ? (
                  <button type="button" className={`sort ${rechts ? "sort-rechts" : ""} ${aktivSort ? "sort-aktiv" : ""}`} onClick={() => onSort(spalte.key)}>
                    <span>{spalte.titel}</span>
                    {aktivSort && <span className="sort-pfeil">{sortierung.richtung === "ab" ? "↓" : "↑"}</span>}
                  </button>
                ) : (
                  <span>{spalte.titel}</span>
                )}
              </th>
            );
          })}
        </tr>
      </thead>
      <tbody>
        {zeilen.length === 0 ? (
          <tr className="zeile-leer">
            <td colSpan={gesamtSpalten} className="tabelle-leer">{leerText}</td>
          </tr>
        ) : (
          zeilen.map((zeile, index) => {
            return (
              <tr key={zeilenId(zeile)} {...zeilenProps(zeile, index)}>
                {vorn && <td className="zelle-vorn">{vorn(zeile)}</td>}
                {spalten.map((spalte) => {
                  const zellKlassen = [
                    spalte.ausrichtung === "rechts" ? "zelle-rechts" : "",
                    spalte.nowrap ? "zelle-nowrap" : "",
                  ].filter(Boolean).join(" ");
                  return (
                    <td key={spalte.key} className={zellKlassen || undefined}>
                      {spalte.zelle(zeile)}
                    </td>
                  );
                })}
              </tr>
            );
          })
        )}
      </tbody>
    </table>
  );
}
