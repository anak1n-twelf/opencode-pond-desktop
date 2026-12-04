import { OceanEngine } from "../vendor/ascii-sharks.js"
import { mount as mountKoi } from "../vendor/pond.js"
import type { EngineStart } from "./pond-worker"
import { BLUR_MAX, SECTION_LIMIT, type PondPrefs, type SectionKey } from "./prefs"
import { WorkerEngine, workerEnginesSupported } from "./worker-engine"

interface Engine {
  destroy(): void
}

/** The simulations step at 60 Hz (koi 120); drawing faster on a 144–240 Hz screen shows nothing new. */
const MAX_FPS = 60

export const SHARK_KINDS = [
  "hammerhead",
  "classic",
  "mako",
  "thresher",
  "tiger",
  "zebra",
  "greathammer",
  "nurse",
] as const

// ---------------------------------------------------------------------------
// Wallpaper storage: a downscaled JPEG data URL in localStorage, shared by all
// windows through the `storage` event. Never uploaded anywhere.

export const WALLPAPER_KEY = "opencode:ascii-pond:wallpaper"

export interface Wallpaper {
  readonly url: string
  readonly name: string
  readonly bytes: number
}

export const noWallpaper: Wallpaper = { url: "", name: "", bytes: 0 }

export function loadWallpaper(): Wallpaper {
  try {
    const value = JSON.parse(localStorage.getItem(WALLPAPER_KEY) || "null")
    if (value && typeof value.url === "string") {
      return { url: value.url, name: String(value.name || ""), bytes: Number(value.bytes) || 0 }
    }
  } catch {}
  return noWallpaper
}

export function saveWallpaper(value: Wallpaper) {
  try {
    if (value.url) localStorage.setItem(WALLPAPER_KEY, JSON.stringify(value))
    else localStorage.removeItem(WALLPAPER_KEY)
    return true
  } catch {
    return false
  }
}

/** Reads an image file and downsizes it to at most 2048px as JPEG. */
export function readWallpaperFile(file: File): Promise<Wallpaper> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(reader.error)
    reader.onload = () => {
      if (typeof reader.result !== "string") return reject(new Error("Unreadable image"))
      const original = reader.result
      const image = new Image()
      image.onerror = () => reject(new Error("Unsupported image"))
      image.onload = () => {
        const max = 2048
        const scale = Math.min(1, max / Math.max(image.width, image.height))
        const canvas = document.createElement("canvas")
        canvas.width = Math.max(1, Math.round(image.width * scale))
        canvas.height = Math.max(1, Math.round(image.height * scale))
        canvas.getContext("2d")?.drawImage(image, 0, 0, canvas.width, canvas.height)
        let url = original
        try {
          url = canvas.toDataURL("image/jpeg", 0.84)
        } catch {}
        resolve({ url, name: file.name, bytes: Math.round((url.length - url.indexOf(",") - 1) * 0.75) })
      }
      image.src = original
    }
    reader.readAsDataURL(file)
  })
}

// ---------------------------------------------------------------------------

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

function isDark() {
  const root = document.documentElement
  if (root.dataset.colorScheme) return root.dataset.colorScheme === "dark"
  return root.classList.contains("dark") || matchMedia("(prefers-color-scheme: dark)").matches
}

/** CSS custom properties, one per surface section, plus the shared blur. */
const SECTION_VARS: Record<SectionKey, [name: string, token: string]> = {
  sidebar: ["--ocpp-frame-bg", "--v2-background-bg-deep"],
  chat: ["--ocpp-chat-bg", "--v2-background-bg-base"],
  composer: ["--ocpp-composer-bg", "--v2-background-bg-base"],
  right: ["--ocpp-right-bg", "--v2-background-bg-base"],
  panels: ["--ocpp-panel-bg", "--v2-background-bg-layer-01"],
}
/** Surfaces whose colour can be painted inline while a section slider is dragged. */
const LIVE_SELECTORS: Record<Exclude<SectionKey, "sidebar">, string> = {
  chat: '[data-slot="session-chat-panel"] > div:not([data-slot]), [data-slot="home-panel"], [data-component="new-session"]:not([data-slot="home-panel"] *)',
  composer: '[data-component="composer"], .sc-composer, [data-component="session-queue-panel"], [data-component="session-go-limit-tray"], [data-component="subagent-bar"]',
  right: '#review-panel, #bottom-panel, [data-slot="session-side-pane"]:not(#review-panel *)',
  panels: '[data-component="menu-v2-content"], [data-slot="dialog-container"], .settings-screen, [data-slot="vertical-tabs-peek-surface"], [data-component="composer-suggestions"], [data-component="home-session-search-panel"], [data-floating-overlay], [role="status"][class*="elevation"], [class*="elevation-floating"]',
}
/** In light themes each surface lets through this share of what its slider asks for. */
const LIGHT_CLEAR: Record<SectionKey, number> = {
  sidebar: 0.75,
  chat: 0.6,
  composer: 0.6,
  right: 0.65,
  panels: 0.6,
}
const ALL_VARS = [...Object.values(SECTION_VARS).map(([name]) => name), "--ocpp-blur", "--ocpp-blur-soft", "--ocpp-card-bg"]

interface RuntimeOptions {
  getPrefs(): PondPrefs
  getWallpaper(): Wallpaper
}

/**
 * Draws behind `#root`: wallpaper, koi/sharks, and the frame tint that every
 * surface sits on. Never draws above the app, so text and controls stay crisp.
 */
export class PondRuntime {
  private readonly options: RuntimeOptions
  private readonly root = document.createElement("div")
  private readonly wall = document.createElement("div")
  private koiCanvas = document.createElement("canvas")
  private sharkCanvas = document.createElement("canvas")
  private readonly blur = document.createElement("div")
  private readonly tint = document.createElement("div")
  private frameTimer: number | undefined
  private lastClip = ""
  private resizeObserver: ResizeObserver | undefined
  private readonly observedLayout = new Set<Element>()
  private clippedSettingsBody: HTMLElement | null = null
  private koi: Engine | null = null
  private sharks: Engine | null = null
  /** Set once a worker failed here: engines then run on this thread for the session. */
  private workerBroken = false
  private destroyed = false
  private themeObserver: MutationObserver
  private themeTimer: number | undefined
  private lastModeSignature = ""
  /** Mode + theme: the only prefs that can move the frame clip. */
  private lastLayoutKey = ""
  /** Last values written to the surface vars, so a drag only touches what changed. */
  private readonly surfaceValues = new Map<string, string>()
  private frameSolid = ""
  private frameAlpha = ""
  private frameLight: boolean | undefined
  /** Last inputs of paint(), so section drags never repaint the wallpaper. */
  private painted = { mode: "", dark: false, strength: 0, dim: 0, depth: 0, url: "" }
  /** Live drag state: inline colours replace the root vars until the pointer is released. */
  private live = false
  private liveAllowed = false
  private readonly liveValues = new Map<SectionKey, string>()
  private readonly liveTargets = new Set<HTMLElement>()
  private liveRaw: Partial<Record<Exclude<SectionKey, "sidebar">, string>> = {}
  private readonly endLiveHandler = () => this.endLive()

  constructor(options: RuntimeOptions) {
    this.options = options
    this.root.id = "oc-pond-root"
    this.root.setAttribute("aria-hidden", "true")
    this.wall.id = "oc-pond-wall"
    this.koiCanvas.id = "oc-pond-koi"
    this.sharkCanvas.id = "oc-pond-sharks"
    this.blur.id = "oc-pond-blur"
    this.tint.id = "oc-pond-tint"
    this.root.append(this.wall, this.koiCanvas, this.sharkCanvas, this.blur, this.tint)
    document.body.prepend(this.root)

    // The frame tint only covers the left sidebar and the top bar (an L shape),
    // so it never darkens what shows through the content panels. Layout moves
    // (sidebar collapse, resizes, navigation) are picked up by a light poll.
    const onResize = () => {
      this.updateFrameClip()
      this.updateSettingsClip()
    }
    window.addEventListener("resize", onResize)
    // Panel resizes (the sidebar separator being dragged) do not fire window.resize: observe the
    // layout elements themselves so the tint tracks the separator frame by frame.
    if (typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver(onResize)
      this.observeLayout()
    }
    // Read the layout inside a frame, never from a bare timer: a timer read lands mid-task and
    // forces a second layout of the whole app while a reply streams in. Hidden windows skip it.
    let pollFrame = 0
    this.frameTimer = window.setInterval(() => {
      if (document.hidden || pollFrame) return
      pollFrame = requestAnimationFrame(() => {
        pollFrame = 0
        this.observeLayout()
        onResize()
      })
    }, 400)

    const onScroll = (event: Event) => {
      const scroller = event.target
      if (scroller instanceof Element && scroller.closest(".settings-screen")) this.updateSettingsClip()
    }
    document.addEventListener("scroll", onScroll, { capture: true, passive: true })

    this.stopFrame = () => {
      if (pollFrame) cancelAnimationFrame(pollFrame)
      window.removeEventListener("resize", onResize)
      document.removeEventListener("scroll", onScroll, { capture: true })
      window.clearInterval(this.frameTimer)
    }

    // The mode signature includes the color scheme, so engines restart only when it really flips.
    this.themeObserver = new MutationObserver(() => {
      if (this.themeTimer) window.clearTimeout(this.themeTimer)
      this.themeTimer = window.setTimeout(() => this.refresh(), 150)
    })
    this.themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-color-scheme", "data-theme", "class"],
    })
    this.refresh()
  }

  refresh() {
    if (this.destroyed) return
    const prefs = this.options.getPrefs()
    const dark = isDark()
    const signature = [
      prefs.mode,
      prefs.koiDensity,
      prefs.sharkDensity,
      prefs.sharkKinds.join(","),
      prefs.sharkSize,
      prefs.depth,
      dark ? "dark" : "light",
    ].join("|")
    if (signature !== this.lastModeSignature) {
      this.lastModeSignature = signature
      this.stopEngines()
      if (prefs.mode === "koi") this.startKoi(prefs)
      if (prefs.mode === "sharks") this.startSharks(prefs)
    }
    this.applySurfaces(prefs)
    this.paint(prefs)
    // Reading layout here would force the whole app to re-style inside the same task that
    // just changed the surface colours, which is exactly what makes a slider drag feel late.
    // Only a mode/theme switch can move the clip; everything else is caught by the poll below.
    const layoutKey = `${prefs.mode}|${dark ? "dark" : "light"}`
    if (layoutKey !== this.lastLayoutKey) {
      this.lastLayoutKey = layoutKey
      this.updateFrameClip()
      this.updateSettingsClip()
    }
  }

  /**
   * Starts a drag: from here until release, section colours go on the surface elements
   * themselves. Changing a root variable invalidates the whole document's styles on
   * every tick (~55 ms), while an inline colour on a handful of surfaces costs a few ms.
   */
  beginLive(): void {
    if (this.live) return
    this.live = true
    // Solid surfaces must keep their opaque material, so leave the root vars alone there.
    this.liveAllowed = !matchMedia("(prefers-reduced-transparency: reduce)").matches
    this.liveValues.clear()
    this.liveTargets.clear()
    const style = getComputedStyle(document.documentElement)
    const base = style.getPropertyValue("--v2-background-bg-base").trim()
    this.liveRaw = {
      chat: base,
      composer: base,
      right: base,
      panels: style.getPropertyValue("--v2-background-bg-layer-01").trim(),
    }
    // Expensive blurred backdrops above the changing surface are switched off while the
    // thumb moves: the compositor would recompute them for every tick, which is what made
    // the material trail behind the pointer even when the main thread was idle.
    document.documentElement.classList.add("ocpp-dragging")
    // Capture phase: a slider (or the panel around it) may stop its own pointer events.
    window.addEventListener("pointerup", this.endLiveHandler, true)
    window.addEventListener("pointercancel", this.endLiveHandler, true)
  }

  /** Settles the drag: one root write with the final value, then no inline overrides left. */
  endLive(): void {
    if (!this.live) return
    this.live = false
    window.removeEventListener("pointerup", this.endLiveHandler, true)
    window.removeEventListener("pointercancel", this.endLiveHandler, true)
    document.documentElement.classList.remove("ocpp-dragging")
    for (const el of this.liveTargets) el.style.removeProperty("background-color")
    this.liveTargets.clear()
    this.liveValues.clear()
    this.liveRaw = {}
    this.refresh()
  }

  destroy() {
    if (this.destroyed) return
    this.destroyed = true
    this.stopFrame()
    this.resizeObserver?.disconnect()
    this.resizeObserver = undefined
    window.removeEventListener("pointerup", this.endLiveHandler, true)
    window.removeEventListener("pointercancel", this.endLiveHandler, true)
    document.documentElement.classList.remove("ocpp-dragging")
    this.clippedSettingsBody?.style.removeProperty("--ocpp-settings-body-clip")
    this.gapTarget?.style.removeProperty("margin-top")
    this.root.style.removeProperty("--ocpp-frame-solid")
    this.root.style.removeProperty("--ocpp-frame-alpha")
    // Best effort: a teardown mid-drag must not leave inline colours behind.
    for (const el of this.liveTargets) el.style.removeProperty("background-color")
    this.stopEngines()
    this.themeObserver.disconnect()
    if (this.themeTimer) window.clearTimeout(this.themeTimer)
    const root = document.documentElement
    root.classList.remove("ocpp-glass", "ocpp-active", "ocpp-noblur")
    for (const name of ALL_VARS) root.style.removeProperty(name)
    this.root.remove()
  }

  private stopFrame = () => {}

  private updateSettingsClip() {
    const body = this.root.style.display === "none" ? null : document.querySelector<HTMLElement>(
      ".settings-screen .settings-panel:not([hidden]) .settings-tab-header + .settings-tab-body",
    )
    if (this.clippedSettingsBody !== body) {
      this.clippedSettingsBody?.style.removeProperty("--ocpp-settings-body-clip")
      this.clippedSettingsBody = body
    }
    const header = body?.previousElementSibling
    if (!body || !header) return
    const overlap = header.getBoundingClientRect().bottom - body.getBoundingClientRect().top
    // Only the top edge should cut off paint and pointer hits. Leave room for
    // focus outlines and shadows on the other three edges.
    const clip = overlap > 0 ? `inset(${overlap}px -100vmax -100vmax)` : ""
    if (body.style.getPropertyValue("--ocpp-settings-body-clip") !== clip) {
      body.style.setProperty("--ocpp-settings-body-clip", clip)
    }
  }

  /** Clips the frame tint to the sidebar column plus the strip above the content panels. */
  private updateFrameClip() {
    if (this.destroyed) return
    if (this.root.style.display === "none") {
      // Off: give the layout back exactly as OpenCode had it.
      this.gapTarget?.style.removeProperty("margin-top")
      this.gapTarget = null
      return
    }
    const visible = (el: Element | null) => {
      if (!el) return undefined
      const rect = el.getBoundingClientRect()
      return rect.width > 0 && rect.height > 0 ? rect : undefined
    }
    const sidebar = visible(document.querySelector('[data-slot="vertical-tabs-mount"]'))
    const left = sidebar ? Math.round(sidebar.right) : 0
    // Top bar = the title bar itself; failing that, everything above the first
    // content panel right of the sidebar. Gutters below it stay untinted, like
    // the gaps between panels.
    const titlebar = visible(document.querySelector('[data-slot="titlebar-v2"]'))
    let top = titlebar && titlebar.top < 4 ? titlebar.bottom : 0
    if (!top) for (const selector of [
      '[data-slot="session-chat-panel"]',
      '[data-slot="home-panel"]',
      '[data-component="new-session"]',
      "#review-panel",
      ".settings-screen",
    ]) {
      const rect = visible(document.querySelector(selector))
      if (rect && rect.left >= left - 1) top = top ? Math.min(top, rect.top) : rect.top
    }
    top = Math.max(0, Math.round(top))

    this.matchTopGap(titlebar)
    const width = window.innerWidth
    const height = window.innerHeight
    // Inner corner of the L is filleted (concave), echoing the cards' radius.
    const radius = left && top ? Math.min(14, left, top) : 0
    const clip = !left && !top
      ? "polygon(0 0, 0 0, 0 0)"
      : !left || !top
        ? `polygon(0 0, 100% 0, 100% ${top}px, ${left}px ${top}px, ${left}px 100%, 0 100%)`
        : `path("M0 0H${width}V${top}H${left + radius}A${radius} ${radius} 0 0 0 ${left} ${top + radius}V${height}H0Z")`
    if (clip === this.lastClip) return
    this.lastClip = clip
    this.tint.style.clipPath = clip
  }

  /**
   * Keeps the tint glued to the layout while a panel is being resized. The light poll above
   * alone left it up to 400 ms behind the separator bar the user was dragging.
   */
  private observeLayout() {
    const observer = this.resizeObserver
    if (!observer) return
    const next = new Set<Element>()
    for (const selector of [
      '[data-slot="vertical-tabs-mount"]',
      '[data-slot="titlebar-v2"]',
      '[data-slot="session-chat-panel"]',
      '[data-slot="home-panel"]',
      "#review-panel",
      '[data-slot="session-side-pane"]',
    ]) {
      const el = document.querySelector(selector)
      if (el) next.add(el)
    }
    for (const el of this.observedLayout) {
      if (next.has(el)) continue
      observer.unobserve(el)
      this.observedLayout.delete(el)
    }
    for (const el of next) {
      if (this.observedLayout.has(el)) continue
      observer.observe(el)
      this.observedLayout.add(el)
    }
  }

  private gapTarget: HTMLElement | null = null

  /**
   * Gives the current screen's main card the same gap under the top bar as it
   * has above the bottom edge of the app. Each screen uses its own container
   * (session pane row, home panel, new-session card), so the card is found live.
   */
  private matchTopGap(titlebar: DOMRect | undefined) {
    let target: HTMLElement | null = null
    for (const selector of ["[data-pane-row]", '[data-slot="home-panel"]', '[data-component="new-session"]', ".settings-screen"]) {
      const el = document.querySelector<HTMLElement>(selector)
      const rect = el?.getBoundingClientRect()
      if (el && rect && rect.width > 0 && rect.height > 0) {
        target = el
        break
      }
    }
    if (target !== this.gapTarget) {
      this.gapTarget?.style.removeProperty("margin-top")
      this.gapTarget = target
    }
    if (!target || !titlebar) return
    const rect = target.getBoundingClientRect()
    const current = parseFloat(getComputedStyle(target).marginTop) || 0
    const bottomGap = window.innerHeight - rect.bottom
    const topGap = rect.top - titlebar.bottom
    const next = clamp(Math.round(current + bottomGap - topGap), 0, 24)
    if (Math.abs(next - current) >= 1) target.style.setProperty("margin-top", `${next}px`, "important")
  }

  /** Writes a root variable only when its value actually changed. */
  private setRootVar(root: HTMLElement, name: string, value: string) {
    if (this.surfaceValues.get(name) === value) return
    this.surfaceValues.set(name, value)
    root.style.setProperty(name, value)
  }

  /** Paints one section inline, using the theme token read before the drag started. */
  private applyLive(key: Exclude<SectionKey, "sidebar">, clear: number): void {
    const raw = this.liveRaw[key]
    if (!raw) return
    const value = `color-mix(in srgb, ${raw} ${100 - clear}%, transparent)`
    if (this.liveValues.get(key) === value) return
    this.liveValues.set(key, value)
    for (const el of document.querySelectorAll<HTMLElement>(LIVE_SELECTORS[key])) {
      el.style.setProperty("background-color", value, "important")
      this.liveTargets.add(el)
    }
  }

  private applySurfaces(prefs: PondPrefs) {
    const root = document.documentElement
    // Only take over app backgrounds while something is actually drawn behind #root.
    root.classList.toggle("ocpp-active", prefs.mode !== "off")
    root.classList.toggle("ocpp-glass", prefs.glass)
    // A backdrop filter re-renders every frame something animates under it, even at blur(0):
    // with no blur asked for, drop them altogether.
    root.classList.toggle("ocpp-noblur", prefs.mode !== "off" && clamp(prefs.blur, 0, BLUR_MAX) === 0)
    // Off gives the app back untouched: no surface colours left for other plugins (Side chat) to pick up.
    if (prefs.mode === "off") {
      for (const name of ALL_VARS) root.style.removeProperty(name)
      this.surfaceValues.clear()
      this.frameSolid = ""
      this.frameAlpha = ""
      this.root.style.removeProperty("--ocpp-frame-solid")
      this.root.style.removeProperty("--ocpp-frame-alpha")
      return
    }
    // Dark text on a light material needs more of the material than light text on a
    // dark one: a mid-tone wallpaper or a koi under 70% of white reads as grey mud.
    const light = !isDark()
    for (const [key, [name, token]] of Object.entries(SECTION_VARS) as Array<[SectionKey, [string, string]]>) {
      const clear = Math.round(clamp(prefs[key], 0, SECTION_LIMIT) * (light ? LIGHT_CLEAR[key] : 1))
      const value = `color-mix(in srgb, var(${token}) ${100 - clear}%, transparent)`
      if (key === "sidebar") {
        // The frame tint is a layer of its own: paint it with a solid colour and change only
        // its opacity, which the compositor handles without re-rasterising the sidebar.
        if (!this.frameSolid || this.frameLight !== light) {
          this.frameLight = light
          this.frameSolid =
            getComputedStyle(root).getPropertyValue("--v2-background-bg-deep").trim() || "#000"
          this.root.style.setProperty("--ocpp-frame-solid", this.frameSolid)
        }
        const alpha = String(Math.round(((100 - clear) / 100) * 1000) / 1000)
        if (alpha !== this.frameAlpha) {
          this.frameAlpha = alpha
          this.root.style.setProperty("--ocpp-frame-alpha", alpha)
        }
        continue
      }
      // During a drag the inline colour keeps the repaint local to these surfaces.
      // Do not memoise it in surfaceValues: release must still write the settled
      // value to the root variable once, through the normal path below.
      if (this.live && this.liveAllowed) {
        this.applyLive(key as Exclude<SectionKey, "sidebar">, clear)
        continue
      }
      if (this.surfaceValues.get(name) === value) continue
      this.surfaceValues.set(name, value)
      root.style.setProperty(name, value)
    }
    // Cards inside menus/settings: a denser material than their surface, so rows
    // stay readable however clear the surface itself is. Deferred while dragging: it is a
    // root variable, and writing it per tick would bring back the whole-document recalc.
    if (!this.live) {
      const cardClear = Math.round(clamp(prefs.panels, 0, SECTION_LIMIT) * (light ? 0.35 : 0.6))
      this.setRootVar(
        root,
        "--ocpp-card-bg",
        `color-mix(in srgb, var(--v2-background-bg-layer-01) ${100 - cardClear}%, transparent)`,
      )
    }
    const blur = clamp(prefs.blur, 0, BLUR_MAX)
    this.setRootVar(root, "--ocpp-blur", `${blur}px`)
    this.setRootVar(root, "--ocpp-blur-soft", `${Math.round(blur * 0.6)}px`)
  }

  private paint(prefs: PondPrefs) {
    const active = prefs.mode !== "off"
    const dark = isDark()
    // Backgrounds are exclusive: the image only shows in Image mode, never under koi or sharks.
    const wallpaper = prefs.mode === "wallpaper" ? this.options.getWallpaper() : { url: "" }
    // Section sliders change none of this. Skipping the writes matters most for the wallpaper:
    // reassigning its data URL re-parses megabytes and repaints the whole backdrop every tick.
    const painted = this.painted
    if (
      painted.mode === prefs.mode &&
      painted.dark === dark &&
      painted.strength === prefs.strength &&
      painted.dim === prefs.dim &&
      painted.depth === prefs.depth &&
      painted.url === wallpaper.url
    ) return
    this.painted = {
      mode: prefs.mode,
      dark,
      strength: prefs.strength,
      dim: prefs.dim,
      depth: prefs.depth,
      url: wallpaper.url,
    }

    this.root.style.display = active ? "block" : "none"
    if (!active) return

    const blend = dark ? "screen" : "multiply"
    const strength = String(clamp(prefs.strength, 0.1, 1))
    for (const canvas of [this.koiCanvas, this.sharkCanvas]) {
      canvas.style.mixBlendMode = blend
      canvas.style.opacity = strength
    }
    const contrast = `contrast(${(1 + 0.35 * clamp(prefs.depth, 0, 1)).toFixed(2)})`
    this.sharkCanvas.style.filter = `${dark ? "" : "invert(1) hue-rotate(180deg) saturate(0.85)"} ${contrast}`

    this.wall.style.opacity = wallpaper.url ? "1" : "0"
    if (!wallpaper.url) {
      this.wall.style.filter = "none"
      this.wall.style.backgroundImage = "none"
    } else if (dark) {
      // Dark: dimming darkens the image under light text.
      this.wall.style.filter = `brightness(${clamp(1 - prefs.dim / 100, 0, 1).toFixed(2)})`
      this.wall.style.backgroundImage = `url("${wallpaper.url}")`
    } else {
      // Light: dimming washes the image toward the theme's page colour instead, so
      // dark text never sits on a darkened picture. A floor keeps it readable at 0.
      const wash = Math.round(clamp(22 + prefs.dim * 0.75, 0, 92))
      const veil = `color-mix(in srgb, var(--v2-background-bg-deep, #f5f5f5) ${wash}%, transparent)`
      this.wall.style.filter = "saturate(0.9)"
      this.wall.style.backgroundImage = `linear-gradient(${veil}, ${veil}), url("${wallpaper.url}")`
    }
  }

  /**
   * Runs an engine in a worker so OpenCode's own slow frames never freeze the fish and
   * the fish never take frame time from OpenCode. Null when workers are unavailable or
   * one already failed here; the caller then runs the engine on this thread.
   */
  private startInWorker(canvas: HTMLCanvasElement, start: EngineStart): Engine | null {
    if (this.workerBroken || !workerEnginesSupported()) return null
    try {
      return new WorkerEngine(canvas, start, () => {
        // Failed after starting: fall back to this thread for good, with fresh canvases.
        this.workerBroken = true
        this.lastModeSignature = ""
        this.refresh()
      })
    } catch {
      this.workerBroken = true
      return null
    }
  }

  private startKoi(prefs: PondPrefs) {
    const canvas = this.koiCanvas
    // In forced-colours mode the glyphs turn into unreadable blocks, and the pond is decoration.
    canvas.style.display = matchMedia("(forced-colors: active)").matches ? "none" : "block"
    const count = clamp(Math.round(prefs.koiDensity), 1, 10)
    const young = prefs.sharkSize === "compact" ? count : prefs.sharkSize === "large" ? 0 : Math.round(count / 3)
    const depth = clamp(prefs.depth, 0, 1)
    const tone = { shadowAlpha: 0, alpha: 0.72 + 0.28 * depth, depthFloor: 0.62 - 0.34 * depth }
    const species = [{ type: "koi", count, young }]
    const palette = {
      dark: { page: [0, 0, 0], bg: [0, 0, 0], ...tone },
      light: { page: [255, 255, 255], bg: [255, 255, 255], ...tone },
    }
    const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches
    this.koi =
      this.startInWorker(canvas, { engine: "koi", light: !isDark(), speed: 0.95, species, palette, maxFps: MAX_FPS, reducedMotion }) ??
      mountKoi(canvas, { theme: isDark() ? "dark" : "light", avoid: null, speed: 0.95, species, palette, maxFps: MAX_FPS })
  }

  private startSharks(prefs: PondPrefs) {
    const canvas = this.sharkCanvas
    canvas.style.display = "block"
    const kinds = prefs.sharkKinds.length ? prefs.sharkKinds : ["classic"]
    const base = prefs.sharkSize === "compact" ? 0.75 : prefs.sharkSize === "large" ? 1.25 : 1
    const count = clamp(Math.round(prefs.sharkDensity), 1, 10)
    const step = 0.03 + 0.12 * clamp(prefs.depth, 0, 1)
    const specs = Array.from({ length: count }, (_, index) => ({
      kind: kinds[index % kinds.length],
      size: base * (1 - Math.min(0.5, index * step)),
    }))
    const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches
    this.sharks =
      this.startInWorker(canvas, { engine: "sharks", font: getComputedStyle(canvas).fontFamily, sharks: specs, maxFps: MAX_FPS, reducedMotion }) ??
      new OceanEngine(canvas, specs, { maxFps: MAX_FPS })
  }

  private stopEngines() {
    for (const engine of [this.koi, this.sharks]) {
      try { engine?.destroy() } catch {}
    }
    this.koi = null
    this.sharks = null
    // A canvas handed to a worker cannot be drawn on or handed over again: swap in
    // fresh, hidden ones, which also clears what the old engines drew.
    this.koiCanvas = freshCanvas(this.koiCanvas)
    this.sharkCanvas = freshCanvas(this.sharkCanvas)
  }
}

function freshCanvas(old: HTMLCanvasElement) {
  const canvas = document.createElement("canvas")
  canvas.id = old.id
  canvas.style.cssText = old.style.cssText
  canvas.style.display = "none"
  old.replaceWith(canvas)
  return canvas
}
