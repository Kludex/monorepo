# marcelotryle.com

Astro + Tailwind site, replacing the previous MkDocs Material setup in `docs/`.

```bash
npm install
npm run dev     # local dev server
npm run build   # static build to dist/
```

- Blog posts live in `src/content/blog/` (plain markdown; `:::note` / `:::info` / `:::tip` containers render as callouts).
- Talks are data in `src/data/talks.ts`.
- The YouTube grid is built from the channel RSS feed at build time; the sponsors grid from the GitHub GraphQL API (needs `GH_TOKEN`). Both degrade gracefully when unavailable.
- Partners and Supporters on `/sponsors` come from GitHub Sponsors webhooks, received by `functions/sponsors/index.ts` at `POST /sponsors`. It needs a KV namespace bound as `SPONSORS` and the webhook's secret as `GITHUB_WEBHOOK_SECRET`. The webhook also stores each sponsor's name, website and description from their public GitHub profile. `GET /sponsors/logos.svg` (all logos, for READMEs and docs), `GET /sponsors/partners.svg` (Partner logos, for a docs sidebar) and `GET /sponsors/list.json` serve the same list; the shared code is in `src/lib/company-sponsors.ts`, outside `functions/`, so it is not a route.
- Signatures of the Partner confidentiality term come from a DocuSeal `form.completed` webhook, received by `functions/sponsors/signed.ts` at `POST /sponsors/signed`. DocuSeal sends the secret in the `X-Webhook-Secret` header, and the function compares it with `DOCUSEAL_WEBHOOK_SECRET`. Each signature is stored in the same KV namespace under `term:<submission id>` and is never served. List them with `npx wrangler kv key list --binding SPONSORS --prefix term: --remote`.
- The advisory list on `/cna` comes from CVE Services, read by `functions/cna/index.ts` and cached for 10 minutes. It needs `CVE_API_ORG`, `CVE_API_USER` and `CVE_API_KEY` as secrets of the Pages production environment only. The key can publish CVEs, so use a dedicated, non-admin CNA user. The last good list is stored in the `SPONSORS` KV namespace under `cna:advisories`, and is served when a refresh fails.
- Slide decks are served as static HTML from `public/slides/`.
- `public/_redirects` maps the old MkDocs blog URLs to the new ones on Cloudflare Pages.
