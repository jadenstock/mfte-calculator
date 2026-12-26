# MFTE calculator

Static site for mftecalculator.com: `index.html` plus `web/`. No build step. Hosted on GitHub Pages from `main`, so a push to `main` publishes.

- Run locally: `python3 -m http.server 8000`
- Settings (GoatCounter URL, Web3Forms key): `web/config.js`
- `web/data/limits.json`: income and rent limits, published yearly around May. The script that built it is lost; each row names its source.
- `web/data/properties.json` and `property_sources.json` (the dates shown on the page): never edit by hand. Rebuild with `pip install pdfplumber && python3 scripts/refresh_properties.py`. Seattle puts a date in its map's address, so look for a newer one each time.
- Shoreline blocks scripts. Download its brochure in a browser, then run `scripts/import_shoreline.py` before the refresh.
- Only publish contact details from an official list or the building's own website. The first version guessed websites by searching addresses, and got spam.
- Keep asset paths relative, so the site works on both the custom domain and `github.io/mfte-calculator`.
- Keep the page title, canonical URL and content stable: most visitors come from Google.
- `scripts/find_contacts.py` finds contact pages and leasing emails on buildings' own sites (saved in `website_contacts.json`). Run it, then `refresh_properties.py`.
- The map is Leaflet with OpenStreetMap tiles, loaded from a CDN when it scrolls into view. `scripts/locate.py` finds coordinates.
- Page order: calculator, results, properties, feedback, then program details, data dates and notes.
- When `web/*.js` or `styles.css` changes, raise the `?v=` number in `index.html` so browsers fetch the new files.
- Never send the income or household size people enter to tracking or feedback.

Events: `calculator-used`, `properties-browsed` (changed the area or clicked show more), `property-contact` (website or phone click), `map-used` (clicked a pin), `message-drafted` (email opened or text copied), `helpful-yes`, `helpful-no`, `feedback-sent`. Kept short on purpose.
