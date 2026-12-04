import { Schema } from "effect"

export type PondMode = "koi" | "sharks" | "wallpaper" | "off"
export type SharkSize = "compact" | "balanced" | "large"
export type TitleFont = "blocks" | "sans" | "mono" | "serif" | "heavy"
export type TitleMode = "above" | "replace"

/** Above the logo the title stays smaller than OpenCode's wordmark. */
export const TITLE_MAX: Record<TitleMode, number> = { above: 70, replace: 100 }

/**
 * Surface sections. Each value is "how much background shows through", 0–100.
 * `sidebar` keeps its old key for stored prefs but now drives the whole window
 * frame: title bar (including the window-controls area), sidebar and gaps.
 */
export type SectionKey = "sidebar" | "chat" | "composer" | "right" | "panels"

export interface PondPrefs {
  readonly mode: PondMode
  readonly strength: number
  readonly koiDensity: number
  readonly sharkKinds: readonly string[]
  readonly sharkSize: SharkSize
  readonly sharkDensity: number
  readonly depth: number
  readonly wallUrl: string
  readonly wallName: string
  readonly wallBytes: number
  readonly dim: number
  readonly sidebar: number
  readonly chat: number
  readonly composer: number
  readonly right: number
  readonly panels: number
  readonly blur: number
  readonly glass: boolean
  readonly titleText: string
  readonly titleFont: TitleFont
  /** Percent of OpenCode's letter height (above) or of the logo box (replace). */
  readonly titleSize: number
  readonly titleMode: TitleMode
  /** First word in the lighter tone, the rest in the strong tone, like OpenCode. */
  readonly titleTone: boolean
  /** Opacity of the title; OpenCode draws its own logo at 16. */
  readonly titleOpacity: number
}

export type PondPrefsDraft = {
  -readonly [K in keyof PondPrefs]: K extends "sharkKinds" ? string[] : PondPrefs[K]
}

/** Every surface slider runs the full range: readability is the user's call. */
export const SECTION_LIMIT = 100

export const BLUR_MAX = 40

export type PresetId = "subtle" | "balanced" | "glass" | "solid"

export const PRESETS: Record<PresetId, Pick<PondPrefs, SectionKey | "blur" | "glass">> = {
  subtle: { sidebar: 40, chat: 10, composer: 20, right: 20, panels: 8, blur: 12, glass: true },
  balanced: { sidebar: 70, chat: 25, composer: 45, right: 45, panels: 15, blur: 18, glass: true },
  glass: { sidebar: 90, chat: 45, composer: 75, right: 70, panels: 30, blur: 26, glass: true },
  solid: { sidebar: 0, chat: 0, composer: 0, right: 0, panels: 0, blur: 0, glass: false },
}

export const defaultPrefs: PondPrefs = {
  mode: "koi",
  strength: 0.62,
  koiDensity: 4,
  sharkKinds: ["hammerhead", "classic", "mako", "thresher", "tiger", "zebra"],
  sharkSize: "balanced",
  sharkDensity: 4,
  depth: 0.6,
  wallUrl: "",
  wallName: "",
  wallBytes: 0,
  dim: 30,
  ...PRESETS.balanced,
  titleText: "",
  titleFont: "blocks",
  titleSize: 35,
  titleMode: "above",
  titleTone: true,
  titleOpacity: 30,
}

export const pondPrefsSchema = Schema.Struct({
  mode: Schema.Literals(["koi", "sharks", "wallpaper", "off"]),
  strength: Schema.Number,
  koiDensity: Schema.Number,
  sharkKinds: Schema.Array(Schema.String),
  sharkSize: Schema.Literals(["compact", "balanced", "large"]),
  sharkDensity: Schema.Number,
  depth: Schema.Number,
  wallUrl: Schema.String,
  wallName: Schema.String,
  wallBytes: Schema.Number,
  dim: Schema.Number,
  composer: Schema.Number,
  sidebar: Schema.Number,
  right: Schema.Number,
  panels: Schema.Number,
  glass: Schema.Boolean,
  // Added in 1.1; optional so prefs stored by 1.0 still decode.
  chat: Schema.optional(Schema.Number),
  blur: Schema.optional(Schema.Number),
  // Added in 1.2 (custom title).
  titleText: Schema.optional(Schema.String),
  titleFont: Schema.optional(Schema.Literals(["blocks", "sans", "mono", "serif", "heavy"])),
  titleSize: Schema.optional(Schema.Number),
  titleMode: Schema.optional(Schema.Literals(["above", "replace"])),
  titleTone: Schema.optional(Schema.Boolean),
  titleOpacity: Schema.optional(Schema.Number),
})

/** Fills fields older stored prefs don't have. */
export function resolvePrefs(value: Partial<PondPrefs> | undefined): PondPrefs {
  const merged = { ...defaultPrefs, ...(value ?? {}) } as PondPrefs
  const mode = merged.titleMode ?? defaultPrefs.titleMode
  return {
    ...merged,
    chat: merged.chat ?? defaultPrefs.chat,
    blur: merged.blur ?? defaultPrefs.blur,
    titleText: merged.titleText ?? defaultPrefs.titleText,
    titleFont: merged.titleFont ?? defaultPrefs.titleFont,
    titleMode: mode,
    titleSize: Math.min(TITLE_MAX[mode], Math.max(10, merged.titleSize ?? defaultPrefs.titleSize)),
    titleTone: merged.titleTone ?? defaultPrefs.titleTone,
    titleOpacity: Math.min(100, Math.max(10, merged.titleOpacity ?? defaultPrefs.titleOpacity)),
  }
}

export function activePreset(prefs: PondPrefs): PresetId | undefined {
  return (Object.keys(PRESETS) as PresetId[]).find((id) => {
    const preset = PRESETS[id]
    return (Object.keys(preset) as Array<keyof typeof preset>).every((key) => preset[key] === prefs[key])
  })
}
