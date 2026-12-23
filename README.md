# Ticker

News ticker for OBS, CasparCG and vMix. It uses only Node's built-in modules, so there is nothing to install.

## Start

Double-click `start-ticker.cmd`, or run `node server.js`.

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
- `check-autostart.cmd` says if the task points at a file that exists. Run it after you move the folder.
- `uninstall-autostart.cmd` removes the task.

About the log: it rotates at 5 MB. The old file is kept as `out/server.log.old`.

## Output files

These files are in `out/` and are made for the vision mixers:

- `out/ticker.txt` - plain text for vMix
- `out/ticker.json` - items with title, source, link and time
- `out/ticker.csv` - the same items as CSV
- `out/cache.json` - the last good headlines, used when a feed is down

The control page shows the full path of each file and has an Open button.

The ticker page updates at once when you save or press Refresh now. It also checks again every 120 seconds, or every `refresh` seconds from its URL.

A second control page shows a save from another page at once. A refresh that does not change the settings leaves the page as it is. If you have unsaved edits, it asks you to reload.

The ticker page shows no source labels. The JSON and CSV files keep the source field.

## Settings

Your settings live in `config.json`. Git does not track this file, so your live settings never go into a commit.

`config.json`, `out/` and `public/separator/` are not in git or in the release zip. When you move the ticker to a new folder or computer, copy all three.

A fresh clone has no `config.json`. On the first start the server copies `config.example.json` to `config.json`. Change that file by hand before the first start, or use the control page:

- `port` and `host`
- `feeds` (name, URL, number of items)
- `manualHeadlines` and `manualSource`. A manual headline can have its own image: `{ "title": "Text", "image": "/separator/headline-xxx.png" }`. Plain text still works.
- `style` (`ticker` or `list`)
- `separator`
- `separatorImage` - the image that replaces the separator text
- `fontColor` and `separatorColor` - colors on the ticker page
- `fontSize` and `separatorSize` - text sizes in px
- `separatorGap` - space in px on each side of the separator, 0–200. The default is 32.
- `transparentBackground` - `true` clears the bar, borders and left bar, so OBS shows the video behind
- `csvByteOrderMark` - `true` adds a byte-order mark to `ticker.csv`, so Excel shows letters such as é and ü. The default is `false`.
- `maxItems` and `refreshSeconds`
- `outputDir`

## Release

Push a tag, for example `git push origin v1.4.0`. The workflow `.github/workflows/release-zip.yml` then makes `ticker-v1.4.0.zip` and attaches it to the release. If the release does not exist yet, the workflow makes it.
