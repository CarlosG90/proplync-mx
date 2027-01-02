# WebListo (this folder, `mini/`) — project context for Claude

**WebListo** (formerly "PropLync Mini") is its own product: a one-link web page for **any service business**
in Mexico (real estate, professionals, trades, beauty, shops and small businesses, other). The owner signs up with an email code, fills
the page in minutes (AI can paste a price list, write and translate), previews it, pays, and shares
`/<slug>`. Clients contact the owner on WhatsApp, book appointments and land in a small CRM ("Clientes").

**Work on WebListo stays in this folder.** PropLync.mx (the repo root: agencies SaaS, Scout, Concierge,
search) is a separate product that is on hold. Don't edit root files for a WebListo task.

## Which file is what

| What | File |
|---|---|
| Landing (live at https://weblisto.app) | `index.html`: the AI employee leads. One headline for everyone, «Con un empleado de IA que vende por ti 24/7», with three ticks per type (`HERO`/`NICHE`; shop ticks always say «plan Tienda»). Order: hero, `#agente`, `#tienda`, `#que-hace`, `#tipo`, then the rest; every price card leads with the AI employee, which is in every plan. The hero phone shows a whole example page (`demoHtml`) that tells a story. Phone stories: `js/landing-motion.js` (`data-motion` / `data-at` / `data-pick`; the markup is the last scene, kept for reduced motion). They show only what the product does; closed calendar days own the `off` class, stories use `mo-off`; then `#que-hace` (three lines), the type picker (`#tipo`; on a phone its example appears after the first tap), then `#citas` with the calendar phone (say only what `api/agenda.js` does: request, held time, owner confirms and sends the WhatsApp). On a 390×640 phone the headline, button and price stay above the ad-consent bar. The ticks under the headline change for `?tipo=`; `?anuncio=precio|sueldo|noche` (`ADS`, promo only) changes the eyebrow, headline and price line to match a price ad; `NICHE` adds ad links (`barberia`, `fisioterapia`, `entrenador`) that borrow a template and change headline, services and phone example. The calendar starts ticked at sign-up except for shops. Phone mockups are drawn at 390×844 |
| Chat on the landing | `js/webchat.js` + `api/chat.js`: never opens by itself; common questions answered in the file (`QUICK`), the rest by the assistant |
| Owner panel | `panel.html` + `api/panel.js` |
| Public page `/:slug` | `p.html` rendered by `api/page.js` (model in `api/_page-model.js`) |
| Sign-up | `api/signup.js` |
| Payments (Mercado Pago Checkout Pro, **Orders API**) | `api/_mercadopago.js`, webhook `api/pay.js` (event "Order"), switch `js/pay-config.js` |
| Plans and prices | Root `api/_lib/plans.js`: `MINI_PLANS` (`starter` 49 / 30 days, `page` 249 / 90, `page_year` 799 / 365, `negocio` 499 / 90 with the CRM, `page_month` 99 / 30, `negocio_month` 199 / 30 with the CRM; every payment is one-time) and `MINI_PROMO_ENDS`. The pages repeat them (`js/pay-config.js`, `js/meta-pixel.js`, `js/webchat.js`, `index.html`, `terminos.html`); `test/mini-plans.test.mjs` fails if they differ. Promotion markup is `.only-promo` / `.no-promo`. The assistant's prices are training text in the database (`mini_bot`), changed in the panel |
| Renewal emails | `api/remind.js` (Vercel Schedule, daily, no public address) → `api/_reminders.js`: 10 days, 3 days and just ended; `mini_reminders` (supabase/030) stops repeats |
| Chat on customer pages (apart from WhatsApp) | `js/page-chat.js` (widget), `api/_pagechat.js` (settings, details, email alerts), `api/chat.js`. New pages start with `both` (`api/onboard.js`); AI replies are capped per month (`MINI_CHAT_CAP`, Redis). Owner picks `mini_bot.contact_mode` in the panel tab «Chat»: `whatsapp` (no chat; the column default) / `both` / `chat` (number and call button never sent to the page; also hidden in PropLync routes, `api/_lib/number-hidden.js`). Questions = the trained `faq`, first 10. `mini_inquiries` (supabase/032). Booking requests also email the owner |
| Online booking | Rules `api/_agenda.js`, public `api/agenda.js`. The owner's calendar is its own page, `agenda.html` (`/agenda`: day, week, month by the hour; signed out it goes to `/panel?next=agenda`); the panel's Agenda tab keeps requests, the next appointments and the settings. Both use `js/agenda-core.js` (owner's-zone dates, layout, actions, WhatsApp texts). The owner also adds appointments and blocks hours (`mini_appointments.source`, supabase/033), and a time is free only if the whole appointment fits (overlap, not same start). The calendar is a section of `p.html` when `agency.agenda_on`; offered in the sign-up review step, and in the panel (Agenda tab, setup card). Off for existing pages until the owner turns it on. Hours per day with up to two shifts: `agenda.hours` (null = same every day), UI `js/hours.js` shared by sign-up and panel. The WhatsApp number is optional at sign-up; without it the page chat is turned on |
| Page look | `api/_look.js` (navy, forest, graphite dark; white, rose light). Dark surfaces in `p.html` paint with `--mp-stage` / `--mp-line-rgb`, never `--ink`. The panel saves on tap; "Ver mi página" opens `?editar=1&v=` (no CDN copy) and `p.html` then shows "Seguir editando" to a signed-in browser |
| Tienda (`pro_month`, sold since 2027-01-01; code still says Pro) | Products and stock: `api/_products.js` (`mini_products`, supabase/035), panel tab `js/panel-products.js`, page section `js/store.js` (loaded only when the page has a store). Gate `agencies.pro_until` (`proActive`); bought from the panel (card `pn-buy-card`, $349 with page + CRM; by hand: `node scripts/mini.mjs activate <slug> --plan pro_month`). Never paid = the owner can fill and preview it, the public sees nothing; lapsed = read-only. Notices `pro_d3`/`pro_d0` (supabase/038). The public never gets the stock count, only sold out / few left. In the panel all of Pro is the tab «Tienda» |
| Pro: orders and local delivery | Money and stock live in SQL (`supabase/036`: `mini_place_order`, `mini_cancel_order`, `mini_order_paid`, `mini_expire_orders`): the browser never sets a price or total, and a total different from the one on screen is refused. `api/_orders.js` (statuses, signed links, alerts), public `api/order.js`, settings `api/_delivery.js` (colonias, hours, payment, couriers), alerts on the phone `api/_push.js` + `sw.js` (VAPID keys). Front: `js/cart.js` (cart, checkout), `pedido.html` / `entrega.html` + `js/order-view.js` (buyer / courier link; the token goes after `#`, never in a log), panel `js/panel-orders.js`. Transfers are marked paid by hand |
| Pro: selling assistant | `api/_seller.js`, used by `api/chat.js` when the page has a store. The model writes the text; products, cart and delivery fee are looked up, and `unsafeClaim` replaces any reply with a price, discount or payment that is not in the data |
| Pro: the shop's own Mercado Pago | `api/_connect.js`: OAuth back to `/panel?code=&state=`, credentials encrypted (`mini_connections`, supabase/037). Off until `MP_CLIENT_ID`, `MP_CLIENT_SECRET` and `MINI_SECRETS_KEY` (32 bytes, base64) exist; losing that key means every shop reconnects. `api/pay.js` looks for a shop order first. WebListo takes no commission |
| Agenda, CRM, assets, look, AI, WhatsApp bot | `api/_agenda.js`, `_cases.js`, `_assets.js`, `_look.js`, `_ai.js`, `_bot.js` / `whatsapp.js` |
| Business types (templates) | `js/business-types.js`, `api/_business-types.js` |
| Legal | `privacidad.html`, `terminos.html` (still have `[CONFIRMAR]` blanks for the owner/lawyer) |

**Not WebListo:** the root `mini.html` is the old real-estate-only `/mini` page of the PropLync app. Don't edit it.

## How it runs

- Vercel project `weblisto` (renamed from `proplync-mini` on 2026-12-20), Root Directory `mini`, its own function budget (`api/*.js` here).
- It shares PropLync's Supabase database, auth and storage. Agencies with `plan = 'mini'` are WebListo customers.
- `api/_proplync/` is a **generated copy** of root `api/` files WebListo uses (plans, validation, signup, import).
  Never edit it by hand; after changing root `api/`, run `node scripts/sync-mini-shared.mjs`
  (`test/mini-shared.test.mjs` fails if the copy drifts). Internal names that say "proplync"
  (`_proplync/`, `PROPLYNC_SITE_URL`, localStorage `proplync_lang`) are plumbing, not branding: keep them.
- Tests: `npm test` at the repo root (`test/mini-*.test.mjs`).
- Operator script: `node scripts/mini.mjs list | activate <slug> | login-link <email>`.

## Brand

- Name: **WebListo** (one word, capital W and L). Wordmark: "Web" in light text + "Listo" in gold.
- Mark: gold rounded tile (gradient `#dcc28e`→`#b48d4f`) with a navy "W" whose last stroke rises into a check (`favicon.svg`).
  Wordmark in Fraunces (serif). Exports for social profiles in `img/brand/`. Colors: navy `#0a1628`, gold `#c9a96e`.
- Spanish first, tutear, professional (no flattery). Phone width 390 px is the main viewport.

## Launch state (2026-12-20)

- Domain **weblisto.app** (Vercel, team carlosg90s-projects, Vercel DNS) on project `weblisto`; `www` and the old
  `proplync-mini.vercel.app` redirect to it (308, path kept; host rule in `vercel.json`). `MINI_SITE_URL=https://weblisto.app`.
  weblisto.mx is not owned.
- Email: `*@weblisto.app` is forwarded by ImprovMX (MX mx1/mx2.improvmx.com, SPF `include:spf.improvmx.com`,
  DMARC `p=none`, all in Vercel DNS). Sending as @weblisto.app goes through Resend (domain verified, DNS on `send`/`rsend` + DKIM).
- Mercado Pago: app **WebListo** (Application 8892847710720287, formerly "PropLync Mini"), Checkout Pro + **Orders API**
  (not Preferences, which MP calls legacy). Webhook `https://weblisto.app/api/pay`, event "Order (Mercado Pago)" only,
  in test and production. Each mode has its own token AND webhook secret: switch both together.
- Live since 2026-12-20: migration `028_mini_payments.sql` applied (keyed by `mp_order_id`); production `MERCADOPAGO_ACCESS_TOKEN` + `MERCADOPAGO_WEBHOOK_SECRET` set (Sensitive) on Vercel `weblisto`; `mercadoPago: true`. Every notification logs one `[mp-webhook] type=… id=… -> status reason` line in Vercel; a `bad_signature` is also logged as degraded. Turn payments off with `mercadoPago: false` in `mini/js/pay-config.js`.
- Owner emails (booking requests, chat inquiries, renewal reminders) need `RESEND_API_KEY` on the Vercel `weblisto` project: separate from the Supabase SMTP setup below, and nothing is sent without it (logged as `notify:owner`).
- Supabase Auth emails (sign-in code) go through Resend SMTP as "WebListo <no-responder@weblisto.app>"; the project is shared with PropLync.
- Meta Pixel (dataset "WebListo" 1101898939559405, ad account 2276007453352815): `js/meta-pixel.js`, loaded only on `index.html` and `panel.html`, never on `p.html` (customers' visitors). Waits for the visitor's "Aceptar" (localStorage `wl_ads_consent`); maps `miniTrack` names to Meta standard events; the CSP in `vercel.json` allows `connect.facebook.net`. `privacidad.html` discloses it. Purchase comes from the browser on `?mp=ok`; no Conversions API yet (needs a token in Vercel env).
- Link preview: `img/og-weblisto.jpg` (1200×630, under 300 KB so WhatsApp shows it) set by the `og:`/`twitter:` tags in `index.html`.
