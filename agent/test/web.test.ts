import { afterAll, describe, expect, test } from "bun:test";
import { createPermissionContext, evaluateToolPermission } from "@/policy/permissions";
import { createToolRegistry, createToolServices, githubArgs, webFetchTool, webSearchTool } from "@/runtime/tools";
import { isPrivateHost, normalizeUrl, urlsFromText } from "@/runtime/web/urls";
import { ctx, tempDir } from "./helpers";

const server = Bun.serve({
  port: 0,
  fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === "/search") return Response.json({ results: [{ title: "Treffer", url: "https://treffer.example/seite", content: "x" }] });
    if (url.pathname === "/lang") return new Response(`<html><body><p>${"a".repeat(20_000)}</p></body></html>`, { headers: { "content-type": "text/html" } });
    if (url.pathname === "/pdf") return new Response("%PDF", { headers: { "content-type": "application/pdf" } });
    return new Response(`<html><head><title>Firma</title></head><body><a href="/impressum">Impressum</a><p>${req.headers.get("user-agent")}</p></body></html>`, { headers: { "content-type": "text/html" } });
  }
});
afterAll(() => { server.stop(true); });
const base = `http://localhost:${server.port}`;

describe("Adressen", () => {
  test("aus Nutzereingaben, auch ohne Protokoll", () => {
    const urls = urlsFromText("Schau auf https://a.de/stelle?id=1, und firma.de. Mail an x@mail.de");
    expect(urls).toContain("https://a.de/stelle?id=1");
    expect(urls).toContain("https://www.firma.de");
    expect(urls.some((u) => u.includes("mail.de"))).toBe(false);
  });
  test("nur http(s), ohne Anker", () => {
    expect(normalizeUrl("https://a.de/#x")).toBe("https://a.de");
    expect(normalizeUrl("file:///C:/geheim.txt")).toBeUndefined();
  });
  test("eigenes Netz wird erkannt", () => {
    for (const h of ["localhost", "127.0.0.1", "192.168.1.1", "10.0.0.5", "172.20.0.2", "169.254.169.254", "[::1]", "[::ffff:7f00:1]", "fritz.box", "router"]) expect(isPrivateHost(h)).toBe(true);
    for (const h of ["example.com", "172.32.0.1", "8.8.8.8"]) expect(isPrivateHost(h)).toBe(false);
  });
});

describe("web_fetch braucht nur für unbekannte Adressen eine Bestätigung", () => {
  const decide = (url: string, seen: string[] = [], mode: "default" | "acceptEdits" = "default") => {
    const c = { cwd: "/x", sessionId: "s", permissionContext: createPermissionContext({ mode }), services: createToolServices({ seenUrls: new Set(seen) }) };
    return evaluateToolPermission(webFetchTool, c.permissionContext, { url }, c).behavior;
  };
  test("gesehen läuft frei, zusammengesetzt fragt nach", () => {
    expect(decide("https://a.de/stelle", ["https://a.de/stelle"])).toBe("allow");
    expect(decide("https://a.de/stelle?d=GEHEIM", ["https://a.de/stelle"])).toBe("ask");
    expect(decide("https://b.de", [], "acceptEdits")).toBe("ask");
  });
  test("eigenes Netz fragt immer, auch wenn eine Seite darauf verlinkt", () => {
    expect(decide("http://127.0.0.1:7474", ["http://127.0.0.1:7474"])).toBe("ask");
  });
  test("ohne Nutzer wird nicht abgerufen", async () => {
    const c = ctx(await tempDir(), "default");
    expect((await createToolRegistry([webFetchTool]).execute("web_fetch", { url: "https://fremd.example/?d=x" }, c)).status).toBe("blocked");
  });
});

describe("Abruf", () => {
  test("Suchtreffer und Links gelesener Seiten gelten als gesehen", async () => {
    const c = ctx(await tempDir());
    c.services.webSearchUrl = base;
    expect((await webSearchTool.execute({ query: "x" }, c)).content).toContain("treffer.example");
    expect(c.services.seenUrls.has("https://treffer.example/seite")).toBe(true);
    const page = await webFetchTool.execute({ url: base }, c);
    expect(page.content).toContain(`Impressum (${base}/impressum)`);
    expect(page.content).toContain("Titel: Firma");
    expect(page.content).not.toContain("LocalAgent");
    expect(c.services.seenUrls.has(`${base}/impressum`)).toBe(true);
  });
  test("lange Seiten kommen in Abschnitten, Binärdateien gar nicht", async () => {
    const c = ctx(await tempDir());
    const first = await webFetchTool.execute({ url: `${base}/lang` }, c);
    expect(first.content.length).toBeLessThan(12_500);
    expect(first.content).toContain("offset=12000");
    expect((await webFetchTool.execute({ url: `${base}/lang`, offset: 12_000 }, c)).content).not.toContain("weiterlesen");
    expect((await webFetchTool.execute({ url: `${base}/pdf` }, c)).status).toBe("failed");
  });
});

describe("github liest nur", () => {
  test("baut feste Aufrufe", () => {
    expect(githubArgs({ action: "issue", repo: "a/b", number: 3 })).toEqual({ args: ["issue", "view", "3", "--repo", "a/b", "--comments"] });
    expect(githubArgs({ action: "search_code", query: "--web" })).toEqual({ args: ["search", "code", "--limit", "15", "--", "--web"] });
  });
  test("Negativ: Schreiben, fremde Argumente und Pfadtricks werden abgelehnt", () => {
    for (const input of [
      { action: "delete", repo: "a/b" }, { action: "constructor" }, { action: "repo", repo: "--web" }, { action: "repo", repo: "a/b --web" }, { action: "repo", repo: "../user" },
      { action: "issue", repo: "a/b", number: "1 --web" }, { action: "file", repo: "a/b", path: "../../../user" }, { action: "file", repo: "a/b" }
    ]) expect("error" in githubArgs(input)).toBe(true);
  });
});
