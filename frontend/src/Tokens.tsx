import { useEffect, useState, type FormEvent } from "react";
import { ApiFehler, api } from "./api";
import type { Benutzer } from "./Benutzer";
import { fragen } from "./dialog";

type Token = {
  token_id: number;
  name: string;
  kennung: string;
  schreiben: boolean;
  erstellt: string;
  zuletzt_benutzt: string | null;
  benutzer_id: number;
  benutzername: string;
};

function zeitpunkt(wert: string | null) {
  if (!wert) return "noch nie";
  return new Date(wert).toLocaleString("de-DE", { dateStyle: "medium", timeStyle: "short" });
}

function Kopieren({ text, label }: { text: string; label: string }) {
  const [stand, setStand] = useState<"" | "ok" | "fehler">("");

  async function kopieren() {
    try {
      await navigator.clipboard.writeText(text);
      setStand("ok");
    } catch {
      setStand("fehler");
    }
    window.setTimeout(() => setStand(""), 2500);
  }

  return (
    <button type="button" className="secondary kompakt-knopf" onClick={() => void kopieren()}>
      {stand === "ok" ? "Kopiert" : stand === "fehler" ? "Bitte von Hand kopieren" : label}
    </button>
  );
}

export function TokenEinstellungen({ aktuell, onFehler }: { aktuell: Benutzer; onFehler: (text: string) => void }) {
  const [tokens, setTokens] = useState<Token[] | null>(null);
  const [name, setName] = useState("");
  const [schreiben, setSchreiben] = useState(false);
  const [klartext, setKlartext] = useState("");
  const [hinweis, setHinweis] = useState("");
  const adresse = window.location.origin + "/api/mcp";
  const istAdmin = aktuell.rolle === "admin";
  const beispiel = JSON.stringify(
    {
      mcpServers: {
        "opentakt-rewe": {
          type: "http",
          url: adresse,
          headers: { Authorization: `Bearer ${klartext || "TOKEN"}` },
        },
      },
    },
    null,
    2,
  );

  async function laden() {
    try {
      setTokens(await api<Token[]>("/api/tokens"));
      onFehler("");
    } catch (exc) {
      onFehler(exc instanceof ApiFehler ? exc.message : "Tokens nicht geladen.");
    }
  }

  useEffect(() => {
    void laden();
  }, []);

  async function erzeugen(event: FormEvent) {
    event.preventDefault();
    try {
      const neu = await api<Token & { token: string }>("/api/tokens", {
        method: "POST",
        body: JSON.stringify({ name, schreiben }),
      });
      setKlartext(neu.token);
      setName("");
      setSchreiben(false);
      setHinweis("");
      await laden();
    } catch (exc) {
      onFehler(exc instanceof ApiFehler ? exc.message : "Token nicht erzeugt.");
    }
  }

  async function widerrufen(token: Token) {
    if (!(await fragen({
      titel: `Token „${token.name}“ widerrufen?`,
      text: "Programme mit diesem Token verlieren sofort den Zugriff. Das lässt sich nicht rückgängig machen.",
      ja: "Widerrufen",
      gefahr: true,
    }))) return;
    try {
      await api(`/api/tokens/${token.token_id}`, { method: "DELETE" });
      if (klartext.startsWith(token.kennung)) setKlartext("");
      setHinweis(`Token „${token.name}“ widerrufen.`);
      await laden();
    } catch (exc) {
      onFehler(exc instanceof ApiFehler ? exc.message : "Token nicht widerrufen.");
    }
  }

  return (
    <div className="optionen-stapel">
      <section className="card" style={{ marginBottom: 0 }}>
        <h2>MCP-Zugriff</h2>
        <p className="hinweis">
          Über MCP können KI-Programme Rechnungen, Kunden, Belege und Umsätze lesen und auf Wunsch bearbeiten. Jeder Token handelt im Namen des Benutzers, der ihn erzeugt hat.
        </p>
        <form onSubmit={(event) => void erzeugen(event)}>
          <div className="form-zwei">
            <label>Name
              <input value={name} maxLength={120} required placeholder="z. B. Laptop Büro" autoComplete="off" onChange={(event) => setName(event.target.value)} />
            </label>
            <label>Rechte
              <select value={schreiben ? "schreiben" : "lesen"} onChange={(event) => setSchreiben(event.target.value === "schreiben")}>
                <option value="lesen">Nur lesen</option>
                <option value="schreiben">Lesen und schreiben</option>
              </select>
            </label>
          </div>
          {schreiben && (
            <p className="hinweis" style={{ marginTop: "0.6rem" }}>
              Mit diesem Recht kann das Programm auch E-Mails senden, an DATEV übergeben, Rechnungen festschreiben und Daten löschen.
            </p>
          )}
          <div className="actions" style={{ marginTop: "0.8rem" }}>
            <button type="submit">Token erzeugen</button>
          </div>
        </form>
        {klartext && (
          <div role="status" style={{ marginTop: "1rem" }}>
            <h3>Neuer Token</h3>
            <p className="hinweis">Jetzt kopieren. Er wird nur dieses eine Mal angezeigt.</p>
            <p className="code-box">{klartext}</p>
            <div className="actions">
              <Kopieren text={klartext} label="Token kopieren" />
              <button type="button" className="secondary kompakt-knopf" onClick={() => setKlartext("")}>Ausblenden</button>
            </div>
          </div>
        )}
      </section>

      <section className="card" style={{ marginBottom: 0 }}>
        <h2>{istAdmin ? "Alle Tokens" : "Meine Tokens"}</h2>
        {hinweis && <p className="erfolg-hinweis" role="status">{hinweis}</p>}
        {tokens === null && <p className="hinweis">Laden …</p>}
        {tokens?.length === 0 && <p className="hinweis">Noch keine Tokens erzeugt.</p>}
        {tokens !== null && tokens.length > 0 && (
          <div className="tabelle-scroll">
            <table>
              <thead>
                <tr>
                  <th>Name</th>
                  {istAdmin && <th>Benutzer</th>}
                  <th>Beginnt mit</th>
                  <th>Rechte</th>
                  <th>Erzeugt</th>
                  <th>Zuletzt benutzt</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {tokens.map((token) => (
                  <tr key={token.token_id}>
                    <td>{token.name}</td>
                    {istAdmin && <td>{token.benutzername}</td>}
                    <td><code>{token.kennung}…</code></td>
                    <td>{token.schreiben ? "Lesen und schreiben" : "Nur lesen"}</td>
                    <td>{zeitpunkt(token.erstellt)}</td>
                    <td>{zeitpunkt(token.zuletzt_benutzt)}</td>
                    <td>
                      <button type="button" className="danger kompakt-knopf" onClick={() => void widerrufen(token)}>Widerrufen</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="card" style={{ marginBottom: 0 }}>
        <h2>Verbinden</h2>
        <p className="hinweis">Im KI-Programm einen MCP-Server vom Typ HTTP mit dieser Adresse anlegen und den Token als Header mitgeben: <code>Authorization: Bearer TOKEN</code></p>
        <p className="code-box">{adresse}</p>
        <div className="actions">
          <Kopieren text={adresse} label="Adresse kopieren" />
        </div>
        <details style={{ marginTop: "0.8rem" }}>
          <summary>Beispiel als JSON-Konfiguration</summary>
          <pre className="pruefung">{beispiel}</pre>
          <div className="actions">
            <Kopieren text={beispiel} label="JSON kopieren" />
          </div>
        </details>
      </section>
    </div>
  );
}
