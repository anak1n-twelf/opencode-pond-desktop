// Runs the koi pond or the sharks off the UI thread. The page hands over its canvas
// (transferControlToOffscreen) and forwards pointer, tap, resize and visibility; this
// worker steps the simulation and draws. OpenCode's own long frames (markdown and tool
// output being laid out and painted) then no longer freeze the fish, and the fish no
// longer take frame time away from OpenCode.
import { DARK, LIGHT, Pond, POND_TIMING, PondRenderer, SPECIES } from "../vendor/pond.js"
import { AsciiRenderer, World, type SharkSpec } from "../vendor/ascii-sharks.js"

export interface KoiStart {
  engine: "koi"
  light: boolean
  speed: number
  species: Array<{ type: string; count?: number; young?: number }>
  palette: { dark?: Record<string, unknown>; light?: Record<string, unknown> }
}

export interface SharksStart {
  engine: "sharks"
  font: string
  sharks: SharkSpec[]
}

export type EngineStart = (KoiStart | SharksStart) & { maxFps: number; reducedMotion: boolean }

export type ToWorker =
  | ({ type: "start"; canvas: OffscreenCanvas; width: number; height: number; dpr: number } & EngineStart)
  | { type: "resize"; width: number; height: number; dpr: number }
  | { type: "pointer"; x: number; y: number; active: boolean }
  | { type: "tap"; x: number; y: number }
  | { type: "visible"; visible: boolean }

interface Driver {
  resize(width: number, height: number, dpr: number): void
  advance(dt: number): void
  pointer(x: number, y: number, active: boolean): void
  tap(x: number, y: number): void
  /** Draw a still frame (reduced motion); false when the engine keeps animating anyway. */
  still(): boolean
}

function koiDriver(canvas: OffscreenCanvas, start: KoiStart & { reducedMotion: boolean }): Driver {
  const species = start.species.map(({ type, ...config }) => SPECIES[type](config))
  const themes = { dark: {}, light: {} } as { dark: Record<string, unknown>; light: Record<string, unknown> }
  for (const [name, base] of [["dark", DARK], ["light", LIGHT]] as const) {
    themes[name] = Object.assign({}, base, ...species.map((s) => s.colors?.[name]), start.palette[name])
  }
  const pond = new Pond(species)
  const renderer = new PondRenderer(canvas, themes)
  renderer.setTheme(start.light)
  const { STEP, MAX_STEPS, WAKE_STEP } = POND_TIMING
  let acc = 0
  let wakeAcc = 0
  return {
    resize(width, height, dpr) {
      renderer.resize(width, height, dpr)
      pond.resize(width, height)
      pond.avoid = []
      renderer.setDimBoxes([])
    },
    advance(dt) {
      // Same stepping as mount(): reduced motion keeps the pond alive at a fifth of the speed.
      acc += dt * start.speed * (start.reducedMotion ? 0.2 : 1)
      let steps = 0
      while (acc >= STEP && steps < MAX_STEPS) {
        pond.step(STEP)
        acc -= STEP
        steps++
      }
      if (steps === MAX_STEPS) acc = 0
      wakeAcc += steps * STEP
      for (; wakeAcc >= WAKE_STEP; wakeAcc -= WAKE_STEP) {
        if (renderer.energy) {
          renderer.depositWake(pond)
          renderer.diffuse(WAKE_STEP)
        }
      }
      renderer.render(pond)
    },
    pointer(x, y, active) {
      pond.pointer.x = x
      pond.pointer.y = y
      pond.pointer.active = active
    },
    tap(x, y) {
      pond.feed(x, y)
    },
    still: () => false,
  }
}

function sharksDriver(canvas: OffscreenCanvas, start: SharksStart & { reducedMotion: boolean }): Driver {
  const STEP = 1 / 60
  const MAX_STEPS = 4
  const world = new World(start.sharks)
  const renderer = new AsciiRenderer(canvas)
  renderer.setFontFamily(start.font)
  let acc = 0
  return {
    resize(width, height, dpr) {
      renderer.resize(width, height, dpr)
      world.resize(width, height, renderer.cellWidth, renderer.cellHeight)
    },
    advance(dt) {
      acc += dt
      let steps = 0
      while (acc >= STEP && steps < MAX_STEPS) {
        world.step(STEP)
        acc -= STEP
        steps++
      }
      if (steps === MAX_STEPS) acc = 0
      renderer.render(world, dt)
    },
    pointer(x, y, active) {
      world.pointer.x = x
      world.pointer.y = y
      world.pointer.active = active
    },
    tap(x, y) {
      if (!start.reducedMotion) world.splash(x, y)
    },
    // Reduced motion: one settled frame, as OceanEngine.drawStill does.
    still() {
      if (!start.reducedMotion) return false
      if (world.time < 4) for (let i = 0; i < 240; i++) world.step(STEP)
      renderer.render(world, STEP)
      return true
    },
  }
}

let driver: Driver | null = null
let minFrameMs = 0
let raf = 0
let last = 0
let visible = true
let animate = true

function frame(now: number) {
  raf = requestAnimationFrame(frame)
  if (!driver) return
  if (!last) {
    last = now
    return
  }
  // Skipped frames carry their time over: `last` only moves on a drawn frame.
  if (now - last < minFrameMs) return
  const dt = Math.min(0.1, (now - last) / 1000)
  last = now
  driver.advance(dt)
}

function schedule() {
  cancelAnimationFrame(raf)
  raf = 0
  last = 0
  if (driver && visible && animate) raf = requestAnimationFrame(frame)
}

addEventListener("message", (event: MessageEvent<ToWorker>) => {
  const msg = event.data
  switch (msg.type) {
    case "start": {
      minFrameMs = msg.maxFps > 0 ? 1000 / msg.maxFps - 1.5 : 0
      driver = msg.engine === "koi" ? koiDriver(msg.canvas, msg) : sharksDriver(msg.canvas, msg)
      driver.resize(msg.width, msg.height, msg.dpr)
      animate = !driver.still()
      schedule()
      break
    }
    case "resize":
      if (!driver || msg.width < 1 || msg.height < 1) return
      driver.resize(msg.width, msg.height, msg.dpr)
      if (!animate) driver.still()
      break
    case "pointer":
      driver?.pointer(msg.x, msg.y, msg.active)
      break
    case "tap":
      driver?.tap(msg.x, msg.y)
      break
    case "visible":
      visible = msg.visible
      schedule()
      break
  }
})
