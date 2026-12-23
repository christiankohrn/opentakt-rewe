import { useEffect, useRef, useState } from "react";

type Frage = {
  titel: string;
  text?: string;
  ja: string;
  nein?: string;
  gefahr?: boolean;
};

/** true = ja, false = nein, null = weggeklickt (Escape oder Klick daneben). */
type Antwort = boolean | null;
type Offen = Frage & { antworten: (antwort: Antwort) => void };

let anzeigen: ((frage: Offen) => void) | null = null;

/** Ersetzt window.confirm. Bei zwei echten Wegen (ja/nein) null als Abbruch behandeln. */
export function fragen(frage: Frage): Promise<Antwort> {
  return new Promise((antworten) => {
    if (anzeigen) anzeigen({ ...frage, antworten });
    else antworten(null);
  });
}

/** Einmal in main.tsx eingehängt, zeigt die jeweils letzte Frage. */
export function DialogFenster() {
  const [offen, setOffen] = useState<Offen | null>(null);
  const fenster = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    anzeigen = (frage) => setOffen((bisher) => {
      bisher?.antworten(null);
      return frage;
    });
    return () => { anzeigen = null; };
  }, []);

  useEffect(() => {
    if (offen && !fenster.current?.open) fenster.current?.showModal();
  }, [offen]);

  if (!offen) return null;

  function schliessen(antwort: Antwort) {
    fenster.current?.close();
    offen?.antworten(antwort);
    setOffen(null);
  }

  return (
    <dialog
      ref={fenster}
      className="frage"
      aria-labelledby="frage-titel"
      onCancel={(event) => { event.preventDefault(); schliessen(null); }}
      onClick={(event) => { if (event.target === event.currentTarget) schliessen(null); }}
    >
      <div className="frage-inhalt">
        <h2 id="frage-titel">{offen.titel}</h2>
        {offen.text && <p className="hinweis">{offen.text}</p>}
        <div className="frage-knöpfe">
          <button type="button" className="secondary" autoFocus={offen.gefahr} onClick={() => schliessen(false)}>{offen.nein || "Abbrechen"}</button>
          <button type="button" className={offen.gefahr ? "danger" : undefined} autoFocus={!offen.gefahr} onClick={() => schliessen(true)}>{offen.ja}</button>
        </div>
      </div>
    </dialog>
  );
}
