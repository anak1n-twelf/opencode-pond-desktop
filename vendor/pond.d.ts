export interface PondMountOptions {
  theme?: "auto" | "dark" | "light"
  avoid?: string | null
  speed?: number
  maxFps?: number
  species?: Array<{ type: string; count?: number; young?: number }>
  palette?: {
    dark?: Record<string, unknown>
    light?: Record<string, unknown>
  }
}

export interface PondInstance {
  destroy(): void
}

export function mount(target: HTMLCanvasElement | HTMLElement, options?: PondMountOptions): PondInstance

// Lower-level pieces, used by the worker driver (src/pond-worker.ts).
export interface PondSpecies {
  colors?: { dark?: Record<string, unknown>; light?: Record<string, unknown> }
}
export const SPECIES: Record<string, (config: Record<string, unknown>) => PondSpecies>
export const DARK: Record<string, unknown>
export const LIGHT: Record<string, unknown>
export const POND_TIMING: { STEP: number; MAX_STEPS: number; WAKE_STEP: number }

export class Pond {
  constructor(species: PondSpecies[])
  pointer: { x: number; y: number; active: boolean }
  avoid: unknown[]
  resize(width: number, height: number): void
  feed(x: number, y: number): void
  step(dt: number): void
}

export class PondRenderer {
  constructor(canvas: HTMLCanvasElement | OffscreenCanvas, themes: { dark: Record<string, unknown>; light: Record<string, unknown> })
  energy: Float32Array | null
  resize(width: number, height: number, dpr: number): void
  setTheme(isLight: boolean): void
  setDimBoxes(boxes: unknown[]): void
  depositWake(pond: Pond): void
  diffuse(dt: number): void
  render(pond: Pond): void
}
