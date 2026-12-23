# Ticker project notes

Read this first when you open the project on another computer or in a new chat.

## What it is

A small Node.js server that turns RSS feeds, manual headlines, stock market
quotes and weather into a text ticker for OBS, CasparCG and vMix. No
dependencies. Node 18 or newer.

## Start it

- Windows: double-click `start-ticker.cmd`.
- Any system: `node server.js`.

Then open `http://127.0.0.1:8789/control`.

On Windows, use `start-ticker.cmd` and not a plain `node server.js` when the
phone must reach the page. Some tools set `NODE_OPTIONS` with a file
(`node-loopback.cjs`) that forces the server back to `127.0.0.1`. The script
clears that variable. The server prints `bound to <address>:<port>` so you can
see the real address.

## Pages and links

| Link | What it does |
| --- | --- |
| `/` | The ticker page. Use it in OBS and CasparCG. |
| `/control` | Settings, feeds, manual headlines, output files. |
| `/api/headlines` | JSON for the page and for other tools. |
| `/api/events` | Server-sent events. The ticker page keeps this open and fetches when the server says the list changed. |
| `/out/ticker.txt` | Plain text, one line, joined by the separator. |
| `/out/ticker.json` | One object per headline. |
| `/out/ticker.csv` | Table: title, source, link, published. |
| `/out/cache.json` | The saved list that survives a restart. |

URL options for the ticker page: `?style=ticker|list`, `?sep=...`
(this forces the text separator), `?speed=...`, `?refresh=...`.

## Settings

`config.json` holds the settings. The control page writes this file. Git
ignores it, so the live settings stay out of commits.

`config.example.json` is the shipped default and is tracked. A fresh clone has
no `config.json`; `ensureConfig()` in `server.js` copies the example before the
settings are read. Keep the two files in step when you add a setting.

A bad settings file stops the server at start with two lines from
`stopWithSettingsError()`. They name the file and say what to do: restore the
example, fix the JSON, or delete the file so the next start makes a new one.
`loadStartupConfig()` uses the same path, so no raw JSON or file error reaches
the console alone. The lines also go to `out/server.log` under the autostart.

- `port`, `host` – where the server listens. The default port is 8789.
- `style` – `ticker` or `list`.
- `separator` – text between headlines, up to 12 characters.
- `separatorImage` – a PNG, JPEG, GIF, WebP or SVG that replaces the
  separator text on the ticker page. The control page writes the file to
  `public/separator/` and saves the path in `config.json`. An empty value
  means the text separator is used.
- `fontColor`, `separatorColor` – colors on the ticker page. Only a full
  `#rrggbb` value is kept; anything else gets the default.
- `fontSize`, `separatorSize` – text sizes in px, 10–120 and 8–120.
- `separatorGap` – space in px on each side of the separator, 0–200. The
  default is 32. The ticker page shows it as the CSS variable `--sep-gap`.
- `transparentBackground` – `true` clears the bar background, the top and
  bottom lines and the red left bar. Use it in OBS.
- `csvByteOrderMark` – `true` puts a byte-order mark (BOM) at the start of
  `ticker.csv`, so Excel shows letters such as `é` and `ü`. The default is
  `false`, because some tools read the mark as part of the first title.
- `maxItems`, `refreshSeconds`, `manualSource`, `manualHeadlines`, `feeds`.
- `markets` – stock market headlines. `enabled`, `provider` (`yahoo` or `custom`), `symbols` (`{ symbol, name }`), `apiKey`, `customUrl`, `customFormat`.
- `weather` – weather headlines. `enabled`, `provider` (`weatherapi`, `open-meteo` or `custom`), `mode` (`realtime` or `forecast`), `forecastDays` (1–3), `units` (`metric` or `imperial`), `apiKey`, `locations` (`{ query, name }`), `customUrl`, `customFormat`.
- `outputDir` – folder for the four output files. Default `out`.

API keys stay in `config.json`. `redactSource()` removes `apiKey` and adds
`apiKeySet`; `publicConfig()` uses it for markets and weather. A blank key field keeps the saved key.
`clearApiKey: true` removes it. A custom URL uses `{key}`, and the server
replaces the key with `{key}` if it finds the key inside a URL or format.
`cache.json` stores only items, never keys.

`host` is kept by the settings check and cannot be changed from the page. An
older `config.json` may still hold `accessKey`. The server ignores it and drops
it on the next save.

## Code map

- `server.js` – all routes, refresh and merge logic, cache, CSV writer.
  `OUTPUT_FILES` is the one list of output files. The writer, the `/out` links
  and the control page all use it. To add a file, add one line there and write
  it in `writeOutputs()`.
- `lib/feed.js` – fetch and parse RSS and Atom. No dependencies.
- `lib/headlines.js` – `collectHeadlines(config)`, returns manual lines and one
  report per feed.
- `lib/http.js` – `fetchJson()` with a 15-second timeout. Error text leaves out
  the request URL, so an API key in a query string does not reach a page or a log.
- `lib/template.js` – `fillUrl()` and `fillFormat()` for custom source URLs
  (`{symbol}`, `{location}`, `{key}`) and JSON field paths.
- `lib/markets.js` – `collectMarkets(markets)` for Yahoo Finance and custom
  JSON. One failed symbol does not stop the others.
- `lib/weather.js` – `collectWeather(weather)` for WeatherAPI.com, Open-Meteo
  and custom JSON. Open-Meteo names are turned into coordinates with its
  geocoding service. One failed location does not stop the others.
- `public/` – the ticker page and the control page. No build step.
  `public/style.css` reads the colors, sizes and separator space as CSS
  variables (`--text`, `--sep`, `--item-size`, `--sep-size`, `--sep-gap`),
  set by `ticker.js`.
  The `transparent` class on `body` removes the background.

## Behaviour to keep

- Manual headlines come first. The ticker page shows no source labels;
  `manualSource` only goes to the JSON and CSV files.
- In `config.json`, `manualHeadlines` holds `{ title, image }` objects. An
  empty `image` uses the shared separator. A plain string is still accepted
  and becomes `{ title, image: "" }` on the next save. The control page
  uploads a headline image as `public/separator/headline-<id>.<ext>` (route
  `POST /api/separator-image?name=<id>`), and the ticker shows it after that
  headline.
- Uploaded images never go into git: `public/separator/` is in `.gitignore`.
- Image files are removed when they are no longer used:
  `DELETE /api/separator-image?image=/separator/x.png` deletes one file, the
  control page calls it when you remove an image or delete a headline, and
  every save runs `deleteUnusedSeparatorFiles()` to clear the rest.
- Headline order: manual headlines first, then feeds, then stock market, then
  weather.
- All headlines use the same `separator`, `separatorImage`, `separatorGap`,
  `separatorColor` and `separatorSize` settings. Stock market and weather items
  have no own image; only manual headlines can carry one.
- A feed that fails shows its saved items from `out/cache.json`. A market or
  weather source does the same. `cache.json` holds `feeds` and `sources`.
- The cache and output files are written when the list has at least one
  headline. A source that fails keeps its saved items in the cache.
- `payload()` has `feeds` (one report per feed) and `sources` (one report per
  market or weather source). Reports hold counts and error text only, never URLs
  with keys.
- Duplicate titles are removed, case-insensitive, before `maxItems` is applied.
- The settings are open. The server has no password.

## Known limits

- The ticker is a web page. vMix reads the output files.
- The ticker page fetches at once when a refresh or a save ends, because
  `refresh()` and the image routes call `notifyClients()`. The timer is only
  a backup. Each open page holds one connection to `/api/events`.
- `writeEvent()` drops a page that is ended or destroyed, and each event
  stream has an `error` handler. So a closed page cannot break the server.
- The control page opens `/api/events` too. `syncSettings()` reads the settings
  again. `settingsSignature()` compares them with the form, so a refresh that
  keeps the settings does not touch it. It refills the form only when they
  differ, and only when the page has no unsaved edit.
  Then it asks the user to reload, because a refill would lose their typing.
  A save puts the saved values in the fields it already has (`applySavedSettings()`),
  so a clamped value shows and the caret stays. A page load or a save from
  another page still rebuilds the rows (`fill()`).
  An event within 2 seconds of this page's own save is not ignored for good.
  The page waits until that window ends, then reads the settings again, so a
  save from another page in that window still shows.
  If an event comes in while `syncSettings()` is reading, `syncPending` makes
  it read once more when that read ends, so the newest change always shows.
- An image upload or removal saves the settings at once, so
  `rememberSavedSettings()` reads them again and clears `dirty` unless other
  fields still hold unsaved edits.
- On the network, anyone who opens the control page can change the settings.
- Windows Firewall needs an inbound rule for the port. Older notes named a
  rule `Ticker server 8080`. The ticker now uses 8789, so add a rule for TCP
  8789 and TCP 5678, all profiles.
- `startServer()` tries the chosen port (8789 by default), then 5678, then any
  free port (0), so a busy machine still starts. When it falls back, the log
  says so and notes that the firewall must open the new port before a phone
  can reach the controls.

## Release

Push a tag, for example `git push origin v1.4.0`. The workflow
`.github/workflows/release-zip.yml` runs on every tag that starts with `v`. It
makes `ticker-<tag>.zip` from the files in the checkout. The zip leaves out
`config.json`, `out/` and `dist/`. The workflow then attaches the zip to the
release, and makes the release if it is missing. You do not need a temporary
branch.

## Ideas not built

- Paging for the list style.
