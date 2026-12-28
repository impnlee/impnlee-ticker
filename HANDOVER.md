# impnlee Broadcast Ticker project notes

Read this first when you open the project on another computer or in a new chat.

## What it is

A small Node.js server that turns RSS feeds, local headlines, stock market
quotes and weather into a text ticker for OBS, CasparCG and vMix. No
dependencies. Node 18 or newer.

## Start it

- Windows: double-click `start-ticker.cmd`.
- Any system: `node server.js`.
- Windows, stop the running server: double-click `stop-ticker.cmd`. It reads the port from `config.json`, then tries 8789 and 5678. On each port it finds the `node.exe` process that listens and runs `server.js`, and stops it. A running server on another free port is not found.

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
| `/control` | Settings, feeds, local headlines, output files. |
| `/api/headlines` | JSON for the page and for other tools. |
| `/api/health` | `{ ok, bootId, version }` with HTTP 200. The monitor checks it to see that the server is alive. |
| `/api/events` | Server-sent events. The ticker page keeps this open and fetches when the server says the list changed. |
| `/api/restart` | `POST` starts a new server process and stops the old one. |
| `/api/update` | `GET` checks GitHub for the newest release. `?force=1` skips the 5 minute cache. |
| `/api/update/install` | `POST` downloads and installs the newest release, then restarts the server. |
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
- `separatorImage` – the shared PNG, JPEG, GIF, WebP or SVG that replaces
  the separator text on the ticker page. The control page writes the file to
  `public/separator/` and saves the path in `config.json`. An empty value
  means the text separator is used.
- `breakingSeparatorImage`, `manualSeparatorImage`, `marketsSeparatorImage`,
  `weatherSeparatorImage` – optional separator images for breaking news,
  local headlines, stock market headlines and weather headlines. Breaking
  news uses the built-in `public/brand/breaking.svg` badge when its image is
  empty. The other groups use `separatorImage` when empty. RSS feed items use
  only `separatorImage`.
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
- `maxItems` (1–100, default 100), `refreshSeconds` (15–3600, default 300), `autoUpdate`, `manualSource`, `breakingEnabled`, `breakingHeadlines`, `manualHeadlines`, `customHeadlines`, `feeds`. `autoUpdate` is on unless it is `false`; an older `config.json` with no field is on. `customHeadlines` holds `{ id, title, image, enabled }` entries: the second manual list. Each headline has its own separator image and a show switch (`enabled`, on unless `false`).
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
  Started with no `TICKER_WORKER` in the environment, it is only the monitor
  (`lib/supervisor.js`); it starts the server as a child process with
  `TICKER_WORKER=1`. The worker reports its port with an IPC message, and the
  monitor asks `/api/health` every 10 seconds. After 3 failed checks, or 30
  seconds without a port, it stops the worker and starts a new one.
  `OUTPUT_FILES` is the one list of output files. The writer, the `/out` links
  and the control page all use it. To add a file, add one line there and write
  it in `writeOutputs()`.
- `lib/feed.js` – fetch and parse RSS and Atom. No dependencies.
- `lib/headlines.js` – `collectHeadlines(config)`, returns breaking, manual and
  custom lines and one report per feed.
- `lib/http.js` – `fetchJson()` with a 15-second timeout. Error text leaves out
  the request URL, so an API key in a query string does not reach a page or a log.
- `lib/template.js` – `fillUrl()` and `fillFormat()` for custom source URLs
  (`{symbol}`, `{location}`, `{key}`) and JSON field paths.
- `lib/markets.js` – `collectMarkets(markets)` for Yahoo Finance and custom
  JSON. One failed symbol does not stop the others.
- `lib/weather.js` – `collectWeather(weather)` for WeatherAPI.com, Open-Meteo
  and custom JSON. Open-Meteo names are turned into coordinates with its
  geocoding service. One failed location does not stop the others.
- `lib/supervisor.js` – the monitor. It starts the worker again when it exits
  or stops answering. A crash waits 1 second, then longer after each quick
  crash (up to 15 seconds). A requested restart starts in 300 ms on the same
  port. Exit code 75 means "start a new process" (`restartServer()` closes the
  port, then exits with 75). Exit code 2 means a settings problem:
  the monitor stops too, so a bad `config.json` does not make a loop. The
  `TICKER_MONITOR_INTERVAL_MS`, `TICKER_MONITOR_TIMEOUT_MS` and
  `TICKER_MONITOR_FAILS` values are for local tests only.
- `lib/update.js` – update check and install. `checkForUpdate(version)` reads
  `https://api.github.com/repos/impnlee/impnlee-ticker/releases/latest` and the
  `ticker-v<tag>.zip` asset. `installUpdate(projectDir, release)` downloads the
  zip to a temp folder, unpacks it with `tar.exe` or PowerShell on Windows, or
  `unzip` then `tar` on other systems, and copies the files over the project.
  It never copies `config.json`, `out/`, `dist/`, `node_modules/`,
  `public/separator/`, `.git/` or `.freebuff/`. It checks that the `package.json`
  in the zip has the release version before it copies anything. The file
  `installed-files.json` lists the files that the installed version shipped.
  Each release zip holds its list, and `applyUpdate()` writes the new list
  after each update. After the copy, `applyUpdate()` removes the old program
  files that the new zip does not have: files in the old list, except
  protected paths. A file that is not in the old list, for example your own
  `.cmd` or notes file in the top folder, stays. When `installed-files.json` is
  missing or not valid, a file in the top folder stays, and only files under
  `lib/` and `public/` can go. A folder under `lib/` or `public/` goes when it
  becomes empty. It never removes `config.json`, `out/`, `dist/`,
  `node_modules/`, `public/separator/`, `.git/`, `.freebuff/`,
  `autostart-node.txt`, `installed-files.json`, or any other folder and its
  files. The result has `files` (copied) and `removed`.
  `TICKER_RELEASES_URL` replaces the release API address, for local tests only.
- `public/` – the ticker page and the control page. No build step.
  `public/brand/mark.webp` is the impnlee logo from impnlee.com. The control
  page shows it with the "impnlee" wordmark in the top bar and the footer.
  The wordmark uses Space Grotesk, bundled as
  `public/brand/space-grotesk-latin.woff2` (the font file from impnlee.com).
  `public/style.css` reads the colors, sizes and separator space as CSS
  variables (`--text`, `--sep`, `--item-size`, `--sep-size`, `--sep-gap`),
  set by `ticker.js`.
  The `transparent` class on `body` removes the background.

## Behaviour to keep

- Breaking news and everything else follow one rule: when `breakingEnabled` is `true`, only breaking headlines show. `collectHeadlines()` returns an empty manual list, an empty custom list and no feeds when breaking is on, so the ticker, the output files and the cached list all show only breaking items. When `breakingEnabled` is `false`, the full order returns: breaking headlines first, then local headlines (`manualHeadlines`, the LOCAL HEADLINES section), then OTHERS (`customHeadlines`), then weather, then stock market, then RSS feeds.
`breakingEnabled` is on unless it is `false`; an older `config.json` with no field is on. When
  it is `false`, `collectHeadlines()` returns no breaking items, so the ticker
  and the output files leave them out, but `config.json` keeps
  `breakingHeadlines`. The ticker page
  shows no source labels; `manualSource` only goes to the JSON and CSV files.
  Every headline is stored and shown in uppercase: `normaliseConfig()` uppercases
  manual, custom and breaking titles on save, `refresh()` uppercases every
  item title from every source before it goes into `state.items`, and the
  control page uppercases titles on collect and with `input.headline-text`
  CSS while typing.
  Breaking items have `group: "breaking"` (`lib/headlines.js`), and show as bold red text (`#ff3131`, weight 700): `public/style.css` uses
  `.item.group-breaking .title`, and `ticker.js` adds `group-<name>` to the
  item class. They use `breakingSeparatorImage`, or the built-in
  `/brand/breaking.svg` badge when it is empty. `?sep=` still forces the text
  separator for every group.
- In `config.json`, `manualHeadlines` holds `{ title }` objects. A plain
  string is still accepted. Older `image` fields are dropped on the next
  save. `lib/headlines.js` sets `group: "manual"` on each manual item, and
  `server.js` sets `group: "markets"` or `group: "weather"` on source items.
  RSS feed items have no group. The ticker and preview use the group to pick
  the separator image.
- `customHeadlines` entries in `lib/headlines.js` give `group: "custom"` and
  an `image` field on the item. `ticker.js` uses `item.image` first, then the
  group image, then the shared image. Hidden headlines (`enabled: false`) stay
  in `config.json` and are left out of the list. The section switches on the
  control page (breaking news, weather, stock market, and the show switch on
  each custom headline) are toggle switches (`label.switch`), not checkboxes.
- Uploaded images never go into git: `public/separator/` is in `.gitignore`.
  The built-in breaking badge `public/brand/breaking.svg` is tracked.
- The control page uploads the shared image as `public/separator/sep.<ext>`
  (`POST /api/separator-image`), the breaking news image as
  `public/separator/breaking-sep.<ext>` (`?kind=breaking`), the manual image as
  `public/separator/manual-sep.<ext>` (`?kind=manual`), the stock market image
  as `public/separator/markets-sep.<ext>` (`?kind=markets`), and the weather
  image as `public/separator/weather-sep.<ext>` (`?kind=weather`). An upload
  saves the matching config value at once.
- Image files are removed when they are replaced or removed. `DELETE` on
  `/api/separator-image` with no kind, or with `?kind=breaking`, `manual`,
  `markets` or `weather`, clears the matching config value and deletes its
  `sep.*`, `breaking-sep.*`, `manual-sep.*`, `markets-sep.*` or
  `weather-sep.*` files. A custom headline image goes to
  `public/separator/custom-headline-<id>.<ext>` through
  `POST /api/headline-image?id=<id>`; `DELETE` on the same path clears it.
  The endpoint saves config and refreshes at once. `usedSeparatorFiles()`
  also reads `customHeadlines`, so a headline image stays while its entry
  points to it. Every upload,
  image removal and save runs `deleteUnusedSeparatorFiles()` to clear old files
  such as `headline-*`.
- Headline order: breaking news first, then local headlines, then OTHERS, then weather,
  then stock market, then RSS feeds.
- `public/control-guard.js` loads after `control.js` on the control page. It
  checks that `/api/headlines` holds the group image fields before an
  upload or removal of a breaking news, manual, stock market or weather image. An older server
  process ignores `?kind=` and saves every upload as the shared
  `separatorImage`, so the guard stops group image changes with a restart
  message until the server runs the new code. After an update, restart the
  ticker server before you change a group separator image.
- All headlines use the same `separator`, `separatorGap`, `separatorColor`
  and `separatorSize` settings. Breaking news uses `breakingSeparatorImage`
  (or the built-in badge), local headlines use `manualSeparatorImage`,
  stock market items use `marketsSeparatorImage`, and weather items use
  `weatherSeparatorImage`. Each falls back to `separatorImage` when empty.
  RSS feed items use only `separatorImage`.
- A feed that fails shows its saved items from `out/cache.json`. A market or
  weather source does the same. `cache.json` holds `feeds` and `sources`.
- The cache and output files are written when the list has at least one
  headline. A source that fails keeps its saved items in the cache.
- `payload()` has `feeds` (one report per feed) and `sources` (one report per
  market or weather source). Reports hold counts and error text only, never URLs
  with keys.
- Headlines are added in this order: breaking news, local headlines, OTHERS, weather, stock market, RSS feeds. Duplicate titles are removed, case-insensitive, before `maxItems` is applied.
- `POST /api/restart` asks the monitor to start a new server process with the same folder and environment, on the same port. The old process closes its port and connections first, then exits with code 75. If it does not close its port and connections within 5 seconds, the log says so and it exits with code 1. Without a monitor (a worker started by hand with `TICKER_WORKER=1` and no IPC channel), the old process starts the new one itself. The new process does not fall back to another port: if that port is in use, it logs `restart failed` and exits with code 1, and the monitor tries again. The control page has a Restart ticker button. It waits for `/api/address` to return a new `bootId`, so an old server that still answers does not look like a restart. Under autostart, the new process keeps `TICKER_LOG`, so it still writes `out/server.log`.
- Update: `VERSION` comes from `package.json` `version`. `GET /api/update` keeps its answer (good or bad) for 5 minutes; `force=1` checks again. `POST /api/update/install` returns `{ ok, version, bootId }` with `connection: close`, then calls `restartServer()`. If the install fails, it returns 400 with `{ error }` and changes nothing. The log line says how many files were copied and how many old files were removed.
- Auto update: `scheduleAutoUpdate()` runs `autoUpdateTick()` 1 minute after start and then every 6 hours. It skips when `autoUpdate` is `false`, when an update or a restart is in progress, or when no new version with a zip is there. On a new version it runs `runUpdate()`, then `restartServer()`. Failures go to the log as `auto update failed`.
- The release workflow `.github/workflows/release-zip.yml` fails when the pushed tag is not `v` plus `package.json` `version`. Change `package.json` first, then tag.
- Update check and auto update use the public GitHub API, 60 requests an hour per address without a token. The 5 minute cache and the 6 hour timer stay well below that.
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
- `stop-ticker.cmd` stops the monitor of the listening server first, then the server. So the monitor does not start the server again after the stop. `SIGTERM` to the monitor stops both, the monitor and its worker.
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
`config.json`, `out/` and `dist/`. The workflow also writes
`installed-files.json`, a list of the shipped files, and puts it in the zip.
The workflow then attaches the zip to the release, and makes the release if it
is missing. You do not need a temporary branch.

## Ideas not built

- Paging for the list style.
