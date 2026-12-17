type Env = {
  SPONSORS?: {
    get(key: string): Promise<string | null>;
    put(key: string, value: string): Promise<void>;
  };
  CVE_API_ORG?: string;
  CVE_API_USER?: string;
  CVE_API_KEY?: string;
};

type Context = {
  request: Request;
  env: Env;
  next: (request: Request) => Promise<Response>;
  waitUntil: (promise: Promise<unknown>) => void;
};

type CveRecord = {
  cveMetadata: { cveId: string; datePublished?: string };
  containers: {
    cna: {
      title?: string;
      descriptions?: { value: string }[];
      affected?: { product?: string }[];
      references?: { url: string }[];
    };
  };
};

const CVE_API = "https://cveawg.mitre.org/api";
const KEY = "cna:advisories";
const MAX_AGE = 600;
const RETRY_AGE = 60;

/** Fills `#advisory-list` with the CNA's published CVEs. A failed refresh serves the last good list. */
export async function onRequestGet({ request, env, next, waitUntil }: Context): Promise<Response> {
  // The static ETag does not cover the advisory list, so the asset must not answer 304.
  const unconditional = new Request(request);
  unconditional.headers.delete("if-none-match");
  unconditional.headers.delete("if-modified-since");
  const page = await next(unconditional);
  if (!page.ok || !page.headers.get("content-type")?.includes("text/html")) {
    return page;
  }
  const key = new Request(new URL("/cna/__advisories", request.url));
  let cached = await caches.default.match(key);
  if (!cached) {
    const [fresh, stored] = await Promise.all([
      advisories(env).catch((error: unknown) => {
        console.error("CVE refresh failed", error);
        return null;
      }),
      env.SPONSORS?.get(KEY).catch(() => null),
    ]);
    if (fresh !== null && fresh !== stored && env.SPONSORS) {
      waitUntil(env.SPONSORS.put(KEY, fresh));
    }
    const maxAge = fresh === null ? RETRY_AGE : MAX_AGE;
    cached = new Response(fresh ?? stored ?? "", {
      headers: { "cache-control": `public, max-age=${maxAge}` },
    });
    waitUntil(caches.default.put(key, cached.clone()));
  }
  const html = await cached.text();
  if (!html) {
    return page;
  }
  const response = new HTMLRewriter()
    .on("#advisory-list", {
      element(el) {
        el.setInnerContent(html, { html: true });
      },
    })
    .transform(page);
  const headers = new Headers(response.headers);
  headers.delete("etag");
  headers.delete("last-modified");
  return new Response(response.body, { status: response.status, headers });
}

async function advisories(env: Env): Promise<string> {
  const ids = await publishedIds(env);
  const records = await Promise.all(
    ids.map((id) => get<CveRecord>(`${CVE_API}/cve/${encodeURIComponent(id)}`)),
  );
  const rows = records
    .sort((a, b) =>
      (b.cveMetadata.datePublished ?? "").localeCompare(a.cveMetadata.datePublished ?? ""),
    )
    .map(row);
  if (!rows.length) {
    return "";
  }
  return `<table><thead><tr><th>CVE</th><th>Advisory</th><th>Project</th><th>Published</th></tr></thead><tbody>${rows.join("")}</tbody></table>`;
}

async function publishedIds(env: Env): Promise<string[]> {
  if (!env.CVE_API_ORG || !env.CVE_API_USER || !env.CVE_API_KEY) {
    throw new Error("CVE Services credentials are missing");
  }
  const headers = {
    "CVE-API-ORG": env.CVE_API_ORG,
    "CVE-API-USER": env.CVE_API_USER,
    "CVE-API-KEY": env.CVE_API_KEY,
  };
  const query = new URLSearchParams({ state: "PUBLISHED" });
  const ids: string[] = [];
  for (;;) {
    const page = await get<{ cve_ids: { cve_id: string }[]; nextPage?: number | null }>(
      `${CVE_API}/cve-id?${query}`,
      headers,
    );
    ids.push(...page.cve_ids.map(({ cve_id }) => cve_id));
    if (page.nextPage == null) {
      return ids;
    }
    query.set("page", String(page.nextPage));
  }
}

async function get<T>(url: string, headers: Record<string, string> = {}): Promise<T> {
  const response = await fetch(url, {
    redirect: "manual",
    headers,
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) {
    throw new Error(`${url.split("?")[0]} returned ${response.status}`);
  }
  return response.json<T>();
}

function row({ cveMetadata: { cveId, datePublished }, containers: { cna } }: CveRecord): string {
  const record = `https://www.cve.org/CVERecord?id=${encodeURIComponent(cveId)}`;
  const links = (cna.references ?? []).map((ref) => ref.url).filter((url) => url.startsWith("https://"));
  const advisory = links.find((url) => url.includes("/security/advisories/")) ?? links[0] ?? record;
  const summary = cna.title ?? cna.descriptions?.[0]?.value ?? cveId;
  const products = [...new Set((cna.affected ?? []).map((a) => a.product).filter(Boolean))].join(", ");
  return (
    `<tr><td><a href="${escape(record)}">${escape(cveId)}</a></td>` +
    `<td><a href="${escape(advisory)}">${escape(summary)}</a></td>` +
    `<td>${escape(products)}</td><td>${escape(datePublished?.slice(0, 10) ?? "")}</td></tr>`
  );
}

function escape(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}
