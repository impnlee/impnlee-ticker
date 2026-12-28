# impnlee Broadcast Ticker

News ticker for OBS, CasparCG and vMix. It shows local headlines, RSS feeds, stock market quotes and weather. It uses only Node's built-in modules, so there is nothing to install.

## Start

Double-click `start-ticker.cmd`, or run `node server.js`.

`node server.js` starts a monitor process. The monitor starts the server as a child process. If the server crashes, exits, or stops answering the health check, the monitor starts it again. A restart from the control page or an update also goes through the monitor. If `config.json` has a problem, the server stops and the monitor stops with it, so it does not loop.

To stop the server, double-click `stop-ticker.cmd`. It finds the ticker server and its monitor by the port the server listens on (the port in `config.json`, then 8789 and 5678) and stops both. If the server uses another free port, stop it in Task Manager.

The server uses port 8789. If that port is busy, it uses port 5678. If both are busy, it uses any free port. The log tells you the port it used.

- Ticker page: `http://127.0.0.1:8789/`
- Control page: `http://127.0.0.1:8789/control`

The control page has no password. Anyone who can open it can change the settings. Keep the port closed on networks you do not trust.

## Phone and other computers

Use the computer's address and the port the server uses. The control page shows the links.

- On the same network: `http://192.168.100.120:8789/control`
- On Tailscale: `http://100.82.184.97:8789/control`

The Windows Firewall must open port 8789, and port 5678 as well. Add an inbound rule for TCP on both ports, all profiles.

## Start at logon

- `install-autostart.cmd` makes the task `Ticker server`. It starts the ticker at logon with no window and writes `out/server.log`.
- `stop-ticker.cmd` stops the running server, also when the task started it. The task stays installed, so the server starts again at the next logon. Run `uninstall-autostart.cmd` to remove the task.
- `check-autostart.cmd` says if the task points at a file that exists. Run it after you move the folder.
- `uninstall-autostart.cmd` removes the task.

About the log: it rotates at 5 MB. The old file is kept as `out/server.log.old`.

## Output files

These files are in `out/` and are made for the vision mixers:

- `out/ticker.txt` - plain text for vMix
- `out/ticker.json` - items with title, source, link and time
- `out/ticker.csv` - the same items as CSV
- `out/cache.json` - the last good headlines, used when a feed or source is down

The control page shows the full path of each file and has an Open button.

The control page has a Restart ticker button. It starts the server again with the same settings. Use it after you update the files.

The ticker page updates at once when you save or press Refresh now. It also checks again every 300 seconds, or every `refresh` seconds from its URL.

A second control page shows a save from another page at once. A refresh that does not change the settings leaves the page as it is. If you have unsaved edits, it asks you to reload.

The ticker page shows no source labels. The JSON and CSV files keep the source field.

## Settings

Your settings live in `config.json`. Git does not track this file, so your live settings never go into a commit.

`config.json`, `out/` and `public/separator/` are not in git or in the release zip. When you move the ticker to a new folder or computer, copy all three.

A fresh clone has no `config.json`. On the first start the server copies `config.example.json` to `config.json`. Change that file by hand before the first start, or use the control page:

- `port` and `host`
- `feeds` (name, URL, number of items) - RSS feed headlines. They come last, after the weather and stock market headlines.
- `markets` - stock market headlines after the weather headlines and before the RSS feed items. `enabled` turns the source on. `provider` is `yahoo` or `custom`. `symbols` is a list of `{ "symbol": "^GSPC", "name": "S&P 500" }`; the name is optional. Yahoo Finance needs no key, but its quote service is unofficial and can change. For `custom`, set `customUrl` with `{symbol}` and `{key}`, and `customFormat` with `{name}`, `{symbol}` and JSON field paths such as `{data.price}`. `apiKey` is optional.
- `weather` - weather headlines after the local headlines and before the stock market headlines. `enabled` turns the source on. `provider` is `weatherapi`, `open-meteo` or `custom`. `mode` is `realtime` or `forecast`. `forecastDays` is 1–3. `units` is `metric` or `imperial`. `locations` is a list of `{ "query": "London", "name": "London" }`; `query` can be a city name or latitude and longitude such as `51.51,-0.13`, and the name is optional. WeatherAPI.com needs an `apiKey`; the free plan gives 100,000 calls a month and a 3-day forecast. Open-Meteo needs no key; credit Open-Meteo.com (CC BY 4.0). For `custom`, set `customUrl` with `{location}` and `{key}`, and `customFormat` with `{name}`, `{location}` and JSON field paths.
- `breakingEnabled` - `true` shows breaking news headlines and hides all other headlines. Set it to `false` to show the full ticker. They stay saved in `config.json`. The default is `true`.
- `breakingHeadlines` - breaking news headlines. They come first, in bold red text, before the local headlines. A breaking headline is `{ "title": "Text" }`.
- All headlines are uppercase: manual, custom, breaking, weather, stock market and RSS feed titles. The server stores and writes them in uppercase, and the control page shows them in uppercase while you type.
- `manualHeadlines` and `manualSource`. These are the LOCAL HEADLINES section. A local headline is `{ "title": "Text" }`. Plain text still works.
- `customHeadlines` - the OTHERS section, the second local list. These come after `manualHeadlines`, before the weather headlines. An entry is `{ "id": "...", "title": "Text", "image": "/separator/custom-headline-<id>.png", "enabled": true }`. Set `enabled` to `false` to hide a headline but keep it. Each headline can have its own separator image, saved as `public/separator/custom-headline-<id>.<ext>`. When `image` is empty, the headline uses `separatorImage`.
- `style` (`ticker` or `list`)
- `separator`
- `separatorImage` - the shared image that replaces the separator text
- `breakingSeparatorImage` - optional separator image for breaking headlines. When empty, breaking headlines use the built-in BREAKING badge (white uppercase text on a red box).
- `manualSeparatorImage`, `marketsSeparatorImage`, `weatherSeparatorImage` - optional separator images for local headlines, stock market headlines and weather headlines. Each of these uses `separatorImage` when its own image is empty. RSS feed headlines use `separatorImage`.
- `fontColor` and `separatorColor` - colors on the ticker page
- `fontSize` and `separatorSize` - text sizes in px
- `separatorGap` - space in px on each side of the separator, 0–200. The default is 32.
- `transparentBackground` - `true` clears the bar, borders and left bar, so OBS shows the video behind
- `csvByteOrderMark` - `true` adds a byte-order mark to `ticker.csv`, so Excel shows letters such as é and ü. The default is `false`.
- `maxItems` and `refreshSeconds` - most headlines to show (default 100, up to 100) and the refresh time in seconds (default 300).
- `outputDir`

An API key stays in `config.json`. It never goes to the ticker page, the control page data or the `out/` files. The control page shows only if a key is saved. Leave the key field empty to keep the saved key. Tick the "Remove saved key" box to delete it. When you use a custom URL, write `{key}` where the key goes. The server fills it in.

Stock market and weather items use the same cache fallback as feeds. If a source fails, the ticker shows its last good items. Data from Open-Meteo needs credit as stated above.

All headlines use the same separator text, gap, color and size. Only the separator image can differ: by group, or for one headline in `customHeadlines`.

## Update

The control page has an Update card. It shows the version of the server.

- **Check for update** asks GitHub for the newest release and says if a new version is there.
- **Update now** appears when a new version is there. It downloads the release zip, copies the files over the project folder and restarts the server. The page then loads again.
- **Update automatically** is on by default. The server checks for a new release 1 minute after start, then every 6 hours. When one is found, it installs it and restarts. Clear the box and press Save to turn this off.

An update keeps `config.json`, `out/` and `public/separator/`. It needs a connection to GitHub. If the check or the update fails, the server logs the reason in `out/server.log` (under autostart).

The server version is `version` in `package.json`. The release tag must match it, for example version `1.7.0` and tag `v1.7.0`.

## Release

Change `version` in `package.json` to the new version. Push a tag with the same version, for example `git push origin v1.7.0`. The workflow `.github/workflows/release-zip.yml` stops if the tag and `package.json` differ. Then it makes `ticker-v1.7.0.zip` and attaches it to the release. If the release does not exist yet, the workflow makes it.
