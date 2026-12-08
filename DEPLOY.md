# Deploy KalshiBTC to Render or Railway

This package is a static HTML/CSS/JS app plus a small Node server (`server.js`) that:

- Serves the site
- Exposes `GET /healthz` (returns `200` and the body `ok`)
- Proxies read-only `GET /kalshi/*` to Kalshi's public trade API (`events`, `markets`, and `series` paths only), stripping the browser `Origin` header so Kalshi does not return 403

There are **no npm dependencies**. Node 18 or newer is required. The only environment variable the server needs is `PORT`, which Render and Railway set for you. Do not set `PORT` yourself.

The front end calls the proxy at the relative path `/kalshi/...`, so it works on any domain when the app and proxy are served from the same origin.

Not financial advice.

## Local check before you deploy

```bash
cd kalshibtc-deploy
PORT=9099 node server.js
```

In another terminal:

```bash
curl -sS -D- http://127.0.0.1:9099/healthz -o /tmp/k-healthz
curl -sS -D- http://127.0.0.1:9099/ -o /tmp/k-index
curl -sS -D- "http://127.0.0.1:9099/kalshi/markets?series_ticker=KXBTCD&status=open&limit=1" -o /tmp/k-kalshi
```

You should see `200` and `ok` from `/healthz`, HTML from `/`, and JSON from the Kalshi proxy (if Kalshi is reachable from your network). Stop the server when you are done (`Ctrl+C`).

## Push the app to a new GitHub repo (used by Render, optional for Railway)

1. Create a new empty repository on [GitHub](https://github.com/new) (public is required for the Render "Deploy to Render" button; private is fine if you only connect it in the dashboard).
2. From this folder:

```bash
cd kalshibtc-deploy
git init
git add .
git commit -m "KalshiBTC deploy package"
git branch -M main
git remote add origin https://github.com/elrancholoco/kalshibtc.git
git push -u origin main
```

Replace `YOUR_USER` and `YOUR_REPO` with your GitHub username and repository name.

---

## Deploy on Render

Facts below are from [Render's free-tier docs](https://render.com/docs/free) and [Blueprint YAML reference](https://render.com/docs/blueprint-spec), checked December 6, 2026.

### Option A — Blueprint from `render.yaml` (recommended)

1. Sign up or sign in at [render.com](https://render.com) (GitHub, Google, or email).
2. If you have not already, authorize Render to access the GitHub repo you pushed.
3. In the Render Dashboard, click **New**, then **Blueprint**.
4. Select the repository that contains this `render.yaml`.
5. Review the service named `kalshibtc` (free web service, start command `node server.js`, health check `/healthz`) and apply the Blueprint.
6. Wait for the first deploy. Render gives the service a public URL of the form `https://kalshibtc.onrender.com` (the exact subdomain may include a suffix if the name is taken). The URL is shown on the service page.

### Option B — New Web Service from the dashboard

1. Sign up or sign in at [render.com](https://render.com) and connect GitHub.
2. Click **New**, then **Web Service**, and select the repo.
3. Set:
   - **Language / Runtime:** Node
   - **Build Command:** `echo "no build"`
   - **Start Command:** `node server.js`
   - **Instance type:** Free
   - **Health Check Path:** `/healthz`
4. Leave environment variables empty. Render sets `PORT` automatically (typically `10000`).
5. Deploy. Copy the `*.onrender.com` URL from the service page.

### Option C — Deploy to Render button (needs a public repo)

After the repo is public, you can add the button in the README (a placeholder is already there) and open:

`https://render.com/deploy?repo=https://github.com/elrancholoco/kalshibtc`

That reads `render.yaml` and walks you through creating the service.

### Custom domain (Render)

Free web services support custom domains and managed TLS. On the service page, open **Settings → Custom Domains**, add your domain, and create the DNS records Render shows (usually a CNAME). Wait for TLS to provision.

### Free-tier notes (Render)

- A Free web service **spins down after 15 minutes** with no inbound HTTP requests (or WebSocket messages). The next request wakes it; Render says this takes **about one minute**, and browsers see a loading page in the meantime.
- Each workspace gets **750 Free instance hours per calendar month**. A spun-down service does not consume those hours. If you run out, Render suspends all Free web services in the workspace until the next month.
- The local filesystem is ephemeral (this app does not need a disk).
- Do not use the Free instance type for production. You can later upgrade the compute plan independently of the workspace plan.

---

## Deploy on Railway

Facts below are from [Railway's Free plan docs](https://docs.railway.com/pricing/free-plan), [pricing](https://railway.com/pricing.md), [CLI `railway up`](https://docs.railway.com/cli/up), and [healthchecks](https://docs.railway.com/deployments/healthchecks), checked December 6, 2026.

This repo includes a `railway.json` with start command `node server.js` and healthcheck path `/healthz`. Railway's Config as Code (`railway.json` / `railway.toml`) is **deprecated** and official docs say existing files keep working for legacy services until **2027-01-01**. If a new service ignores the file, set the same values in the dashboard: service **Settings → Deploy → Custom Start Command** `node server.js` and **Healthcheck Path** `/healthz`.

### Option A — Railway CLI, no GitHub (`railway up`)

1. Install the CLI from [Railway's CLI docs](https://docs.railway.com/cli) (for example `npm install -g @railway/cli`, or `brew install railway`).
2. From this folder:

```bash
cd kalshibtc-deploy
railway up
```

`railway up` signs you in or creates an account if needed, can create a project and service from this directory, then uploads and deploys the local files. You do not need GitHub. For a first run that accepts defaults, you can use `railway up -y`.

3. **`railway up` does not attach a public domain by itself.** After the deploy finishes, generate one:

```bash
railway domain
```

Or in the Railway dashboard: open the service → **Settings → Networking → Generate Domain**. You should get a URL like `https://<name>.up.railway.app`.

### Option B — Deploy from GitHub in the dashboard

1. Sign up or sign in at [railway.com](https://railway.com) (GitHub or email).
2. Click **New Project** → **Deploy from GitHub repo** and select the repository.
3. Railway should detect the Node app. Confirm or set:
   - **Start Command:** `node server.js`
   - **Healthcheck Path:** `/healthz`
4. Do not add environment variables. Railway injects `PORT`.
5. Generate a public domain as in step 3 of Option A (**Settings → Networking → Generate Domain**, or `railway domain`).

### Custom domain (Railway)

Custom domains are **not** available on the ongoing Free plan. They are available during the 30-day trial and on **Hobby** ($5/month) and above. On a plan that supports them, add the domain under **Settings → Networking** and create the DNS records Railway shows.

### Free-tier / plan notes (Railway)

- **Trial (new accounts):** one-time **$5** credit for **30 days**, no credit card required. Trial services do **not** sleep. When the 30 days end or the $5 is spent, services stop until you switch to the Free plan or upgrade.
- **Free plan:** $0/month, no credit card, **$5 of usage each month** (does not roll over). One project, up to 3 services, each up to 1 vCPU and 0.5 GB RAM. A public `*.up.railway.app` domain is included. **Custom domains are not included.**
- On the Free plan, services run serverless: they **sleep after 5 to 10 minutes without outbound traffic** and wake on the next request. A sleeping service incurs no compute charges. If the monthly $5 is used up, services stop until the next billing cycle or until you upgrade.
- **Hobby:** **$5/month**, which includes $5 of usage. Services are always-on. Usage above $5 in a cycle is billed; unused included usage does not roll over. Custom domains are available.

---

## After the site is live — verify

Replace `YOUR_URL` with `https://<service>.onrender.com` or `https://<service>.up.railway.app`:

```bash
curl -sS "$YOUR_URL/healthz"
# expect: ok

curl -sS "$YOUR_URL/kalshi/markets?series_ticker=KXBTCD&status=open&limit=1"
# expect: JSON with a markets array (or an empty list if nothing is open)
```

Then open `YOUR_URL` in a browser. Kalshi prices should load through the same-origin proxy. On a Render Free instance, the first request after idle may take about a minute.

If `/healthz` works but `/kalshi/...` fails, check the host's logs. The proxy only allows GET requests whose path after `/kalshi/` is `events`, `markets`, or `series` (and optional safe subpaths). It does not add API keys; it only forwards public market data.

## Start command and environment (both hosts)

| Setting | Value |
| --- | --- |
| Start command | `node server.js` |
| Environment variables | None to set. `PORT` is provided by the host. |
| Health check | `GET /healthz` → `200 ok` |
| Bind address | `0.0.0.0` (already set in `server.js`) |

## Not financial advice

KalshiBTC estimates settlement probabilities for research and personal use. It is not financial advice, and it is not affiliated with Kalshi.


## Stats data cache
The server builds a 368-day endings cache from Coinbase on every start (host disks are ephemeral): ~40 s for the 15-minute approximation, ~10 minutes for exact 1-minute endings. No configuration is needed; set `DATA_DIR` to a persistent volume to keep it across restarts. Market-type thresholds are frozen constants in `js/regime.js` (see README).
