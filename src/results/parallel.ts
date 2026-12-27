import { parseExactBound } from "./range-bound.ts";
import type { ObjectiveRange } from "./objective-model.ts";
import { chartPosition, chartBound } from './chart-scale.ts';
import { compareExact, decimal } from './exact.ts';
import type { ObjectiveValue } from './objectives.ts';
import type { MatrixModel } from './matrix.ts';
import type { ResultVariant } from './store.ts';
export type ParallelAxis = 'variant' | number;
export type ParallelScale = 'minmax' | 'zero';
type NumberValue = Extract<ObjectiveValue, {kind:'number'}>;
export interface ParallelDomain { readonly start: NumberValue; readonly end: NumberValue }
export interface ParallelVertex { readonly axis: ParallelAxis; readonly value: ObjectiveValue; readonly position: number | null; readonly reason?: string }
export interface ParallelLine { readonly variant: ResultVariant; readonly vertices: readonly ParallelVertex[]; readonly matching: boolean }
export interface ParallelSnapshot { readonly axes: readonly ParallelAxis[]; readonly domains: ReadonlyMap<ParallelAxis, ParallelDomain | null>; readonly lines: readonly ParallelLine[]; readonly matching: readonly ResultVariant[]; readonly incomplete: number }
const zero: NumberValue = Object.freeze({kind:'number',type:'int',text:'0',exact:decimal('0')});
// [impl->req~parallel-chart~1]
export class ParallelModel {
  readonly matrix: MatrixModel;
  #axes: ParallelAxis[];
  #scale: ParallelScale = 'minmax';
  #revision = 0;
  constructor(matrix: MatrixModel) { this.matrix = matrix; this.#axes = this.defaults(); }
  private defaults(): ParallelAxis[] { return this.matrix.objectives.goals.length ? ['variant', ...this.matrix.objectives.goals.map(g=>g.index)] : []; }
  get axes(): readonly ParallelAxis[] { return Object.freeze([...this.#axes]); }
  get scale(): ParallelScale { return this.#scale; }
  get revision(): number { return this.#revision; }
  setScale(value: ParallelScale): void { if(value!=='minmax' && value!=='zero') throw new Error('Unknown parallel scale'); if(value!==this.#scale){this.#scale=value;this.#revision++;} }
  move(axis: ParallelAxis, index: number): void {
    const from=this.#axes.indexOf(axis);
    if(from<0 || !Number.isInteger(index) || index<0 || index>=this.#axes.length) throw new Error('Unknown parallel axis position');
    if(from===index)return; this.#axes.splice(from,1);this.#axes.splice(index,0,axis);this.#revision++;
  }
  resetOrder(): void { this.#axes=this.defaults();this.#revision++; }
  range(axis: ParallelAxis): ObjectiveRange { this.axis(axis); return axis === 'variant' ? this.matrix.variantRange : this.matrix.objectives.range(axis); }
  setRange(axis: ParallelAxis, changes: Partial<ObjectiveRange>): void { this.axis(axis); if (axis === 'variant') this.matrix.setVariantRange(changes); else this.matrix.objectives.setRange(axis, changes); }
  clearRanges(): void { this.matrix.objectives.reset(); this.matrix.setVariantRange({ min: '', max: '' }); }
  private axis(axis: ParallelAxis): void { if (!this.#axes.includes(axis)) throw new Error('Unknown parallel axis'); }
  // [impl->req~parallel-brushing~1]
  brush(axis: ParallelAxis, domain: ParallelDomain, start: number, end: number): void {
    this.axis(axis);
    if (!Number.isFinite(start) || !Number.isFinite(end)) throw new Error('Unrenderable chart coordinate');
    const a = chartBound(domain.start.exact, domain.end.exact, Math.max(0, Math.min(1, start))), b = chartBound(domain.start.exact, domain.end.exact, Math.max(0, Math.min(1, end)));
    this.setRange(axis, compareExact(parseExactBound(a)!, parseExactBound(b)!) <= 0 ? { min: a, max: b } : { min: b, max: a });
  }
  private value(variant: ResultVariant, axis: ParallelAxis): ObjectiveValue {
    if(this.matrix.dataset.variant(variant.id)!==variant)throw new Error('Variant belongs to another analysis');
    if(axis==='variant'){const text=String(variant.ordinal);return {kind:'number',type:'int',text,exact:decimal(text)};}
    return this.matrix.objectives.value(variant,axis);
  }
  snapshot(): ParallelSnapshot {
    const matching=this.matrix.snapshot().matching, working=this.matrix.dataset.working(), ids=new Set(matching.map(v=>v.id));
    const domains=new Map<ParallelAxis,ParallelDomain|null>();
    for(const axis of this.#axes){
      let min:NumberValue|null=null,max:NumberValue|null=null;
      for(const variant of working){const value=this.value(variant,axis);if(value.kind!=='number')continue;if(!min||compareExact(value.exact,min.exact)<0)min=value;if(!max||compareExact(value.exact,max.exact)>0)max=value;}
      domains.set(axis,min&&max?{start:axis!=='variant'&&this.#scale==='zero'?zero:min,end:max}:null);
    }
    const lines=working.map(variant=>({variant,matching:ids.has(variant.id),vertices:this.#axes.map(axis=>{
      const value=this.value(variant,axis),domain=domains.get(axis);
      try{if(value.kind==='unavailable')throw new Error(value.reason);if(!domain)throw new Error('No numeric domain');return {axis,value,position:chartPosition(value.exact,domain.start.exact,domain.end.exact)};}
      catch(error){return {axis,value,position:null,reason:error instanceof Error?error.message:String(error)};}
    })}));
    return {axes:this.axes,domains,lines,matching,incomplete:lines.filter(l=>l.matching&&l.vertices.some(v=>v.position===null)).length};
  }
}
