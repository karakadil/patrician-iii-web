# Patrician III Web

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

Choose **English** or **Русский** under **Язык игры** (Game language) before launching. The language choice is saved in the browser. The built-in Russian localization covers interface text, goods, and town names. Additional local language resources can supply Russian fonts, graphics, scenario text, and dialogue.

Open **Сохранённые игры** (Saved games) to import or export matching `.pat` and `.pst` files. You can import a pair from `save/Ein` and then load it from the game menu. **Управление** (Controls) lists the keyboard and touch controls. **Alt+Enter** toggles fullscreen. The local build plays available opening videos automatically. [Local intro videos](docs/intro.md)

The application and imported data are tied to the browser profile and site origin. To keep your installation and saves available, return to the same address and browser profile.

## Public release

The release archive contains `public-shell/`, the static web launcher and its notices. It excludes the compiled game module, original game files, opening videos, and private localization resources. Dockiay asks that the generated WASM be used locally because it contains code translated from the original Windows executable. [Upstream note on distributing WASM](https://github.com/dockiay/patrician3-reimpl/blob/21aecded407754423316ea0a4b94d34d9ed0e20c/reimpl/web/README.md)

The shell expects a locally compiled `dist/p3_web.wasm` that matches the SHA-256 in `build.json`. The build location can affect that hash. To produce a matching pair on your machine, run the engine build and `npm run build` first, then generate and serve the shell from the same checkout.

```sh
node tools/build.mjs --shell
npm start -- --shell
```

Use HTTPS for static hosting. The server can set `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` directly. On a regular static host, the service worker adds them and reloads the launcher once.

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

To include your own GOG installation in the Node.js tests, set `P3_CPR` to its English CPR archive and `P3_MARKET_FIXTURES` to the installation folder. The browser test requires Chrome and Python Playwright.

```powershell
python tests/browser_roundtrip.py 'C:\Games\Patrician III' --shell --english-only --check-labels
```

Verification covers 15 Node.js tests and a browser round trip through import, offline restart, load, save, and export. The browser test also verifies Cyrillic labels and language switching. [Compatibility matrix](docs/parity.md) · [Research sources](research/sources.md)
