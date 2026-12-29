import { useEffect, useRef, useState } from "react";
import { ApiFehler, api, dateiSenden } from "./api";
import { fragen } from "./dialog";

type Stand = { vorhanden: boolean; groesse: number; fusszeile_farbe: string };

export function BriefpapierKarte({ onFehler }: { onFehler: (text: string) => void }) {
  const [stand, setStand] = useState<Stand | null>(null);
  const [farbe, setFarbe] = useState("#000000");
  const [laeuft, setLaeuft] = useState(false);
  const [hinweis, setHinweis] = useState("");
  // Hängt an der Bildadresse, damit nach dem Hochladen nicht das alte Bild stehen bleibt.
  const [version, setVersion] = useState(0);
  const wahl = useRef<HTMLInputElement>(null);

  useEffect(() => {
    api<Stand>("/api/optionen/briefpapier")
      .then((neu) => {
        setStand(neu);
        setFarbe(neu.fusszeile_farbe);
      })
      .catch((exc) => onFehler(exc instanceof ApiFehler ? exc.message : "Briefpapier nicht geladen."));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function ausfuehren(aktion: () => Promise<Stand>, erfolg: string) {
    setLaeuft(true);
    setHinweis("");
    try {
      setStand(await aktion());
      setVersion((alt) => alt + 1);
      setHinweis(erfolg);
      onFehler("");
    } catch (exc) {
      onFehler(exc instanceof ApiFehler ? exc.message : "Briefpapier nicht gespeichert.");
    } finally {
      setLaeuft(false);
    }
  }

  async function entfernen() {
    const ja = await fragen({
      titel: "Briefpapier entfernen?",
      text: "Rechnungen an Kunden erscheinen danach wieder ohne Hintergrund.",
      ja: "Entfernen",
      gefahr: true,
    });
    if (ja) await ausfuehren(() => api<Stand>("/api/optionen/briefpapier", { method: "DELETE" }), "Briefpapier entfernt.");
  }

  if (!stand) return null;
  return (
    <section className="card stammdaten-vollbreite" style={{ marginBottom: 0 }}>
      <div className="karten-kopf">
        <div>
          <h3>Briefpapier für Kunden</h3>
          <p className="hinweis">
            Hintergrund für Rechnungen und Mahnungen an Kunden, als PDF, JPG oder PNG im Format A4 hoch. Steuerberater und DATEV
            bekommen weiter die kleine Fassung ohne Bild und Farbe.
          </p>
        </div>
      </div>
      {hinweis && <p className="erfolg-hinweis" role="status">{hinweis}</p>}
      <div className="briefpapier-karte">
        {stand.vorhanden ? (
          <img src={`/api/optionen/briefpapier/bild?v=${version}`} alt="Hinterlegtes Briefpapier" />
        ) : (
          <p className="hinweis briefpapier-leer">Kein Briefpapier</p>
        )}
        <div className="briefpapier-felder">
          <div className="briefpapier-knoepfe">
            <button type="button" className="secondary" disabled={laeuft} onClick={() => wahl.current?.click()}>
              {laeuft ? "Bitte warten …" : stand.vorhanden ? "Briefpapier ersetzen" : "Briefpapier hochladen"}
            </button>
            {stand.vorhanden && (
              <button type="button" className="danger" disabled={laeuft} onClick={() => void entfernen()}>Entfernen</button>
            )}
          </div>
          <input
            ref={wahl}
            type="file"
            hidden
            accept="application/pdf,image/jpeg,image/png"
            onChange={(event) => {
              const datei = event.target.files?.[0];
              event.target.value = "";
              if (datei) void ausfuehren(() => dateiSenden<Stand>("/api/optionen/briefpapier", datei, {}), "Briefpapier gespeichert.");
            }}
          />
          <label>Farbe der Fußzeile
            <input type="color" value={farbe} onChange={(event) => setFarbe(event.target.value)} />
          </label>
          {farbe !== stand.fusszeile_farbe && (
            <button
              type="button"
              className="secondary"
              disabled={laeuft}
              onClick={() => void ausfuehren(
                () => api<Stand>("/api/optionen/briefpapier", { method: "PUT", body: JSON.stringify({ fusszeile_farbe: farbe }) }),
                "Farbe gespeichert.",
              )}
            >
              Farbe speichern
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
