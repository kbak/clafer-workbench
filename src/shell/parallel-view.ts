import { parseExactBound } from "../results/range-bound.ts";
import { chartPosition } from "../results/chart-scale.ts";
import { ParallelModel } from '../results/parallel.ts';
import type { ParallelAxis, ParallelLine, ParallelSnapshot, ParallelDomain } from '../results/parallel.ts';
import { chartTick } from '../results/chart-scale.ts';
import { compareExact } from '../results/exact.ts';
import { inspectChartVariant } from './chart-inspector.ts';
import type { MatrixPanel } from './matrix-view.ts';
import type { RunView } from '../workspace/workspace.ts';
const make=<K extends keyof HTMLElementTagNameMap>(tag:K,text?:string):HTMLElementTagNameMap[K]=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
const svg=<K extends keyof SVGElementTagNameMap>(tag:K,attrs:Record<string,string|number>={},text?:string):SVGElementTagNameMap[K]=>{const n=document.createElementNS('http://www.w3.org/2000/svg',tag);for(const[k,v]of Object.entries(attrs))n.setAttribute(k,String(v));if(text!==undefined)n.textContent=text;return n;};
// [impl->req~parallel-chart~1]
// [impl->req~parallel-brushing~1]
// [impl->req~scale-accessibility~1]
export class ParallelPanel {
  readonly element=make('section');
  readonly model:ParallelModel;
  readonly #matrix:MatrixPanel;
  readonly #overlay:(title:string)=>HTMLElement;
  readonly #unsubscribe:()=>void;
  readonly #resize:ResizeObserver;
  readonly #clipId=`parallel-${crypto.randomUUID()}`;
  #run:RunView;
  #snapshot:ParallelSnapshot|null=null;
  #rendered='';
  #active:string|null=null;
  #axis:ParallelAxis='variant';
  #positions:number[]=[];
  #drag:{id:number;axis:ParallelAxis;start:number;index:number;moved:boolean}|null=null;
  #brush:{id:number;axis:ParallelAxis;mode:'create'|'move'|'resize-top'|'resize-bottom';originY:number;origTop:number;origBottom:number;start:number;end:number;moved:boolean;top:number;bottom:number;domain:ParallelDomain|null;run:string;revision:number;modelRevision:number}|null=null;
  #brushExtents=new Map<ParallelAxis,{top:number;bottom:number}>();
  #brushError='';
  #rangeForm:{axis:ParallelAxis;min:HTMLInputElement;max:HTMLInputElement;error:HTMLElement;key:string}|null=null;
  #lineNodes=new Map<string,SVGGElement>();
  #lineList:SVGGElement[]=[];
  #lineById=new Map<string,ParallelLine>();
  #lineIndex=new Map<string,number>();
  #matchingIds=new Set<string>();
  #selected=new Set<string>();
  #hovered:string|null=null;
  #tabStop:string|null=null;
  #pointerOver:string|null=null;
  #highlight:SVGGElement|null=null;
  constructor(matrix:MatrixPanel,run:RunView,overlay:(title:string)=>HTMLElement){
    this.#matrix=matrix;this.#run=run;this.#overlay=overlay;this.model=new ParallelModel(matrix.model);
    this.element.className='parallel-panel';this.element.setAttribute('aria-label','Parallel objective analysis');
    this.element.innerHTML=`<div class="parallel-controls"><label>Scale <select class="parallel-scale" aria-label="Parallel scale"><option value="minmax">Min–Max</option><option value="zero">0–Max</option></select></label><label>Axis <select class="parallel-axis-choice" aria-label="Axis to reorder"></select></label><button class="parallel-left" aria-label="Move axis left">←</button><button class="parallel-right" aria-label="Move axis right">→</button><button class="parallel-reset">Reset axes</button><button class="parallel-range">Range…</button><button class="parallel-clear-ranges">Clear ranges</button><button class="parallel-help" aria-label="Parallel chart help">?</button></div><div class="parallel-actions"><span class="parallel-counts" role="status"></span><select class="parallel-variant" aria-label="Matching parallel variant"></select><button class="parallel-toggle">Select</button><button class="parallel-inspect">Inspect</button></div><p class="parallel-message" role="status" hidden></p><div class="parallel-plot" tabindex="0" aria-label="Parallel chart axes; scroll horizontally for all objectives"></div>`;
    const choice=this.get<HTMLSelectElement>('.parallel-axis-choice');
    for(const axis of this.model.axes){const option=make('option',this.label(axis));option.value=String(axis);choice.append(option);}
    choice.onchange=()=>{this.#axis=choice.value==='variant'?'variant':Number(choice.value);this.paintState();};
    this.get<HTMLSelectElement>('.parallel-scale').onchange=event=>{this.model.setScale((event.target as HTMLSelectElement).value as 'minmax'|'zero');this.render();};
    this.get<HTMLButtonElement>('.parallel-left').onclick=()=>this.move(this.#axis,-1);
    this.get<HTMLButtonElement>('.parallel-right').onclick=()=>this.move(this.#axis,1);
    this.get<HTMLButtonElement>('.parallel-range').onclick=()=>this.inspectAxis(this.#axis);
    this.get<HTMLButtonElement>('.parallel-clear-ranges').onclick=()=>{this.#brushError='';this.model.clearRanges();this.#matrix.refresh();this.render();};
    this.get<HTMLButtonElement>('.parallel-reset').onclick=()=>{this.model.resetOrder();this.render();};
    this.get<HTMLSelectElement>('.parallel-variant').onchange=event=>{const prev=matrix.selection!.hovered;this.#active=(event.target as HTMLSelectElement).value;matrix.selection!.hover(this.#active);if(prev===this.#active)this.paintState(true);};
    this.get<HTMLButtonElement>('.parallel-toggle').onclick=()=>{if(this.#active)matrix.selection!.set(this.#active,!matrix.selection!.has(this.#active));};
    this.get<HTMLButtonElement>('.parallel-inspect').onclick=()=>{const line=this.#active?this.#lineById.get(this.#active):undefined;if(line)this.inspect(line);};
    this.get<HTMLButtonElement>('.parallel-help').onclick=()=>{
      const body=overlay('Parallel coordinates');
      body.append(make('p','Every objective and retained variant ID is an axis. Min–Max uses raw working-data bounds. 0–Max changes only objective lower endpoints to zero, even for negative data; reversed domains and offscreen values are preserved. Use Min–Max to see the full observed extent. Minimize never reverses a scale.'));
      body.append(make('p','Drag an axis label to the insertion guide, or choose an axis and use the arrow buttons. Focus a label and press Alt+Left/Right to reorder; Enter inspects its full source. Reset axes changes only order. Scroll horizontally for every objective.'));
      body.append(make('p','Drag an axis to filter its inclusive raw interval, drag inside an active brush box to slide the window, drag its top or bottom handle to resize one bound, or click an axis to clear that range. Range… offers exact keyboard bounds. Objective brushes share the ranges in Objectives. Variant ID has a separate filter over stable retained IDs. Clear ranges leaves feature/value filters and selection intact; Matrix Reset filters clears all kinds. Cancelled or changed-data gestures keep the prior range.'));
      body.append(make('p','Grey lines show working context; colored lines match the shared filters. Hovering or focusing a line emphasizes it while dimming other matching lines. Click or Enter/Space selects. Arrow keys and Home/End navigate matching lines; the matching picker reaches overlaps and incomplete records. Missing values leave explicit gaps; Inspect preserves exact values and provenance. Filtering, selection and working removal stay separate.'));
    };
    const plot=this.get('.parallel-plot');
    plot.onpointermove=event=>{
      if(this.#brush?.id===event.pointerId){
        const brush=this.#brush,y=this.pointerY(event);
        if(!brush.moved&&Math.abs(y-brush.originY)>=3)brush.moved=true;
        if(brush.mode==='move'){
          const dy=Math.max(brush.top-brush.origTop,Math.min(brush.bottom-brush.origBottom,y-brush.originY));
          brush.start=brush.origTop+dy;brush.end=brush.origBottom+dy;
        }else if(brush.mode==='resize-top'){
          brush.start=Math.max(brush.top,Math.min(brush.bottom,y));brush.end=brush.origBottom;
        }else if(brush.mode==='resize-bottom'){
          brush.start=brush.origTop;brush.end=Math.max(brush.top,Math.min(brush.bottom,y));
        }else{
          brush.end=y;
        }
        this.previewBrush(brush.axis,brush.start,brush.end,brush.top,brush.bottom);
        return;
      }
      const drag=this.#drag;if(!drag||drag.id!==event.pointerId)return;
      if(!drag.moved&&Math.abs(event.clientX-drag.start)<3)return;drag.moved=true;
      const x=event.clientX-plot.getBoundingClientRect().left+plot.scrollLeft;
      drag.index=this.#positions.reduce((best,p,i)=>Math.abs(p-x)<Math.abs(this.#positions[best]!-x)?i:best,0);
      const guide=this.element.querySelector('.parallel-guide')!;guide.setAttribute('x1',String(this.#positions[drag.index]));guide.setAttribute('x2',String(this.#positions[drag.index]));guide.removeAttribute('visibility');
    };
    plot.onpointerup=event=>{
      if(this.#brush?.id===event.pointerId){
        const brush=this.#brush;this.#brush=null;if(plot.hasPointerCapture(event.pointerId))plot.releasePointerCapture(event.pointerId);
        const y=this.pointerY(event);
        if(!brush.moved&&Math.abs(y-brush.originY)>=3)brush.moved=true;
        if(brush.moved){
          if(brush.mode==='move'){
            const dy=Math.max(brush.top-brush.origTop,Math.min(brush.bottom-brush.origBottom,y-brush.originY));
            brush.start=brush.origTop+dy;brush.end=brush.origBottom+dy;
          }else if(brush.mode==='resize-top'){
            brush.start=Math.max(brush.top,Math.min(brush.bottom,y));brush.end=brush.origBottom;
          }else if(brush.mode==='resize-bottom'){
            brush.start=brush.origTop;brush.end=Math.max(brush.top,Math.min(brush.bottom,y));
          }else{
            brush.end=y;
          }
        }
        if(!this.element.isConnected||brush.run!==this.#run.ticket.operationId||brush.revision!==this.#matrix.model.revision||brush.modelRevision!==this.model.revision){this.#brushError='Brush cancelled because the captured analysis changed.';this.paintBrushes();this.paintState();this.render();return;}
        try{
          if(!brush.moved)this.model.setRange(brush.axis,{min:'',max:''});
          else if(!brush.domain)throw new Error('This axis has no numeric domain; no interval was applied');
          else if(brush.mode==='resize-top'&&brush.start<=brush.origBottom){
            const reverse=compareExact(brush.domain.start.exact,brush.domain.end.exact)>0;
            const moved=chartTick(brush.domain.start.exact,brush.domain.end.exact,(brush.bottom-brush.start)/(brush.bottom-brush.top));
            const current=this.model.range(brush.axis);
            this.model.setRange(brush.axis,reverse?{min:moved,max:current.max}:{min:current.min,max:moved});
          }else if(brush.mode==='resize-bottom'&&brush.end>=brush.origTop){
            const reverse=compareExact(brush.domain.start.exact,brush.domain.end.exact)>0;
            const moved=chartTick(brush.domain.start.exact,brush.domain.end.exact,(brush.bottom-brush.end)/(brush.bottom-brush.top));
            const current=this.model.range(brush.axis);
            this.model.setRange(brush.axis,reverse?{min:current.min,max:moved}:{min:moved,max:current.max});
          }else{
            this.model.brush(brush.axis,brush.domain,(brush.bottom-brush.start)/(brush.bottom-brush.top),(brush.bottom-brush.end)/(brush.bottom-brush.top));
          }
          this.#brushError='';this.#matrix.refresh();this.render();
        }
        catch(error){this.#brushError=error instanceof Error?error.message:String(error);this.paintBrushes();this.paintState();}
        return;
      }
      const drag=this.#drag;if(!drag||drag.id!==event.pointerId)return;this.#drag=null;
      if(plot.hasPointerCapture(event.pointerId))plot.releasePointerCapture(event.pointerId);
      if(drag.moved){this.model.move(drag.axis,drag.index);this.#axis=drag.axis;this.render();}else this.inspectAxis(drag.axis);
      this.element.querySelector('.parallel-guide')?.setAttribute('visibility','hidden');
    };
    plot.onpointercancel=plot.onlostpointercapture=()=>this.cancelGestures();
    this.#unsubscribe=matrix.selection!.subscribe(change=>{if(change==='data')this.render();else this.paintState(change==='hover');});
    this.#resize=new ResizeObserver(()=>this.render());this.#resize.observe(plot);
  }
  dispose():void{this.cancelGestures();this.#unsubscribe();this.#resize.disconnect();}
  update(run:RunView):void{this.#run=run;this.#matrix.update(run);this.render();}
  private get<T extends HTMLElement=HTMLElement>(selector:string):T{return this.element.querySelector<T>(selector)!;}
  private cancelGestures(brushReason?:string):void{
    const plot=this.get('.parallel-plot');
    if(this.#drag){if(plot.hasPointerCapture(this.#drag.id))plot.releasePointerCapture(this.#drag.id);this.#drag=null;}
    if(this.#brush){if(plot.hasPointerCapture(this.#brush.id))plot.releasePointerCapture(this.#brush.id);this.#brush=null;if(brushReason)this.#brushError=brushReason;}
    this.element.querySelector('.parallel-guide')?.setAttribute('visibility','hidden');
    this.paintBrushes();
  }
  private brushModeAt(axis:ParallelAxis,y:number):'create'|'move'|'resize-top'|'resize-bottom'{
    const active=this.#brushExtents.get(axis);
    if(!active)return 'create';
    const height=active.bottom-active.top;
    const band=Math.min(6,Math.max(3,Math.floor(height/3)));
    if(Math.abs(y-active.top)<=band)return 'resize-top';
    if(Math.abs(y-active.bottom)<=band)return 'resize-bottom';
    if(y>active.top+band&&y<active.bottom-band)return 'move';
    return 'create';
  }
  private label(axis:ParallelAxis):string{if(axis==='variant')return 'Variant ID';const g=this.#matrix.model.objectives.goals[axis]!;return `${axis+1} · ${g.direction==='min'?'Min':'Max'} · ${g.expression}`;}
  private inspectAxis(axis:ParallelAxis):void{
    const body=this.#overlay(this.label(axis));
    body.append(make('p',`${this.#run.ticket.tool} / ${this.#run.ticket.slot} · captured revision ${this.#run.ticket.revision}${this.#run.matchesCurrentSource?'':' · editor has newer changes'}`));
    if(axis==='variant')body.append(make('p','Stable retained variant ID filter. It is independent of objective ranges, selection and working removal.'));
    else{const g=this.#matrix.model.objectives.goals[axis]!;body.append(make('p',`${g.direction==='min'?'Minimize':'Maximize'} · ${g.file}:${g.line} · captured revision ${this.#run.ticket.revision}`),make('pre',g.source));}
    body.append(make('p','Inclusive exact bounds; blank is unbounded within the observed retained data. Invalid input keeps the last accepted range.'));
    const controls=make('div');controls.className='parallel-range-fields';
    const fields={}as{min:HTMLInputElement;max:HTMLInputElement};
    for(const bound of ['min','max']as const){const label=make('label',bound==='min'?'Minimum ':'Maximum '),input=make('input');input.type='text';input.setAttribute('aria-label',`${axis==='variant'?'Variant ID':`Objective ${axis+1}`} ${bound==='min'?'minimum':'maximum'}`);fields[bound]=input;label.append(input);controls.append(label);}
    const clear=make('button','Clear this range'),error=make('p');error.setAttribute('role','status');body.append(controls,clear,error);
    this.#rangeForm={axis,...fields,error,key:''};this.paintRangeForm(true);
    const apply=()=>{const form=this.#rangeForm!;try{this.model.setRange(axis,{min:fields.min.value,max:fields.max.value});form.key=JSON.stringify(this.model.range(axis));error.textContent='';fields.min.setAttribute('aria-invalid','false');fields.max.setAttribute('aria-invalid','false');this.#brushError='';this.#matrix.refresh();this.render();}catch(problem){error.textContent=`${problem instanceof Error?problem.message:String(problem)}. Last valid range kept.`;fields.min.setAttribute('aria-invalid','true');fields.max.setAttribute('aria-invalid','true');}};
    fields.min.oninput=fields.max.oninput=apply;clear.onclick=()=>{fields.min.value='';fields.max.value='';apply();};
  }
  private paintRangeForm(initial=false):void{
    const form=this.#rangeForm;if(!form||!form.min.isConnected)return;
    const range=this.model.range(form.axis),key=JSON.stringify(range);
    if(initial||key!==form.key){form.min.value=range.min;form.max.value=range.max;form.key=key;form.error.textContent='';form.min.setAttribute('aria-invalid','false');form.max.setAttribute('aria-invalid','false');}
    if(form.axis==='variant'){const count=this.#matrix.model.dataset.records.length;form.min.placeholder=count?'1':'No records';form.max.placeholder=count?String(count):'No records';}
    else{const domain=this.#matrix.model.objectives.domain(form.axis);form.min.placeholder=domain.min?.text??'Unavailable';form.max.placeholder=domain.max?.text??'Unavailable';}
  }
  private pointerY(event:PointerEvent):number{const plot=this.get('.parallel-plot');return event.clientY-plot.getBoundingClientRect().top+plot.scrollTop;}
  private previewBrush(axis:ParallelAxis,start:number,end:number,top:number,bottom:number):void{
    const extent=this.element.querySelector<SVGRectElement>(`.parallel-brush-extent[data-axis="${axis}"]`);if(!extent)return;
    const a=Math.max(top,Math.min(bottom,start)),b=Math.max(top,Math.min(bottom,end));
    const lo=Math.min(a,b),hi=Math.max(a,b),h=Math.max(2,hi-lo);
    extent.setAttribute('y',String(lo));extent.setAttribute('height',String(h));extent.removeAttribute('visibility');
    const topHandle=this.element.querySelector<SVGLineElement>(`.parallel-brush-handle[data-axis="${axis}"][data-handle="top"]`);
    const bottomHandle=this.element.querySelector<SVGLineElement>(`.parallel-brush-handle[data-axis="${axis}"][data-handle="bottom"]`);
    if(topHandle){topHandle.setAttribute('y1',String(lo));topHandle.setAttribute('y2',String(lo));topHandle.removeAttribute('visibility');}
    if(bottomHandle){bottomHandle.setAttribute('y1',String(lo+h));bottomHandle.setAttribute('y2',String(lo+h));bottomHandle.removeAttribute('visibility');}
  }
  private paintBrushes():void{
    const snapshot=this.#snapshot;if(!snapshot)return;
    this.#brushExtents.clear();
    for(const axis of snapshot.axes){
      const hit=this.element.querySelector<SVGRectElement>(`.parallel-brush-hit[data-axis="${axis}"]`),extent=this.element.querySelector<SVGRectElement>(`.parallel-brush-extent[data-axis="${axis}"]`);if(!hit||!extent)continue;
      const topHandle=this.element.querySelector<SVGLineElement>(`.parallel-brush-handle[data-axis="${axis}"][data-handle="top"]`);
      const bottomHandle=this.element.querySelector<SVGLineElement>(`.parallel-brush-handle[data-axis="${axis}"][data-handle="bottom"]`);
      const range=this.model.range(axis),domain=snapshot.domains.get(axis),top=Number(hit.getAttribute('y')),bottom=top+Number(hit.getAttribute('height'));
      extent.setAttribute('visibility','hidden');topHandle?.setAttribute('visibility','hidden');bottomHandle?.setAttribute('visibility','hidden');
      delete hit.dataset.rangeUnavailable;hit.dataset.min=range.min;hit.dataset.max=range.max;
      hit.querySelector('title')!.textContent=`${this.label(axis)} range: ${range.min||'observed minimum'} to ${range.max||'observed maximum'}. Drag to filter, drag box to slide, drag edges to resize, or click to clear.`;
      if(!domain||(!range.min&&!range.max))continue;
      try{
        const lower=parseExactBound(range.min),upper=parseExactBound(range.max),constant=compareExact(domain.start.exact,domain.end.exact)===0;
        if(constant){if((lower&&compareExact(lower,domain.start.exact)>0)||(upper&&compareExact(upper,domain.start.exact)<0))continue;const lo=(top+bottom)/2-3,hi=(top+bottom)/2+3;this.previewBrush(axis,lo,hi,top,bottom);this.#brushExtents.set(axis,{top:lo,bottom:hi});continue;}
        const reverse=compareExact(domain.start.exact,domain.end.exact)>0;
        const lo=reverse?domain.end.exact:domain.start.exact,hi=reverse?domain.start.exact:domain.end.exact;
        if((lower&&compareExact(lower,hi)>0)||(upper&&compareExact(upper,lo)<0))continue;
        const pos=(bound:ReturnType<typeof parseExactBound>,side:'min'|'max'):number=>{
          if(!bound)return side==='min'?(reverse?Infinity:-Infinity):(reverse?-Infinity:Infinity);
          if(compareExact(bound,lo)<=0)return reverse?1:0;
          if(compareExact(bound,hi)>=0)return reverse?0:1;
          return chartPosition(bound,domain.start.exact,domain.end.exact);
        };
        const a=pos(lower,'min'),b=pos(upper,'max');
        if(Math.max(a,b)<0||Math.min(a,b)>1)continue;
        const ca=Math.max(0,Math.min(1,a)),cb=Math.max(0,Math.min(1,b));
        const y1=bottom-ca*(bottom-top),y2=bottom-cb*(bottom-top);
        this.previewBrush(axis,y1,y2,top,bottom);
        this.#brushExtents.set(axis,{top:Math.min(y1,y2),bottom:Math.max(y1,y2)});
      }catch(error){hit.dataset.rangeUnavailable='true';hit.querySelector('title')!.textContent+=` Visual extent unavailable: ${error instanceof Error?error.message:String(error)}. Range… retains the exact editable bounds.`;}
    }
  }
  private inspect(line:ParallelLine):void{const missing=line.vertices.filter(v=>v.position===null).map(v=>`${this.label(v.axis)}: ${v.reason}`);inspectChartVariant(this.#matrix,this.#run,line.variant,this.#overlay,missing.length?`Incomplete path: ${missing.join('; ')}`:undefined);}
  private move(axis:ParallelAxis,delta:number):void{const index=this.model.axes.indexOf(axis)+delta;if(index>=0&&index<this.model.axes.length){this.model.move(axis,index);this.#axis=axis;this.render();}}
  private activate(id:string):void{
    const prev=this.#matrix.selection!.hovered;this.#active=id;this.#matrix.selection!.hover(id);if(prev===id)this.paintState(true);
  }
  private paintState(hoverOnly=false):void{
    const snapshot=this.#snapshot;if(!snapshot)return;const selection=this.#matrix.selection!;
    if(!hoverOnly){
      this.get('.parallel-counts').textContent=`${snapshot.matching.length} matching / ${snapshot.lines.length} working · ${selection.size} selected`;
      const message=this.#brushError||(!snapshot.axes.length?'This model has no objectives; no parallel axes are inferred.':snapshot.incomplete?`${snapshot.incomplete} matching paths have unavailable coordinates. Gaps are explicit; choose a variant and Inspect for exact values and reasons.`:!snapshot.matching.length?'No matching variants. Grey context still shows working records.':'');
      this.get('.parallel-message').textContent=message;this.get('.parallel-message').hidden=!message;
      for(const id of this.#selected){
        if(selection.has(id))continue;
        const node=this.#lineNodes.get(id);if(node){node.classList.remove('analysis-selected');node.setAttribute('aria-pressed','false');}
        this.#selected.delete(id);
      }
      for(const variant of selection.selected()){
        if(this.#selected.has(variant.id))continue;
        const node=this.#lineNodes.get(variant.id);if(node){node.classList.add('analysis-selected');node.setAttribute('aria-pressed','true');this.#selected.add(variant.id);}
      }
    }
    const tab=this.#active&&this.#lineNodes.has(this.#active)?this.#active:snapshot.matching[0]?.id??null;
    if(this.#tabStop!==tab){
      if(this.#tabStop)this.#lineNodes.get(this.#tabStop)?.setAttribute('tabindex','-1');
      this.#tabStop=tab;
      if(tab)this.#lineNodes.get(tab)?.setAttribute('tabindex','0');
    }
    const nextHover=selection.hovered;
    if(this.#hovered!==nextHover){
      if(this.#hovered)this.#lineNodes.get(this.#hovered)?.classList.remove('analysis-hovered');
      this.#hovered=nextHover;
      this.#highlight?.remove();this.#highlight=null;
      const foreground=this.element.querySelector('.parallel-foreground');
      const node=nextHover?this.#lineNodes.get(nextHover):undefined;
      foreground?.classList.toggle('parallel-has-hover',Boolean(node));
      if(node){
        node.classList.add('analysis-hovered');
        if(foreground){const copy=node.cloneNode(true)as SVGGElement;copy.setAttribute('class','parallel-highlight');copy.removeAttribute('data-variant');copy.removeAttribute('tabindex');copy.setAttribute('aria-hidden','true');copy.setAttribute('role','presentation');foreground.append(copy);this.#highlight=copy;}
      }
    }
    this.get<HTMLSelectElement>('.parallel-variant').value=this.#active??'';
    const toggle=this.get<HTMLButtonElement>('.parallel-toggle');toggle.disabled=!this.#active;toggle.textContent=this.#active&&selection.has(this.#active)?'Unselect':'Select';toggle.setAttribute('aria-pressed',String(!!this.#active&&selection.has(this.#active)));
    this.get<HTMLButtonElement>('.parallel-inspect').disabled=!this.#active;
    if(!hoverOnly){
      this.get<HTMLSelectElement>('.parallel-axis-choice').value=String(this.#axis);this.get<HTMLSelectElement>('.parallel-axis-choice').disabled=!snapshot.axes.length;
      const index=this.model.axes.indexOf(this.#axis);this.get<HTMLButtonElement>('.parallel-left').disabled=index<=0;this.get<HTMLButtonElement>('.parallel-right').disabled=index<0||index===this.model.axes.length-1;
      this.get<HTMLButtonElement>('.parallel-reset').disabled=!snapshot.axes.length;
      this.get<HTMLSelectElement>('.parallel-scale').disabled=!snapshot.axes.length;
      this.get<HTMLButtonElement>('.parallel-range').disabled=!snapshot.axes.length;
      const idRange=this.#matrix.model.variantRange;this.get<HTMLButtonElement>('.parallel-clear-ranges').disabled=!this.#matrix.model.objectives.active().length&&!idRange.min&&!idRange.max;this.paintRangeForm();
    }
  }
  private render():void{
    const plot=this.get('.parallel-plot'),clientWidth=plot.clientWidth,clientHeight=plot.clientHeight;
    if(!this.element.isConnected||!clientWidth||!clientHeight)return;
    const key=`${this.#matrix.model.revision}:${this.model.revision}:${clientWidth}:${clientHeight}`;if(key===this.#rendered){this.paintState();return;}this.#rendered=key;
    const hadBrush=this.#brush!==null,changedAnalysis=hadBrush&&(this.#brush!.revision!==this.#matrix.model.revision||this.#brush!.modelRevision!==this.model.revision);
    this.cancelGestures(changedAnalysis?'Brush cancelled because the captured analysis changed.':hadBrush?'Brush cancelled because the chart resized.':undefined);
    const focused=document.activeElement instanceof SVGElement?{variant:document.activeElement.dataset.variant,axis:document.activeElement.dataset.axis}:null;
    const left=plot.scrollLeft,topScroll=plot.scrollTop,snapshot=this.model.snapshot();this.#snapshot=snapshot;
    this.#matchingIds=new Set(snapshot.matching.map(v=>v.id));
    if(!this.#active||!this.#matchingIds.has(this.#active))this.#active=snapshot.matching[0]?.id??null;
    this.get<HTMLSelectElement>('.parallel-scale').value=this.model.scale;
    const picker=this.get<HTMLSelectElement>('.parallel-variant'),pickerFrag=document.createDocumentFragment();
    for(const line of snapshot.lines)if(line.matching){const option=make('option',`Variant ${line.variant.ordinal}${line.vertices.some(v=>v.position===null)?' · incomplete':''}`);option.value=line.variant.id;pickerFrag.append(option);}
    picker.replaceChildren(pickerFrag);picker.disabled=!snapshot.matching.length;
    const leftMargin=116,rightMargin=75,width=Math.max(clientWidth,snapshot.axes.length*145+leftMargin-75),height=Math.max(80,clientHeight),top=38,bottom=height-24;
    this.#positions=snapshot.axes.map((_,i)=>leftMargin+i*(width-leftMargin-rightMargin)/Math.max(1,snapshot.axes.length-1));
    const image=svg('svg',{width,height,viewBox:`0 0 ${width} ${height}`,role:'group','aria-label':'Parallel paths; arrow keys navigate, Enter or Space selects'});
    const defs=svg('defs'),clip=svg('clipPath',{id:this.#clipId});clip.append(svg('rect',{x:0,y:top-3,width,height:bottom-top+6}));defs.append(clip);
    const background=svg('g',{class:'parallel-background','clip-path':`url(#${this.#clipId})`,'aria-hidden':'true'}),foreground=svg('g',{class:'parallel-foreground','clip-path':`url(#${this.#clipId})`});image.append(defs,background,foreground);
    const draw=(line:ParallelLine,node:SVGGElement,isForeground:boolean,allDots:boolean)=>{
      let d='',connected=false;const verts=line.vertices;
      for(let index=0;index<verts.length;index++){
        const vertex=verts[index]!;if(vertex.position===null){connected=false;continue;}
        const x=this.#positions[index]!,y=bottom-vertex.position*(bottom-top);
        d+=`${connected?'L':'M'}${x},${y} `;connected=true;
        const isolated=(index===0||verts[index-1]!.position===null)&&(index===verts.length-1||verts[index+1]!.position===null);
        if(allDots||isolated)node.append(svg('circle',{cx:x,cy:y,r:2}));
      }
      node.prepend(svg('path',{d,class:'parallel-stroke'}));if(isForeground)node.prepend(svg('path',{d,class:'parallel-hit'}));
    };
    const matching=snapshot.axes.length?snapshot.lines.filter(l=>l.matching):[];
    if(snapshot.axes.length){
      const bgFrag=document.createDocumentFragment();
      for(const line of snapshot.lines){const node=svg('g');draw(line,node,false,false);bgFrag.append(node);}
      background.append(bgFrag);
    }
    this.#lineNodes=new Map();this.#lineList=[];this.#lineById=new Map();this.#lineIndex=new Map();
    this.#selected.clear();this.#hovered=null;this.#tabStop=null;this.#pointerOver=null;this.#highlight=null;
    const fgFrag=document.createDocumentFragment(),allDots=matching.length<=500;
    for(let index=0;index<matching.length;index++){
      const line=matching[index]!,id=line.variant.id,node=svg('g',{class:'parallel-line',role:'button',tabindex:-1,'aria-pressed':'false','aria-label':`Variant ${line.variant.ordinal}`,'data-variant':id});
      draw(line,node,true,allDots);node.append(svg('title',{},`Variant ${line.variant.ordinal}; Inspect shows all exact values`));
      this.#lineNodes.set(id,node);this.#lineList.push(node);this.#lineById.set(id,line);this.#lineIndex.set(id,index);
      fgFrag.append(node);
    }
    foreground.append(fgFrag);
    foreground.addEventListener('mouseover',event=>{
      const node=(event.target as Element).closest<SVGGElement>('.parallel-line'),id=node?.dataset.variant??null;
      if(!id||id===this.#pointerOver)return;
      this.#pointerOver=id;this.activate(id);
    });
    foreground.addEventListener('mouseout',event=>{
      const node=(event.target as Element).closest<SVGGElement>('.parallel-line');
      if(!node||(event.relatedTarget instanceof Node&&node.contains(event.relatedTarget)))return;
      if(this.#pointerOver===node.dataset.variant){this.#pointerOver=null;this.#matrix.selection!.hover(null);}
    });
    foreground.addEventListener('focusin',event=>{
      const node=(event.target as Element).closest<SVGGElement>('.parallel-line'),id=node?.dataset.variant;
      if(id)this.activate(id);
    });
    foreground.addEventListener('focusout',event=>{
      const node=(event.target as Element).closest<SVGGElement>('.parallel-line');
      if(!node||(event.relatedTarget instanceof Node&&node.contains(event.relatedTarget)))return;
      this.#matrix.selection!.hover(null);
    });
    foreground.addEventListener('click',event=>{
      const node=(event.target as Element).closest<SVGGElement>('.parallel-line'),id=node?.dataset.variant;
      if(!id)return;
      this.activate(id);this.#matrix.selection!.set(id,!this.#matrix.selection!.has(id));
    });
    foreground.addEventListener('dblclick',event=>{
      const node=(event.target as Element).closest<SVGGElement>('.parallel-line'),line=node?.dataset.variant?this.#lineById.get(node.dataset.variant):undefined;
      if(line)this.inspect(line);
    });
    foreground.addEventListener('keydown',event=>{
      const node=(event.target as Element).closest<SVGGElement>('.parallel-line'),id=node?.dataset.variant;
      if(!id)return;
      if(event.key==='Enter'||event.key===' '){event.preventDefault();this.#matrix.selection!.set(id,!this.#matrix.selection!.has(id));return;}
      const index=this.#lineIndex.get(id);if(index===undefined)return;
      const next=event.key==='Home'?0:event.key==='End'?this.#lineList.length-1:['ArrowRight','ArrowDown'].includes(event.key)?Math.min(index+1,this.#lineList.length-1):['ArrowLeft','ArrowUp'].includes(event.key)?Math.max(0,index-1):-1;
      if(next>=0){event.preventDefault();this.#lineList[next]?.focus({preventScroll:true});}
    });
    const spanY=bottom-top;
    for(const [index,axis]of snapshot.axes.entries()){
      const x=this.#positions[index]!,domain=snapshot.domains.get(axis),group=svg('g',{'data-parallel-axis':String(axis)});image.append(group);
      group.append(svg('line',{x1:x,y1:top,x2:x,y2:bottom,stroke:'#aebfc9'}));
      const label=this.label(axis),heading=svg('text',{x,y:15,'text-anchor':'middle',class:'parallel-axis-label',role:'button',tabindex:0,'data-axis':String(axis),'aria-label':`${label}; drag or Alt+Left/Right to reorder`},label.length>20?label.slice(0,19)+'…':label);heading.append(svg('title',{},axis==='variant'?label:this.#matrix.model.objectives.goals[axis]!.source));group.append(heading);
      heading.onpointerdown=event=>{if(event.button!==0)return;event.preventDefault();this.cancelGestures();this.#axis=axis;this.#drag={id:event.pointerId,axis,start:event.clientX,index,moved:false};plot.setPointerCapture(event.pointerId);this.paintState();};
      heading.onkeydown=event=>{if(event.altKey&&['ArrowLeft','ArrowRight'].includes(event.key)){event.preventDefault();this.move(axis,event.key==='ArrowLeft'?-1:1);}else if(event.key==='Enter'||event.key===' '){event.preventDefault();this.inspectAxis(axis);}};
      const extent=svg('rect',{class:'parallel-brush-extent','data-axis':String(axis),x:x-7,y:top,width:14,height:0,visibility:'hidden'});
      const topHandle=svg('line',{class:'parallel-brush-handle','data-axis':String(axis),'data-handle':'top',x1:x-7,x2:x+7,y1:top,y2:top,visibility:'hidden'});
      const bottomHandle=svg('line',{class:'parallel-brush-handle','data-axis':String(axis),'data-handle':'bottom',x1:x-7,x2:x+7,y1:top,y2:top,visibility:'hidden'});
      const hit=svg('rect',{class:'parallel-brush-hit','data-axis':String(axis),x:x-8,y:top,width:16,height:bottom-top});hit.append(svg('title',{},'Drag to filter this axis, drag box to slide, drag edges to resize, or click to clear'));
      hit.onpointermove=event=>{
        if(this.#brush||this.#drag)return;
        const mode=this.brushModeAt(axis,this.pointerY(event));
        hit.style.cursor=mode==='resize-top'||mode==='resize-bottom'?'ns-resize':mode==='move'?'grab':'crosshair';
      };
      hit.onpointerdown=event=>{
        if(event.button!==0)return;
        event.preventDefault();event.stopPropagation();
        const mode=this.brushModeAt(axis,this.pointerY(event));
        const active=this.#brushExtents.get(axis);
        this.cancelGestures();
        this.#axis=axis;
        const y=this.pointerY(event);
        const origTop=active?.top??y,origBottom=active?.bottom??y;
        const start=mode==='resize-top'?origTop:mode==='resize-bottom'?origTop:mode==='move'?origTop:y;
        const end=mode==='resize-top'?origBottom:mode==='resize-bottom'?origBottom:mode==='move'?origBottom:y;
        this.#brush={id:event.pointerId,axis,mode,originY:y,origTop,origBottom,start,end,moved:false,top,bottom,domain:domain??null,run:this.#run.ticket.operationId,revision:this.#matrix.model.revision,modelRevision:this.model.revision};
        plot.setPointerCapture(event.pointerId);
        this.paintState();
      };
      group.append(extent,topHandle,bottomHandle,hit);
      if(!domain){group.append(svg('text',{x:x-5,y:top+14,'text-anchor':'end',class:'parallel-domain'},'Unavailable'));continue;}
      const constant=compareExact(domain.start.exact,domain.end.exact)===0;
      const fractions=constant?[.5]:spanY>=200?[0,.25,.5,.75,1]:spanY>=100?[0,.5,1]:[0,1];
      for(const fraction of fractions){
        let value:string;try{value=chartTick(domain.start.exact,domain.end.exact,fraction);}catch{value='Unavailable';}
        const y=bottom-fraction*spanY;
        group.append(svg('line',{class:'parallel-tick',x1:x-4,x2:x,y1:y,y2:y,stroke:'#aebfc9'}));
        const text=svg('text',{x:x-6,y:y+3,'text-anchor':'end',class:'parallel-domain'},value.length>16?value.slice(0,15)+'…':value);text.append(svg('title',{},value));group.append(text);
      }
      if(constant)group.append(svg('text',{x,y:height-6,'text-anchor':'middle',class:'parallel-domain'},'zero-width domain'));

    }
    image.append(svg('line',{class:'parallel-guide',x1:0,x2:0,y1:20,y2:bottom,visibility:'hidden'}));plot.replaceChildren(image);plot.scrollLeft=left;plot.scrollTop=topScroll;this.paintBrushes();this.paintState();
    if(focused?.variant)this.#lineNodes.get(focused.variant)?.focus({preventScroll:true});
    else if(focused?.axis)this.element.querySelector<SVGTextElement>(`.parallel-axis-label[data-axis="${CSS.escape(focused.axis)}"]`)?.focus({preventScroll:true});
  }
}
