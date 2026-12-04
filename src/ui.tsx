import { createEffect, createSignal, For, onCleanup, Show, type JSX } from "solid-js"
import { Portal } from "solid-js/web"
import type { Ui } from "@opencode/plugin/gui"
import type { i18n } from "./i18n"
import {
  activePreset,
  BLUR_MAX,
  PRESETS,
  SECTION_LIMIT,
  type PondMode,
  type PondPrefs,
  type PondPrefsDraft,
  type PresetId,
  TITLE_MAX,
  type SectionKey,
  type SharkSize,
  type TitleFont,
  type TitleMode,
} from "./prefs"
import { SHARK_KINDS, type Wallpaper } from "./runtime"

type Key = keyof typeof i18n.en

/** The slice of the plugin context the controls need. */
export interface PondUiContext {
  t(key: Key): string
  readonly ui: Ui
}

export interface PondApi {
  prefs(): PondPrefs
  update(mutate: (draft: PondPrefsDraft) => void): void
  wallpaper(): Wallpaper
  /** Resolves to an i18n key on failure. */
  chooseWallpaper(file: File): Promise<Key | undefined>
  removeWallpaper(): void
  openSettings(): void
  /** Paint section colours inline while a slider is being dragged. */
  beginLive(): void
  endLive(): void
}

interface Row {
  readonly id: string
  readonly title: string
  readonly description?: string
  readonly control: () => JSX.Element
  /** Control goes under the text instead of beside it (in the quick panel). */
  readonly stack?: boolean
  readonly when?: () => boolean
}

interface Group {
  readonly id: string
  readonly tab: "background" | "surfaces" | "title"
  readonly title: string
  readonly rows: readonly Row[]
  readonly when?: () => boolean
}

const SHARK_LABELS: Record<(typeof SHARK_KINDS)[number], string> = {
  hammerhead: "Hammerhead",
  classic: "Classic",
  mako: "Mako",
  thresher: "Thresher",
  tiger: "Tiger",
  zebra: "Zebra",
  greathammer: "Great hammerhead",
  nurse: "Nurse",
}

const SECTIONS: readonly SectionKey[] = ["sidebar", "chat", "composer", "right", "panels"]
const TITLE_FONTS: readonly TitleFont[] = ["blocks", "sans", "mono", "serif", "heavy"]
const TITLE_MAX_LENGTH = 40

const reducedTransparency = () =>
  typeof matchMedia === "function" && matchMedia("(prefers-reduced-transparency: reduce)").matches

const kb = (bytes: number) =>
  bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1048576).toFixed(1)} MB`

// ---------------------------------------------------------------------------
// Atoms

function Segmented<T extends string>(props: {
  label: string
  value: T | undefined
  options: ReadonlyArray<{ value: T; label: string }>
  onChange(value: T): void
}) {
  return (
    <div class="ocpp-seg" role="radiogroup" aria-label={props.label} style={{ "--ocpp-seg-count": props.options.length }}>
      <For each={props.options}>
        {(option) => (
          <button
            type="button"
            role="radio"
            class="ocpp-seg-item"
            aria-checked={props.value === option.value}
            onClick={() => props.onChange(option.value)}
          >
            {option.label}
          </button>
        )}
      </For>
    </div>
  )
}

function Slider(props: {
  label: string
  value: number
  min: number
  max: number
  step?: number
  /** Shown after the number, e.g. "%" or "px". */
  unit?: string
  onInput(value: number): void
  onDragStart?: () => void
  onDragEnd?: () => void
}) {
  const step = () => props.step ?? 1
  const fill = () => `${((props.value - props.min) / (props.max - props.min)) * 100}%`
  // The field shows the typed text while focused, so partial input ("", "7", "7.") is not rewritten mid-edit.
  const [draft, setDraft] = createSignal<string>()
  const parse = (raw: string) => {
    const n = Number.parseFloat(raw.replace(",", "."))
    return Number.isFinite(n) ? n : undefined
  }
  const snap = (value: number) => {
    const aligned = Math.round(value / step()) * step()
    return Math.min(props.max, Math.max(props.min, Number(aligned.toFixed(2))))
  }
  const commit = (raw: string) => {
    const value = parse(raw)
    if (value === undefined) return
    const next = snap(value)
    if (next !== props.value) props.onInput(next)
  }
  const reset = () => {
    const raw = draft()
    if (raw !== undefined) commit(raw)
    setDraft(undefined)
  }
  return (
    <div class="ocpp-slider">
      <input
        type="range"
        class="ocpp-range"
        aria-label={props.label}
        min={props.min}
        max={props.max}
        step={step()}
        value={props.value}
        style={{ "--ocpp-fill": fill() }}
        onPointerDown={() => props.onDragStart?.()}
        onPointerUp={() => props.onDragEnd?.()}
        onPointerCancel={() => props.onDragEnd?.()}
        onInput={(event) => props.onInput(Number(event.currentTarget.value))}
      />
      <span class="ocpp-out">
        <input
          type="text"
          inputmode="decimal"
          class="ocpp-num"
          aria-label={props.label}
          value={draft() ?? String(props.value)}
          onFocus={() => setDraft(String(props.value))}
          onInput={(event) => {
            const raw = event.currentTarget.value
            setDraft(raw)
            commit(raw)
          }}
          onBlur={reset}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur()
            if (event.key === "Escape") {
              event.stopPropagation()
              setDraft(undefined)
              event.currentTarget.blur()
            }
          }}
        />
        <Show when={props.unit}>{props.unit}</Show>
      </span>
    </div>
  )
}

function WallpaperControl(props: { ctx: PondUiContext; api: PondApi }) {
  const [error, setError] = createSignal<Key>()
  const [busy, setBusy] = createSignal(false)
  let input: HTMLInputElement | undefined
  const wall = () => props.api.wallpaper()
  const pick = async () => {
    const file = input?.files?.[0]
    if (input) input.value = ""
    if (!file) return
    setBusy(true)
    setError(await props.api.chooseWallpaper(file))
    setBusy(false)
  }
  return (
    <div class="ocpp-wall">
      <div class="ocpp-wall-card" classList={{ "is-empty": !wall().url }}>
        <Show when={wall().url} fallback={<div class="ocpp-thumb is-empty" aria-hidden="true" />}>
          <img class="ocpp-thumb" src={wall().url} alt="" />
        </Show>
        <div class="ocpp-wall-info">
          <span class="ocpp-wall-name">{wall().url ? wall().name || "wallpaper.jpg" : props.ctx.t("wallpaper.empty")}</span>
          <Show when={wall().url}>
            <span class="ocpp-wall-size">{kb(wall().bytes)}</span>
          </Show>
        </div>
      </div>
      <div class="ocpp-wall-actions">
        <input ref={input} type="file" accept="image/*" hidden onChange={pick} />
        <props.ctx.ui.Button size="small" variant="neutral" busy={busy()} onClick={() => input?.click()}>
          {props.ctx.t(wall().url ? "wallpaper.replace" : "wallpaper.choose")}
        </props.ctx.ui.Button>
        <Show when={wall().url}>
          <props.ctx.ui.Button size="small" variant="danger" onClick={() => props.api.removeWallpaper()}>
            {props.ctx.t("wallpaper.remove")}
          </props.ctx.ui.Button>
        </Show>
      </div>
      <Show when={error()}>{(key) => <p class="ocpp-error">{props.ctx.t(key())}</p>}</Show>
    </div>
  )
}

// ---------------------------------------------------------------------------
// One definition of every setting, laid out two ways below.

function buildGroups(ctx: PondUiContext, api: PondApi): Group[] {
  const t = ctx.t.bind(ctx)
  const p = api.prefs
  const creatures = () => p().mode === "koi" || p().mode === "sharks"
  const set = <K extends keyof PondPrefsDraft>(key: K, value: PondPrefsDraft[K]) =>
    api.update((draft) => {
      draft[key] = value
    })

  return [
    {
      id: "background",
      tab: "background",
      title: t("section.background"),
      rows: [
        {
          id: "mode",
          title: t("mode.title"),
          description: t("mode.description"),
          stack: true,
          control: () => (
            <Segmented<PondMode>
              label={t("mode.title")}
              value={p().mode}
              options={[
                { value: "koi", label: t("mode.koi") },
                { value: "sharks", label: t("mode.sharks") },
                { value: "wallpaper", label: t("mode.wallpaper") },
                { value: "off", label: t("mode.off") },
              ]}
              onChange={(value) => set("mode", value)}
            />
          ),
        },
      ],
    },
    {
      id: "creatures",
      tab: "background",
      title: t("section.creatures"),
      when: creatures,
      rows: [
        {
          id: "density",
          title: t("density.title"),
          control: () => (
            <Slider
              label={t("density.title")}
              min={1}
              max={10}
              value={p().mode === "sharks" ? p().sharkDensity : p().koiDensity}
              onInput={(value) => set(p().mode === "sharks" ? "sharkDensity" : "koiDensity", value)}
            />
          ),
        },
        {
          id: "size",
          title: t("size.title"),
          control: () => (
            <Segmented<SharkSize>
              label={t("size.title")}
              value={p().sharkSize}
              options={[
                { value: "compact", label: t("size.compact") },
                { value: "balanced", label: t("size.balanced") },
                { value: "large", label: t("size.large") },
              ]}
              onChange={(value) => set("sharkSize", value)}
            />
          ),
        },
        {
          id: "depth",
          title: t("depth.title"),
          description: t("depth.description"),
          control: () => (
            <Slider
              label={t("depth.title")}
              min={0}
              max={100}
              value={Math.round(p().depth * 100)}
              unit="%"
              onInput={(value) => set("depth", value / 100)}
            />
          ),
        },
        {
          id: "brightness",
          title: t("brightness.title"),
          control: () => (
            <Slider
              label={t("brightness.title")}
              min={10}
              max={100}
              value={Math.round(p().strength * 100)}
              unit="%"
              onInput={(value) => set("strength", value / 100)}
            />
          ),
        },
        {
          id: "species",
          title: t("species.title"),
          stack: true,
          when: () => p().mode === "sharks",
          control: () => (
            <div class="ocpp-chips" role="group" aria-label={t("species.title")}>
              <For each={SHARK_KINDS}>
                {(kind) => (
                  <button
                    type="button"
                    class="ocpp-chip"
                    aria-pressed={p().sharkKinds.includes(kind)}
                    onClick={() =>
                      api.update((draft) => {
                        const rest = draft.sharkKinds.filter((item) => item !== kind)
                        draft.sharkKinds = rest.length === draft.sharkKinds.length ? [...rest, kind] : rest
                      })
                    }
                  >
                    {SHARK_LABELS[kind]}
                  </button>
                )}
              </For>
            </div>
          ),
        },
      ],
    },
    {
      id: "wallpaper",
      tab: "background",
      title: t("section.wallpaper"),
      when: () => p().mode === "wallpaper",
      rows: [
        {
          id: "wallpaper-image",
          title: t("wallpaper.title"),
          description: t("wallpaper.description"),
          stack: true,
          control: () => <WallpaperControl ctx={ctx} api={api} />,
        },
        {
          id: "dim",
          title: t("dim.title"),
          description: t("dim.description"),
          when: () => !!api.wallpaper().url,
          control: () => (
            <Slider
              label={t("dim.title")}
              min={0}
              max={90}
              value={p().dim}
              unit="%"
              onInput={(value) => set("dim", value)}
            />
          ),
        },
      ],
    },
    {
      id: "style",
      tab: "surfaces",
      title: t("section.style"),
      rows: [
        {
          id: "preset",
          title: t("preset.title"),
          description: t("preset.description"),
          stack: true,
          control: () => (
            <Segmented<PresetId>
              label={t("preset.title")}
              value={activePreset(p())}
              options={(Object.keys(PRESETS) as PresetId[]).map((id) => ({ value: id, label: t(`preset.${id}`) }))}
              onChange={(id) => api.update((draft) => Object.assign(draft, PRESETS[id]))}
            />
          ),
        },
        {
          id: "blur",
          title: t("blur.title"),
          description: t("blur.description"),
          control: () => (
            <Slider
              label={t("blur.title")}
              min={0}
              max={BLUR_MAX}
              value={p().blur}
              unit="px"
              onInput={(value) => set("blur", value)}
            />
          ),
        },
        {
          id: "glass",
          title: t("glass.title"),
          description: t("glass.description"),
          control: () => (
            <ctx.ui.Switch
              label={t("glass.title")}
              hideLabel
              checked={p().glass}
              onChange={(value) => set("glass", value)}
            />
          ),
        },
      ],
    },
    {
      id: "sections",
      tab: "surfaces",
      title: t("section.sections"),
      rows: SECTIONS.map(
        (key): Row => ({
          id: `section-${key}`,
          title: t(`${key}.title`),
          description: t(`${key}.description`),
          control: () => (
            <Slider
              label={t(`${key}.title`)}
              min={0}
              max={SECTION_LIMIT}
              value={Math.min(p()[key], SECTION_LIMIT)}
              unit="%"
              onInput={(value) => set(key, value)}
              onDragStart={() => api.beginLive()}
              onDragEnd={() => api.endLive()}
            />
          ),
        }),
      ),
    },
    {
      id: "title",
      tab: "title",
      title: t("section.title"),
      rows: [
        {
          id: "title-text",
          title: t("title.text"),
          description: t("title.text.description"),
          stack: true,
          control: () => (
            <div class="ocpp-text">
              <ctx.ui.TextInput
                label={t("title.text")}
                placeholder={t("title.placeholder")}
                value={p().titleText}
                onInput={(value) => set("titleText", value.slice(0, TITLE_MAX_LENGTH))}
              />
            </div>
          ),
        },
        {
          id: "title-mode",
          title: t("title.mode"),
          description: t("title.mode.description"),
          stack: true,
          control: () => (
            <Segmented<TitleMode>
              label={t("title.mode")}
              value={p().titleMode}
              options={[
                { value: "above", label: t("title.mode.above") },
                { value: "replace", label: t("title.mode.replace") },
              ]}
              onChange={(mode) =>
                api.update((draft) => {
                  draft.titleMode = mode
                  // Coming back from Replace, keep the title smaller than the logo.
                  draft.titleSize = Math.min(draft.titleSize, TITLE_MAX[mode])
                  if (mode === "replace" && draft.titleSize < 60) draft.titleSize = 80
                })
              }
            />
          ),
        },
        {
          id: "title-font",
          title: t("title.font"),
          stack: true,
          control: () => (
            <div class="ocpp-chips" role="radiogroup" aria-label={t("title.font")}>
              <For each={TITLE_FONTS}>
                {(font) => (
                  <button
                    type="button"
                    role="radio"
                    class="ocpp-chip"
                    data-font={font}
                    aria-pressed={p().titleFont === font}
                    aria-checked={p().titleFont === font}
                    onClick={() => set("titleFont", font)}
                  >
                    {t(`title.font.${font}`)}
                  </button>
                )}
              </For>
            </div>
          ),
        },
        {
          id: "title-size",
          title: t("title.size"),
          description: t("title.size.description"),
          control: () => (
            <Slider
              label={t("title.size")}
              min={10}
              max={TITLE_MAX[p().titleMode]}
              value={Math.min(p().titleSize, TITLE_MAX[p().titleMode])}
              unit="%"
              onInput={(value) => set("titleSize", value)}
            />
          ),
        },
        {
          id: "title-opacity",
          title: t("title.opacity"),
          description: t("title.opacity.description"),
          control: () => (
            <Slider
              label={t("title.opacity")}
              min={10}
              max={100}
              value={p().titleOpacity}
              unit="%"
              onInput={(value) => set("titleOpacity", value)}
            />
          ),
        },
        {
          id: "title-tone",
          title: t("title.tone"),
          description: t("title.tone.description"),
          control: () => (
            <ctx.ui.Switch
              label={t("title.tone")}
              hideLabel
              checked={p().titleTone}
              onChange={(value) => set("titleTone", value)}
            />
          ),
        },
      ],
    },
  ]
}

function Notes(props: { ctx: PondUiContext; api: PondApi }) {
  return (
    <>
      <Show when={props.api.prefs().mode === "off"}>
        <p class="ocpp-note">{props.ctx.t("hint.off")}</p>
      </Show>
      <Show when={reducedTransparency()}>
        <p class="ocpp-note is-warn">{props.ctx.t("hint.reduced")}</p>
      </Show>
      <Show when={props.api.prefs().titleMode === "replace" && !props.api.prefs().titleText.trim()}>
        <p class="ocpp-note">{props.ctx.t("title.hint.replaceEmpty")}</p>
      </Show>
    </>
  )
}

// ---------------------------------------------------------------------------
// Quick panel: floats over the app for live tweaking.

export function QuickPanel(props: {
  ctx: PondUiContext
  api: PondApi
  open: boolean
  onClose(): void
  /** The panel lost focus to the rest of the app: a press outside it, or into a web view. */
  onDismiss(): void
}) {
  const groups = buildGroups(props.ctx, props.api)
  const [tab, setTab] = createSignal<Group["tab"]>("background")
  const t = (key: Key) => props.ctx.t(key)
  let panel: HTMLDivElement | undefined

  // Close when the user moves on to another surface. Pointer down, in the capture phase, so a surface that stops
  // its own events still counts; a press inside the panel (sliders, chips, the file picker's button) does not.
  createEffect(() => {
    if (!props.open) return
    const onPointerDown = (event: PointerEvent) => {
      if (panel && event.composedPath().includes(panel)) return
      props.onDismiss()
    }
    // A press inside a web view or iframe (the browser panel, previews) never reaches this document: the window
    // only blurs, with focus moved to that frame. Switching to another app also blurs, but leaves focus here.
    const onBlur = () => {
      window.setTimeout(() => {
        const active = document.activeElement
        if (active && /^(IFRAME|WEBVIEW)$/.test(active.tagName)) props.onDismiss()
      })
    }
    document.addEventListener("pointerdown", onPointerDown, true)
    window.addEventListener("blur", onBlur)
    onCleanup(() => {
      document.removeEventListener("pointerdown", onPointerDown, true)
      window.removeEventListener("blur", onBlur)
    })
  })

  return (
    <Show when={props.open}>
      <Portal>
        <div
          ref={panel}
          id="oc-pond-panel"
          class="ocpp"
          role="dialog"
          aria-label={t("plugin.title")}
          onKeyDown={(event) => event.key === "Escape" && props.onClose()}
        >
          <header class="ocpp-head">
            <span class="ocpp-mark" aria-hidden="true">
              <props.ctx.ui.Icon name="appearance" size="small" />
            </span>
            <span class="ocpp-title">{t("plugin.title")}</span>
            <props.ctx.ui.IconButton icon="close" label={t("panel.close")} size="small" onClick={() => props.onClose()} />
          </header>
          <div class="ocpp-tabs">
            <Segmented<Group["tab"]>
              label={t("plugin.title")}
              value={tab()}
              options={[
                { value: "background", label: t("tab.background") },
                { value: "surfaces", label: t("tab.surfaces") },
                { value: "title", label: t("tab.title") },
              ]}
              onChange={setTab}
            />
          </div>
          <div class="ocpp-body">
            <For each={groups.filter((group) => group.tab === tab())}>
              {(group) => (
                <Show when={group.when?.() ?? true}>
                  <section class="ocpp-group" aria-label={group.title}>
                    <h3 class="ocpp-group-title">{group.title}</h3>
                    <For each={group.rows}>
                      {(row) => (
                        <Show when={row.when?.() ?? true}>
                          <div class="ocpp-field" classList={{ "is-stack": row.stack }}>
                            <div class="ocpp-field-text">
                              <span class="ocpp-field-title">{row.title}</span>
                              <Show when={row.description && row.stack}>
                                <span class="ocpp-field-desc">{row.description}</span>
                              </Show>
                            </div>
                            <div class="ocpp-field-control" title={row.stack ? undefined : row.description}>
                              {row.control()}
                            </div>
                          </div>
                        </Show>
                      )}
                    </For>
                  </section>
                </Show>
              )}
            </For>
            <Notes ctx={props.ctx} api={props.api} />
          </div>
          <footer class="ocpp-foot">
            <span class="ocpp-foot-hint">{t("hint.shortcut")}</span>
            <props.ctx.ui.Button size="small" variant="ghost" onClick={() => props.api.openSettings()}>
              {t("panel.settings")}
            </props.ctx.ui.Button>
          </footer>
        </div>
      </Portal>
    </Show>
  )
}

// ---------------------------------------------------------------------------
// Settings → ASCII Pond: the same settings in the app's native layout.

export function SettingsView(props: { ctx: PondUiContext; api: PondApi; target?: string }) {
  const groups = buildGroups(props.ctx, props.api)
  const ui = props.ctx.ui
  return (
    <div class="ocpp ocpp-settings">
      <ui.SettingsLayout title={props.ctx.t("plugin.title")} description={props.ctx.t("plugin.description")}>
        <Notes ctx={props.ctx} api={props.api} />
        <For each={groups}>
          {(group) => (
            <Show when={group.when?.() ?? true}>
              <ui.SettingsSection title={group.title}>
                <For each={group.rows}>
                  {(row) => (
                    <Show when={row.when?.() ?? true}>
                      <ui.SettingsRow id={row.id} title={row.title} description={row.description}>
                        <div class="ocpp-settings-control" classList={{ "is-wide": row.stack }}>
                          {row.control()}
                        </div>
                      </ui.SettingsRow>
                    </Show>
                  )}
                </For>
              </ui.SettingsSection>
            </Show>
          )}
        </For>
      </ui.SettingsLayout>
    </div>
  )
}

/** Settings search entries, indexed without mounting the page. */
export function settingsEntries(ctx: PondUiContext) {
  const keys: Array<[string, Key]> = [
    ["mode", "mode.title"],
    ["density", "density.title"],
    ["depth", "depth.title"],
    ["brightness", "brightness.title"],
    ["wallpaper-image", "wallpaper.title"],
    ["dim", "dim.title"],
    ["preset", "preset.title"],
    ["blur", "blur.title"],
    ["glass", "glass.title"],
    ...SECTIONS.map((key): [string, Key] => [`section-${key}`, `${key}.title`]),
    ["title-text", "section.title"],
    ["title-mode", "title.mode"],
    ["title-font", "title.font"],
    ["title-size", "title.size"],
    ["title-opacity", "title.opacity"],
    ["title-tone", "title.tone"],
  ]
  return keys.map(([id, key]) => ({ id, title: ctx.t(key) }))
}
