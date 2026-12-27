import { ParallelModel } from '../results/parallel.ts';
import type { ParallelAxis, ParallelLine, ParallelSnapshot } from '../results/parallel.ts';
import { chartTick } from '../results/chart-scale.ts';
import { compareExact } from '../results/exact.ts';
import { inspectChartVariant } from './chart-inspector.ts';
import type { MatrixPanel } from './matrix-view.ts';
import type { RunView } from '../workspace/workspace.ts';
const make=<K extends keyof HTMLElementTagNameMap>(tag:K,text?:string):HTMLElementTagNameMap[K]=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
const svg=<K extends keyof SVGElementTagNameMap>(tag:K,attrs:Record<string,string|number>={},text?:string):SVGElementTagNameMap[K]=>{const n=document.createElementNS('http://www.w3.org/2000/svg',tag);for(const[k,v]of Object.entries(attrs))n.setAttribute(k,String(v));if(text!==undefined)n.textContent=text;return n;};
// [impl->req~parallel-chart~1]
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
  constructor(matrix:MatrixPanel,run:RunView,overlay:(title:string)=>HTMLElement){
    this.#matrix=matrix;this.#run=run;this.#overlay=overlay;this.model=new ParallelModel(matrix.model);
    this.element.className='parallel-panel';this.element.setAttribute('aria-label','Parallel objective analysis');
    this.element.innerHTML=`<div class="parallel-controls"><label>Scale <select class="parallel-scale" aria-label="Parallel scale"><option value="minmax">Min–Max</option><option value="zero">0–Max</option></select></label><label>Axis <select class="parallel-axis-choice" aria-label="Axis to reorder"></select></label><button class="parallel-left" aria-label="Move axis left">←</button><button class="parallel-right" aria-label="Move axis right">→</button><button class="parallel-reset">Reset axes</button><button class="parallel-help" aria-label="Parallel chart help">?</button></div><div class="parallel-actions"><span class="parallel-counts" role="status"></span><select class="parallel-variant" aria-label="Matching parallel variant"></select><button class="parallel-toggle">Select</button><button class="parallel-inspect">Inspect</button></div><p class="parallel-message" role="status" hidden></p><div class="parallel-plot" tabindex="0" aria-label="Parallel chart axes; scroll horizontally for all objectives"></div>`;
    const choice=this.get<HTMLSelectElement>('.parallel-axis-choice');
    for(const axis of this.model.axes){const option=make('option',this.label(axis));option.value=String(axis);choice.append(option);}
    choice.onchange=()=>{this.#axis=choice.value==='variant'?'variant':Number(choice.value);this.paintState();};
    this.get<HTMLSelectElement>('.parallel-scale').onchange=event=>{this.model.setScale((event.target as HTMLSelectElement).value as 'minmax'|'zero');this.render();};
    this.get<HTMLButtonElement>('.parallel-left').onclick=()=>this.move(this.#axis,-1);
    this.get<HTMLButtonElement>('.parallel-right').onclick=()=>this.move(this.#axis,1);
    this.get<HTMLButtonElement>('.parallel-reset').onclick=()=>{this.model.resetOrder();this.render();};
    this.get<HTMLSelectElement>('.parallel-variant').onchange=event=>{const prev=matrix.selection!.hovered;this.#active=(event.target as HTMLSelectElement).value;matrix.selection!.hover(this.#active);if(prev===this.#active)this.paintState();};
    this.get<HTMLButtonElement>('.parallel-toggle').onclick=()=>{if(this.#active)matrix.selection!.set(this.#active,!matrix.selection!.has(this.#active));};
    this.get<HTMLButtonElement>('.parallel-inspect').onclick=()=>{const line=this.#snapshot?.lines.find(l=>l.variant.id===this.#active);if(line)this.inspect(line);};
    this.get<HTMLButtonElement>('.parallel-help').onclick=()=>{
      const body=overlay('Parallel coordinates');
      body.append(make('p','Every objective and retained variant ID is an axis. Min–Max uses raw working-data bounds. 0–Max changes only objective lower endpoints to zero, even for negative data; reversed domains and offscreen values are preserved. Use Min–Max to see the full observed extent. Minimize never reverses a scale.'));
      body.append(make('p','Drag an axis label to the insertion guide, or choose an axis and use the arrow buttons. Focus a label and press Alt+Left/Right to reorder; Enter inspects its full source. Reset axes changes only order. Scroll horizontally for every objective.'));
      body.append(make('p','Grey lines show working context; colored lines match the shared filters. Click or Enter/Space selects. Arrow keys and Home/End navigate matching lines; the matching picker reaches overlaps and incomplete records. Missing values leave explicit gaps; Inspect preserves exact values and provenance. Filtering, selection and working removal stay separate.'));
    };
    const plot=this.get('.parallel-plot');
    plot.onpointermove=event=>{
      const drag=this.#drag;if(!drag||drag.id!==event.pointerId)return;
      if(!drag.moved&&Math.abs(event.clientX-drag.start)<3)return;drag.moved=true;
      const x=event.clientX-plot.getBoundingClientRect().left+plot.scrollLeft;
      drag.index=this.#positions.reduce((best,p,i)=>Math.abs(p-x)<Math.abs(this.#positions[best]!-x)?i:best,0);
      const guide=this.element.querySelector('.parallel-guide')!;guide.setAttribute('x1',String(this.#positions[drag.index]));guide.setAttribute('x2',String(this.#positions[drag.index]));guide.removeAttribute('visibility');
    };
    plot.onpointerup=event=>{
      const drag=this.#drag;if(!drag||drag.id!==event.pointerId)return;this.#drag=null;
      if(plot.hasPointerCapture(event.pointerId))plot.releasePointerCapture(event.pointerId);
      if(drag.moved){this.model.move(drag.axis,drag.index);this.#axis=drag.axis;this.render();}else this.inspectAxis(drag.axis);
      this.element.querySelector('.parallel-guide')?.setAttribute('visibility','hidden');
    };
    plot.onpointercancel=plot.onlostpointercapture=()=>this.cancelDrag();
    this.#unsubscribe=matrix.selection!.subscribe(change=>{if(change==='data')this.render();else this.paintState();});
    this.#resize=new ResizeObserver(()=>this.render());this.#resize.observe(plot);
  }
  dispose():void{this.cancelDrag();this.#unsubscribe();this.#resize.disconnect();}
  update(run:RunView):void{this.#run=run;this.#matrix.update(run);this.render();}
  private get<T extends HTMLElement=HTMLElement>(selector:string):T{return this.element.querySelector<T>(selector)!;}
  private cancelDrag():void{if(this.#drag){const plot=this.get('.parallel-plot');if(plot.hasPointerCapture(this.#drag.id))plot.releasePointerCapture(this.#drag.id);this.#drag=null;}this.element.querySelector('.parallel-guide')?.setAttribute('visibility','hidden');}
  private label(axis:ParallelAxis):string{if(axis==='variant')return 'Variant ID';const g=this.#matrix.model.objectives.goals[axis]!;return `${axis+1} · ${g.direction==='min'?'Min':'Max'} · ${g.expression}`;}
  private inspectAxis(axis:ParallelAxis):void{
    const body=this.#overlay(this.label(axis));
    if(axis==='variant'){body.append(make('p','Stable retained variant index. Filtering, removal and reorder never renumber records.'));return;}
    const g=this.#matrix.model.objectives.goals[axis]!;body.append(make('p',`${g.direction==='min'?'Minimize':'Maximize'} · ${g.file}:${g.line} · captured revision ${this.#run.ticket.revision}`),make('pre',g.source));
  }
  private inspect(line:ParallelLine):void{const missing=line.vertices.filter(v=>v.position===null).map(v=>`${this.label(v.axis)}: ${v.reason}`);inspectChartVariant(this.#matrix,this.#run,line.variant,this.#overlay,missing.length?`Incomplete path: ${missing.join('; ')}`:undefined);}
  private move(axis:ParallelAxis,delta:number):void{const index=this.model.axes.indexOf(axis)+delta;if(index>=0&&index<this.model.axes.length){this.model.move(axis,index);this.#axis=axis;this.render();}}
  private paintState():void{
    const snapshot=this.#snapshot;if(!snapshot)return;const selection=this.#matrix.selection!;
    this.get('.parallel-counts').textContent=`${snapshot.matching.length} matching / ${snapshot.lines.length} working · ${selection.size} selected`;
    const message=!snapshot.axes.length?'This model has no objectives; no parallel axes are inferred.':snapshot.incomplete?`${snapshot.incomplete} matching paths have unavailable coordinates. Gaps are explicit; choose a variant and Inspect for exact values and reasons.`:!snapshot.matching.length?'No matching variants. Grey context still shows working records.':'';
    this.get('.parallel-message').textContent=message;this.get('.parallel-message').hidden=!message;
    const tab=snapshot.matching.some(v=>v.id===this.#active)?this.#active:snapshot.matching[0]?.id;
    for(const node of this.element.querySelectorAll<SVGGElement>('.parallel-line')){const id=node.dataset.variant!;node.classList.toggle('analysis-selected',selection.has(id));node.classList.toggle('analysis-hovered',selection.hovered===id);node.setAttribute('aria-pressed',String(selection.has(id)));node.setAttribute('tabindex',id===tab?'0':'-1');}
    const foreground=this.element.querySelector('.parallel-foreground');foreground?.querySelector('.parallel-highlight')?.remove();
    if(selection.hovered){const node=this.element.querySelector<SVGGElement>(`.parallel-line[data-variant="${CSS.escape(selection.hovered)}"]`);if(node&&foreground){const copy=node.cloneNode(true)as SVGGElement;copy.setAttribute('class','parallel-highlight');copy.removeAttribute('data-variant');copy.removeAttribute('tabindex');copy.setAttribute('aria-hidden','true');copy.setAttribute('role','presentation');foreground.append(copy);}}
    this.get<HTMLSelectElement>('.parallel-variant').value=this.#active??'';
    const toggle=this.get<HTMLButtonElement>('.parallel-toggle');toggle.disabled=!this.#active;toggle.textContent=this.#active&&selection.has(this.#active)?'Unselect':'Select';toggle.setAttribute('aria-pressed',String(!!this.#active&&selection.has(this.#active)));
    this.get<HTMLButtonElement>('.parallel-inspect').disabled=!this.#active;
    this.get<HTMLSelectElement>('.parallel-axis-choice').value=String(this.#axis);this.get<HTMLSelectElement>('.parallel-axis-choice').disabled=!snapshot.axes.length;
    const index=this.model.axes.indexOf(this.#axis);this.get<HTMLButtonElement>('.parallel-left').disabled=index<=0;this.get<HTMLButtonElement>('.parallel-right').disabled=index<0||index===this.model.axes.length-1;
    this.get<HTMLButtonElement>('.parallel-reset').disabled=!snapshot.axes.length;
    this.get<HTMLSelectElement>('.parallel-scale').disabled=!snapshot.axes.length;
  }
  private render():void{
    const plot=this.get('.parallel-plot'),clientWidth=plot.clientWidth,clientHeight=plot.clientHeight;
    if(!this.element.isConnected||!clientWidth||!clientHeight)return;
    const key=`${this.#matrix.model.revision}:${this.model.revision}:${clientWidth}:${clientHeight}`;if(key===this.#rendered){this.paintState();return;}this.#rendered=key;this.cancelDrag();
    const focused=document.activeElement instanceof SVGElement?{variant:document.activeElement.dataset.variant,axis:document.activeElement.dataset.axis}:null;
    const left=plot.scrollLeft,topScroll=plot.scrollTop,snapshot=this.model.snapshot();this.#snapshot=snapshot;
    if(!snapshot.matching.some(v=>v.id===this.#active))this.#active=snapshot.matching[0]?.id??null;
    this.get<HTMLSelectElement>('.parallel-scale').value=this.model.scale;
    const picker=this.get<HTMLSelectElement>('.parallel-variant');picker.replaceChildren();
    for(const line of snapshot.lines)if(line.matching){const option=make('option',`Variant ${line.variant.ordinal}${line.vertices.some(v=>v.position===null)?' · incomplete':''}`);option.value=line.variant.id;picker.append(option);}picker.disabled=!snapshot.matching.length;
    const leftMargin=116,rightMargin=75,width=Math.max(clientWidth,snapshot.axes.length*145+leftMargin-75),height=Math.max(80,clientHeight),top=38,bottom=height-24;
    this.#positions=snapshot.axes.map((_,i)=>leftMargin+i*(width-leftMargin-rightMargin)/Math.max(1,snapshot.axes.length-1));
    const image=svg('svg',{width,height,viewBox:`0 0 ${width} ${height}`,role:'group','aria-label':'Parallel paths; arrow keys navigate, Enter or Space selects'});
    const defs=svg('defs'),clip=svg('clipPath',{id:this.#clipId});clip.append(svg('rect',{x:0,y:top-3,width,height:bottom-top+6}));defs.append(clip);
    const background=svg('g',{class:'parallel-background','clip-path':`url(#${this.#clipId})`,'aria-hidden':'true'}),foreground=svg('g',{class:'parallel-foreground','clip-path':`url(#${this.#clipId})`});image.append(defs,background,foreground);
    const draw=(line:ParallelLine,node:SVGGElement)=>{
      let d='',connected=false;
      line.vertices.forEach((vertex,index)=>{if(vertex.position===null){connected=false;return;}const x=this.#positions[index]!,y=bottom-vertex.position*(bottom-top);d+=`${connected?'L':'M'}${x},${y} `;connected=true;node.append(svg('circle',{cx:x,cy:y,r:2}));});
      node.prepend(svg('path',{d,class:'parallel-stroke'}));if(node.classList.contains('parallel-line'))node.prepend(svg('path',{d,class:'parallel-hit'}));
    };
    const matching=snapshot.axes.length?snapshot.lines.filter(l=>l.matching):[];
    if(snapshot.axes.length)for(const line of snapshot.lines){const node=svg('g');draw(line,node);background.append(node);}
    for(const [index,line]of matching.entries()){
      const id=line.variant.id,node=svg('g',{class:'parallel-line',role:'button','aria-label':`Variant ${line.variant.ordinal}`,'data-variant':id});draw(line,node);node.append(svg('title',{},`Variant ${line.variant.ordinal}; Inspect shows all exact values`));
      const activate=()=>{const prev=this.#matrix.selection!.hovered;this.#active=id;this.#matrix.selection!.hover(id);if(prev===id)this.paintState();};node.onmouseenter=node.onfocus=activate;node.onmouseleave=node.onblur=()=>this.#matrix.selection!.hover(null);
      node.onclick=()=>{activate();this.#matrix.selection!.set(id,!this.#matrix.selection!.has(id));};node.ondblclick=()=>this.inspect(line);
      node.onkeydown=event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();this.#matrix.selection!.set(id,!this.#matrix.selection!.has(id));return;}const next=event.key==='Home'?0:event.key==='End'?matching.length-1:['ArrowRight','ArrowDown'].includes(event.key)?Math.min(index+1,matching.length-1):['ArrowLeft','ArrowUp'].includes(event.key)?Math.max(0,index-1):-1;if(next>=0){event.preventDefault();this.element.querySelector<SVGGElement>(`.parallel-line[data-variant="${CSS.escape(matching[next]!.variant.id)}"]`)?.focus({preventScroll:true});}};
      foreground.append(node);
    }
    for(const [index,axis]of snapshot.axes.entries()){
      const x=this.#positions[index]!,domain=snapshot.domains.get(axis),group=svg('g',{'data-parallel-axis':String(axis)});image.append(group);
      group.append(svg('line',{x1:x,y1:top,x2:x,y2:bottom,stroke:'#aebfc9'}));
      const label=this.label(axis),heading=svg('text',{x,y:15,'text-anchor':'middle',class:'parallel-axis-label',role:'button',tabindex:0,'data-axis':String(axis),'aria-label':`${label}; drag or Alt+Left/Right to reorder`},label.length>20?label.slice(0,19)+'…':label);heading.append(svg('title',{},axis==='variant'?label:this.#matrix.model.objectives.goals[axis]!.source));group.append(heading);
      heading.onpointerdown=event=>{if(event.button!==0)return;event.preventDefault();this.cancelDrag();this.#axis=axis;this.#drag={id:event.pointerId,axis,start:event.clientX,index,moved:false};plot.setPointerCapture(event.pointerId);this.paintState();};
      heading.onkeydown=event=>{if(event.altKey&&['ArrowLeft','ArrowRight'].includes(event.key)){event.preventDefault();this.move(axis,event.key==='ArrowLeft'?-1:1);}else if(event.key==='Enter'||event.key===' '){event.preventDefault();this.inspectAxis(axis);}};
      if(!domain){group.append(svg('text',{x:x-5,y:top+14,'text-anchor':'end',class:'parallel-domain'},'Unavailable'));continue;}
      const constant=compareExact(domain.start.exact,domain.end.exact)===0;
      for(const fraction of constant?[.5]:[0,1]){let value:string;try{value=chartTick(domain.start.exact,domain.end.exact,fraction);}catch{value='Unavailable';}const text=svg('text',{x:x-5,y:bottom-fraction*(bottom-top)+3,'text-anchor':'end',class:'parallel-domain'},value.length>16?value.slice(0,15)+'…':value);text.append(svg('title',{},value));group.append(text);}
      if(constant)group.append(svg('text',{x,y:height-6,'text-anchor':'middle',class:'parallel-domain'},'zero-width domain'));
    }
    image.append(svg('line',{class:'parallel-guide',x1:0,x2:0,y1:20,y2:bottom,visibility:'hidden'}));plot.replaceChildren(image);plot.scrollLeft=left;plot.scrollTop=topScroll;this.paintState();
    if(focused?.variant)this.element.querySelector<SVGGElement>(`.parallel-line[data-variant="${CSS.escape(focused.variant)}"]`)?.focus({preventScroll:true});
    else if(focused?.axis)this.element.querySelector<SVGTextElement>(`.parallel-axis-label[data-axis="${CSS.escape(focused.axis)}"]`)?.focus({preventScroll:true});
  }
}
