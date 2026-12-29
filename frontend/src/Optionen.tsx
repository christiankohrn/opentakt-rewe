import { useEffect, useRef, useState, type FormEvent } from "react";
import { ApiFehler, api } from "./api";
import { fragen } from "./dialog";
import { useUrlWahl } from "./nav";
import { BenutzerSeite, type Benutzer } from "./Benutzer";
import { BriefpapierKarte } from "./Briefpapier";
import { TokenEinstellungen } from "./Tokens";
import { IconAchtung, IconHaken, IconHerunterladen, IconInfo } from "./icons";
import type { Kategorie } from "./konten";

type Smtp = {
  host: string;
  port: number;
  benutzer: string;
  absender: string;
  tls: boolean;
  passwort_gesetzt: boolean;
};

type VersandOptionen = { stb_email: string; ausgang_email: string };
type Stammdaten = {
  name: string;
  strasse_brief: string;
  strasse_xml: string;
  plz: string;
  ort: string;
  land: string;
  telefon: string;
  email: string;
  steuernummer: string;
  ust_id: string;
  bank_name: string;
  bank_iban: string;
  bank_bic: string;
  fusszeile: string;
  zahlungstext: string;
  zahlungsziel_tage: number;
  einleitungstext: string;
  auftrag_referenz: string;
  layout_vorlage: string;
};
type EditierbareKategorie = Kategorie & { original_schluessel: string };
type Azure = { endpoint: string; deployment: string; schluessel_gesetzt: boolean };
type Postfach = {
  host: string;
  port: number;
  benutzer: string;
  ordner: string;
  erledigt: string;
  quelle: string;
  tls: boolean;
  passwort_gesetzt: boolean;
  pdf_absender: string;
  upload_token_gesetzt: boolean;
};
type PostfachProtokoll = {
  import_id: number;
  betreff: string;
  absender: string;
  dateien: number;
  beleg_ids: number[];
  zeitpunkt: string | null;
};
type Kriterium = { kriterium_id: number; schluessel: string; art: string; muster: string };
type Partner = {
  partner_id: number;
  name: string;
  ust_id: string;
  steuernummer: string;
  iban: string;
  datum_muster: string;
  nummer_muster: string;
  betrag_muster: string;
  anhang_ignore: string;
};

const REITER = ["stammdaten", "allgemein", "verbindung", "abrechnungen", "partner", "tokens", "update", "benutzer"] as const;
type Reiter = (typeof REITER)[number];

type UpdateInstalliert = {
  version: string;
  commit: string | null;
  commit_kurz: string | null;
  commit_datum: string | null;
  nachricht: string;
};

type UpdateRemote = {
  commit: string;
  commit_kurz: string;
  datum: string | null;
  nachricht: string;
  url: string;
};

type UpdateLauf = {
  zustand: "idle" | "running" | "done" | "failed";
  gestartet_von?: string | null;
  gestartet_am?: string | null;
  beendet_am?: string | null;
  von_commit?: string | null;
  nach_commit?: string | null;
  fehler?: string | null;
  protokoll?: string[];
};

type UpdateStand = {
  unterstuetzt: boolean;
  grund: string | null;
  installiert: UpdateInstalliert;
  quelle: { repo: string; branch: string; url: string };
  remote: UpdateRemote | null;
  vergleich: "unbekannt" | "aktuell" | "dahinter" | "voraus" | "abgewichen";
  dahinter: number | null;
  letzte_pruefung: string | null;
  update: UpdateLauf;
};

const KRITERIUM_ARTEN = [
  { wert: "dateiname", label: "Dateiname" },
  { wert: "iban", label: "IBAN" },
  { wert: "absender", label: "Absender / Text" },
  { wert: "kartentext", label: "Kartennummer" },
];

function datumZeit(wert: string | null | undefined) {
  if (!wert) return "—";
  const d = new Date(wert);
  return Number.isNaN(d.getTime()) ? wert : d.toLocaleString("de-DE", { dateStyle: "medium", timeStyle: "short" });
}

type UpdatePhase = "ruhig" | "aktualisiert" | "verbindet" | "laedt";
type UpdateTon = "gut" | "neu" | "laeuft" | "fehler" | "neutral";

const UPDATE_ABFRAGE_MS = 3000;
const UPDATE_ABFRAGEN_MAX = 240;

/** Ein Zustand, eine Überschrift. Alles Weitere steht unter Details. */
function updateAnsicht(stand: UpdateStand, phase: UpdatePhase): { ton: UpdateTon; titel: string; text: string } {
  if (phase === "laedt") return { ton: "gut", titel: "Update fertig", text: "Die Seite lädt neu …" };
  if (phase === "verbindet") {
    return { ton: "laeuft", titel: "Dienst startet neu", text: "Die Seite lädt danach von selbst neu." };
  }
  if (phase === "aktualisiert" || stand.update.zustand === "running") {
    return { ton: "laeuft", titel: "Update läuft", text: "Das dauert ein paar Minuten. Die Seite lädt danach von selbst neu." };
  }
  if (stand.update.zustand === "failed") {
    return { ton: "fehler", titel: "Update fehlgeschlagen", text: stand.update.fehler || "Der Grund steht im Protokoll." };
  }
  if (!stand.remote) {
    return stand.update.zustand === "done"
      ? { ton: "gut", titel: "Update installiert", text: `Fertig: ${datumZeit(stand.update.beendet_am)}` }
      : { ton: "neutral", titel: "Noch nicht geprüft", text: "Prüfen zeigt, ob es ein Update gibt." };
  }
  switch (stand.vergleich) {
    case "aktuell":
      return { ton: "gut", titel: "Auf dem neuesten Stand", text: `Zuletzt geprüft: ${datumZeit(stand.letzte_pruefung)}` };
    case "dahinter":
      return {
        ton: "neu",
        titel: "Update verfügbar",
        text: stand.dahinter === 1 ? "1 neue Änderung" : stand.dahinter ? `${stand.dahinter} neue Änderungen` : "Es gibt einen neueren Stand.",
      };
    case "voraus":
      return { ton: "neutral", titel: "Neuer als GitHub", text: "Der installierte Stand liegt noch nicht auf GitHub." };
    case "abgewichen":
      return { ton: "neutral", titel: "Abweichender Stand", text: "Der installierte Stand liegt so nicht auf GitHub." };
    default:
      return { ton: "neutral", titel: "Installierter Stand unbekannt", text: "Ein Update bringt den Server auf den neuesten Stand." };
  }
}

function UpdateZeichen({ ton }: { ton: UpdateTon }) {
  return (
    <span className={`update-zeichen ${ton}`}>
      {ton === "laeuft" ? (
        <span className="update-kreisel" aria-hidden />
      ) : ton === "gut" ? (
        <IconHaken />
      ) : ton === "neu" ? (
        <IconHerunterladen />
      ) : ton === "fehler" ? (
        <IconAchtung />
      ) : (
        <IconInfo />
      )}
    </span>
  );
}

function UpdateKarte() {
  const [stand, setStand] = useState<UpdateStand | null>(null);
  const [fehler, setFehler] = useState("");
  const [prueft, setPrueft] = useState(false);
  const [phase, setPhase] = useState<UpdatePhase>("ruhig");
  const zeitgeber = useRef<number | undefined>(undefined);
  const aktiv = useRef(true);

  useEffect(() => {
    aktiv.current = true;
    api<UpdateStand>("/api/update/status")
      .then((neu) => {
        if (!aktiv.current) return;
        setStand(neu);
        if (neu.update.zustand === "running") aufUpdateWarten();
      })
      .catch(() => setFehler("Update-Status konnte nicht geladen werden."));
    return () => {
      aktiv.current = false;
      window.clearTimeout(zeitgeber.current);
    };
  }, []);

  /** Fragt bis zum Ende des Updates nach. Fehler sind dabei normal: Der Dienst startet zwischendurch neu. */
  function aufUpdateWarten() {
    let versuche = 0;
    setPhase("aktualisiert");
    async function abfragen() {
      versuche += 1;
      try {
        const neu = await api<UpdateStand>("/api/update/status");
        if (!aktiv.current) return;
        setStand(neu);
        if (neu.update.zustand === "done") {
          setPhase("laedt");
          zeitgeber.current = window.setTimeout(() => window.location.reload(), 1500);
          return;
        }
        if (neu.update.zustand !== "running") {
          setPhase("ruhig");
          return;
        }
      } catch {
        if (!aktiv.current) return;
        setPhase("verbindet");
      }
      if (versuche >= UPDATE_ABFRAGEN_MAX) {
        setPhase("ruhig");
        setFehler("Das Update dauert ungewöhnlich lange. Bitte den Server prüfen.");
        return;
      }
      zeitgeber.current = window.setTimeout(() => void abfragen(), UPDATE_ABFRAGE_MS);
    }
    zeitgeber.current = window.setTimeout(() => void abfragen(), UPDATE_ABFRAGE_MS);
  }

  async function pruefen() {
    setFehler("");
    setPrueft(true);
    try {
      setStand(await api<UpdateStand>("/api/update/check", { method: "POST" }));
    } catch (exc) {
      setFehler(exc instanceof ApiFehler ? exc.message : "Prüfen hat nicht geklappt.");
    } finally {
      setPrueft(false);
    }
  }

  if (!stand) {
    return fehler ? <p className="fehler">{fehler}</p> : <p>Laden …</p>;
  }

  const ansicht = updateAnsicht(stand, phase);
  const laeuft = phase !== "ruhig" || stand.update.zustand === "running";
  const gescheitert = !laeuft && stand.update.zustand === "failed";
  const darfInstallieren = stand.unterstuetzt && stand.remote !== null && (stand.vergleich !== "aktuell" || gescheitert);
  // Bei eigenen Ständen wäre „Update“ falsch: GitHub ist dort nicht neuer.
  const ersetzt = stand.vergleich === "voraus" || stand.vergleich === "abgewichen";
  const protokoll = stand.update.protokoll ?? [];

  async function installieren() {
    const ja = await fragen({
      titel: ersetzt ? "Stand von GitHub installieren?" : "Update installieren?",
      text: `${ersetzt ? "Der installierte Stand wird ersetzt. " : ""}Die Datenbank wird vorher gesichert. Die Oberfläche ist kurz nicht erreichbar.`,
      ja: "Installieren",
    });
    if (!ja) return;
    setFehler("");
    try {
      setStand(await api<UpdateStand>("/api/update/apply", { method: "POST" }));
      aufUpdateWarten();
    } catch (exc) {
      setFehler(exc instanceof ApiFehler ? exc.message : "Update konnte nicht gestartet werden.");
    }
  }

  return (
    <div className="card update-karte">
      <div className="update-kopf" role="status">
        <UpdateZeichen ton={ansicht.ton} />
        <div>
          <h2>{ansicht.titel}</h2>
          <p className="hinweis">{ansicht.text}</p>
          {!laeuft && !gescheitert && stand.vergleich === "dahinter" && stand.remote?.nachricht && (
            <p className="update-nachricht">{stand.remote.nachricht}</p>
          )}
        </div>
      </div>
      {fehler && (
        <p className="fehler" role="alert">
          {fehler}
        </p>
      )}
      {gescheitert && protokoll.length > 0 && (
        <details className="update-protokoll">
          <summary>Protokoll</summary>
          <pre className="pruefung">{protokoll.join("\n")}</pre>
        </details>
      )}
      {!laeuft && (
        <div className="actions">
          {darfInstallieren && (
            <button type="button" className={ersetzt ? "secondary" : undefined} disabled={prueft} onClick={() => void installieren()}>
              {gescheitert ? "Erneut versuchen" : ersetzt ? "Stand von GitHub installieren" : "Update installieren"}
            </button>
          )}
          <button type="button" className={stand.remote || stand.update.zustand === "done" ? "secondary" : undefined} disabled={prueft} onClick={() => void pruefen()}>
            {prueft ? "Prüfe …" : "Jetzt prüfen"}
          </button>
        </div>
      )}
      {!stand.unterstuetzt && stand.grund && <p className="hinweis">{stand.grund}</p>}
      <details className="update-details">
        <summary>Details</summary>
        <dl>
          <dt>Installiert</dt>
          <dd>
            {stand.installiert.version}
            {stand.installiert.commit_kurz ? ` (${stand.installiert.commit_kurz})` : ""}
            {stand.installiert.commit_datum ? ` · ${datumZeit(stand.installiert.commit_datum)}` : ""}
          </dd>
          {stand.remote && (
            <>
              <dt>Auf GitHub</dt>
              <dd>
                <a href={stand.remote.url} target="_blank" rel="noreferrer">
                  {stand.remote.commit_kurz}
                </a>
                {stand.remote.datum ? ` · ${datumZeit(stand.remote.datum)}` : ""}
              </dd>
            </>
          )}
          {stand.letzte_pruefung && (
            <>
              <dt>Letzte Prüfung</dt>
              <dd>{datumZeit(stand.letzte_pruefung)}</dd>
            </>
          )}
          {stand.update.beendet_am && (
            <>
              <dt>Letztes Update</dt>
              <dd>
                {datumZeit(stand.update.beendet_am)}
                {stand.update.zustand === "failed" ? " · fehlgeschlagen" : ""}
              </dd>
            </>
          )}
          <dt>Quelle</dt>
          <dd>
            {stand.quelle.repo} ({stand.quelle.branch})
          </dd>
        </dl>
      </details>
    </div>
  );
}

export function EinstellungenSeite({ onFehler, istAdmin, aktuell }: { onFehler: (text: string) => void; istAdmin: boolean; aktuell: Benutzer }) {
  const [gewaehlterReiter, setReiter] = useUrlWahl<Reiter>("reiter", REITER, "stammdaten");
  const reiter = !istAdmin && (gewaehlterReiter === "update" || gewaehlterReiter === "benutzer") ? "stammdaten" : gewaehlterReiter;
  const [naechste, setNaechste] = useState("");
  const [gespeichert, setGespeichert] = useState("");
  const [nummerHinweis, setNummerHinweis] = useState("");
  const [smtp, setSmtp] = useState<Smtp | null>(null);
  const [passwort, setPasswort] = useState("");
  const [smtpHinweis, setSmtpHinweis] = useState("");
  const [kategorien, setKategorien] = useState<EditierbareKategorie[]>([]);
  const [kategorienHinweis, setKategorienHinweis] = useState("");
  const [versand, setVersand] = useState<VersandOptionen>({ stb_email: "", ausgang_email: "" });
  const [versandHinweis, setVersandHinweis] = useState("");
  const [stammdaten, setStammdaten] = useState<Stammdaten | null>(null);
  const [stammdatenHinweis, setStammdatenHinweis] = useState("");
  const [neuName, setNeuName] = useState("");
  const [neuSchluessel, setNeuSchluessel] = useState("");
  const [neuEmail, setNeuEmail] = useState("");
  const [neuWv, setNeuWv] = useState(false);
  const [neuIban, setNeuIban] = useState("");
  const [neuBic, setNeuBic] = useState("");
  const [neuFehler, setNeuFehler] = useState("");
  const [azure, setAzure] = useState<Azure | null>(null);
  const [schluessel, setSchluessel] = useState("");
  const [azureHinweis, setAzureHinweis] = useState("");
  const [postfach, setPostfach] = useState<Postfach | null>(null);
  const [postfachPasswort, setPostfachPasswort] = useState("");
  const [uploadToken, setUploadToken] = useState("");
  const [postfachHinweis, setPostfachHinweis] = useState("");
  const [postfachProtokoll, setPostfachProtokoll] = useState<PostfachProtokoll[]>([]);
  const [postfachLaeuft, setPostfachLaeuft] = useState(false);
  const [kriterien, setKriterien] = useState<Kriterium[]>([]);
  const [kriterienGeladen, setKriterienGeladen] = useState(false);
  const [kriterienHinweis, setKriterienHinweis] = useState("");
  const [partner, setPartner] = useState<Partner[]>([]);
  const [partnerGeladen, setPartnerGeladen] = useState(false);
  const [partnerSuche, setPartnerSuche] = useState("");
  const [partnerWahl, setPartnerWahl] = useState<number>(0);
  const [partnerHinweis, setPartnerHinweis] = useState("");

  useEffect(() => {
    api<{ naechste: string }>("/api/optionen/rechnungsnummer")
      .then((daten) => {
        setNaechste(daten.naechste);
        setGespeichert(daten.naechste);
        onFehler("");
      })
      .catch((exc) => onFehler(exc instanceof ApiFehler ? exc.message : "Nummer nicht geladen."));
    api<Smtp>("/api/einstellungen/smtp")
      .then((daten) => setSmtp(daten))
      .catch((exc) => onFehler(exc instanceof ApiFehler ? exc.message : "SMTP nicht geladen."));
    api<Kategorie[]>("/api/kategorien")
      .then((liste) => setKategorien(liste.map((k) => ({ ...k, original_schluessel: k.schluessel }))))
      .catch((exc) => onFehler(exc instanceof ApiFehler ? exc.message : "Kategorien nicht geladen."));
    api<VersandOptionen>("/api/optionen/versand")
      .then(setVersand)
      .catch(() => undefined);
    api<Stammdaten>("/api/optionen/stammdaten")
      .then(setStammdaten)
      .catch((exc) => onFehler(exc instanceof ApiFehler ? exc.message : "Stammdaten nicht geladen."));
    api<Azure>("/api/einstellungen/azure")
      .then(setAzure)
      .catch((exc) => onFehler(exc instanceof ApiFehler ? exc.message : "Azure nicht geladen."));
    api<Postfach>("/api/einstellungen/postfach")
      .then(setPostfach)
      .catch((exc) => onFehler(exc instanceof ApiFehler ? exc.message : "Postfach nicht geladen."));
    api<PostfachProtokoll[]>("/api/mailimport/protokoll")
      .then(setPostfachProtokoll)
      .catch(() => undefined);
  }, []);

  async function nummerSpeichern(event: FormEvent) {
    event.preventDefault();
    try {
      const daten = await api<{ naechste: string }>("/api/optionen/rechnungsnummer", {
        method: "PUT",
        body: JSON.stringify({ naechste }),
      });
      setNaechste(daten.naechste);
      setGespeichert(daten.naechste);
      setNummerHinweis("Rechnungsnummer gespeichert.");
      onFehler("");
    } catch (exc) {
      onFehler(exc instanceof ApiFehler ? exc.message : "Nummer nicht gespeichert.");
    }
  }

  async function smtpSpeichern(event: FormEvent) {
    event.preventDefault();
    if (!smtp) return;
    try {
      const daten = await api<Smtp>("/api/einstellungen/smtp", {
        method: "PUT",
        body: JSON.stringify({
          host: smtp.host,
          port: Number(smtp.port),
          benutzer: smtp.benutzer,
          absender: smtp.absender,
          tls: smtp.tls,
          passwort,
        }),
      });
      setSmtp(daten);
      setPasswort("");
      setSmtpHinweis(passwort ? "Passwort gespeichert." : "Gespeichert. Das Passwort bleibt unverändert.");
      onFehler("");
    } catch (exc) {
      onFehler(exc instanceof ApiFehler ? exc.message : "SMTP nicht gespeichert.");
    }
  }

  async function azureSpeichern(event: FormEvent) {
    event.preventDefault();
    if (!azure) return;
    try {
      const daten = await api<Azure>("/api/einstellungen/azure", {
        method: "PUT",
        body: JSON.stringify({ endpoint: azure.endpoint, deployment: azure.deployment, schluessel }),
      });
      setAzure(daten);
      setSchluessel("");
      setAzureHinweis(schluessel ? "Schlüssel gespeichert." : "Gespeichert. Der Schlüssel bleibt unverändert.");
      onFehler("");
    } catch (exc) {
      onFehler(exc instanceof ApiFehler ? exc.message : "Azure nicht gespeichert.");
    }
  }

  async function azureTest() {
    try {
      const daten = await api<{ status: number }>("/api/einstellungen/azure/test", { method: "POST" });
      setAzureHinweis("Verbindung steht. Status " + daten.status);
      onFehler("");
    } catch (exc) {
      const text = exc instanceof ApiFehler ? exc.message : "Verbindung fehlgeschlagen.";
      setAzureHinweis(text);
      onFehler(text);
    }
  }

  async function postfachSpeichern(event: FormEvent) {
    event.preventDefault();
    if (!postfach) return;
    try {
      const daten = await api<Postfach>("/api/einstellungen/postfach", {
        method: "PUT",
        body: JSON.stringify({
          host: postfach.host,
          port: Number(postfach.port),
          benutzer: postfach.benutzer,
          ordner: postfach.ordner,
          erledigt: postfach.erledigt,
          quelle: postfach.quelle,
          tls: postfach.tls,
          passwort: postfachPasswort,
          pdf_absender: postfach.pdf_absender,
          upload_token: uploadToken,
        }),
      });
      setPostfach(daten);
      setPostfachPasswort("");
      setUploadToken("");
      setPostfachHinweis(
        postfachPasswort || uploadToken
          ? "Postfach gespeichert."
          : "Gespeichert. Passwort und Upload-Token bleiben unverändert.",
      );
      onFehler("");
    } catch (exc) {
      onFehler(exc instanceof ApiFehler ? exc.message : "Postfach nicht gespeichert.");
    }
  }

  async function postfachTest() {
    try {
      const daten = await api<{ ordner: string; gesamt: number; ungesehen: number }>("/api/einstellungen/postfach/test", { method: "POST" });
      setPostfachHinweis(`Verbindung steht. Ordner ${daten.ordner}: ${daten.ungesehen} von ${daten.gesamt} ungesehen.`);
      onFehler("");
    } catch (exc) {
      const text = exc instanceof ApiFehler ? exc.message : "Verbindung fehlgeschlagen.";
      setPostfachHinweis(text);
      onFehler(text);
    }
  }

  async function postfachAbrufen() {
    setPostfachLaeuft(true);
    try {
      const daten = await api<{ mails: number; dateien: number; neu: number; uebersprungen: number; fehler: string[] }>(
        "/api/mailimport/abrufen",
        { method: "POST" },
      );
      const teile = [`${daten.mails} Mails gelesen, ${daten.neu} neue Belege.`];
      if (daten.uebersprungen) teile.push(`${daten.uebersprungen} bereits verarbeitet.`);
      if (daten.fehler.length) teile.push("Fehler: " + daten.fehler.join(" "));
      setPostfachHinweis(teile.join(" "));
      setPostfachProtokoll(await api<PostfachProtokoll[]>("/api/mailimport/protokoll"));
      onFehler("");
    } catch (exc) {
      const text = exc instanceof ApiFehler ? exc.message : "Abruf fehlgeschlagen.";
      setPostfachHinweis(text);
      onFehler(text);
    } finally {
      setPostfachLaeuft(false);
    }
  }

  useEffect(() => {
    if (reiter === "abrechnungen") void abrechnungenLaden();
    if (reiter === "partner") void partnerLaden();
  }, [reiter]);

  async function abrechnungenLaden() {
    if (kriterienGeladen) return;
    try {
      setKriterien(await api<Kriterium[]>("/api/abrechnungen"));
      setKriterienGeladen(true);
      onFehler("");
    } catch (exc) {
      onFehler(exc instanceof ApiFehler ? exc.message : "Abrechnungen nicht geladen.");
    }
  }

  async function partnerLaden() {
    if (partnerGeladen) return;
    try {
      const geladen = await api<Partner[]>("/api/geschaeftspartner");
      setPartner(geladen.map((eintrag) => ({ ...eintrag, anhang_ignore: eintrag.anhang_ignore || "" })));
      setPartnerGeladen(true);
      setPartnerWahl(0);
      onFehler("");
    } catch (exc) {
      onFehler(exc instanceof ApiFehler ? exc.message : "Geschäftspartner nicht geladen.");
    }
  }

  async function kriterienSpeichern(event: FormEvent) {
    event.preventDefault();
    try {
      setKriterien(await api<Kriterium[]>("/api/abrechnungen", { method: "PUT", body: JSON.stringify(kriterien) }));
      setKriterienHinweis("Abrechnungskriterien gespeichert.");
      onFehler("");
    } catch (exc) {
      onFehler(exc instanceof ApiFehler ? exc.message : "Abrechnungen nicht gespeichert.");
    }
  }

  async function partnerSpeichern(event: FormEvent) {
    event.preventDefault();
    try {
      const gespeichert = await api<Partner[]>("/api/geschaeftspartner", {
        method: "PUT",
        body: JSON.stringify(partner.map((eintrag) => ({ ...eintrag, partner_id: eintrag.partner_id || null }))),
      });
      setPartner(gespeichert);
      setPartnerHinweis("Geschäftspartner gespeichert.");
      onFehler("");
    } catch (exc) {
      onFehler(exc instanceof ApiFehler ? exc.message : "Geschäftspartner nicht gespeichert.");
    }
  }

  async function versandSpeichern(event: FormEvent) {
    event.preventDefault();
    try {
      const gespeichert = await api<VersandOptionen>("/api/optionen/versand", {
        method: "PUT",
        body: JSON.stringify(versand),
      });
      setVersand(gespeichert);
      setVersandHinweis("E-Mail-Adressen für Versand gespeichert.");
      onFehler("");
    } catch (exc) {
      onFehler(exc instanceof ApiFehler ? exc.message : "Versand-E-Mails nicht gespeichert.");
    }
  }

  async function stammdatenSpeichern(event: FormEvent) {
    event.preventDefault();
    if (!stammdaten) return;
    try {
      const gespeichert = await api<Stammdaten>("/api/optionen/stammdaten", {
        method: "PUT",
        body: JSON.stringify(stammdaten),
      });
      setStammdaten(gespeichert);
      setStammdatenHinweis("Stammdaten und Rechnungslayout gespeichert.");
      onFehler("");
    } catch (exc) {
      onFehler(exc instanceof ApiFehler ? exc.message : "Stammdaten nicht gespeichert.");
    }
  }

  async function kategorienSpeichern(event: FormEvent) {
    event.preventDefault();
    try {
      const gespeichert: EditierbareKategorie[] = [];
      for (const kategorie of kategorien) {
        const antwort = await api<Kategorie>("/api/kategorien/" + encodeURIComponent(kategorie.original_schluessel), {
          method: "PUT",
          body: JSON.stringify({
            name: kategorie.name,
            datev_email: kategorie.datev_email,
            weiterverarbeitung: Boolean(kategorie.weiterverarbeitung),
            iban: kategorie.iban || "",
            bic: kategorie.bic || "",
            neuer_schluessel: kategorie.schluessel !== kategorie.original_schluessel ? kategorie.schluessel : "",
          }),
        });
        gespeichert.push({ ...antwort, original_schluessel: antwort.schluessel });
      }
      setKategorien(gespeichert);
      setKategorienHinweis("Konten gespeichert.");
      onFehler("");
    } catch (exc) {
      onFehler(exc instanceof ApiFehler ? exc.message : "Kategorien nicht gespeichert.");
    }
  }

  async function kategorieAnlegen(event: FormEvent) {
    event.preventDefault();
    setNeuFehler("");
    try {
      const angelegt = await api<Kategorie>("/api/kategorien", {
        method: "POST",
        body: JSON.stringify({
          name: neuName,
          schluessel: neuSchluessel,
          datev_email: neuEmail,
          weiterverarbeitung: neuWv,
          iban: neuIban,
          bic: neuBic,
        }),
      });
      setKategorien((bisher) => [...bisher, { ...angelegt, original_schluessel: angelegt.schluessel }]);
      setNeuName("");
      setNeuSchluessel("");
      setNeuEmail("");
      setNeuWv(false);
      setNeuIban("");
      setNeuBic("");
      setKategorienHinweis(`Konto ${angelegt.name} angelegt.`);
      onFehler("");
    } catch (exc) {
      const text = exc instanceof ApiFehler ? exc.message : "Konto nicht angelegt.";
      setNeuFehler(text);
      onFehler(text);
    }
  }

  async function kategorieLoeschen(kategorie: EditierbareKategorie) {
    if (!(await fragen({ titel: `Konto „${kategorie.name}“ löschen?`, ja: "Löschen", gefahr: true }))) return;
    try {
      await api("/api/kategorien/" + encodeURIComponent(kategorie.original_schluessel), { method: "DELETE" });
      setKategorien((bisher) => bisher.filter((eintrag) => eintrag.original_schluessel !== kategorie.original_schluessel));
      setKategorienHinweis(`Konto ${kategorie.name} gelöscht.`);
      onFehler("");
    } catch (exc) {
      onFehler(exc instanceof ApiFehler ? exc.message : "Konto nicht gelöscht.");
    }
  }

  function partnerAktualisieren<K extends keyof Partner>(index: number, feld: K, wert: Partner[K]) {
    setPartner((bisher) => bisher.map((zeile, item) => (item === index ? { ...zeile, [feld]: wert } : zeile)));
  }

  const gefiltertePartner = partner
    .map((eintrag, index) => ({ eintrag, index }))
    .filter(({ eintrag }) => {
      const q = partnerSuche.trim().toLowerCase();
      if (!q) return true;
      return `${eintrag.name} ${eintrag.ust_id} ${eintrag.iban} ${eintrag.steuernummer}`.toLowerCase().includes(q);
    });

  const aktiverPartner = partner[partnerWahl] || null;

  return (
    <div className="optionen-seite">
      <header className="optionen-kopf">
        <h1>Einstellungen</h1>
      </header>
      <div className="reiter optionen-reiter" role="tablist" aria-label="Einstellungen">
        <button type="button" role="tab" aria-selected={reiter === "stammdaten"} className={reiter === "stammdaten" ? "reiter-knopf aktiv" : "reiter-knopf"} onClick={() => setReiter("stammdaten")}>
          Stammdaten
        </button>
        <button type="button" role="tab" aria-selected={reiter === "allgemein"} className={reiter === "allgemein" ? "reiter-knopf aktiv" : "reiter-knopf"} onClick={() => setReiter("allgemein")}>
          Rechnungen & Konten
        </button>
        <button type="button" role="tab" aria-selected={reiter === "verbindung"} className={reiter === "verbindung" ? "reiter-knopf aktiv" : "reiter-knopf"} onClick={() => setReiter("verbindung")}>
          E-Mail & KI
        </button>
        <button type="button" role="tab" aria-selected={reiter === "abrechnungen"} className={reiter === "abrechnungen" ? "reiter-knopf aktiv" : "reiter-knopf"} onClick={() => setReiter("abrechnungen")}>
          Erkennung
        </button>
        <button type="button" role="tab" aria-selected={reiter === "partner"} className={reiter === "partner" ? "reiter-knopf aktiv" : "reiter-knopf"} onClick={() => setReiter("partner")}>
          Partner
        </button>
        <button type="button" role="tab" aria-selected={reiter === "tokens"} className={reiter === "tokens" ? "reiter-knopf aktiv" : "reiter-knopf"} onClick={() => setReiter("tokens")}>
          MCP-Zugriff
        </button>
        {istAdmin && (
          <button type="button" role="tab" aria-selected={reiter === "update"} className={reiter === "update" ? "reiter-knopf aktiv" : "reiter-knopf"} onClick={() => setReiter("update")}>
            Update
          </button>
        )}
        {istAdmin && (
          <button type="button" role="tab" aria-selected={reiter === "benutzer"} className={reiter === "benutzer" ? "reiter-knopf aktiv" : "reiter-knopf"} onClick={() => setReiter("benutzer")}>
            Benutzer
          </button>
        )}
      </div>

      {reiter === "stammdaten" && stammdaten && (
        <form className="optionen-stapel" onSubmit={(event) => void stammdatenSpeichern(event)}>
          <div className="karten-kopf optionen-sektion-kopf">
            <div>
              <h2>Unternehmens-Stammdaten & Rechnungslayout</h2>
              <p className="hinweis">
                Für Ausgangsrechnungen (PDF, ZUGFeRD/XRechnung, EPC-QR-Code, Mahnungen) und zum Ausfiltern eigener Kennungen bei der Belegerkennung.
              </p>
            </div>
            <button type="submit">Stammdaten speichern</button>
          </div>
          {stammdatenHinweis && <p className="erfolg-hinweis" role="status">{stammdatenHinweis}</p>}

          <div className="stammdaten-grid">
            <section className="card" style={{ marginBottom: 0 }}>
              <div className="karten-kopf">
                <div>
                  <h3>Firma & Anschrift</h3>
                  <p className="hinweis">Absender auf Briefkopf und in der E-Rechnung.</p>
                </div>
              </div>
              <div className="form-stapel">
                <label>Name / Firma
                  <input value={stammdaten.name} onChange={(event) => setStammdaten({ ...stammdaten, name: event.target.value })} required />
                </label>
                <div className="form-zwei">
                  <label>Straße & Hausnummer (Brief)
                    <input value={stammdaten.strasse_brief} onChange={(event) => setStammdaten({ ...stammdaten, strasse_brief: event.target.value })} />
                  </label>
                  <label>Straße & Hausnummer (XML, optional)
                    <input value={stammdaten.strasse_xml} onChange={(event) => setStammdaten({ ...stammdaten, strasse_xml: event.target.value })} placeholder="sonst wie Brief" />
                  </label>
                </div>
                <div className="plz-ort-land">
                  <label>PLZ
                    <input value={stammdaten.plz} onChange={(event) => setStammdaten({ ...stammdaten, plz: event.target.value })} />
                  </label>
                  <label>Ort
                    <input value={stammdaten.ort} onChange={(event) => setStammdaten({ ...stammdaten, ort: event.target.value })} />
                  </label>
                  <label>Land
                    <input value={stammdaten.land} onChange={(event) => setStammdaten({ ...stammdaten, land: event.target.value })} />
                  </label>
                </div>
                <div className="form-zwei">
                  <label>Telefon
                    <input type="tel" value={stammdaten.telefon} onChange={(event) => setStammdaten({ ...stammdaten, telefon: event.target.value })} />
                  </label>
                  <label>E-Mail
                    <input type="email" value={stammdaten.email} onChange={(event) => setStammdaten({ ...stammdaten, email: event.target.value })} />
                  </label>
                </div>
              </div>
            </section>

            <section className="card" style={{ marginBottom: 0 }}>
              <div className="karten-kopf">
                <div>
                  <h3>Steuern & Bankverbindung</h3>
                  <p className="hinweis">Pflichtangaben für ZUGFeRD und EPC-Zahlcode.</p>
                </div>
              </div>
              <div className="form-stapel">
                <div className="form-zwei">
                  <label>Steuernummer
                    <input value={stammdaten.steuernummer} onChange={(event) => setStammdaten({ ...stammdaten, steuernummer: event.target.value })} />
                  </label>
                  <label>USt-IdNr.
                    <input value={stammdaten.ust_id} onChange={(event) => setStammdaten({ ...stammdaten, ust_id: event.target.value })} />
                  </label>
                </div>
                <label>Bankname (auf Rechnung)
                  <input value={stammdaten.bank_name} onChange={(event) => setStammdaten({ ...stammdaten, bank_name: event.target.value })} />
                </label>
                <div className="iban-bic-zeile">
                  <label>IBAN
                    <input value={stammdaten.bank_iban} onChange={(event) => setStammdaten({ ...stammdaten, bank_iban: event.target.value })} />
                  </label>
                  <label>BIC
                    <input value={stammdaten.bank_bic} onChange={(event) => setStammdaten({ ...stammdaten, bank_bic: event.target.value })} />
                  </label>
                </div>
              </div>
            </section>

            <section className="card stammdaten-vollbreite" style={{ marginBottom: 0 }}>
              <div className="karten-kopf">
                <div>
                  <h3>Rechnungstexte & Layout</h3>
                  <p className="hinweis">Standardtexte, Zahlungsziel und XRechnung-Leitweg/Referenz.</p>
                </div>
              </div>
              <div className="stammdaten-grid-innen">
                <label>Einleitungstext
                  <input value={stammdaten.einleitungstext} onChange={(event) => setStammdaten({ ...stammdaten, einleitungstext: event.target.value })} />
                </label>
                <label>Fußzeile / Tätigkeitszeile
                  <input value={stammdaten.fusszeile} onChange={(event) => setStammdaten({ ...stammdaten, fusszeile: event.target.value })} />
                </label>
                <div className="zahlung-zeile">
                  <label>Zahlungshinweis
                    <input value={stammdaten.zahlungstext} onChange={(event) => setStammdaten({ ...stammdaten, zahlungstext: event.target.value })} />
                  </label>
                  <label>Fälligkeit (Tage)
                    <input
                      type="number"
                      min={0}
                      max={365}
                      value={stammdaten.zahlungsziel_tage}
                      onChange={(event) => setStammdaten({ ...stammdaten, zahlungsziel_tage: Number(event.target.value) || 0 })}
                    />
                  </label>
                </div>
                <div className="form-zwei">
                  <label>Auftragsreferenz (XRechnung)
                    <input value={stammdaten.auftrag_referenz} onChange={(event) => setStammdaten({ ...stammdaten, auftrag_referenz: event.target.value })} />
                  </label>
                  <label>Layout-Vorlage
                    <select value={stammdaten.layout_vorlage} onChange={(event) => setStammdaten({ ...stammdaten, layout_vorlage: event.target.value })}>
                      <option value="standard">Standard</option>
                    </select>
                  </label>
                </div>
              </div>
            </section>
            <BriefpapierKarte onFehler={onFehler} />
          </div>
        </form>
      )}

      {reiter === "allgemein" && (
        <div className="optionen-stapel">
          <div className="stammdaten-grid">
            <form className="card" style={{ marginBottom: 0 }} onSubmit={(event) => void nummerSpeichern(event)}>
              <div className="karten-kopf">
                <div>
                  <h2>Nächste Rechnungsnummer</h2>
                  <p className="hinweis">Format yy.nnnn — Jahreszahl wird aus dem Rechnungsdatum gebildet.</p>
                </div>
              </div>
              <p style={{ margin: "0 0 0.7rem" }}>Aktuell als Nächstes: <strong>{gespeichert || "…"}</strong></p>
              <div className="zahlung-zeile" style={{ alignItems: "end" }}>
                <label>Nächste Nummer
                  <input value={naechste} onChange={(event) => setNaechste(event.target.value)} inputMode="decimal" />
                </label>
                <button type="submit">Speichern</button>
              </div>
              {nummerHinweis && <p className="erfolg-hinweis">{nummerHinweis}</p>}
            </form>

            <form className="card" style={{ marginBottom: 0 }} onSubmit={(event) => void versandSpeichern(event)}>
              <div className="karten-kopf">
                <div>
                  <h2>Zentrale Versand-Adressen</h2>
                  <p className="hinweis">Weiterverarbeitungsdateien (9226961) an StB & Ausgangsrechnungen an DATEV.</p>
                </div>
              </div>
              <div className="form-stapel">
                <label>E-Mail Steuerberater (für Weiterverarbeitungsdateien)
                  <input
                    type="email"
                    value={versand.stb_email}
                    placeholder="z. B. steuerberater@example.org"
                    onChange={(event) => setVersand({ ...versand, stb_email: event.target.value })}
                  />
                </label>
                <label>DATEV-Upload-E-Mail für Ausgangsrechnungen
                  <input
                    type="email"
                    value={versand.ausgang_email}
                    placeholder="...@uploadmail.datev.de"
                    onChange={(event) => setVersand({ ...versand, ausgang_email: event.target.value })}
                  />
                </label>
              </div>
              <div className="karten-fuss">
                <button type="submit">Versand-Adressen speichern</button>
              </div>
              {versandHinweis && <p className="erfolg-hinweis">{versandHinweis}</p>}
            </form>
          </div>

          <div className="card" style={{ marginBottom: 0 }}>
            <div className="karten-kopf">
              <div>
                <h2>Konten & Kategorien ({kategorien.length})</h2>
                <p className="hinweis">
                  Jedes Konto kann eine eigene E-Mail haben, deine Adresse oder eine DATEV-Upload-Adresse. Belege und Abrechnungen gehen dorthin. Der Haken schickt zusätzlich die Weiterverarbeitungsdatei (9226961) an den Steuerberater.
                </p>
              </div>
            </div>
            <form className="optionen-neues-konto-block" onSubmit={(event) => void kategorieAnlegen(event)}>
              <h3>Neues Konto</h3>
              <div className="optionen-neues-konto">
                <label>Anzeigename<input value={neuName} onChange={(event) => setNeuName(event.target.value)} placeholder="z.B. PayPal oder Sparkasse" required /></label>
                <label>Schlüssel (optional)<input value={neuSchluessel} onChange={(event) => setNeuSchluessel(event.target.value)} placeholder="wird sonst aus Namen gebildet" /></label>
                <label>E-Mail<input type="email" value={neuEmail} onChange={(event) => setNeuEmail(event.target.value)} placeholder="deine Adresse oder ...@uploadmail.datev.de" /></label>
                <label>IBAN (optional)<input value={neuIban} onChange={(event) => setNeuIban(event.target.value)} placeholder="DE..." /></label>
                <label>BIC (optional)<input value={neuBic} onChange={(event) => setNeuBic(event.target.value)} placeholder="BIC..." /></label>
                <label className="check" style={{ alignSelf: "end", paddingBottom: "0.45rem" }}>
                  <input type="checkbox" checked={neuWv} onChange={(event) => setNeuWv(event.target.checked)} />
                  Weiterverarbeitungsdatei (9226961) an StB senden
                </label>
              </div>
              {neuFehler && <p className="fehler">{neuFehler}</p>}
              <div className="actions" style={{ marginTop: "0.6rem" }}>
                <button type="submit">Konto anlegen</button>
              </div>
            </form>
            <form onSubmit={(event) => void kategorienSpeichern(event)}>
            {kategorienHinweis && <p className="erfolg-hinweis">{kategorienHinweis}</p>}
            <div className="tabelle-rahmen tabelle-scroll">
              <table className="daten-tabelle optionen-tabelle optionen-konten-tabelle">
                <thead>
                  <tr>
                    <th style={{ width: "8.5rem" }}>Schlüssel</th>
                    <th style={{ width: "11rem" }}>Anzeigename</th>
                    <th style={{ minWidth: "22rem" }}>E-Mail (eigene Adresse oder DATEV-Upload)</th>
                    <th style={{ width: "13rem" }}>IBAN (für Dok. 9226961)</th>
                    <th style={{ width: "8.5rem" }}>BIC</th>
                    <th style={{ width: "9rem", textAlign: "center" }}>Weiterverarb. an StB</th>
                    <th style={{ width: "5.5rem" }} />
                  </tr>
                </thead>
                <tbody>
                  {kategorien.map((kategorie, index) => (
                    <tr key={kategorie.original_schluessel}>
                      <td>
                        <input
                          aria-label={`Schlüssel ${kategorie.original_schluessel}`}
                          value={kategorie.schluessel}
                          onChange={(event) => setKategorien(kategorien.map((eintrag, item) => item === index ? { ...eintrag, schluessel: event.target.value } : eintrag))}
                        />
                      </td>
                      <td>
                        <input
                          aria-label={`Name ${kategorie.original_schluessel}`}
                          value={kategorie.name}
                          onChange={(event) => setKategorien(kategorien.map((eintrag, item) => item === index ? { ...eintrag, name: event.target.value } : eintrag))}
                        />
                      </td>
                      <td>
                        <input
                          aria-label={`DATEV-Adresse ${kategorie.original_schluessel}`}
                          value={kategorie.datev_email}
                          placeholder="deine Adresse oder DATEV-Upload"
                          onChange={(event) => setKategorien(kategorien.map((eintrag, item) => item === index ? { ...eintrag, datev_email: event.target.value } : eintrag))}
                        />
                      </td>
                      <td>
                        <input
                          aria-label={`IBAN ${kategorie.original_schluessel}`}
                          value={kategorie.iban || ""}
                          placeholder="DE..."
                          onChange={(event) => setKategorien(kategorien.map((eintrag, item) => item === index ? { ...eintrag, iban: event.target.value } : eintrag))}
                        />
                      </td>
                      <td>
                        <input
                          aria-label={`BIC ${kategorie.original_schluessel}`}
                          value={kategorie.bic || ""}
                          placeholder="BIC..."
                          onChange={(event) => setKategorien(kategorien.map((eintrag, item) => item === index ? { ...eintrag, bic: event.target.value } : eintrag))}
                        />
                      </td>
                      <td style={{ textAlign: "center" }}>
                        <input
                          type="checkbox"
                          aria-label={`Weiterverarbeitung ${kategorie.original_schluessel}`}
                          checked={Boolean(kategorie.weiterverarbeitung)}
                          onChange={(event) => setKategorien(kategorien.map((eintrag, item) => item === index ? { ...eintrag, weiterverarbeitung: event.target.checked } : eintrag))}
                        />
                      </td>
                      <td>
                        <button type="button" className="danger" onClick={() => void kategorieLoeschen(kategorie)}>Löschen</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="actions" style={{ marginTop: "0.75rem" }}>
              <button type="submit">Konten speichern</button>
            </div>
            {kategorienHinweis && <p className="hinweis">{kategorienHinweis}</p>}
            </form>
          </div>
        </div>
      )}

      {reiter === "verbindung" && (
        <div className="optionen-stapel">
          <div className="stammdaten-grid">
            {smtp && (
              <form className="card" style={{ marginBottom: 0 }} onSubmit={(event) => void smtpSpeichern(event)}>
                <div className="karten-kopf">
                  <div>
                    <h2>SMTP (E-Mail-Versand)</h2>
                    <p className="hinweis">Für Ausgangsrechnungen, DATEV-Mails und Einladungen.</p>
                  </div>
                </div>
                <div className="form-stapel">
                  <div className="zahlung-zeile">
                    <label>Host<input value={smtp.host} placeholder="smtp.beispiel.de" onChange={(event) => setSmtp({ ...smtp, host: event.target.value })} /></label>
                    <label>Port<input value={smtp.port} inputMode="numeric" onChange={(event) => setSmtp({ ...smtp, port: Number(event.target.value) || 0 })} /></label>
                  </div>
                  <div className="form-zwei">
                    <label>Benutzer<input value={smtp.benutzer} onChange={(event) => setSmtp({ ...smtp, benutzer: event.target.value })} autoComplete="off" /></label>
                    <label>Passwort
                      <input
                        type="password"
                        name="smtp-passwort"
                        autoComplete="new-password"
                        value={passwort}
                        placeholder={smtp.passwort_gesetzt ? "gesetzt (leer = unverändert)" : ""}
                        onChange={(event) => setPasswort(event.target.value)}
                      />
                    </label>
                  </div>
                  <label>Absender-Adresse<input type="email" value={smtp.absender} onChange={(event) => setSmtp({ ...smtp, absender: event.target.value })} /></label>
                </div>
                <div className="karten-fuss">
                  <label className="check">
                    <input type="checkbox" checked={smtp.tls} onChange={(event) => setSmtp({ ...smtp, tls: event.target.checked })} />
                    TLS verschlüsseln
                  </label>
                  <button type="submit">SMTP speichern</button>
                </div>
                {smtpHinweis && <p className="erfolg-hinweis">{smtpHinweis}</p>}
              </form>
            )}

            {azure && (
              <form className="card" style={{ marginBottom: 0 }} onSubmit={(event) => void azureSpeichern(event)}>
                <div className="karten-kopf">
                  <div>
                    <h2>Azure KI (Belegerkennung)</h2>
                    <p className="hinweis">Optionale KI-Unterstützung auf Knopfdruck.</p>
                  </div>
                </div>
                <div className="form-stapel">
                  <label>Endpoint<input value={azure.endpoint} placeholder="https://....openai.azure.com" onChange={(event) => setAzure({ ...azure, endpoint: event.target.value })} autoComplete="off" /></label>
                  <label>Deployment / Modell<input value={azure.deployment} onChange={(event) => setAzure({ ...azure, deployment: event.target.value })} autoComplete="off" /></label>
                  <label>API-Schlüssel
                    <input
                      type="password"
                      name="azure-schluessel"
                      autoComplete="new-password"
                      value={schluessel}
                      placeholder={azure.schluessel_gesetzt ? "gesetzt (leer = unverändert)" : ""}
                      onChange={(event) => setSchluessel(event.target.value)}
                    />
                  </label>
                </div>
                <div className="karten-fuss">
                  <button type="button" className="secondary" onClick={() => void azureTest()}>Verbindung testen</button>
                  <button type="submit">Azure speichern</button>
                </div>
                {azureHinweis && <p className="hinweis" style={{ marginTop: "0.5rem" }}>{azureHinweis}</p>}
              </form>
            )}
          </div>

          {postfach && (
            <form className="card" style={{ marginBottom: 0 }} onSubmit={(event) => void postfachSpeichern(event)}>
              <div className="karten-kopf">
                <div>
                  <h2>Beleg-Postfach (IMAP)</h2>
                  <p className="hinweis">
                    Mails im Eingangsordner werden automatisch alle 5 Minuten abgerufen. PDF- und Bild-Anhänge werden Belege. Eingebettete Bilder wie image001.png werden ausgelassen. Mails ohne Anhang werden nur für die eingetragenen Absender als PDF übernommen.
                  </p>
                </div>
              </div>
              <div className="stammdaten-grid-innen">
                <div className="zahlung-zeile">
                  <label>IMAP-Host<input value={postfach.host} placeholder="imap.beispiel.de" onChange={(event) => setPostfach({ ...postfach, host: event.target.value })} autoComplete="off" /></label>
                  <label>Port<input value={postfach.port} inputMode="numeric" onChange={(event) => setPostfach({ ...postfach, port: Number(event.target.value) || 0 })} /></label>
                </div>
                <div className="form-zwei">
                  <label>Benutzer<input value={postfach.benutzer} onChange={(event) => setPostfach({ ...postfach, benutzer: event.target.value })} autoComplete="off" /></label>
                  <label>Passwort
                    <input
                      type="password"
                      name="imap-passwort"
                      autoComplete="new-password"
                      value={postfachPasswort}
                      placeholder={postfach.passwort_gesetzt ? "gesetzt (leer = unverändert)" : ""}
                      onChange={(event) => setPostfachPasswort(event.target.value)}
                    />
                  </label>
                </div>
                <div className="form-zwei">
                  <label>Eingangs-Ordner<input value={postfach.ordner} onChange={(event) => setPostfach({ ...postfach, ordner: event.target.value })} /></label>
                  <label>Erledigt-Ordner (optional)<input value={postfach.erledigt} placeholder="leer = nur als gelesen markieren" onChange={(event) => setPostfach({ ...postfach, erledigt: event.target.value })} /></label>
                </div>
                <label>Mails ohne Anhang als PDF (eine Adresse oder @domain pro Zeile)
                  <textarea
                    rows={4}
                    value={postfach.pdf_absender}
                    placeholder={"rechnung@firma.de\n@newsletter.de"}
                    onChange={(event) => setPostfach({ ...postfach, pdf_absender: event.target.value })}
                  />
                </label>
                <label>Upload-Token für POST /api/import/belege
                  <input
                    type="password"
                    name="beleg-upload-token"
                    autoComplete="new-password"
                    value={uploadToken}
                    placeholder={postfach.upload_token_gesetzt ? "gesetzt (leer = unverändert)" : "leer = Schnittstelle aus"}
                    onChange={(event) => setUploadToken(event.target.value)}
                  />
                </label>
                <label>Ziel-Konto für Mail-Belege
                  <select value={postfach.quelle} onChange={(event) => setPostfach({ ...postfach, quelle: event.target.value })}>
                    {!kategorien.some((k) => k.schluessel === postfach.quelle) && !["eingang", "scan", "datei"].includes(postfach.quelle) && (
                      <option value={postfach.quelle}>{postfach.quelle}</option>
                    )}
                    <option value="eingang">Eingang</option>
                    <option value="scan">Scan</option>
                    <option value="datei">Datei</option>
                    {kategorien.map((kat) => (
                      <option key={kat.schluessel} value={kat.schluessel}>{kat.name}</option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="karten-fuss">
                <label className="check">
                  <input type="checkbox" checked={postfach.tls} onChange={(event) => setPostfach({ ...postfach, tls: event.target.checked })} />
                  TLS verschlüsseln
                </label>
                <div className="actions" style={{ margin: 0 }}>
                  <button type="button" className="secondary" onClick={() => void postfachTest()}>Verbindung testen</button>
                  <button type="button" className="secondary" disabled={postfachLaeuft} onClick={() => void postfachAbrufen()}>
                    {postfachLaeuft ? "Abruf läuft …" : "Jetzt abrufen"}
                  </button>
                  <button type="submit">Postfach speichern</button>
                </div>
              </div>
              {postfachHinweis && <p className="hinweis" style={{ marginTop: "0.5rem" }}>{postfachHinweis}</p>}
              {postfachProtokoll.length > 0 && (
                <div className="tabelle-rahmen tabelle-scroll" style={{ marginTop: "0.75rem" }}>
                  <table className="daten-tabelle dicht">
                    <thead>
                      <tr>
                        <th>Zeitpunkt</th>
                        <th>Absender</th>
                        <th>Betreff</th>
                        <th className="zelle-rechts">Dateien</th>
                        <th className="zelle-rechts">Belege</th>
                      </tr>
                    </thead>
                    <tbody>
                      {postfachProtokoll.slice(0, 10).map((zeile) => (
                        <tr key={zeile.import_id}>
                          <td className="zelle-nowrap">{zeile.zeitpunkt ? zeile.zeitpunkt.replace("T", " ") : "—"}</td>
                          <td>{zeile.absender || "—"}</td>
                          <td>{zeile.betreff || "—"}</td>
                          <td className="zelle-rechts">{zeile.dateien}</td>
                          <td className="zelle-rechts">{zeile.beleg_ids.length}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </form>
          )}
        </div>
      )}

      {reiter === "abrechnungen" && (
        <form className="card" onSubmit={(event) => void kriterienSpeichern(event)}>
          <div className="liste-werkzeug">
            <div>
              <h2>Abrechnungskriterien</h2>
              <p className="hinweis">Anhand dieser Merkmale erkennt das System automatisch Kontoauszüge und Kreditkartenabrechnungen.</p>
            </div>
            <div className="actions">
              <button
                type="button"
                className="secondary"
                onClick={() => setKriterien([...kriterien, { kriterium_id: 0, schluessel: kategorien[0]?.schluessel || "n26", art: "dateiname", muster: "" }])}
              >
                Kriterium hinzufügen
              </button>
              <button type="submit">Abrechnungen speichern</button>
            </div>
          </div>
          {kriterienHinweis && <p className="hinweis">{kriterienHinweis}</p>}
          <div className="tabelle-scroll">
            <table className="optionen-tabelle optionen-kriterien-tabelle">
              <thead>
                <tr>
                  <th style={{ width: "10rem" }}>Konto</th>
                  <th style={{ width: "12rem" }}>Prüfart</th>
                  <th>Suchmuster (Dateiname, IBAN, BIC oder Kartennummer)</th>
                  <th style={{ width: "3.5rem" }} />
                </tr>
              </thead>
              <tbody>
                {kriterien.map((kriterium, index) => (
                  <tr key={kriterium.kriterium_id || `neu-${index}`}>
                    <td>
                      <input
                        aria-label="Konto"
                        list="konten-liste"
                        value={kriterium.schluessel}
                        onChange={(event) => setKriterien(kriterien.map((eintrag, item) => item === index ? { ...eintrag, schluessel: event.target.value } : eintrag))}
                      />
                    </td>
                    <td>
                      <select
                        aria-label="Art"
                        value={kriterium.art}
                        onChange={(event) => setKriterien(kriterien.map((eintrag, item) => item === index ? { ...eintrag, art: event.target.value } : eintrag))}
                      >
                        {KRITERIUM_ARTEN.map((art) => (
                          <option key={art.wert} value={art.wert}>{art.label}</option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <input
                        aria-label="Muster"
                        value={kriterium.muster}
                        placeholder="z. B. statement, DE89..., xxxx-12345"
                        onChange={(event) => setKriterien(kriterien.map((eintrag, item) => item === index ? { ...eintrag, muster: event.target.value } : eintrag))}
                      />
                    </td>
                    <td>
                      <button
                        type="button"
                        className="danger kompakt-knopf"
                        title="Kriterium entfernen"
                        onClick={() => setKriterien(kriterien.filter((_, item) => item !== index))}
                      >
                        ×
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <datalist id="konten-liste">
            {kategorien.map((k) => <option key={k.schluessel} value={k.schluessel}>{k.name}</option>)}
          </datalist>
        </form>
      )}

      {reiter === "partner" && (
        <form className="card" onSubmit={(event) => void partnerSpeichern(event)}>
          <div className="liste-werkzeug">
            <div>
              <h2>Geschäftspartner & Erkennungsmuster ({partner.length})</h2>
              <p className="hinweis">Wird ein Beleg korrigiert, ergänzt das System USt-Id, IBAN und reguläre Ausdrücke automatisch.</p>
            </div>
            <div className="actions">
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  const neu = [...partner, { partner_id: 0, name: "Neuer Partner", ust_id: "", steuernummer: "", iban: "", datum_muster: "", nummer_muster: "", betrag_muster: "", anhang_ignore: "" }];
                  setPartner(neu);
                  setPartnerWahl(neu.length - 1);
                }}
              >
                Partner hinzufügen
              </button>
              <button type="submit">Geschäftspartner speichern</button>
            </div>
          </div>
          {partnerHinweis && <p className="hinweis">{partnerHinweis}</p>}
          <div className="partner-layout">
            <div className="partner-liste">
              <input
                value={partnerSuche}
                placeholder="Partner suchen (Name, USt-Id, IBAN) …"
                onChange={(event) => setPartnerSuche(event.target.value)}
              />
              <div className="partner-scroll">
                <table className="daten-tabelle">
                  <thead>
                    <tr>
                      <th>Name</th>
                      <th>USt-Id / IBAN</th>
                    </tr>
                  </thead>
                  <tbody>
                    {gefiltertePartner.map(({ eintrag, index }) => (
                      <tr
                        key={eintrag.partner_id || `p-${index}`}
                        className={`click ${index === partnerWahl ? "aktiv" : ""}`}
                        onClick={() => setPartnerWahl(index)}
                      >
                        <td>{eintrag.name || "Unbenannt"}</td>
                        <td className="hinweis">{eintrag.ust_id || eintrag.iban || eintrag.steuernummer || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            {aktiverPartner ? (
              <div className="partner-detail">
                <fieldset className="block">
                  <legend>{aktiverPartner.name || "Partner"}</legend>
                  <div className="form-gruppen">
                    <label>Name
                      <input value={aktiverPartner.name} onChange={(event) => partnerAktualisieren(partnerWahl, "name", event.target.value)} />
                    </label>
                    <label>USt-Id
                      <input value={aktiverPartner.ust_id} onChange={(event) => partnerAktualisieren(partnerWahl, "ust_id", event.target.value)} />
                    </label>
                    <label>Steuernummer
                      <input value={aktiverPartner.steuernummer} onChange={(event) => partnerAktualisieren(partnerWahl, "steuernummer", event.target.value)} />
                    </label>
                    <label>IBAN
                      <input value={aktiverPartner.iban} onChange={(event) => partnerAktualisieren(partnerWahl, "iban", event.target.value)} />
                    </label>
                  </div>
                </fieldset>
                <fieldset className="block" style={{ marginTop: "0.8rem" }}>
                  <legend>Reguläre Ausdrücke für Belegfelder (optional)</legend>
                  <div className="grid" style={{ gridTemplateColumns: "1fr" }}>
                    <label>Datum-Muster (Regex mit einer Capture-Group)
                      <input value={aktiverPartner.datum_muster} onChange={(event) => partnerAktualisieren(partnerWahl, "datum_muster", event.target.value)} />
                    </label>
                    <label>Rechnungsnummer-Muster (Regex mit einer Capture-Group)
                      <input value={aktiverPartner.nummer_muster} onChange={(event) => partnerAktualisieren(partnerWahl, "nummer_muster", event.target.value)} />
                    </label>
                    <label>Betrag-Muster (Regex mit einer Capture-Group)
                      <input value={aktiverPartner.betrag_muster} onChange={(event) => partnerAktualisieren(partnerWahl, "betrag_muster", event.target.value)} />
                    </label>
                  </div>
                </fieldset>
                <fieldset className="block" style={{ marginTop: "0.8rem" }}>
                  <legend>Anhänge beim Postfach-Import ausschließen</legend>
                  <p className="hinweis">Dateinamen (oder Teile davon), die nicht als Beleg übernommen werden. Eine Zeile pro Muster; <code>*</code> und <code>?</code> als Platzhalter.</p>
                  <label>Ignorierte Dateinamen
                    <textarea
                      rows={4}
                      value={aktiverPartner.anhang_ignore}
                      placeholder={"IB.pdf\nOB.pdf"}
                      onChange={(event) => partnerAktualisieren(partnerWahl, "anhang_ignore", event.target.value)}
                    />
                  </label>
                </fieldset>
                <div className="actions" style={{ marginTop: "0.8rem" }}>
                  <button
                    type="button"
                    className="danger"
                    onClick={() => {
                      setPartner(partner.filter((_, item) => item !== partnerWahl));
                      setPartnerWahl(0);
                    }}
                  >
                    Partner aus Liste entfernen
                  </button>
                </div>
              </div>
            ) : (
              <p className="hinweis">Links einen Geschäftspartner auswählen.</p>
            )}
          </div>
        </form>
      )}

      {reiter === "tokens" && <TokenEinstellungen aktuell={aktuell} onFehler={onFehler} />}

      {reiter === "update" && istAdmin && <UpdateKarte />}

      {reiter === "benutzer" && istAdmin && <BenutzerSeite aktuell={aktuell} onFehler={onFehler} />}
    </div>
  );
}
