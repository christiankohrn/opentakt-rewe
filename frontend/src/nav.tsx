import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { fragen } from "./dialog";

/** Meldet jeden Seitenwechsel, auch den über Zurück und Vor. */
export const ROUTE = "opentakt:route";

// Jeder Verlaufseintrag kennt seine Stelle. Nur so lässt sich Zurück bei
// ungespeicherten Eingaben erst rückgängig machen und nach der Rückfrage wiederholen.
let stelle: number = typeof history.state?.stelle === "number" ? history.state.stelle : 0;
history.replaceState({ ...history.state, stelle }, "");

const ungespeichert = new Set<object>();
let eigenerSprung = false;

function melden() {
  window.dispatchEvent(new Event(ROUTE));
}

/** Solange geaendert wahr ist, fragt jeder Seitenwechsel nach. */
export function useUngespeichert(geaendert: boolean) {
  const marke = useRef({});
  useLayoutEffect(() => {
    const eigene = marke.current;
    if (geaendert) ungespeichert.add(eigene);
    return () => { ungespeichert.delete(eigene); };
  }, [geaendert]);
}

/** Fragt bei ungespeicherten Eingaben nach. true heißt: Der Wechsel darf stattfinden. */
export async function darfVerlassen(): Promise<boolean> {
  if (ungespeichert.size === 0) return true;
  const verwerfen = await fragen({
    titel: "Ungespeicherte Änderungen",
    text: "Wenn du die Bearbeitung verlässt, gehen die Änderungen verloren.",
    ja: "Verwerfen",
    nein: "Bleiben",
    gefahr: true,
  });
  if (!verwerfen) return false;
  ungespeichert.clear();
  return true;
}

/** Wechselt die Seite. ohneRueckfrage nur, wenn gerade gespeichert oder gelöscht wurde. */
export async function gehe(href: string, ohneRueckfrage = false): Promise<boolean> {
  if (location.pathname === href) {
    melden();
    return true;
  }
  if (!ohneRueckfrage && ungespeichert.size > 0 && !(await darfVerlassen())) return false;
  stelle += 1;
  history.pushState({ stelle }, "", href);
  melden();
  return true;
}

window.addEventListener("popstate", (event) => {
  const ziel: number = typeof event.state?.stelle === "number" ? event.state.stelle : stelle;
  if (eigenerSprung) {
    eigenerSprung = false;
    return;
  }
  const schritt = ziel - stelle;
  if (ungespeichert.size === 0 || schritt === 0) {
    stelle = ziel;
    melden();
    return;
  }
  eigenerSprung = true;
  history.go(-schritt);
  void darfVerlassen().then((darf) => { if (darf) history.go(schritt); });
});

window.addEventListener("beforeunload", (event) => {
  if (ungespeichert.size > 0) event.preventDefault();
});

/** Auswahl, die in der Adresse steht und deshalb Neuladen und Verlinken übersteht. */
export function useUrlWahl<T extends string>(name: string, erlaubt: readonly T[], standard: T): [T, (wert: T) => void] {
  function lesen(): T | null {
    const roh = new URLSearchParams(location.search).get(name);
    return erlaubt.find((eintrag) => eintrag === roh) ?? null;
  }
  const [wert, setWert] = useState<T>(() => lesen() ?? standard);

  useEffect(() => {
    const neu = () => {
      const gelesen = lesen();
      if (gelesen) setWert(gelesen);
    };
    window.addEventListener(ROUTE, neu);
    return () => window.removeEventListener(ROUTE, neu);
  }, []);

  function setzen(neu: T) {
    setWert(neu);
    const suche = new URLSearchParams(location.search);
    if (neu === standard) suche.delete(name);
    else suche.set(name, neu);
    const text = suche.toString();
    history.replaceState(history.state, "", location.pathname + (text ? "?" + text : ""));
  }

  return [wert, setzen];
}

export function useUrlSchalter(name: string): [boolean, (an: boolean) => void] {
  const [wert, setWert] = useUrlWahl(name, ["ja", "nein"] as const, "nein");
  return [wert === "ja", (an) => setWert(an ? "ja" : "nein")];
}

export function LinkIntern({
  href,
  className,
  title,
  children,
}: {
  href: string;
  className?: string;
  title?: string;
  children: ReactNode;
}) {
  function klick(event: MouseEvent<HTMLAnchorElement>) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    void gehe(href);
  }
  return <a href={href} className={className} title={title} aria-label={title} onClick={klick}>{children}</a>;
}

export function AktionsMenue({
  titel = "Weitere Aktionen",
  kompakt = false,
  resetKey,
  children,
}: {
  titel?: string;
  kompakt?: boolean;
  resetKey?: string | number | null;
  children: ReactNode;
}) {
  const [offen, setOffen] = useState(false);
  const kasten = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setOffen(false);
  }, [resetKey]);

  useEffect(() => {
    if (!offen) return;
    function ausserhalb(event: PointerEvent) {
      if (!kasten.current?.contains(event.target as Node)) {
        setOffen(false);
      }
    }
    function taste(event: KeyboardEvent) {
      if (event.key === "Escape") setOffen(false);
    }
    document.addEventListener("pointerdown", ausserhalb);
    document.addEventListener("keydown", taste);
    return () => {
      document.removeEventListener("pointerdown", ausserhalb);
      document.removeEventListener("keydown", taste);
    };
  }, [offen]);

  return (
    <div className="mehr-menue" ref={kasten}>
      <button
        type="button"
        className={`secondary ${kompakt ? "kompakt-knopf" : ""}`}
        aria-expanded={offen}
        aria-haspopup="menu"
        onClick={() => setOffen((bisher) => !bisher)}
      >
        {titel} ▾
      </button>
      {offen && (
        <div className="mehr-liste" role="menu" onClick={() => setOffen(false)}>
          {children}
        </div>
      )}
    </div>
  );
}

export function routeLesen(): { seite: string; id: number | null; neu: boolean } {
  const teile = location.pathname.replace(/\/+$/, "").split("/").filter(Boolean);
  const roh = teile[0] || "uebersicht";
  // Frühere Adressen führen weiter zum Ziel.
  const seite = roh === "optionen" ? "einstellungen" : roh === "kontozeilen" ? "umsaetze" : roh;
  const bekannt = new Set(["uebersicht", "rechnungen", "kunden", "belege", "scan", "umsaetze", "einstellungen", "konto", "passwort-vergessen", "passwort-setzen"]);
  const neu = teile[1] === "neu";
  const id = !neu && teile[1] && /^\d+$/.test(teile[1]) ? Number(teile[1]) : null;
  return { seite: bekannt.has(seite) ? seite : "uebersicht", id, neu };
}
