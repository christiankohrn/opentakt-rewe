import { datumDE, geld } from "./api";

export type RechnungZahlung = {
  rechnungs_nr: string | null;
  archiv: boolean;
  storno_zu_rechnung_id?: number | null;
  brutto: string;
  bezahlt: string;
  bezahlt_am?: string | null;
  faellig_am?: string | null;
  ueberfaellig?: boolean;
};

export type RechnungTon = "entwurf" | "offen" | "ueberfaellig" | "ok" | "gedaempft";

export function cent(wert: string | null | undefined): number {
  return Math.round(Number(wert || 0) * 100);
}

export function rechnungStatus(rechnung: RechnungZahlung): { label: string; ton: RechnungTon } {
  if (rechnung.archiv) return { label: "Archiv", ton: "gedaempft" };
  if (!rechnung.rechnungs_nr) return { label: "Entwurf", ton: "entwurf" };
  if (rechnung.storno_zu_rechnung_id) return { label: "Storno", ton: "gedaempft" };
  if (cent(rechnung.bezahlt) >= cent(rechnung.brutto)) return { label: "Bezahlt", ton: "ok" };
  if (rechnung.ueberfaellig) return { label: "Überfällig", ton: "ueberfaellig" };
  return { label: "Offen", ton: "offen" };
}

/** Tag und Monat, das Jahr nur, wenn es nicht das laufende ist. */
function kurzDatum(wert: string): string {
  return wert.startsWith(`${new Date().getFullYear()}-`) ? datumDE(wert).slice(0, 6) : datumDE(wert);
}

/** Was neben dem Status zählt: Teilzahlung, Zahltag oder Fälligkeit. */
export function zahlungText(rechnung: RechnungZahlung): string {
  const { ton } = rechnungStatus(rechnung);
  if (ton === "ok") return rechnung.bezahlt_am ? `am ${kurzDatum(rechnung.bezahlt_am)}` : "";
  if (ton !== "offen" && ton !== "ueberfaellig") return "";
  if (cent(rechnung.bezahlt) > 0) return `${geld(rechnung.bezahlt)} bezahlt`;
  return rechnung.faellig_am ? `fällig ${kurzDatum(rechnung.faellig_am)}` : "";
}

export function RechnungStatus({ rechnung, mitText = false }: { rechnung: RechnungZahlung; mitText?: boolean }) {
  const status = rechnungStatus(rechnung);
  const text = mitText ? zahlungText(rechnung) : "";
  return (
    <>
      <span className={`status-badge ${status.ton}`}>{status.label}</span>
      {text && <span className="status-zusatz">{text}</span>}
    </>
  );
}
