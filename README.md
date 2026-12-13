# Ticker

News ticker for OBS, CasparCG and vMix. It uses only Node's built-in modules, so there is nothing to install.

## Start

Double-click `start-ticker.cmd`, or run `node server.js`.

The server first tries port 8080. If that port is busy, it tries a port in 8080-8089, then any free port. The log tells you the port it used.

- Ticker page: `http://127.0.0.1:8080/`
- Control page: `http://127.0.0.1:8080/control`

## Access key

The control page asks for a key before you can change the settings. The key is `accessKey` in `config.json`. The current key is `37b4f18817`.

The key is in this file, so keep the repository private.

## Phone and other computers

Use the computer's address and the port the server uses. The control page shows the links.

- On the same network: `http://192.168.100.120:8080/control`
- On Tailscale: `http://100.82.184.97:8080/control`

The Windows Firewall rule `Ticker server 8080-8089` opens these ports.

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

## Settings

Change `config.json` by hand before the first start, or use the control page:

- `port` and `host`
- `accessKey`
- `feeds` (name, URL, number of items)
- `manualHeadlines` and `manualSource`
- `style` (`ticker` or `list`)
- `separator`
- `maxItems` and `refreshSeconds`
- `outputDir`
