export interface ChartTransform { readonly scale: number; readonly x: number; readonly y: number }
/** View-only transform in normalized raw-axis coordinates (Y increases upwards). */
// [impl->req~bubble-viewport~1]
export class ChartViewport {
  #value: ChartTransform = { scale: 1, x: 0, y: 0 };
  get value(): ChartTransform { return Object.freeze({ ...this.#value }); }
  position(x: number, y: number): { x: number; y: number } { const v = this.#value; return { x: x * v.scale + v.x, y: y * v.scale + v.y }; }
  coordinate(value: number, axis: 'x' | 'y'): number { return (value - this.#value[axis]) / this.#value.scale; }
  reset(): void { this.#value = { scale: 1, x: 0, y: 0 }; }
  zoom(factor: number, x = .5, y = .5): void {
    if (![factor, x, y].every(Number.isFinite) || factor <= 0) throw new Error('Invalid chart zoom');
    const old = this.#value, scale = Math.max(1e-6, Math.min(1e6, old.scale * factor)), ratio = scale / old.scale;
    this.set({ scale, x: x - (x - old.x) * ratio, y: y - (y - old.y) * ratio });
  }
  pan(x: number, y: number): void { this.set({ ...this.#value, x: this.#value.x + x, y: this.#value.y + y }); }
  reveal(x: number, y: number): boolean {
    const point = this.position(x, y);
    const dx = point.x < 0 || point.x > 1 ? .5 - point.x : 0, dy = point.y < 0 || point.y > 1 ? .5 - point.y : 0;
    if (!dx && !dy) return false;
    this.pan(dx, dy); return true;
  }
  private set(value: ChartTransform): void {
    if (![value.scale, value.x, value.y].every(Number.isFinite)) throw new Error('Chart viewport is outside its finite display range');
    this.#value = value;
  }
}
