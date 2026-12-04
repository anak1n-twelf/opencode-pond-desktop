import { createEffect, createSignal, onCleanup } from "solid-js"
import { Command, Panel, Plugin, SettingsPage, Slot, Store, Style, TitlebarItem, type PanelTab } from "@opencode/plugin/gui"
import css from "./styles.css?inline"
import { i18n } from "./i18n"
import { defaultPrefs, pondPrefsSchema, resolvePrefs, type PondPrefsDraft } from "./prefs"
import {
  loadWallpaper,
  noWallpaper,
  PondRuntime,
  readWallpaperFile,
  saveWallpaper,
  WALLPAPER_KEY,
  type Wallpaper,
} from "./runtime"
import { QuickPanel, SettingsView, settingsEntries, type PondApi } from "./ui"
import { TitleRuntime } from "./title"
import { HOLD_ID, HOLD_SECOND, SideControls, sideCommands } from "./side-controls"

const definition = Plugin.define({
  stores: {
    prefs: Store.global(pondPrefsSchema, defaultPrefs),
  },
  i18n,
  setup(ctx) {
    const removeStyle = ctx.add(Style, css)
    const prefs = () => resolvePrefs(ctx.stores.prefs.value)
    const update = (mutate: (draft: PondPrefsDraft) => void) =>
      ctx.stores.prefs.update((draft) => {
        mutate(draft as PondPrefsDraft)
      })

    // Wallpaper lives in localStorage (too big for the prefs store). 1.0 kept it in
    // prefs as a fallback; move it over once.
    const [wallpaper, setWallpaperSignal] = createSignal<Wallpaper>(loadWallpaper())
    const stored = prefs()
    if (!wallpaper().url && stored.wallUrl) {
      const legacy = { url: stored.wallUrl, name: stored.wallName, bytes: stored.wallBytes }
      if (saveWallpaper(legacy)) {
        setWallpaperSignal(legacy)
        update((draft) => {
          draft.wallUrl = ""
          draft.wallName = ""
          draft.wallBytes = 0
        })
      }
    }
    const effectiveWallpaper = () => {
      const current = wallpaper()
      if (current.url) return current
      const p = prefs()
      return p.wallUrl ? { url: p.wallUrl, name: p.wallName, bytes: p.wallBytes } : noWallpaper
    }

    const runtime = new PondRuntime({ getPrefs: prefs, getWallpaper: effectiveWallpaper })
    const title = new TitleRuntime(prefs)
    // Sliders fire faster than the screen repaints. Coalesce every change into one refresh per
    // frame, so a drag never stacks synchronous style/layout work between paints.
    let refreshFrame = 0
    createEffect(() => {
      prefs()
      effectiveWallpaper()
      if (refreshFrame) return
      refreshFrame = requestAnimationFrame(() => {
        refreshFrame = 0
        runtime.refresh()
        title.refresh()
      })
    })
    onCleanup(() => {
      if (refreshFrame) cancelAnimationFrame(refreshFrame)
    })

    const [open, setOpen] = createSignal(false)
    // When a press outside closes the panel and that press is on the panel's own toggle (the sidebar pill), the
    // toggle's click follows a moment later: it must not open the panel again.
    let dismissedAt = 0
    const toggle = (force?: boolean) => {
      if (force === undefined && !open() && performance.now() - dismissedAt < 400) return
      setOpen((value) => force ?? !value)
    }
    const dismiss = () => {
      dismissedAt = performance.now()
      setOpen(false)
    }
    const openSettings = () => {
      setOpen(false)
      ctx.layout.settings(ctx.id)
    }

    const api: PondApi = {
      prefs,
      update,
      wallpaper: effectiveWallpaper,
      async chooseWallpaper(file) {
        let next: Wallpaper
        try {
          next = await readWallpaperFile(file)
        } catch {
          return "wallpaper.error"
        }
        if (!saveWallpaper(next)) return "wallpaper.full"
        setWallpaperSignal(next)
        update((draft) => {
          draft.wallUrl = ""
          draft.wallName = ""
          draft.wallBytes = 0
          draft.mode = "wallpaper"
        })
        return undefined
      },
      removeWallpaper() {
        saveWallpaper(noWallpaper)
        setWallpaperSignal(noWallpaper)
        update((draft) => {
          draft.wallUrl = ""
          draft.wallName = ""
          draft.wallBytes = 0
          if (draft.mode === "wallpaper") draft.mode = "koi"
        })
      },
      openSettings,
      beginLive: () => runtime.beginLive(),
      endLive: () => runtime.endLive(),
    }

    const onStorage = (event: StorageEvent) => {
      if (event.key === WALLPAPER_KEY) setWallpaperSignal(loadWallpaper())
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && open()) toggle(false)
      if (!event.ctrlKey || !event.altKey) return
      if (event.code !== "ArrowUp" && event.code !== "ArrowDown") return
      event.preventDefault()
      const delta = event.code === "ArrowUp" ? 0.08 : -0.08
      update((draft) => {
        draft.strength = Math.min(1, Math.max(0.1, draft.strength + delta))
      })
    }
    window.addEventListener("storage", onStorage)
    window.addEventListener("keydown", onKey)
    onCleanup(() => {
      window.removeEventListener("storage", onStorage)
      window.removeEventListener("keydown", onKey)
    })

    const removePanel = ctx.add(Slot, {
      at: "window.bottom",
      render: () => <QuickPanel ctx={ctx} api={api} open={open()} onClose={() => toggle(false)} onDismiss={dismiss} />,
    })


    const removeSettings = ctx.add(SettingsPage, (): SettingsPage => ({
      id: ctx.id,
      title: ctx.t("plugin.title"),
      icon: "appearance",
      entries: settingsEntries(ctx),
      render: (input) => <SettingsView ctx={ctx} api={api} target={input.target} />,
    }))

    const removeToggle = ctx.add(Command, (): Command => ({
      id: "toggle",
      title: ctx.t("command.toggle"),
      description: ctx.t("command.description"),
      group: ctx.t("group.appearance"),
      section: "general",
      bind: "mod+alt+p",
      run: () => toggle(),
    }))

    const removeSettingsCommand = ctx.add(Command, (): Command => ({
      id: "settings",
      title: ctx.t("command.settings"),
      group: ctx.t("group.appearance"),
      section: "general",
      run: openSettings,
    }))

    // DeepSeek Harness's split and maximize controls, at the end of the side region's tab strip.
    const removeSideControls = ctx.add(Slot, {
      at: "session.panel.end",
      order: -10,
      render: (input) => <SideControls ctx={ctx} session={input.session} />,
    })

    // Hold the panes for the moment tabs move back to one column; never listed as recently closed. Two of them, so the
    // first column and the second each keep a tab while a column's last real tab moves out.
    const holdTabs = [HOLD_ID, HOLD_SECOND].map(
      (id): PanelTab => ({
        id,
        get title() {
          return ctx.t("side.hold")
        },
      }),
    )
    const removeHoldPanel = ctx.add(Panel, {
      id: HOLD_ID,
      region: "side",
      // Never restored: a hold tab left behind by an interrupted move must not come back after a reload.
      transient: true,
      list: (input) => holdTabs.filter((tab) => input.open.includes(tab.id)),
      render: () => <div />,
      closed: () => false as const,
    })


    const removeSplitCommand = ctx.add(Command, (): Command => ({
      id: "side-split",
      title: ctx.t("side.split"),
      group: ctx.t("group.layout"),
      section: "general",
      bind: "mod+alt+d",
      run: () => sideCommands.split(ctx.sessions.current()?.key),
    }))

    const removeMaximizeCommand = ctx.add(Command, (): Command => ({
      id: "side-maximize",
      title: ctx.t("side.maximize"),
      group: ctx.t("group.layout"),
      section: "general",
      bind: "mod+alt+m",
      run: () => sideCommands.maximize(ctx.sessions.current()?.key),
    }))

    const removeTitlebar = ctx.add(TitlebarItem, (): TitlebarItem => ({
      id: "toggle",
      label: ctx.t("plugin.title"),
      title: `${ctx.t("plugin.title")} · Ctrl+Alt+P`,
      icon: "appearance",
      pressed: open(),
      run: () => toggle(),
    }))

    return () => {
      removeSideControls()
      removeHoldPanel()
      removeSplitCommand()
      removeMaximizeCommand()
      removeToggle()
      removeSettingsCommand()
      removeTitlebar()
      removeSettings()
      removePanel()
      title.destroy()
      runtime.destroy()
      removeStyle()
    }
  },
})

export default definition
