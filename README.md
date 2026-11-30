# Patrician III Web

**[Play Patrician III at pat3.online](https://pat3.online/).** The site always has the latest updates and includes touch controls for phones and tablets.

An unofficial browser build of Patrician III based on **dockiay's Rust engine**. The engine runs locally in WebAssembly and reads the assets you import from your own copy of **Patrician III GOG English 1.1**.

This repository adds a web launcher, Russian interface localization, offline play, save import and export, and improvements to map rendering and controls. [Architecture](docs/architecture.md) · [Game compatibility](docs/parity.md)

## Credits and licenses

**dockiay** wrote the Rust reimplementation and the original browser runtime. This separate repository contains the launcher, patches, and build tooling built around revision `21aecded407754423316ea0a4b94d34d9ed0e20c`. [Upstream project](https://github.com/dockiay/patrician3-reimpl) · [Pinned revision](https://github.com/dockiay/patrician3-reimpl/tree/21aecded407754423316ea0a4b94d34d9ed0e20c)

The upstream copyright notice and MIT license are reproduced here and included in both builds as part of `notices.txt`. Rights to Patrician III and its original materials belong to their respective owners. [dockiay's license](docs/dockiay-LICENSE.txt) · [Third-party notices](docs/third-party.txt)

## Build and play locally

You need Git, Node.js 22 or newer, and rustup. Use Chrome or Edge to play. The build script selects the Rust toolchain and components, fetches the pinned upstream revision, applies the engine patches, and builds `p3-web` using the upstream Cargo lockfile. Windows builds use the GNU toolchain.

```sh
node tools/build-engine.mjs
npm run build
npm start
```

Open the local launcher, select **Выбрать папку игры** (Choose game folder), and import your GOG installation. Select **Играть** (Play) when the import finishes. The launcher recognizes a compatible `Patrician3.exe` or `Patrician3.exe.bak` by its SHA-256 and stores the game files in the browser. [Local launcher](http://127.0.0.1:8080/)

Use the **RU** and **EN** flags to switch the website language. Choose the game language separately under **Язык игры** (Game language). The browser remembers both choices. The built-in Russian catalogues cover interface labels, dialogs, letters, trade messages, and other text stored in the English GOG 1.1 executable. The launcher uses a compatible Russian CPR or delta from your installation for localized campaign scripts, tutorial text, fonts, and artwork.

Open **Сохранённые игры** (Saved games) to import or export matching `.pat` and `.pst` files. Select a pair from `save/Ein` and click **Play** to validate the files before loading the save in the game menu. **Управление** (Controls) lists the keyboard and touch controls. **Alt+Enter** toggles fullscreen. The local build plays available opening videos automatically. [Local intro videos](docs/intro.md)

The application and imported data are tied to the browser profile and site origin. To keep your installation and saves available, return to the same address and browser profile.

## Public release

The release archive contains `public-shell/`, the static web launcher and its notices. It excludes the compiled game module, original game files, opening videos, and private localization resources. Dockiay asks that the generated WASM be used locally because it contains code translated from the original Windows executable. [Upstream note on distributing WASM](https://github.com/dockiay/patrician3-reimpl/blob/21aecded407754423316ea0a4b94d34d9ed0e20c/reimpl/web/README.md)

The shell expects a locally compiled `dist/p3_web.wasm` that matches the SHA-256 in `build.json`. The build location can affect that hash. To produce a matching pair on your machine, run the engine build and `npm run build` first, then generate and serve the shell from the same checkout.

```sh
node tools/build.mjs --shell
npm start -- --shell
```

For a WASM artifact you have permission to distribute, generate the shell with `node tools/build.mjs --shell --engine-manifest engine-release.json`. The JSON file contains `engineUrl`, `size` in bytes, and `sha256` for that artifact. Use a versioned URL on your HTTPS host or an HTTPS release endpoint that allows cross-origin downloads. Publish the matching shell when you change the engine version. When the player selects **Play**, the browser fetches the module if its copy in the Origin Private File System (OPFS) is missing or differs from the manifest. The launcher shows download progress and verifies the file before replacing the saved copy and starting the game.

Use HTTPS for static hosting. The server can set `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` directly. On a regular static host, the service worker adds them and reloads the launcher once.

To prepare a standalone ZIP of the web edition, run:

```sh
node tools/build.mjs --portable
python tools/package-web.py
```

For an authorized download of the game files, run `python tools/package-game.py GAME_FOLDER ENGINE_MANIFEST`. It writes `.build/game-download/game.zip` and a release manifest for `node tools/build.mjs --shell --engine-manifest .build/game-download/release.json`. Host the ZIP at the manifest's `gameArchive.url`. The launcher streams the ZIP and extracts it into the browser's local game library. The package leaves player saves out.

## Development and verification

| Path | Purpose |
| --- | --- |
| `web/`, `renderer/` | Browser launcher, input, offline storage, and frame presentation |
| `engine/`, `simulation/` | Engine patches, save inspection, calendar, and market price verification |
| `assets/`, `tools/` | Archive and image inspection, map formats, and build tools |
| `tests/`, `docs/`, `research/` | Automated tests, architecture, and compatibility findings |

```sh
npm test
```

To check Russian catalogue coverage and formatting against your GOG 1.1 executable, run `python tools/audit-russian.py PATH_TO_EXE` with Python and `pefile`. The audit checks the two banks of executable text. Campaign scripts and text embedded in artwork come from the game archives.

To include your own GOG installation in the Node.js tests, set `P3_CPR` to its English CPR archive and `P3_MARKET_FIXTURES` to the installation folder. The browser test requires Chrome and Python Playwright.

```powershell
python tests/browser_roundtrip.py 'C:\Games\Patrician III' --shell --english-only --check-labels
```

Verification covers 16 Node.js tests and a browser round trip through import, offline restart, load, save, and export. The browser test also verifies Cyrillic labels and language switching. [Compatibility matrix](docs/parity.md) · [Research sources](research/sources.md)
