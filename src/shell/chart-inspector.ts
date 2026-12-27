import { importedOrigin } from '../results/analysis.ts';
import type { ResultVariant } from '../results/store.ts';
import type { RunView } from '../workspace/workspace.ts';
import type { MatrixPanel } from './matrix-view.ts';
const make = <K extends keyof HTMLElementTagNameMap>(tag: K, text: string): HTMLElementTagNameMap[K] => { const n=document.createElement(tag);n.textContent=text;return n; };
// [impl->req~bubble-chart~1]
// [impl->req~parallel-chart~1]
// [impl->req~spider-chart~1]
export function inspectChartVariant(matrix: MatrixPanel, run: RunView, variant: ResultVariant, overlay: (title:string)=>HTMLElement, reason?:string): void {
  const host=overlay(`Objective values · variant ${variant.ordinal}`),origin=importedOrigin(run,variant.ordinal);
  host.append(make('p',`${run.ticket.slot} · captured revision ${run.ticket.revision}${run.matchesCurrentSource?'':' · editor has newer changes'}`));
  host.append(make('p',origin?`${origin.name} · imported; feasibility and optimality not verified`:run.session?.snapshot?.generation.cache?.origin?'Captured cached native record; no new solver search':'Captured native record; see Run details for search completeness'));
  if(reason)host.append(make('p',reason));
  for(const goal of matrix.model.objectives.goals){const value=matrix.model.objectives.value(variant,goal.index);host.append(make('h3',`${goal.index+1} · ${goal.direction==='min'?'Minimize':'Maximize'}`),make('pre',goal.source),make('p',value.kind==='number'?`Exact value: ${value.text}`:`Unavailable: ${value.reason}`));}
  const raw=make('pre',variant.record.json);raw.setAttribute('aria-label','Original chart input record');host.append(raw);
}
