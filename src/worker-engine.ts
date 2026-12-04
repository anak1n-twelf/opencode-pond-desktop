import PondWorker from "./pond-worker?worker&inline"
import type { EngineStart, ToWorker } from "./pond-worker"

/** Clicks on these never feed the koi (as the pond's own `ignore` option). */
const IGNORE = "a, button, input, textarea, select, label, [data-pond-ignore]"

export function workerEnginesSupported() {
  return (
    typeof Worker !== "undefined" &&
    typeof OffscreenCanvas !== "undefined" &&
    typeof HTMLCanvasElement !== "undefined" &&
    "transferControlToOffscreen" in HTMLCanvasElement.prototype
  )
}

/**
 * A koi pond or sharks engine running in a worker, drawing into `canvas`. The page
 * side only forwards input, size and visibility. A canvas can be handed over once,
 * so the caller gives each engine a fresh canvas element.
 */
export class WorkerEngine {
  private readonly worker: Worker
  private readonly resizeObserver: ResizeObserver
  private rect: DOMRect
  private destroyed = false
  private readonly cleanup: Array<() => void> = []

  /** Throws if the worker cannot start; `onFail` reports a failure after it started. */
  constructor(canvas: HTMLCanvasElement, start: EngineStart, onFail: () => void) {
    // The worker first: if it cannot be created, the canvas is still ours for the fallback.
    this.worker = new PondWorker({ name: `ascii-pond-${start.engine}` })
    const fail = () => {
      if (this.destroyed) return
      this.destroy()
      onFail()
    }
    this.worker.addEventListener("error", fail)
    this.worker.addEventListener("messageerror", fail)

    this.rect = canvas.getBoundingClientRect()
    const dpr = () => Math.min(window.devicePixelRatio || 1, 2)
    const offscreen = canvas.transferControlToOffscreen()
    this.post(
      { type: "start", canvas: offscreen, width: this.rect.width, height: this.rect.height, dpr: dpr(), ...start },
      [offscreen],
    )

    this.resizeObserver = new ResizeObserver(() => {
      this.rect = canvas.getBoundingClientRect()
      if (this.rect.width >= 1 && this.rect.height >= 1) {
        this.post({ type: "resize", width: this.rect.width, height: this.rect.height, dpr: dpr() })
      }
    })
    this.resizeObserver.observe(canvas)

    const local = (event: MouseEvent) => {
      const x = event.clientX - this.rect.left
      const y = event.clientY - this.rect.top
      return { x, y, inside: x >= 0 && y >= 0 && x <= this.rect.width && y <= this.rect.height }
    }
    type Events = WindowEventMap & DocumentEventMap
    const listen = <K extends keyof Events>(target: EventTarget, type: K, fn: (event: Events[K]) => void, options?: AddEventListenerOptions) => {
      target.addEventListener(type, fn as EventListener, options)
      this.cleanup.push(() => target.removeEventListener(type, fn as EventListener, options))
    }

    listen(window, "pointermove", (event) => {
      const { x, y, inside } = local(event)
      this.post({ type: "pointer", x, y, active: inside && event.pointerType !== "touch" })
    }, { passive: true })
    const calm = () => this.post({ type: "pointer", x: 0, y: 0, active: false })
    listen(document.documentElement, "pointerleave", calm)
    listen(window, "blur", calm)

    if (start.engine === "koi") {
      // A click on the water throws food, as mount() does: never on controls or a text selection.
      listen(window, "click", (event) => {
        if (event.composedPath().some((node) => node instanceof Element && node.matches(IGNORE))) return
        if (window.getSelection()?.toString()) return
        const { x, y, inside } = local(event)
        if (inside) this.post({ type: "tap", x, y })
      })
    } else {
      listen(window, "pointerdown", (event) => {
        const { x, y, inside } = local(event)
        if (inside) this.post({ type: "tap", x, y })
      }, { passive: true })
    }

    listen(document, "visibilitychange", () => this.post({ type: "visible", visible: !document.hidden }))
    if (document.hidden) this.post({ type: "visible", visible: false })
  }

  destroy() {
    if (this.destroyed) return
    this.destroyed = true
    this.worker.terminate()
    this.resizeObserver.disconnect()
    for (const off of this.cleanup) off()
  }

  private post(message: ToWorker, transfer: Transferable[] = []) {
    if (!this.destroyed) this.worker.postMessage(message, transfer)
  }
}
