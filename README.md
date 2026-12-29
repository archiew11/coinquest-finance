# CoinQuest — Personal Finance Studio

A mobile-first, privacy-first personal finance web app & iPhone PWA built for `My_Finance_Tracker`, featuring **4 live-switchable artistic themes** and Looker Studio–style interactive drill-downs.

## Highlights

- **4 Artistic Worlds (switch anytime in 1 tap)**:
  - **Ghibli Meadow** — sunlit watercolor parchment, sage greens, floating clouds, serif headers.
  - **Pixel RPG Ledger** — 16-bit JRPG dialogue panels, pixel borders, `BUDGET HP` bars, `GOLD EARNED / SPENT`.
  - **Anime Manga Pop** — bold cel-shaded ink frames, halftone texture, electric pink/cyan/yellow callouts.
  - **Clean Studio** — calm warm-stone editorial look inspired by your original Looker Studio report.
- **Interactive Cross-Filtering & Drill-Downs**:
  - Click any **Category slice** on the donut (or legend) to inspect every transaction in that category and filter the timeline.
  - Click any **Date** on the Daily Expense Area/Bar chart to immediately view every receipt from that day.
  - Click any **Card / Payment Method** or **Budget bar** to cross-filter the whole dashboard.
- **Exact `My_Finance_Tracker` Formulas**:
  - Matches your Looker Studio Income, Gross Expense, and Net Expense totals to the exact cent.
  - Matches your `Budgets` tab rules (net of paybacks, excludes foreign-currency & PASMO, applies your HK$500 monthly Uber allowance) — with a 1-tap toggle to compare against Raw Spend.
- **100% Private on GitHub Pages**:
  - Zero personal data is stored in the hosted code (`private-exports/` is `.gitignore`'d).
  - Imported data stays locally in your browser's `localStorage` on your Mac and iPhone.

---

## 1. Preview Locally Right Now

```bash
cd /Users/archiew/.gemini/antigravity/scratch/finance-quest-app
python3 -m http.server 8765
```

Then open `http://localhost:8765` and import `private-exports/my-finance-tracker-bundle.json` (which contains your current Oct–Dec 2026 transactions + December budgets).

---

## 2. Host Free on GitHub Pages (for iPhone Access Anywhere)

1. Create a new repository on GitHub (e.g. `coinquest-finance`).
2. Push this folder (`.gitignore` ensures `private-exports/` is **never** committed):
   ```bash
   cd /Users/archiew/.gemini/antigravity/scratch/finance-quest-app
   git init
   git add .
   git commit -m "Initial CoinQuest finance studio"
   git branch -M main
   git remote add origin https://github.com/<your-username>/coinquest-finance.git
   git push -u origin main
   ```
3. In GitHub: **Settings → Pages → Source: Deploy from a branch → `main` / `/ (root)` → Save**.
4. Open `https://<your-username>.github.io/coinquest-finance/` on your **iPhone Safari**, then tap **Share → Add to Home Screen** to install it as an app icon!

---

## 3. Set Up 1-Tap Live Sync from Google Sheets (Recommended for iPhone)

1. Open **My_Finance_Tracker** in Google Sheets → **Extensions → Apps Script**.
2. Paste `apps-script/Code.gs` and replace `CHANGE_ME_TO_A_PRIVATE_PASSPHRASE` with your own secret token.
3. Click **Deploy → New deployment → Web app**:
   - **Execute as:** Me
   - **Who has access:** Anyone *(requests without your secret token are rejected)*
4. Copy the Web App URL, open **Data & Sync** inside CoinQuest on your iPhone/Mac, paste the URL + token, and tap **Save & Sync Now**. From then on, tap **↻** in the header whenever you want fresh data!
