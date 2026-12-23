/**
 * Welche Adressen darf web_fetch ohne Nachfrage öffnen? Nur gesehene: vom Nutzer genannt, Suchtreffer oder
 * Link auf einer gelesenen Seite. Eine vom Modell zusammengesetzte Adresse könnte auf Anweisung einer
 * manipulierten Seite Daten nach außen tragen (https://fremd.example/?d=…) und braucht eine Bestätigung.
 */
export function normalizeUrl(raw: string): string | undefined {
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
    url.hash = "";
    return url.href.replace(/\/$/, "");
  } catch { return undefined; }
}

/** Adressen aus einer Nutzereingabe, auch ohne Protokoll ("schau auf firma.de"). */
export function urlsFromText(text: string): string[] {
  const full = text.match(/https?:\/\/[^\s<>"'`]+/gi) ?? [];
  const rest = text.replace(/https?:\/\/[^\s<>"'`]+/gi, " ");
  const bare = rest.match(/(?<![\w@./\\-])(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/[^\s<>"'`]*)?(?![\w@])/gi) ?? [];
  const trim = (u: string) => u.replace(/[),.;:!?\]]+$/, "");
  return [...full.map(trim), ...bare.map(trim).flatMap((d) => [`https://${d}`, `https://www.${d}`, `http://${d}`])]
    .map(normalizeUrl)
    .filter((u): u is string => Boolean(u));
}

/** Eigener Rechner und Heimnetz (Router, Neo4j, Ollama): nie ohne Nachfrage. */
export function isPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (host === "localhost" || (!host.includes(".") && !host.includes(":"))) return true;
  if (/\.(localhost|local|internal|lan|home|intranet|fritz\.box)$/.test(host) || host === "fritz.box") return true;
  if (host.includes(":")) return /^(::1?$|f[cd]|fe[89ab]|::ffff:)/.test(host);
  const ip = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(host);
  if (!ip) return false;
  const [a, b] = [Number(ip[1]), Number(ip[2])];
  return a === 0 || a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
}
