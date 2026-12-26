# MFTE calculator

Static site for mftecalculator.com: `index.html` plus `web/`. No build step. Hosted on GitHub Pages from `main`, so a push to `main` publishes.

- Run locally: `python3 -m http.server 8000`
- Settings (GoatCounter URL, Web3Forms key): `web/config.js`
- Data: `web/data/limits.json` (income and rent limits) and `web/data/properties.json`. The scripts that first generated these are lost; each row names its source.
- Keep asset paths relative, so the site works on both the custom domain and `github.io/mfte-calculator`.
- Keep the page title, canonical URL and content stable: most visitors come from Google.
- Never send the income or household size people enter to tracking or feedback.

Events: `calculator-used`, `properties-opened`, `properties-show-more`, `property-website: NAME`, `property-phone: NAME`, `property-source: NAME`, `program-link: NAME`, `helpful-yes`, `helpful-no`, `feedback-sent`.
