# NUYU StatsFlow (Cloudflare)

A private dashboard for NUYU Laser & Aesthetics. It shows what the ads cost, what they produce (leads, book clicks,
bookings) and what they're really worth (Fresha sales), by any date range. It is built from PrintFlow's StatsFlow but is
completely separate: its own Worker, D1 database, Pages site and Cloudflare Access login.

```
React dashboard (Cloudflare Pages, stats.nuyuclinics.co.uk)
        │  /api/*  (same address, same Access login)
        ▼
API Worker (nuyuflow-api) ──► Google Ads API      live spend + conversions by action   (cached 10 min)
                          ──► Meta Marketing API  live spend + leads                    (cached 10 min)
                          ──► GA4 Data API        visits + key events                   (cached 30 min)
                          ──► D1 (nuyuflow)       Fresha sales uploaded as CSV, users, settings
```

Nothing writes to Google, Meta or Fresha. All three connections are read only.

## What it shows

- **Overview**: ad spend, leads and cost per lead, platform-tracked bookings and cost per booking, Fresha revenue,
  **real ROAS** (Fresha revenue from sales tagged to ads ÷ spend), cost per new client from ads, money burners
  (£50+ in 7 days with no results), new clients by source and by entry treatment, with value to date and payback.
- **Google Ads / Facebook & Instagram**: per campaign spend, CPC, leads, calls, book clicks, bookings, cost per result
  coloured against your targets, and every conversion action (Google) or action type (Meta) with how it's counted.
- **Meta leads**: every Instant Form lead from Facebook & Instagram, live from Meta (last 90 days): name, phone, email,
  campaign and ad, form answers, a follow-up status the team sets (New, Contacted, Booked, No answer, Not interested),
  time to first follow-up, and whether the lead has since become a Fresha client. Only users given *Meta leads* can see it.
- **Website (GA4)**: visits, key events (enquiries, book and call clicks, Fresha bookings), channels, landing pages,
  AI chatbot referrals.
- **Fresha sales**: upload exports, choose how sales are matched to ads, revenue by treatment group.

### How results are counted

| Source | Leads | Book clicks | Bookings |
| --- | --- | --- | --- |
| Google Ads | conversion actions named *enquiry / lead / form*, plus *call* actions | *Book appointment* | *Fresha booking (completed)* |
| Meta | `lead` (Instant Forms + website Lead) | custom pixel events (BookConsultClick, CallClick) | Schedule / Purchase events |

Google actions with *GA4* in the name are listed but never added, so the imported GA4 purchase doesn't double count.
Secondary conversions are included (`all_conversions`). The rules live in `bucket()` in `worker/src/googleads.js` and
in `meta.js`.

### Meta leads and privacy

Lead names, emails, phone numbers and answers are fetched from Meta each time the tab opens and go straight to the
page. They are never cached or stored; D1 only keeps each lead's ID and follow-up status. The Fresha match compares a
one-way code of the lead's email with the Fresha upload, so it only works if the Fresha client column you chose was
the client email.

Reading leads needs more than the ads token. Using the same System User:

1. In the NUYU Stats app, add the **Capture & manage ad leads with Marketing API** use case.
2. Business Settings › System users › your system user › **Assign assets › Pages** › NUYU's Facebook Page (ads and
   leads access).
3. Business Settings › **Integrations › Leads access** › NUYU's Page: allow the system user and the NUYU Stats app.
4. **Generate new token** › NUYU Stats › never expires › `ads_read`, `leads_retrieval`, `pages_show_list`,
   `pages_read_engagement`, `pages_manage_ads` › then `npx wrangler secret put META_ACCESS_TOKEN` with the new token.

### Fresha sales and privacy

Fresha has no public API, so sales come in as CSV exports. The browser reads the file, lets you check the columns,
and turns each client into a one-way SHA-256 code **before anything is sent**. Client names, emails and phone numbers
never reach the Worker or the database. Re-uploading or overlapping exports never double counts.

A sale counts as coming from an ad when its item name or booking source contains a matching word (set on the Fresha
sales tab; defaults: `google` and `facebook, instagram, meta`). The reliable way is the ads-only Fresha service: name it
e.g. "Underarms laser (Facebook offer)".

Upload 12–24 months the first time so new and returning clients are told apart correctly; then weekly.

---

## Deploy

You need Node 18+ and `wrangler` (`npm install -g wrangler`, then `wrangler login`). `nuyuclinics.co.uk` must be a zone
in the same Cloudflare account.

### 1. Worker

```
cd worker
wrangler d1 create nuyuflow
```
Paste the printed `database_id` into `wrangler.toml`. Tables are created automatically on first use.

In `wrangler.toml`, set `GOOGLE_ADS_CUSTOMER_IDS` (NUYU's Google Ads account, the one behind AW-18596706146) and,
if it sits under a manager account, `GOOGLE_ADS_LOGIN_CUSTOMER_ID`.

Secrets (each command prompts for the value):

```
wrangler secret put ACCESS_AUD                    # from the Access application, step 3

wrangler secret put GOOGLE_ADS_DEVELOPER_TOKEN    # same as PrintFlow's, if the same Google login can see NUYU's account
wrangler secret put GOOGLE_ADS_CLIENT_ID
wrangler secret put GOOGLE_ADS_CLIENT_SECRET
wrangler secret put GOOGLE_ADS_REFRESH_TOKEN

wrangler secret put META_ACCESS_TOKEN             # System User token from NUYU's Business Settings, with ads_read
wrangler secret put META_AD_ACCOUNT_IDS           # NUYU's ad account ID, e.g. 1234567890

wrangler secret put GA4_PROPERTY_ID               # 395847965
wrangler secret put GA4_SERVICE_ACCOUNT_JSON < key.json   # add its email as a Viewer on the GA4 property
```

Then `wrangler deploy`.

### 2. Dashboard

```
cd ../dashboard
npm install
npm run build
wrangler pages deploy dist --project-name nuyuflow
```

In Cloudflare: **Workers & Pages › nuyuflow › Custom domains** › add `stats.nuyuclinics.co.uk`.

### 3. Lock it (Cloudflare Access)

**Zero Trust › Access › Applications › Add › Self-hosted** for `stats.nuyuclinics.co.uk` (the whole host, so
`/api/*` is covered too). Policy: Allow, the emails you want (e.g. `james@thebigprint.co.uk` and NUYU staff). Copy the
**Application Audience (AUD) tag** into the `ACCESS_AUD` secret and `wrangler deploy` again.

`ADMIN_EMAILS` in `wrangler.toml` is always admin. Add everyone else on the **Users** page: *Ads & website*,
*Fresha sales*, or both, and whether they can upload and change settings.

### 4. Check the connections

Signed in, open each of these. Each one says which accounts it can see, or what's wrong:

- `https://stats.nuyuclinics.co.uk/api/ads-costs?check=1`
- `https://stats.nuyuclinics.co.uk/api/meta-costs?check=1`
- `https://stats.nuyuclinics.co.uk/api/ga4?check=1`

Then upload the first Fresha export on the **Fresha sales** tab.

## Local development

`npm run dev` in `dashboard/` with a `.env` containing `VITE_API_BASE=` pointing at a Worker you can reach.
