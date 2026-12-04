// Manual harness for the side-region controls. Not part of the bundle: `tsconfig` only
// compiles `src`, and `gui.tsx` no longer imports it. To run it again, import `runE2E`
// from "./e2e" in `gui.tsx` and call it from `setup()` behind a dev-only flag; it posts
// its steps to the local sink below and creates temporary sessions in the running app.
import type { MountedSession, PanelTab } from "@opencode/plugin/gui"

const SINK = "http://localhost:47811/"
const RUN_ID = "e2e-7"
export const E2E_PANEL = "e2e"

type Ctx = {
  id: string
  sessions: { current(): MountedSession | undefined }
  tabs: { open(s: { server: string; id: string }, o?: { focus?: boolean }): void; list(): readonly { key: string; session?: { id: string } }[]; close(key: string): void }
  layout: {
    open(key: string, session: any, o?: any): void
    close(key: string, session: any): void
    stored(session: any): readonly string[]
    state(key: string, session: any): string
    side: { opened(session: any): boolean; toggle(session: any): void }
  }
  commands: { run(id: string): boolean }
}

const post = (body: unknown) => fetch(SINK, { method: "POST", body: JSON.stringify(body) }).catch(() => {})
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
async function until<T>(find: () => T | null | undefined | false, ms = 3000): Promise<T | undefined> {
  const end = Date.now() + ms
  while (Date.now() < end) {
    const found = find()
    if (found) return found
    await wait(30)
  }
  return undefined
}

export const e2eTab = (id: string): PanelTab => ({ id, title: id.toUpperCase() })

const root = () => document.querySelector<HTMLElement>("#review-panel") ?? undefined
const strips = () => Array.from(document.querySelectorAll<HTMLElement>("[data-pane-strip]"))
const stripOf = (pane: string) => document.querySelector<HTMLElement>(`[data-pane-strip="${pane}"]`) ?? undefined
const keysOf = (pane: string) =>
  Array.from(stripOf(pane)?.querySelectorAll<HTMLElement>("[data-pane-tab]") ?? []).map((t) => t.dataset.paneTab!)
const textOf = (key: string) =>
  document.querySelector<HTMLElement>(`[data-pane-tab="${CSS.escape(key)}"]`)?.innerText.trim() ?? null
const splitButton = () =>
  root()?.querySelector<HTMLButtonElement>(".ocx-side-controls button") ?? undefined
const snapshot = () => ({
  side: keysOf("side"),
  split: keysOf("split"),
  bottom: keysOf("bottom"),
  bottomShown: !!document.querySelector('[data-slot="session-bottom-pane"]:not(.hidden)'),
  newTabs: strips().map((s) => Array.from(s.querySelectorAll('[role="tab"]')).filter((t) => !t.closest("[data-pane-tab]") && !t.hasAttribute("data-pane-tab")).length),
  hold: !!document.querySelector('[data-pane-tab*=":side-hold"]'),
  placeholder: !!Array.from(document.querySelectorAll("#review-panel *")).find((e) => e.childElementCount === 0 && e.textContent === "Select a file to open"),
  splitDisabled: splitButton()?.disabled ?? null,
  splitPressed: splitButton()?.getAttribute("aria-pressed") ?? null,
  max: !!document.querySelector("[data-pane-row][data-ocx-side-max]"),
})

/** A drag as the user makes one: another pointer id than the plugin's own replayed drags. */
function dragTab(tab: HTMLElement, x: number, y: number) {
  const rect = tab.getBoundingClientRect()
  const base = { pointerId: 7, pointerType: "mouse", isPrimary: true, bubbles: true, composed: true }
  tab.dispatchEvent(new PointerEvent("pointerdown", { ...base, cancelable: true, button: 0, buttons: 1, clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2 }))
  window.dispatchEvent(new PointerEvent("pointermove", { ...base, buttons: 1, clientX: x, clientY: y }))
  window.dispatchEvent(new PointerEvent("pointermove", { ...base, buttons: 1, clientX: x, clientY: y + 1 }))
  window.dispatchEvent(new PointerEvent("pointerup", { ...base, button: 0, buttons: 0, clientX: x, clientY: y + 1 }))
}
function userDrag(key: string, x: number, y: number) {
  const tab = tabEl(key)
  if (tab) dragTab(tab, x, y)
}
function centerSide() {
  const r = document.querySelector<HTMLElement>('[data-pane-content="side"]')?.getBoundingClientRect()
  return r && r.width > 0 ? ([r.left + r.width / 2, r.top + r.height / 2] as const) : undefined
}
function tabEl(key: string) {
  return document.querySelector<HTMLElement>(`[data-pane-tab="${CSS.escape(key)}"]`) ?? undefined
}
function dropOnStripEnd(key: string, pane: string) {
  const tab = tabEl(key)
  const strip = stripOf(pane)
  if (!tab || !strip) return false
  const tabs = Array.from(strip.querySelectorAll<HTMLElement>("[data-pane-tab]")).filter((t) => t.dataset.paneTab !== key)
  const last = tabs.at(-1)?.getBoundingClientRect()
  const r = strip.getBoundingClientRect()
  dragTab(tab, last ? last.right + 4 : r.left + 20, r.top + r.height / 2)
  return true
}
function dropOnStripStart(key: string, pane: string) {
  const tab = tabEl(key)
  const first = stripOf(pane)?.querySelector<HTMLElement>("[data-pane-tab]")?.getBoundingClientRect()
  if (!tab || !first) return false
  dragTab(tab, first.left + 3, first.top + first.height / 2)
  return true
}
function dropOnBottom(key: string) {
  const tab = tabEl(key)
  const chat = document.querySelector<HTMLElement>('[data-slot="session-chat-panel"]')?.getBoundingClientRect()
  if (!tab || !chat) return false
  dragTab(tab, chat.left + chat.width / 2, chat.bottom - 20)
  return true
}

export async function runE2E(ctx: Ctx) {
  try {
    if (localStorage.getItem("ocx-e2e") === RUN_ID) return
    localStorage.setItem("ocx-e2e", RUN_ID)
  } catch {
    return
  }
  const results: { name: string; ok: boolean; detail?: unknown }[] = []
  const check = async (name: string, ok: () => boolean, ms = 2500) => {
    const passed = !!(await until(ok, ms))
    results.push({ name, ok: passed, detail: snapshot() })
    void post({ step: name, ok: passed, state: snapshot() })
    return passed
  }

  const user = await until(() => ctx.sessions.current(), 15000)
  if (!user) return void post({ fatal: "no routed session" })
  const server = user.server
  const created: string[] = []
  let testTabKey: string | undefined
  try {
    const test = await server.client.session.create({ title: "E2E side region (temporary)", location: { directory: user.directory } })
    created.push(test.id)
    ctx.tabs.open({ server: server.id, id: test.id }, { focus: true })
    const session = await until(() => (ctx.sessions.current()?.id === test.id ? ctx.sessions.current() : undefined), 8000)
    if (!session) throw new Error("test session never routed")
    testTabKey = ctx.tabs.list().find((t) => t.session?.id === test.id)?.key
    await wait(800)

    // Test tabs: side chats, so they belong to another plugin as the user's tabs do.
    const sc = "opencode-sidechat"
    const now = Date.now()
    const chats: string[] = []
    for (const offset of [0, 1000, 2000]) {
      const chat = await server.client.session.create({
        title: "E2E side chat (temporary)",
        location: { directory: user.directory },
        metadata: { sidechat: { parent: test.id, after: null, created: now + offset } },
      })
      created.push(chat.id)
      chats.push(`${sc}:chat:${chat.id}`)
      server.data.session.remember(chat)
    }
    const [A, B, C] = chats

    const btn = (i: number) => root()?.querySelectorAll<HTMLButtonElement>(".ocx-side-controls button")[i]
    const clean = () => !snapshot().hold
    /** Back to the same start: region open, A B C in one column, nothing in split or bottom. */
    const reset = async () => {
      await wait(300)
      for (const k of [A, B, C]) if (ctx.layout.state(k, session) === "closed") ctx.layout.open(k, session, { tab: "append" })
      if (!ctx.layout.side.opened(session)) ctx.layout.side.toggle(session)
      for (const k of keysOf("bottom")) {
        userDrag(k, ...(centerSide() ?? [0, 0]))
        await wait(200)
      }
      if (keysOf("split").length > 0 && keysOf("side").length > 0) {
        btn(0)?.click()
        await until(() => keysOf("split").length === 0, 4000)
      }
      await until(() => keysOf("side").length === 3 && clean(), 3000)
    }
    const splitNow = async () => {
      for (let attempt = 0; attempt < 3; attempt++) {
        await wait(400)
        btn(0)?.click()
        if (await until(() => keysOf("split").length === 1 && keysOf("side").length === 2, 2000)) return
      }
      void post({ diag: "splitNow failed", state: snapshot() })
    }

    // 1. Three tabs in the first column.
    for (const k of [A, B, C]) ctx.layout.open(k, session, { tab: "select" })
    await check("open 3 tabs in side", () => keysOf("side").join() === [A, B, C].join() && keysOf("split").length === 0)
    await check("split button enabled with 3 tabs", () => btn(0)?.disabled === false)

    // 2. Split button -> two columns.
    btn(0)?.click()
    await check("split button: last tab opens the second column", () => keysOf("split").length === 1 && keysOf("side").length === 2)

    // 3. Split button again -> one column.
    await wait(300)
    btn(0)?.click()
    await check("split button again: one column, no placeholder left", () => keysOf("split").length === 0 && keysOf("side").length === 3 && clean(), 4000)

    // 4. The reported bug: drag every first-column tab onto the second column.
    await reset()
    await splitNow()
    for (const k of keysOf("side")) {
      dropOnStripEnd(k, "split")
      await wait(250)
    }
    await check(
      "drag left tabs onto right column: one column, button on",
      () => keysOf("split").length === 0 && keysOf("side").length === 3 && btn(0)?.disabled === false && clean(),
      5000,
    )

    // 5. Drag the second column's only tab onto the first column's strip.
    await reset()
    await splitNow()
    dropOnStripEnd(keysOf("split")[0], "side")
    await check("drag right tab onto left strip: one column", () => keysOf("split").length === 0 && keysOf("side").length === 3 && clean(), 4000)

    // 6. Same, dropped on the first column's body.
    await reset()
    await splitNow()
    userDrag(keysOf("split")[0], ...(centerSide() ?? [0, 0]))
    await check("drag right tab onto left body: one column", () => keysOf("split").length === 0 && keysOf("side").length === 3 && clean(), 4000)

    // 7. Reorder inside the first column keeps the split.
    await reset()
    await splitNow()
    {
      const [first, second] = keysOf("side")
      dropOnStripStart(second, "side")
      await check("reorder inside left column keeps split", () => keysOf("side")[0] === second && keysOf("side")[1] === first && keysOf("split").length === 1)
    }

    // 8. Close the whole left column while the right holds a tab.
    await reset()
    await splitNow()
    {
      const timeline: unknown[] = []
      const states = () => [A, B, C].map((k) => ctx.layout.state(k, session).slice(0, 2))
      timeline.push({ t: 0, ...snapshot(), states: states(), stored: ctx.layout.stored(session).length })
      for (const k of keysOf("side")) ctx.layout.close(k, session)
      const t0 = Date.now()
      while (Date.now() - t0 < 2000) {
        await wait(60)
        timeline.push({ t: Date.now() - t0, side: keysOf("side").map((k) => k.slice(-4)), split: keysOf("split").map((k) => k.slice(-4)), hold: snapshot().hold, states: states(), opened: ctx.layout.side.opened(session) })
      }
      void post({ diag: "close-left-column", timeline })
    }
    await check("close left column: remaining tab back in one column", () => keysOf("split").length === 0 && keysOf("side").length === 1 && clean(), 4000)
    await wait(1500)
    await check("…and nothing keeps moving afterwards", () => keysOf("side").length === 1 && clean(), 500)

    // 9. Maximize and restore; closing the region restores.
    await reset()
    btn(1)?.click()
    await check("maximize", () => snapshot().max)
    ctx.layout.side.toggle(session)
    await check("closing region restores maximize", () => !snapshot().max && !ctx.layout.side.opened(session))
    ctx.layout.side.toggle(session)
    await check("region reopens with its tabs", () => ctx.layout.side.opened(session) && keysOf("side").length === 3)

    // 10. A tab to the bottom pane, then close every side tab: the New tab view must show.
    await reset()
    dropOnBottom(C)
    await check("drag to bottom pane", () => keysOf("bottom").includes(C) && snapshot().bottomShown)
    for (const k of keysOf("side")) ctx.layout.close(k, session)
    await check("close all side tabs (tab left in bottom): New tab view", () => (snapshot().newTabs[0] ?? 0) > 0 && !snapshot().placeholder, 3000)

    // 11. Dismissing the New tab view must not bring it back.
    void post({ diag: "new-tab-strip", html: stripOf("side")?.outerHTML.slice(0, 3000) })
    const dismiss = stripOf("side")?.querySelector<HTMLButtonElement>(
      '[data-value^="new:"] [data-slot="tabs-trigger-close-button"] button',
    )
    dismiss?.click()
    await wait(900)
    await check("dismissed New tab stays dismissed", () => (snapshot().newTabs[0] ?? 0) === 0, 200)

    // 12. Close the bottom tab too: whole session empty, exactly one New tab view.
    ctx.layout.close(C, session)
    if (!ctx.layout.side.opened(session)) ctx.layout.side.toggle(session)
    await wait(700)
    await check("fully empty session: exactly one New tab view", () => {
      const s = snapshot()
      return s.newTabs.reduce((a, b) => a + b, 0) === 1 && !s.placeholder
    })
    for (const strip of strips())
      strip.querySelector<HTMLButtonElement>('[data-value^="new:"] [data-slot="tabs-trigger-close-button"] button')?.click()

    // 13. Side chats: numbering follows creation, not position; show reaches a hidden bottom pane.
    for (const k of [A, B]) ctx.layout.open(k, session, { tab: "select" })
    await check("side chat tabs numbered by creation", () => textOf(A) === "Side chat" && textOf(B) === "Side chat 2")
    dropOnStripStart(B, "side")
    await check(
      "reordered side chats keep their names",
      () => keysOf("side").indexOf(B) < keysOf("side").indexOf(A) && textOf(B) === "Side chat 2" && textOf(A) === "Side chat",
    )
    ctx.layout.close(A, session)
    await wait(200)
    dropOnBottom(B)
    await until(() => keysOf("bottom").includes(B))
    document.querySelector<HTMLButtonElement>('[data-slot="session-bottom-pane"] button[aria-label="Hide bottom panel"]')?.click()
    await until(() => !snapshot().bottomShown)
    ctx.commands.run(`${sc}.show`)
    await check("show side chats reveals hidden bottom pane", () => snapshot().bottomShown && ctx.layout.state(B, session) === "visible")
  } catch (error) {
    void post({ fatal: String(error), stack: (error as Error)?.stack })
  } finally {
    void post({ summary: results.map((r) => `${r.ok ? "PASS" : "FAIL"} ${r.name}`) })
    try {
      ctx.tabs.open({ server: server.id, id: user.id }, { focus: true })
      await wait(800)
      if (testTabKey) ctx.tabs.close(testTabKey)
      for (const id of created) await server.client.session.remove({ sessionID: id }).catch(() => {})
      void post({ cleanup: "done", removed: created.length })
    } catch (error) {
      void post({ cleanupError: String(error) })
    }
  }
}
