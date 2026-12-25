# Context map: where things are, and the loops we run

WHY THIS EXISTS: sessions kept re-reading whole files (`api/finder.js`, `brief.html`,
`generate.html` are thousands of lines) to find the three functions that matter, and the user kept
repeating the same rules. This map is the graph: feature → files → data → tests. Start here, read
only the nodes you need, then `Grep` for the symbol instead of reading a whole file.

Keep it short and true. If you move or rename something in a node below, fix the node in the same PR.

## Rules of thumb for reading less

1. Open this map, pick the feature, read only its files. Use `Grep` for a symbol, then `Read` with `offset`/`limit`.
2. Big files: `generate.html`, `index.html`, `brief.html`, `api/finder.js`. Never read them whole.
3. Nested `CLAUDE.md` files (`api/`, `js/`, `scripts/`, `test/`) load only when you work in that folder. Put folder rules there, not in the root file.
4. Durable facts and user preferences live in memory; one-off state of a session does not belong in any file.
5. Don't re-verify what a test already proves. Run `npm test` and trust a green run for the logic it covers.

## Feature graph

```
Buyer interview (Concierge)
  pages   invest.html → js/invest.js ─┐
          brief.html (inline script) ─┴→ js/concierge.js (record, STT, speak, hand-off via saveHandoff)
  api     api/finder.js ?action=turn|transcribe   (SYSTEM prompt lives here)
  lib     api/_lib/concierge-turn.js (validate + 1 repair) · nvidia-concierge.js · groq.js
  tests   concierge-turn, concierge-format, concierge-voice, nvidia-concierge
  limits  Groq free ≈ 7000 input tokens/min: a repair call doubles tokens → 429 → "concierge_busy"

Brief approval + sign-in (/brief)
  page    brief.html (stages: interview → review → search → results; setHead/reviewMode/renderSave)
  api     api/finder.js ?action=approve|status
  data    buyer_briefs (token hash), buyer_wallets, credit_ledger
  auth    Supabase Auth, email code only (no Google button)

Scout (research agent)
  api     api/finder.js ?action=scout-step (secret-gated chain, 202 + waitUntil)
  lib     api/_lib/scout.js (Claude Opus segments) · scout-merge.js (hard limits) · scout-state.js
          scout-watch.js (restart/refund) · scout-budget.js · candidate-financials.js · financial.js
  data    scout_runs (messages, progress, lease, cost), scout_candidates
  ops     scripts/scout.mjs new|run|review|confirm|reject|ready  (`run` needs ANTHROPIC_API_KEY, Vercel only)
  tests   scout-run, scout-merge, scout-state, scout-watch, scout-budget, financial, candidate-financials
  cost    a real run is ~US$1–3: ask first

Search v2 (/search)
  page    search.html · api/search.js ?action=query → api/_lib/search/{query,api,normalize,amenities,index-writer}.js
  data    search_properties, search_offers, search_markets, search_sources; RPC search_properties_v1
  ingest  ingest/run.mjs + adapters/ (daily GitHub workflow)

Agencies (SaaS)
  pages   dashboard.html, dashboard-leads.html, generate.html, agency.html
  api     my-listings.js, generate.js, leads.js, onboard.js, extract.js, instagram-publish.js
  lib     auth.js, plans.js, agency.js, ratelimit.js, redis.js, runway.js, reel.js

WebListo (self-serve "all your properties in one link"; its OWN Vercel project, Root Directory mini/; mini/README.md)
  pages   mini/index.html (landing + paste → preview → email code → saved unpaid), mini/panel.html (account: status,
          pay/renew, link+QR, services, properties, card), mini/p.html (public page /:slug, rendered by mini/api/page.js), legal drafts
  types   any service business (supabase/019): agencies.business_type picks a template in mini/js/business-types.js
          (real_estate | professional | trades | beauty | commerce | general: labels, suggested services, case types + stages);
          the catalog is mini_services (mini/api/_services.js, panel.js ?resource=services); listings only for real_estate
  bot     WhatsApp assistant: mini_bot + mini_bot_messages (supabase/021); brain mini/api/_bot.js (Groq free tier, JSON,
          rules from .claude/skills/whatsapp-ai-agent); webhook mini/api/whatsapp.js (Meta Cloud API, signed, reply-only,
          monthly_cap 950 < 1,000 free); panel tab "WhatsApp" (training, test chat, usage, conversations)
  crm     client CRM per service: mini_cases (supabase/022), steps per service (mini_services.stages, template default),
          WhatsApp inquiries become leads (leadFromWhatsApp); monthly add-on agencies.crm_until (plans.js crmActive,
          MXN 149; scripts/mini.mjs crm <slug>); panel tab "Clientes"; api mini/api/_cases.js (panel ?resource=cases)
  agenda  "Agendar cita": agencies.agenda settings + mini_appointments (supabase/024, unique slot index); public
          mini/api/agenda.js (free times, request), rules mini/api/_agenda.js (Mexico time zones via Intl); panel tab
          "Agenda" (confirm/decline → WhatsApp to the client); a request is also a CRM lead (source 'agenda')
  easy   "Tu página al X%" checklist (mini/js/setup-checklist.js, panel top), own link (mini/api/_slug.js, panel ?action=slug),
          printable QR card (panel canvas), Google Maps link field; tests mini-easy
  look    page style: agencies.look {theme navy|forest|graphite, hide [menu,cards,material,qr]} (supabase/026, mini/api/_look.js,
          panel "Personaliza"); themes are CSS tokens in p.html (--ink, --mp-ink-rgb); signup also takes logo + cover; tests mini-look
  ai      free-tier helpers (mini/api/_ai.js, Groq, validated drafts): paste a price list → services (api/import kind:'services',
          landing + panel), "Escribir por mí" for bio / service description, ES→EN translation (panel ?action=ai-write); tests mini-ai
  material infographics + PDFs: mini_assets (supabase/020), files in listing-photos/<agency_id>/asset-*, rows only for
          URLs inside that folder (mini/api/_assets.js, panel.js ?resource=assets); page section "Material e información"
  shared  mini/api/_proplync/ = generated copy of the api/ files WebListo uses (scripts/sync-mini-shared.mjs; test/mini-shared fails on drift)
  api     mini/api/signup.js → api/onboard.js handleMiniSignup · mini/api/import.js → api/extract.js handleBatch
          mini/api/panel.js → api/my-listings.js (+ paid-notice → events row + operator email) · mini/api/page.js
  rules   api/_lib/listing-fields.js (shared validation), plans.js mini / pageActive / miniState; unpaid or lapsed pages
          hide listings everywhere (WebListo page, PropLync search, /propiedad); WebListo listings never get stock photos
  ops     scripts/mini.mjs list (shows payment notices) | activate <slug> [--periods n]; payment details: mini/js/pay-config.js
  tests   mini-signup, mini-project, mini-services, mini-bot, mini-crm, mini-agenda, mini-easy, mini-ai, mini-look, plans, extract-batch
  main app /mini (mini.html) still live until the cutover PR redirects it to the WebListo domain
  later   Mercado Pago, CRM for monthly, funnel events from the WebListo pages
```

## Loops

**Change loop (every code change).** Branch → edit → `npm test` → run the changed handler with mocked `req`/`res`
or a local static server → commit → PR → merge only when the user says so → check the production deploy.
The `ship-pr` skill holds the exact commands and attribution lines.

**Live-QA loop (UX work).** Reproduce on a phone-width viewport (390 px) with gstack `/browse` → write the glitch
down with the evidence → fix → re-run the same script → record what was NOT tested.

**Concierge prompt loop.** Change `SYSTEM` in `api/finder.js` → run the same scripted buyer conversation locally
(human-paced, 8 s turns, so Groq doesn't 429) → compare: one question per turn, tuteo, no repeats, no flattery,
honest closing → then PR.

**Scout loop.** `scripts/scout.mjs new` (QA brief) → run on Vercel through a signed-in buyer → `review` → `confirm`/`reject`.
Never run it, or call NVIDIA, without the user's go-ahead in the current conversation.

## Guardrails that cost time when forgotten

- 12 Vercel functions, all used: add an `action` to an existing `api/*.js`, never a new file.
- Production DB writes and real Scout runs need explicit approval. Tell the user about rows left behind.
- Squash-merge titles end with `(#N)`. Don't push to `main`. Don't merge without being asked.
- Secrets: `ANTHROPIC_API_KEY` lives only in Vercel. Never print env values.
- Untracked files in the working tree that aren't yours (`proplync-mx/`, plan `.md` files, `skills-lock.json`) are never committed.
