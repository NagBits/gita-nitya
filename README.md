# Gita Nitya — Daily Bhagavad Gita Knowledge & Practice

A serene, mobile-friendly Progressive Web App (PWA) for daily Bhagavad Gita study, Sanskrit word-by-word meanings, guided practice lessons, pranayama breathing & 108-bead mantra japa, private reflection journaling, Google Sign-In profiles, and daily reminders.

## Features
- **21 curated Bhagavad Gita shlokas** with accurate Devanagari, IAST transliteration, clickable Sanskrit glossary, commentary, comprehension checks, daily exercises, and reflection prompts.
- **3 seven-day learning paths** (*Equanimity & Clarity*, *Mastering the Restless Mind*, *Truth, Courage & Trust*).
- **Breath & Mantra studio** with animated breathing pacer (`4-4-4-4`, `4-2-6`, `4-7-8`), optional singing-bowl chime, and 108-bead Japa counter.
- **Mobile-first PWA** (`manifest.webmanifest` + `sw.js` + app icons) installable on iOS and Android home screens with offline app-shell caching.
- **Daily reminder notifications** with configurable time, test notification, missed-today catch-up, and recurring **`.ics` Calendar export** for guaranteed OS-level daily phone alerts even when the browser is closed.
- **Google Sign-In** (Google Identity Services) with dedicated per-account local profiles and Vercel serverless config (`/api/config`).

## Run Locally
```bash
python3 -m http.server 8000 --bind 127.0.0.1
```
Open **http://127.0.0.1:8000** (use `http://`, not `https://`).

## 1. Set Up Google Sign-In
1. Go to [Google Cloud Console → APIs & Credentials](https://console.cloud.google.com/apis/credentials).
2. Configure the **OAuth consent screen** (External, add your email as a test user while testing).
3. Create **Credentials → OAuth client ID → Web application**.
4. Add **Authorized JavaScript origins**:
   - `http://localhost:8000`
   - `http://127.0.0.1:8000`
   - `https://<your-vercel-domain>.vercel.app`
5. Copy the **Client ID** (`*.apps.googleusercontent.com`).
   - On **Vercel**: add it as environment variable `GOOGLE_CLIENT_ID`. (Served automatically by `/api/config`.)
   - **Locally**: click **Sign in** in the header and paste it in the config field.

## 2. Push to GitHub
```bash
git remote add origin https://github.com/<your-username>/gita-nitya.git
git push -u origin main
```

## 3. Deploy to Vercel
1. Import the GitHub repository in [Vercel](https://vercel.com/new).
2. Framework preset: **Other** (static site + `/api/config` serverless function, zero build step).
3. Add environment variable: `GOOGLE_CLIENT_ID=<your-client-id>.apps.googleusercontent.com`.
4. Click **Deploy**, then add the live `https://...vercel.app` URL to your Google OAuth Client ID's **Authorized JavaScript origins**.

> **Privacy note:** Reflections, streaks, and bookmarks are stored locally in your browser (scoped separately per Google account when signed in) with one-click JSON backup and Markdown journal export. No third-party database is required.
