export interface SharkSpec {
  kind: string
  size: number
}

export class OceanEngine {
  constructor(canvas: HTMLCanvasElement, sharks: SharkSpec[], options?: { maxFps?: number })
  destroy(): void
}

// Lower-level pieces, used by the worker driver (src/pond-worker.ts).
export class World {
  constructor(sharks: SharkSpec[])
  time: number
  pointer: { x: number; y: number; active: boolean }
  resize(width: number, height: number, cellW: number, cellH: number): void
  step(dt: number): void
  splash(x: number, y: number): void
}

export class AsciiRenderer {
  constructor(canvas: HTMLCanvasElement | OffscreenCanvas)
  readonly cellWidth: number
  readonly cellHeight: number
  setFontFamily(family: string): void
  resize(width: number, height: number, dpr: number): void
  render(world: World, dt: number): void
}
