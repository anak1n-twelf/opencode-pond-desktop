# ASCII Pond for OpenCode Desktop

**Koi, sharks, wallpapers and translucent surfaces behind OpenCode's shell — a GUI plugin, no `app.asar` patching.**

ASCII Pond is a native GUI plugin for OpenCode Desktop 2.4.1. It paints a pond behind `#root` (the
koi and sharks never cross text or controls), turns the app's own surfaces translucent with glass
edges, and can replace the new-session wordmark with your own. Everything lives in the plugin folder
and is removed cleanly when you disable it.

It is not a theme and not a fork: it talks to the app through the experimental
`@opencode/plugin/gui` API, and every DOM selector it depends on is listed below, so a version
change is a one-file fix.

## What it does

- **Koi and sharks.** Three koi breeds and eight shark species from the MIT `ascii-pond` and
  `ascii-sharks` engines, drawn in a Web Worker on an OffscreenCanvas at up to 60 fps, with a
  main-thread fallback if the worker fails.
- **Wallpapers.** Pick a local image, see it behind the shell, and keep it across restarts; files
  over the size budget are refused with a toast instead of filling the store.
- **Translucent surfaces.** Five independent sliders (sidebar and top bar, conversation, composer,
  side panel, menus) plus backdrop blur and glass edges, with presets.
- **A wordmark of your own.** Blocks (a 6-unit grid like OpenCode's logo), sans, mono, serif or
  heavy, two-tone, above the logo or replacing it.

## Controls

| Action | How |
| --- | --- |
| Open or close the panel | `Ctrl+Alt+P`, or the **ASCII pond** titlebar button |
| Brighter / dimmer | `Ctrl+Alt+↑` / `Ctrl+Alt+↓` |
| Close the panel | `Escape` |
| Settings | Settings › ASCII Pond, or Settings › Extensions › Plugins |

Modes: **Koi Pond**, **Sharks Mix** (8 species), **Wallpaper**, **Off**.

## Surfaces

Values are "how much background shows through", 0-100:

- **Presets:** Subtle, Balanced, Glass and Solid, as a starting point.
- **Backdrop blur:** frosts the wallpaper or creatures behind the whole app.
- **Glass edges:** light rims, shadows and a focus highlight.
- **Sidebar and top bar:** tint only on the left rail and the top bar, including the
  minimize/maximize/close area. The runtime clips it into an L against the real layout, so it never
  darkens what shows through the panels.
- **Conversation:** the middle panel (capped at 70 for legibility).
- **Composer.**
- **Side panel:** tasks, review, browser and the bottom terminal.
- **Menus and dialogs** (capped at 50).

Text-bearing content uses a denser material than the frame, blur protects contrast, overlays stay
nearly solid, and `prefers-reduced-transparency` turns every surface solid. With **Off** the plugin
touches no background at all.

The wallpaper and creatures are drawn **behind `#root`**: they never pass over text or controls.
Preferences live in OpenCode's global plugin store and the wallpaper in `localStorage`, synced
between windows. Nothing is uploaded anywhere.

### New-session title

- **Text** up to 40 characters.
- **Position:** above the logo (max 70% of its letter size, always smaller) or replacing it (up to
  100%; no text hides the logo).
- **Type:** Blocks reproduces OpenCode's logo grid (6-unit cells, 4×5 letters plus ascender and
  descender, gap shading, two tones from `--icon-base` and `--icon-strong-base`); also Sans, Mono,
  Serif and Heavy.
- **Size**, **strength** (16% matches the logo) and **two-tone**.

It survives updates: `app.asar` is never modified. The title mounts next to
`[data-component="new-session-wordmark"]` when it exists, and the original logo is hidden only after
the replacement mounts. If a future version changes that DOM, the plugin does nothing and OpenCode
stays untouched.

Plugin buttons in the sidebar footer render as ghost icons in a row, with their name as the tooltip.

## Install

1. Clone the repo outside the OpenCode installation and build it:

   ```powershell
   git clone https://github.com/anak1n-twelf/opencode-pond-desktop.git D:\Opencode\opencode-pond-desktop
   cd D:\Opencode\opencode-pond-desktop
   npm install
   npm run build
   ```

2. Add the folder to `opencode.jsonc`:

   ```jsonc
   "plugins": ["D:/Opencode/opencode-pond-desktop"]
   ```

3. Enable **ASCII Pond** in Settings › Extensions › Plugins and reload the app.

Because it lives outside the installation, Desktop updates never replace it. `dist/gui-experimental.cjs`
is committed, so a clone works without a build; rebuild from `src/` after changing anything.

Requirements: OpenCode Desktop 2.4.1 (experimental GUI plugin API) and Node 20+ for development.

## Development

```powershell
npm install
npm run typecheck
npm run build
npm run watch
```

`npm run watch` rebuilds `dist/gui-experimental.cjs` on every change and open windows reload the GUI
half without restarting the app.

There are no automated tests: the plugin is verified by loading it and looking at it. `dev/e2e.tsx`
is a manual harness for the side-region controls; it is not part of the bundle and `tsconfig` does
not compile it.

## Architecture

```text
src/gui.tsx            Plugin.define, stores, wallpaper, panel slot, settings page, commands, titlebar item
src/ui.tsx             one definition of the settings, rendered as the quick panel and as the Settings page
src/i18n.ts            English and Spanish strings
src/runtime.ts         engines, background layers (wallpaper, creatures, frame tint) and CSS variables
src/pond-worker.ts     koi and sharks in a Web Worker (OffscreenCanvas), capped at 60 fps
src/worker-engine.ts   page side of the worker: pointer, clicks, size and visibility
                       (if the worker fails, the engines fall back to the main thread)
src/prefs.ts           schema, defaults, presets and legibility caps
src/styles.css         layers, surfaces, glass, sidebar pills and controls
src/title.ts           the wordmark renderer
src/side-controls.tsx  split and maximize controls for the side region
vendor/                the ascii-pond and ascii-sharks engines (MIT)
dev/e2e.tsx            manual harness for the side controls, not bundled
dist/                  the CJS bundle OpenCode Desktop loads
```

`./gui-experimental` is a single CJS built with the official `@opencode/plugin/gui/vite` preset.

### OpenCode 2.4.1 selectors

| Surface | Selector |
| --- | --- |
| Composer | `[data-component="composer"]` |
| Frame | own layer `#oc-pond-tint`; `#root > div`, `[data-slot="titlebar-v2"]` and `[data-slot="vertical-tabs-mount"]` stay transparent |
| Conversation | `[data-slot="session-chat-panel"] > div`, `[data-slot="home-panel"]` |
| New session screen | `[data-component="new-session"]` |
| Right panel | `[data-slot="session-side-pane"]`, `#bottom-panel` |
| Footer pills | `[data-slot="vertical-tabs-footer"] > [data-slot="titlebar-update"]` |
| Menus | `[data-component="menu-v2-content"]` |
| Dialogs | `[data-slot="dialog-container"]` |
| Settings | `.settings-screen` |

If an update changes the DOM, these selectors are centralized in `src/runtime.ts` and
`src/styles.css`.

## Cleanup and reload

`setup()` returns a full cleanup that destroys the koi and sharks, cancels timers, disconnects
observers, removes listeners, and removes the panel, canvases, the glass class and the CSS
variables, so the plugin can mount again without duplicates.

The optional `<ascii-pond>` custom element in `vendor/pond.js` is guarded so it never runs in
Electron's main process.

## Limitations

- The GUI plugin API is experimental and may change between versions.
- Transparent surfaces depend on the 2.4.1 DOM selectors.
- Native top-layer dialogs can sit above the background layer.
- The wallpaper is stored as a JPEG data URL in the global store; very large images can take space.

## Credits

- [ascii-pond](https://github.com/stqfdyr/ascii-pond) — stqfdyr, MIT. See `vendor/LICENSE`.
- [ascii-sharks](https://github.com/stackedlol/ascii-sharks) — drewdi, MIT. See
  `vendor/LICENSE.ascii-sharks`.
- Original pond design: T3 Code's `t3code-pond`.

## License

MIT. See [LICENSE](LICENSE).