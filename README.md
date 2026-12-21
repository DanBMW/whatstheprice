# What's The Price? (whatstheprice.co.uk)

The car price guessing game, on its own domain since 21 December 2026 (it used to be
dan-sells.co.uk/price-it.html, which now forwards here and carries players' points across).

- `index.html`, `price-it.js`: the game. `price-it-stock.js`: the forecourt cars.
- Car data, share cards and the stock feed still come from dan-sells.co.uk
  (`automation/*.json`, `price-it-cards/`), updated by Dan's automations there.
- Firebase (forecourt-1b6bc, `pi/`), the rules and the admin/approvals page
  (dan-sells.co.uk/price-it-admin.html) stay in the DanSellsCars repo, as do the emails
  (`scripts/price-it-mail.js`).
- Short links: `/mycar`, `/hilo`, `/more`, `/beat/?c=` (score challenges).
- Testing: set `const TEST = true;` at the top of `price-it.js` locally, never commit it.
