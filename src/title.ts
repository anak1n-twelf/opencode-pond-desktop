import type { PondPrefs, TitleFont } from "./prefs"

/*
 * Custom title for the new-session screen.
 *
 * OpenCode's wordmark is an SVG built from 6-unit blocks: each letter is 4×5
 * cells of x-height plus one ascender and one descender row (viewBox height
 * 42), letters 6 units apart, the first word in --icon-base and the rest in
 * --icon-strong-base, with the lower part of counters shaded in
 * --icon-weak-base at 16%. The "blocks" font below reproduces that grid.
 *
 * Update-safety: nothing in the app is patched. The title is mounted next to
 * `[data-component="new-session-wordmark"]` when it exists; the original logo is
 * only hidden after a replacement has actually been mounted in its box, so a
 * changed DOM simply leaves OpenCode's logo alone.
 */

const UNIT = 6
const HEIGHT = 7 * UNIT // rows 0 (ascender) … 6 (descender)

// '#' block · '+' shaded counter · '.' empty. Rows 0–6; row 0 = ascender, row 6 = descender.
const GLYPHS: Record<string, string[]> = {
  a: ["....", "####", "...#", "####", "#++#", "####", "...."],
  b: ["#...", "####", "#..#", "#++#", "#++#", "####", "...."],
  c: ["....", "####", "#...", "#+++", "#+++", "####", "...."],
  d: ["...#", "####", "#..#", "#++#", "#++#", "####", "...."],
  e: ["....", "####", "#..#", "####", "#+++", "####", "...."],
  f: ["###", "#..", "###", "#..", "#..", "#..", "..."],
  g: ["....", "####", "#..#", "#++#", "####", "...#", "####"],
  h: ["#...", "###.", "#..#", "#++#", "#++#", "#++#", "...."],
  i: ["#", ".", "#", "#", "#", "#", "."],
  j: [".#", "..", ".#", ".#", ".#", ".#", "##"],
  k: ["#...", "#..#", "#.#.", "##..", "#.#.", "#..#", "...."],
  l: ["#", "#", "#", "#", "#", "#", "."],
  m: [".....", "#####", "#.#.#", "#+#+#", "#+#+#", "#+#+#", "....."],
  n: ["....", "###.", "#..#", "#++#", "#++#", "#++#", "...."],
  o: ["....", "####", "#..#", "#++#", "#++#", "####", "...."],
  p: ["....", "####", "#..#", "#++#", "#++#", "####", "#..."],
  q: ["....", "####", "#..#", "#++#", "#++#", "####", "...#"],
  r: ["...", "###", "#..", "#..", "#..", "#..", "..."],
  s: ["....", "####", "#...", "####", "+++#", "####", "...."],
  t: ["#..", "###", "#..", "#..", "#..", "###", "..."],
  u: ["....", "#..#", "#++#", "#++#", "#++#", "####", "...."],
  v: ["....", "#..#", "#++#", "#++#", ".##.", ".##.", "...."],
  w: [".....", "#...#", "#+#+#", "#+#+#", "#+#+#", "#####", "....."],
  x: ["....", "#..#", "#..#", ".##.", "#..#", "#..#", "...."],
  y: ["....", "#..#", "#++#", "#++#", "####", "...#", "####"],
  z: ["....", "####", "...#", ".##.", "#...", "####", "...."],
  "0": ["####", "#..#", "#++#", "#++#", "#++#", "####", "...."],
  "1": ["##.", ".#.", ".#.", ".#.", ".#.", "###", "..."],
  "2": ["####", "...#", "####", "#...", "#...", "####", "...."],
  "3": ["####", "...#", ".###", "...#", "...#", "####", "...."],
  "4": ["#..#", "#..#", "####", "...#", "...#", "...#", "...."],
  "5": ["####", "#...", "####", "...#", "...#", "####", "...."],
  "6": ["####", "#...", "####", "#++#", "#++#", "####", "...."],
  "7": ["####", "...#", "...#", "..#.", "..#.", "..#.", "...."],
  "8": ["####", "#..#", "####", "#++#", "#++#", "####", "...."],
  "9": ["####", "#..#", "####", "...#", "...#", "####", "...."],
  ".": [".", ".", ".", ".", ".", "#", "."],
  ",": [".", ".", ".", ".", ".", "#", "#"],
  ":": [".", ".", "#", ".", "#", ".", "."],
  "-": ["...", "...", "...", "###", "...", "...", "..."],
  _: ["....", "....", "....", "....", "....", "....", "####"],
  "!": ["#", "#", "#", "#", ".", "#", "."],
  "?": ["####", "...#", ".###", ".#..", "....", ".#..", "...."],
  "/": ["..#", "..#", ".#.", ".#.", "#..", "#..", "..."],
  "'": ["#", "#", ".", ".", ".", ".", "."],
  "+": ["...", "...", ".#.", "###", ".#.", "...", "..."],
  "#": [".#.#", "####", ".#.#", "####", ".#.#", "....", "...."],
  " ": ["..", "..", "..", "..", "..", "..", ".."],
}

const FONT_STACKS: Record<Exclude<TitleFont, "blocks">, { family: string; weight: number; style?: string }> = {
  sans: { family: "var(--v2-font-family-sans, var(--font-family-sans, system-ui)), system-ui, sans-serif", weight: 700 },
  mono: { family: "var(--font-family-mono, ui-monospace), ui-monospace, SFMono-Regular, Consolas, monospace", weight: 700 },
  serif: { family: "Georgia, 'Iowan Old Style', 'Times New Roman', serif", weight: 600, style: "italic" },
  heavy: { family: "'Segoe UI Black', 'Arial Black', Impact, system-ui, sans-serif", weight: 900 },
}

/** Lowercase, accents stripped, unknown characters dropped. */
function normalize(text: string) {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .split("")
    .filter((char) => GLYPHS[char])
    .join("")
    .replace(/\s+/g, " ")
    .trim()
}

/** Index where the strong tone starts: after the first word, else at the middle. */
function splitAt(text: string) {
  const space = text.indexOf(" ")
  return space > 0 ? space : Math.ceil(text.length / 2)
}

const SVG_NS = "http://www.w3.org/2000/svg"

function blocksSvg(text: string, twoTone: boolean) {
  const clean = normalize(text)
  const split = twoTone ? splitAt(clean) : clean.length
  const paths = { base: "", strong: "", weak: "" }
  let x = 0
  clean.split("").forEach((char, index) => {
    const rows = GLYPHS[char]!
    const tone = index < split ? "base" : "strong"
    rows.forEach((row, y) => {
      // Merge horizontal runs into one rect each.
      let start = -1
      let kind = ""
      const flush = (end: number) => {
        if (start < 0) return
        const rect = `M${x + start * UNIT} ${y * UNIT}h${(end - start) * UNIT}v${UNIT}h${-(end - start) * UNIT}Z`
        if (kind === "#") paths[tone] += rect
        else paths.weak += rect
        start = -1
      }
      for (let col = 0; col <= row.length; col++) {
        const cell = row[col] ?? "."
        const solid = cell === "#" || cell === "+"
        if (solid && start >= 0 && cell === kind) continue
        flush(col)
        if (solid) {
          start = col
          kind = cell
        }
      }
    })
    x += rows[0]!.length * UNIT + UNIT
  })
  const width = Math.max(UNIT, x - UNIT)

  const svg = document.createElementNS(SVG_NS, "svg")
  svg.setAttribute("viewBox", `0 0 ${width} ${HEIGHT}`)
  svg.setAttribute("fill", "none")
  svg.setAttribute("preserveAspectRatio", "xMidYMid meet")
  const add = (d: string, fill: string, opacity?: string) => {
    if (!d) return
    const path = document.createElementNS(SVG_NS, "path")
    path.setAttribute("d", d)
    path.setAttribute("fill", fill)
    if (opacity) path.setAttribute("opacity", opacity)
    svg.append(path)
  }
  // Same layering as OpenCode: weak counters behind the strokes; the whole mark's
  // opacity is set on the container (OpenCode draws its logo at 16%).
  add(paths.weak, "var(--icon-weak-base, currentColor)")
  add(paths.base, "var(--icon-base, currentColor)")
  add(paths.strong, "var(--icon-strong-base, currentColor)")
  return svg
}

function textSvg(text: string, font: Exclude<TitleFont, "blocks">, twoTone: boolean) {
  const clean = text.replace(/\s+/g, " ").trim()
  const stack = FONT_STACKS[font]
  const svg = document.createElementNS(SVG_NS, "svg")
  svg.setAttribute("preserveAspectRatio", "xMidYMid meet")
  const node = document.createElementNS(SVG_NS, "text")
  node.setAttribute("x", "0")
  node.setAttribute("y", "0")
  node.setAttribute("dominant-baseline", "alphabetic")
  node.style.fontFamily = stack.family
  node.style.fontWeight = String(stack.weight)
  node.style.fontSize = "100px"
  node.style.letterSpacing = font === "mono" ? "0" : "-0.02em"
  if (stack.style) node.style.fontStyle = stack.style
  const split = twoTone ? splitAt(clean) : clean.length
  const first = document.createElementNS(SVG_NS, "tspan")
  first.textContent = clean.slice(0, split)
  first.setAttribute("fill", "var(--icon-base, currentColor)")
  const second = document.createElementNS(SVG_NS, "tspan")
  second.textContent = clean.slice(split)
  second.setAttribute("fill", "var(--icon-strong-base, currentColor)")
  node.append(first, second)
  svg.append(node)
  // Tight viewBox from the rendered glyphs, refreshed once web fonts settle.
  const fit = () => {
    try {
      const box = node.getBBox()
      if (box.width > 0 && box.height > 0) {
        const pad = box.height * 0.04
        svg.setAttribute("viewBox", `${box.x - pad} ${box.y - pad} ${box.width + pad * 2} ${box.height + pad * 2}`)
      }
    } catch {}
  }
  requestAnimationFrame(fit)
  void document.fonts?.ready.then(fit)
  return svg
}

export class TitleRuntime {
  private readonly getPrefs: () => PondPrefs
  private host: HTMLElement | null = null
  private node: HTMLDivElement | null = null
  private signature = ""
  private observer: MutationObserver
  private frame = 0

  constructor(getPrefs: () => PondPrefs) {
    this.getPrefs = getPrefs
    // The new-session screen mounts and unmounts as you navigate; re-check on
    // DOM changes, batched to one check per frame.
    this.observer = new MutationObserver(() => {
      if (this.frame) return
      this.frame = requestAnimationFrame(() => {
        this.frame = 0
        this.sync()
      })
    })
    this.observer.observe(document.body, { childList: true, subtree: true })
    this.sync()
  }

  /** Re-applies prefs; call when they change. An unchanged title is left alone. */
  refresh() {
    this.sync()
  }

  destroy() {
    this.observer.disconnect()
    if (this.frame) cancelAnimationFrame(this.frame)
    this.unmount()
  }

  private unmount() {
    this.node?.remove()
    this.node = null
    this.host?.removeAttribute("data-ocpp-title")
    this.host?.removeAttribute("data-ocpp-replaced")
    this.host = null
    this.signature = ""
  }

  private sync() {
    const prefs = this.getPrefs()
    const text = prefs.titleText.trim()
    const replace = prefs.titleMode === "replace"
    const wanted = replace || text.length > 0
    const host = document.querySelector<HTMLElement>('[data-component="new-session-wordmark"]')
    const box = host?.querySelector<HTMLElement>(':scope > [data-slot="wordmark-box"]')

    if (!wanted || !host || !box) {
      if (this.node) this.unmount()
      return
    }
    if (host !== this.host || !this.node?.isConnected) {
      this.unmount()
      this.host = host
    }

    const signature = [text, prefs.titleFont, prefs.titleSize, prefs.titleMode, prefs.titleTone, prefs.titleOpacity].join("|")
    if (signature === this.signature && this.node) return
    this.signature = signature

    this.node?.remove()
    const node = document.createElement("div")
    node.className = "ocpp-brand"
    node.dataset.mode = prefs.titleMode
    node.setAttribute("aria-hidden", "true")
    node.style.setProperty("--ocpp-title-size", String(prefs.titleSize / 100))
    node.style.opacity = String(prefs.titleOpacity / 100)
    if (text) {
      node.append(
        prefs.titleFont === "blocks" ? blocksSvg(text, prefs.titleTone) : textSvg(text, prefs.titleFont, prefs.titleTone),
      )
    }
    host.append(node)
    this.node = node
    host.setAttribute("data-ocpp-title", prefs.titleMode)
    // Only hide the original once the replacement is in place.
    host.toggleAttribute("data-ocpp-replaced", replace)
  }
}
