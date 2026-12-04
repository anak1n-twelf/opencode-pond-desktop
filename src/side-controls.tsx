import { createEffect, createSignal, onCleanup, onMount } from "solid-js"
import type { Keybinds, Layout, MountedSession, Ui } from "@opencode/plugin/gui"
import type { i18n } from "./i18n"

/**
 * DeepSeek Harness's two side panel controls, on OpenCode's side region:
 * - Split shows two tabs side by side. It reuses the host's own split pane (the one a tab dragged onto the lower half
 *   of the panel opens) by replaying that drag, and the stylesheet lays the two panes out as columns when the region
 *   is wide enough. Splitting back drags the split pane's tabs onto the first strip.
 * - Maximize lets the side region take the conversation's room until restored or until the region closes.
 */

type Key = keyof (typeof i18n)["en"]

export interface SideControlsContext {
  readonly id: string
  t(key: Key): string
  readonly ui: Ui
  readonly layout: Layout
  readonly keybinds: Keybinds
}

/** Attribute on the screen's pane row while its side region is maximized. */
export const MAX_ATTRIBUTE = "data-ocx-side-max"

/** Session keys whose side region is maximized. Not stored: a reload starts restored, as DeepSeek Harness does. */
const [maximized, setMaximized] = createSignal<ReadonlySet<string>>(new Set())

const setMax = (key: string, on: boolean) =>
  setMaximized((current) => {
    if (current.has(key) === on) return current
    const next = new Set(current)
    if (on) next.add(key)
    else next.delete(key)
    return next
  })

/** The controls each mounted screen registers, so a command reaches the routed session's. */
const mounted = new Map<string, { split(): void; maximize(): void }>()

/** Runs on the routed session's controls; false (the key passes on) when no side region is mounted for it. */
export const sideCommands = {
  split(key: string | undefined): false | void {
    const controls = key ? mounted.get(key) : undefined
    if (!controls) return false
    controls.split()
  },
  maximize(key: string | undefined): false | void {
    const controls = key ? mounted.get(key) : undefined
    if (!controls) return false
    controls.maximize()
  },
}

/** The placeholder panel that holds the split pane while its tabs move back (see `unsplit`). */
export const HOLD_ID = "side-hold"
/** A second placeholder, for moves that must leave a tab in each pane (see `collapse`). */
export const HOLD_SECOND = "side-hold-2"

/** Resolves with `find()`'s first truthy result, checking every 16ms for up to `ms` (~1s); undefined if it never comes. */
async function until<T>(find: () => T | null | undefined, ms = 1000): Promise<T | undefined> {
  for (let attempt = 0; attempt < Math.ceil(ms / 16); attempt++) {
    const found = find()
    if (found) return found
    await new Promise((resolve) => setTimeout(resolve, 16))
  }
  return undefined
}

/** A pointer id no real device uses, so the replayed drag never mixes with the user's own pointer. */
const POINTER = 0x5eed

/**
 * Replays the host's tab drag: press on the tab, move past its 4px threshold to the drop point, release. The host's
 * drag code hit-tests the point and moves the tab exactly as a hand drag would.
 */
export function dragTab(tab: HTMLElement, x: number, y: number) {
  const rect = tab.getBoundingClientRect()
  const base = { pointerId: POINTER, pointerType: "mouse", isPrimary: true, bubbles: true, composed: true }
  tab.dispatchEvent(
    new PointerEvent("pointerdown", {
      ...base,
      cancelable: true,
      button: 0,
      buttons: 1,
      clientX: rect.left + rect.width / 2,
      clientY: rect.top + rect.height / 2,
    }),
  )
  window.dispatchEvent(new PointerEvent("pointermove", { ...base, buttons: 1, clientX: x, clientY: y }))
  window.dispatchEvent(new PointerEvent("pointermove", { ...base, buttons: 1, clientX: x, clientY: y + 1 }))
  window.dispatchEvent(new PointerEvent("pointerup", { ...base, button: 0, buttons: 0, clientX: x, clientY: y + 1 }))
}

/** DeepSeek Harness's floor for a pane, as a fraction of the split (its side panel passes 0.2). */
const MIN_FRACTION = 0.2
const FRACTIONS_KEY = "ocx-side-split"

/** The first column's share of the width, per session, as the user last left it. */
function readFraction(session: string) {
  try {
    const value = (JSON.parse(localStorage.getItem(FRACTIONS_KEY) ?? "{}") as Record<string, number>)[session]
    return typeof value === "number" && value >= MIN_FRACTION && value <= 1 - MIN_FRACTION ? value : 0.5
  } catch {
    return 0.5
  }
}

function saveFraction(session: string, fraction: number) {
  try {
    const all = JSON.parse(localStorage.getItem(FRACTIONS_KEY) ?? "{}") as Record<string, number>
    delete all[session]
    all[session] = Math.round(fraction * 1000) / 1000
    // Newest last; keep the 50 most recent sessions.
    const entries = Object.entries(all).slice(-50)
    localStorage.setItem(FRACTIONS_KEY, JSON.stringify(Object.fromEntries(entries)))
  } catch {
    // Storage unavailable: the split still resizes, it just starts even next time.
  }
}

const clampFraction = (value: number) => Math.min(1 - MIN_FRACTION, Math.max(MIN_FRACTION, value))

/**
 * Puts DeepSeek Harness's column divider on the split pane's leading edge: no layout room of its own, a hairline on the
 * seam, an 8px grip that shows on hover, a drag that previews live and is kept on release. Double-click evens the
 * columns; the arrow keys move it in 2% steps. Returns the cleanup, which also gives the panes back their own sizing.
 */
function attachDivider(side: HTMLElement, split: HTMLElement, session: string, label: string) {
  const divider = document.createElement("div")
  divider.className = "ocx-split-divider"
  divider.setAttribute("role", "separator")
  divider.setAttribute("aria-orientation", "vertical")
  divider.setAttribute("aria-label", label)
  divider.setAttribute("aria-valuemin", String(MIN_FRACTION * 100))
  divider.setAttribute("aria-valuemax", String((1 - MIN_FRACTION) * 100))
  divider.tabIndex = 0
  split.appendChild(divider)

  let fraction = readFraction(session)
  // Grow factors of at least 1 each, so a pane left alone for a moment still fills the stack.
  const apply = (next: number) => {
    fraction = clampFraction(next)
    const unit = Math.min(fraction, 1 - fraction)
    side.style.flexGrow = String(fraction / unit)
    split.style.flexGrow = String((1 - fraction) / unit)
    divider.setAttribute("aria-valuenow", String(Math.round(fraction * 100)))
  }
  apply(fraction)

  const rtl = () => getComputedStyle(divider).direction === "rtl"
  const onPointerDown = (event: PointerEvent) => {
    if (event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    const stack = split.parentElement
    const extent = stack?.getBoundingClientRect().width ?? 0
    if (extent <= 0) return
    const origin = event.clientX
    const start = fraction
    const sign = rtl() ? -1 : 1
    try {
      divider.setPointerCapture(event.pointerId)
    } catch {
      // A pointer the browser no longer tracks: the drag still follows events that reach the divider.
    }
    divider.dataset.dragging = ""
    document.documentElement.dataset.ocxSplitResizing = ""
    const move = (moved: PointerEvent) => apply(start + (sign * (moved.clientX - origin)) / extent)
    const end = () => {
      divider.removeEventListener("pointermove", move)
      divider.removeEventListener("pointerup", end)
      divider.removeEventListener("pointercancel", end)
      delete divider.dataset.dragging
      delete document.documentElement.dataset.ocxSplitResizing
      saveFraction(session, fraction)
    }
    divider.addEventListener("pointermove", move)
    divider.addEventListener("pointerup", end)
    divider.addEventListener("pointercancel", end)
  }
  const onDoubleClick = () => {
    apply(0.5)
    saveFraction(session, fraction)
  }
  const onKeyDown = (event: KeyboardEvent) => {
    const step = event.key === "ArrowLeft" ? -0.02 : event.key === "ArrowRight" ? 0.02 : 0
    if (!step) return
    event.preventDefault()
    apply(fraction + (rtl() ? -step : step))
    saveFraction(session, fraction)
  }
  divider.addEventListener("pointerdown", onPointerDown)
  divider.addEventListener("dblclick", onDoubleClick)
  divider.addEventListener("keydown", onKeyDown)

  return () => {
    divider.remove()
    delete document.documentElement.dataset.ocxSplitResizing
    side.style.flexGrow = ""
    split.style.flexGrow = ""
  }
}

/** The middle of a pane's body, or undefined while it has no size (region closed, animating, narrow screen). */
function centerOf(root: Element, pane: "side" | "split") {
  const bounds = root.querySelector<HTMLElement>(`[data-pane-content="${pane}"]`)?.getBoundingClientRect()
  return bounds && bounds.width > 0 && bounds.height > 0
    ? ([bounds.left + bounds.width / 2, bounds.top + bounds.height / 2] as const)
    : undefined
}

const strip = (panel: Element, pane: "side" | "split") => panel.querySelector<HTMLElement>(`[data-pane-strip="${pane}"]`)
const tabsOf = (element: Element | null) =>
  element ? Array.from(element.querySelectorAll<HTMLElement>("[data-pane-tab]")) : []

export function SideControls(props: { ctx: SideControlsContext; session: MountedSession }) {
  const { ctx } = props
  let anchor: HTMLSpanElement | undefined
  const panel = () => anchor?.closest<HTMLElement>("#review-panel") ?? undefined
  const row = () => anchor?.closest<HTMLElement>("[data-pane-row]") ?? undefined

  const [split, setSplit] = createSignal(false)
  const [sideTabs, setSideTabs] = createSignal(0)
  const [columns, setColumns] = createSignal<{ side: HTMLElement; split: HTMLElement } | undefined>(undefined, {
    equals: (a, b) => a?.side === b?.side && a?.split === b?.split,
  })
  const sync = () => {
    const root = panel()
    if (!root || busy) return
    // Two columns only while both panes show; a split pane left alone reads as one column.
    setSplit(!!strip(root, "split") && !!strip(root, "side"))
    setSideTabs(tabsOf(strip(root, "side")).length)
    const sidePane = root.querySelector<HTMLElement>('[data-slot="session-side-pane"][data-pane="side"]')
    const splitPane = root.querySelector<HTMLElement>('[data-slot="session-side-pane"][data-pane="split"]')
    setColumns(sidePane && splitPane ? { side: sidePane, split: splitPane } : undefined)
    const alone = strip(root, "split") && !strip(root, "side")
    if (!alone) {
      collapsed = ""
      relaunch()
      return
    }
    // Once per set of stranded tabs: a collapse the host does not follow must not repeat on every observer call.
    const stranded = tabsOf(strip(root, "split"))
      .map((tab) => tab.dataset.paneTab)
      .filter((key) => key !== `${ctx.id}:${HOLD_ID}` && key !== `${ctx.id}:${HOLD_SECOND}`)
      .join("\n")
    if (!stranded || stranded === collapsed || !opened() || ctx.layout.narrow()) return
    collapsed = stranded
    queueMicrotask(() => void collapse(root))
  }
  let collapsed = ""

  // DeepSeek Harness's divider between the two columns, for as long as both show.
  createEffect(() => {
    const current = columns()
    if (!current) return
    onCleanup(attachDivider(current.side, current.split, props.session.key, ctx.t("side.resize")))
  })

  const opened = () => ctx.layout.side.opened(props.session)
  const max = () => maximized().has(props.session.key)
  const canSplit = () => split() || sideTabs() > 1

  const toggleSplit = () => {
    const root = panel()
    if (!root || busy) return
    const side = strip(root, "side")
    if (!side) return

    if (strip(root, "split")) {
      void unsplit(root)
    } else {
      // The selected tab opens the second column; the first keeps the tab before it.
      const tabs = tabsOf(side)
      if (tabs.length < 2) return
      const active =
        side.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.closest<HTMLElement>("[data-pane-tab]") ??
        tabs[tabs.length - 1]
      const content = root.querySelector<HTMLElement>('[data-pane-content="side"]')
      if (!active || !content) return
      const bounds = content.getBoundingClientRect()
      dragTab(active, bounds.left + bounds.width / 2, bounds.top + bounds.height * 0.75)
    }
    queueMicrotask(sync)
  }

  /**
   * Back to one column: every tab of the split pane is dropped on the first pane's body. The host (2.4.1) keeps a tab
   * in the split pane when moving it out would leave no tab outside the first pane, so a placeholder tab of this
   * plugin holds the split pane meanwhile and closes last, taking the split pane with it.
   */
  let busy = false
  /**
   * Runs one tab-moving job against the session it started in: the hold tab opens and closes there even if the user
   * routes another session meanwhile, and the drags stop once the panel no longer shows that session.
   */
  const job = async (root: HTMLElement, work: (input: { hold: string; stale: () => boolean }) => Promise<void>) => {
    if (busy) return
    busy = true
    const session = props.session
    const hold = `${ctx.id}:${HOLD_ID}`
    const stale = () => props.session.key !== session.key || !root.isConnected
    try {
      ctx.layout.open(hold, session, { tab: "append" })
      await work({ hold, stale })
    } finally {
      ctx.layout.close(hold, session)
      busy = false
      queueMicrotask(sync)
    }
  }
  const tabFor = (root: HTMLElement, key: string) =>
    root.querySelector<HTMLElement>(`[data-pane-tab="${CSS.escape(key)}"]`)
  const inStrip = (root: HTMLElement, pane: "side" | "split", key: string) =>
    root.querySelector(`[data-pane-strip="${pane}"] [data-pane-tab="${CSS.escape(key)}"]`)
  const moveAll = (root: HTMLElement, keys: readonly string[], stale: () => boolean) => {
    for (const key of keys) {
      const tab = tabFor(root, key)
      const side = centerOf(root, "side")
      if (tab && side && !stale()) dragTab(tab, ...side)
    }
  }

  /**
   * Back to one column: every tab of the split pane is dropped on the first pane's body. The host (2.4.1) keeps a tab
   * in the split pane when moving it out would leave no tab outside the first pane, so a placeholder tab of this
   * plugin holds the split pane meanwhile and closes last, taking the split pane with it.
   */
  const unsplit = (root: HTMLElement) =>
    job(root, async ({ hold, stale }) => {
      const keys = tabsOf(strip(root, "split")).flatMap((tab) =>
        tab.dataset.paneTab && tab.dataset.paneTab !== hold ? [tab.dataset.paneTab] : [],
      )
      const placeholder = await until(() => tabFor(root, hold))
      const split = centerOf(root, "split")
      if (!placeholder || !split || stale()) return
      dragTab(placeholder, ...split)
      await until(() => inStrip(root, "split", hold))
      moveAll(root, keys, stale)
    })

  /**
   * A tab dropped on the second column's tab when the first column holds no other leaves every tab in the split pane,
   * which the host then draws alone as the only column. Nothing reads as split any more, but the split button found
   * no first strip and turned off. Move those tabs back to the first pane, the one-column state the button expects.
   *
   * The host keeps a pane's last tab where it is, so two placeholders do it: both open in the first pane (a new tab of
   * this plugin lands there), the second moves to the split pane, and every real tab can then leave the split pane
   * while each pane still holds a placeholder. Closing both takes the split pane with them.
   */
  const collapse = (root: HTMLElement) =>
    job(root, async ({ hold, stale }) => {
      const second = `${ctx.id}:${HOLD_SECOND}`
      const session = props.session
      const left = () =>
        tabsOf(strip(root, "split")).flatMap((tab) =>
          tab.dataset.paneTab && tab.dataset.paneTab !== hold && tab.dataset.paneTab !== second
            ? [tab.dataset.paneTab]
            : [],
        )
      const keys = left()
      if (keys.length === 0) return
      try {
        if (!(await until(() => inStrip(root, "side", hold))) || stale()) return
        ctx.layout.open(second, session, { tab: "append" })
        const placeholder = await until(() => inStrip(root, "side", second) && tabFor(root, second))
        const split = centerOf(root, "split")
        if (!placeholder || !split || stale()) return
        dragTab(placeholder, ...split)
        if (!(await until(() => inStrip(root, "split", second))) || stale()) return
        moveAll(root, keys, stale)
        await until(() => left().length === 0, 500)
      } finally {
        ctx.layout.close(second, session)
      }
    })

  /**
   * Closing the last tab of the side region shows the host's New tab view only when the session has no tab anywhere
   * else; with a tab left in the bottom pane it showed a bare "Select a file to open". Open the New tab view then too,
   * once per time the region empties, through the strip's own + button.
   */
  // Set while the strips hold a real tab, or when the region opens: only emptying them, not the user dismissing the
  // New tab view, opens it again.
  let armed = false
  const relaunch = () => {
    const root = panel()
    if (!root || busy || !opened() || ctx.layout.narrow()) return
    const strips = Array.from(root.querySelectorAll<HTMLElement>("[data-pane-strip]"))
    if (strips.some((element) => element.querySelector("[data-pane-tab]"))) {
      armed = true
      return
    }
    const empty = strips.length > 0 && strips.every((element) => !element.querySelector('[role="tab"]'))
    if (!empty || !armed) return
    armed = false
    // With a primary launcher, + runs that item instead of showing the New tab view: leave the strip as the host has it.
    if (ctx.layout.side.menu().some((item) => item.primary)) return
    // The host opens the view itself when the whole session is empty: give it a moment, then check again.
    setTimeout(() => {
      const first = strip(root, "side") ?? strips[0]
      if (!first?.isConnected || first.querySelector('[role="tab"], [data-pane-tab]') || !opened()) return
      // The strip's own + : its last button outside any tab and outside these controls.
      const add = Array.from(first.querySelectorAll<HTMLButtonElement>("button"))
        .filter(
          (button) =>
            !button.closest('[role="tab"], [data-pane-tab], [data-slot="tabs-trigger-wrapper"], .ocx-side-controls'),
        )
        .at(-1)
      add?.click()
    }, 120)
  }

  createEffect(() => {
    // A region opened onto an empty strip needs the same check as one emptied while open.
    if (!opened()) return
    armed = true
    queueMicrotask(sync)
  })

  const toggleMax = () => setMax(props.session.key, !max())

  /**
   * The host refuses to move the second column's only tab out of it, so dropping it on the first column did nothing.
   * Watch the user's own drags: a drag of that tab released over the first column ends the split, as the button does.
   */
  const watchDrops = (root: HTMLElement) => {
    let source: { key: string; x: number; y: number; pointer: number } | undefined
    const over = (x: number, y: number) =>
      [strip(root, "side"), root.querySelector<HTMLElement>('[data-pane-content="side"]')].some((element) => {
        const r = element?.getBoundingClientRect()
        return !!r && r.width > 0 && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom
      })
    const down = (event: PointerEvent) => {
      source = undefined
      if (event.pointerId === POINTER || event.button !== 0 || busy) return
      const tab = (event.target as Element | null)?.closest<HTMLElement>('[data-pane-strip="split"] [data-pane-tab]')
      if (!tab?.dataset.paneTab || !root.contains(tab)) return
      source = { key: tab.dataset.paneTab, x: event.clientX, y: event.clientY, pointer: event.pointerId }
    }
    const up = (event: PointerEvent) => {
      const from = source
      source = undefined
      if (!from || event.pointerId !== from.pointer || busy) return
      if (Math.hypot(event.clientX - from.x, event.clientY - from.y) < 5 || !over(event.clientX, event.clientY)) return
      const only = tabsOf(strip(root, "split")).map((tab) => tab.dataset.paneTab)
      if (only.length !== 1 || only[0] !== from.key) return
      setTimeout(() => {
        // Still there once the host has handled the drop: it was refused.
        if (!busy && strip(root, "side") && inStrip(root, "split", from.key)) void unsplit(root)
      }, 80)
    }
    window.addEventListener("pointerdown", down, true)
    window.addEventListener("pointerup", up, true)
    onCleanup(() => {
      window.removeEventListener("pointerdown", down, true)
      window.removeEventListener("pointerup", up, true)
    })
  }

  onMount(() => {
    sync()
    const root = panel()
    if (!root) return
    watchDrops(root)
    // The strips and the pane stack change only when tabs open, close or move: watch those, never the panel bodies.
    const observer = new MutationObserver(sync)
    const watch = () => {
      observer.disconnect()
      const stack = root.querySelector('[data-slot="session-review-content"] > div')
      if (stack) observer.observe(stack, { childList: true })
      root.querySelectorAll("[data-pane-strip]").forEach((element) => observer.observe(element, { childList: true }))
    }
    const outer = new MutationObserver(() => {
      watch()
      sync()
    })
    const stack = root.querySelector('[data-slot="session-review-content"] > div')
    if (stack) outer.observe(stack, { childList: true })
    watch()
    onCleanup(() => {
      observer.disconnect()
      outer.disconnect()
    })
  })

  // The row attribute drives the stylesheet. A closed region always restores, so the conversation never stays hidden.
  createEffect(() => {
    const on = max() && opened()
    row()?.toggleAttribute(MAX_ATTRIBUTE, on)
  })
  createEffect(() => {
    if (!opened() && max()) setMax(props.session.key, false)
  })
  // The host draws these controls on whichever pane leads, so they remount when the panes change: leave the attribute
  // to the new copy, and clear it only once no copy is left (region gone, plugin disabled).
  onCleanup(() => {
    const element = row()
    if (!element) return
    queueMicrotask(() => {
      if (!element.querySelector(".ocx-side-controls")) element.removeAttribute(MAX_ATTRIBUTE)
    })
  })

  // The slot stays mounted across session switches: register under whichever session it shows now.
  createEffect(() => {
    const key = props.session.key
    mounted.set(key, { split: toggleSplit, maximize: toggleMax })
    onCleanup(() => {
      if (mounted.get(key)?.split === toggleSplit) mounted.delete(key)
    })
  })

  const splitLabel = () =>
    split() ? ctx.t("side.unsplit") : canSplit() ? ctx.t("side.split") : ctx.t("side.splitNeedsTabs")
  const maxLabel = () => (max() ? ctx.t("side.restore") : ctx.t("side.maximize"))

  return (
    <span ref={anchor} class="ocx-side-controls">
      <ctx.ui.Tooltip value={splitLabel()} keys={ctx.keybinds.keybind(`${ctx.id}.side-split`)} placement="bottom">
        <ctx.ui.IconButton
          icon="split"
          label={splitLabel()}
          size="large"
          pressed={split()}
          disabled={!canSplit()}
          onClick={toggleSplit}
        />
      </ctx.ui.Tooltip>
      <ctx.ui.Tooltip value={maxLabel()} keys={ctx.keybinds.keybind(`${ctx.id}.side-maximize`)} placement="bottom">
        <ctx.ui.IconButton
          icon="outline-maximize"
          label={maxLabel()}
          size="large"
          pressed={max()}
          onClick={toggleMax}
        />
      </ctx.ui.Tooltip>
    </span>
  )
}
