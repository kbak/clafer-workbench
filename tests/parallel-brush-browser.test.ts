import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Page } from 'playwright';
import { pageFor, open, boxes, anchors, waitStatus } from './browser-support.ts';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
async function brush(page:Page,axis:string,start:number,end:number,release=true){
  const hit=page.locator(`.parallel-brush-hit[data-axis="${axis}"]`);await hit.click({trial:true});const b=(await hit.boundingBox())!;
  await page.mouse.move(b.x+b.width/2,b.y+(1-start)*b.height);await page.mouse.down();await page.mouse.move(b.x+b.width/2,b.y+(1-end)*b.height,{steps:5});if(release)await page.mouse.up();
}
async function clearAxis(page:Page,axis:string){const hit=page.locator(`.parallel-brush-hit[data-axis="${axis}"]`);await hit.click({position:{x:8,y:20}});}
// [utest->req~parallel-brushing~1]
test('native parallel brushes share exact ranges across views and preserve separate selection, ID and feature filters',async t=>{
  const{page}=await pageFor(t);await page.locator('[data-tool="optimize"]').click();
  await open(page,'n -> int\n[ n >= 0 && n <= 3 ]\nwhole -> int = 9007199254740993 + n\nextra ?\n<< max whole >>\n<< min whole >>\n<< max n >>\n<< min n >>\n');await page.locator('#backend').selectOption('z3');await page.locator('#scope').fill('1');await page.locator('#run').click();await waitStatus(page,/Complete Pareto front.*8 retained/);
  const before=await boxes(page);await page.locator('[data-view="parallel"]').click();await page.locator('.parallel-line').last().waitFor();
  await page.locator('.parallel-line').first().focus();await page.keyboard.press('Enter');
  await brush(page,'0',.4,1);assert.equal(await page.locator('.parallel-line').count(),4);assert.match(await page.locator('.parallel-counts').innerText(),/1 selected/);
  assert.notEqual(await page.locator('.parallel-brush-hit[data-axis="0"]').getAttribute('data-min'),'');assert.equal(await page.locator('.parallel-brush-extent[data-axis="0"]').getAttribute('visibility'),null);
  await brush(page,'1',0,.8);assert.equal(await page.locator('.parallel-line').count(),2);await page.locator('[data-view="bubble"]').click();assert.equal(await page.locator('.bubble-point').count(),2);await page.locator('[data-view="matrix"]').click();assert.match(await page.locator('.matrix-counts').innerText(),/2 matching/);
  await page.locator('[data-view="objectives"]').click();const min=await page.getByRole('textbox',{name:'Objective 1 minimum',exact:true}).inputValue();assert.ok(min);assert.ok(await page.getByRole('textbox',{name:'Objective 2 maximum',exact:true}).inputValue());
  await page.locator('[data-view="parallel"]').click();await clearAxis(page,'0');assert.equal(await page.locator('.parallel-line').count(),6);assert.equal(await page.locator('.parallel-brush-hit[data-axis="0"]').getAttribute('data-min'),'');assert.notEqual(await page.locator('.parallel-brush-hit[data-axis="1"]').getAttribute('data-max'),'');
  await page.locator('.parallel-clear-ranges').click();assert.equal(await page.locator('.parallel-line').count(),8);
  await brush(page,'variant',.2,.6);assert.deepEqual(await page.locator('.parallel-line').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('aria-label'))),['Variant 3','Variant 4','Variant 5']);
  // Drag inside the active brush extent (midpoint ~0.4) upward by +0.3 to slide the window cleanly.
  await brush(page,'variant',.4,.7);
  assert.deepEqual(await page.locator('.parallel-line').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('aria-label'))),['Variant 5','Variant 6','Variant 7'],'dragging inside an active brush box slides the range window');
  // Drag the top handle (near ~0.9) down to ~0.7 to shrink only the upper bound while keeping the lower bound.
  const movedMin = await page.locator('.parallel-brush-hit[data-axis="variant"]').getAttribute('data-min');
  await brush(page,'variant',.9,.72);
  assert.equal(await page.locator('.parallel-brush-hit[data-axis="variant"]').getAttribute('data-min'), movedMin, 'resizing the top handle preserves the lower bound');
  assert.deepEqual(await page.locator('.parallel-line').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('aria-label'))),['Variant 5','Variant 6']);
  await clearAxis(page,'variant');
  await brush(page,'variant',.2,.6);assert.deepEqual(await page.locator('.parallel-line').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('aria-label'))),['Variant 3','Variant 4','Variant 5']);
  await page.locator('[data-view="objectives"]').click();await page.getByRole('textbox',{name:'Objective 1 minimum',exact:true}).fill('9007199254740993');await page.getByRole('button',{name:'Clear objective ranges',exact:true}).click();await page.locator('[data-view="matrix"]').click();assert.match(await page.locator('.matrix-counts').innerText(),/3 matching/);assert.match(await page.locator('.matrix-objective-filters').innerText(),/Variant ID range/);
  await page.locator('.matrix-reset').click();assert.match(await page.locator('.matrix-counts').innerText(),/8 matching/);
  await page.getByRole('combobox',{name:'Choice for extra',exact:true}).selectOption('require');await page.locator('[data-view="parallel"]').click();await brush(page,'0',.4,1);assert.equal(await page.locator('.parallel-line').count(),2);await page.locator('.parallel-clear-ranges').click();assert.equal(await page.locator('.parallel-line').count(),4,'clearing ranges preserves feature choices');
  await page.locator('.parallel-axis-choice').selectOption('0');await page.locator('.parallel-range').click();const lower=page.getByRole('textbox',{name:'Objective 1 minimum',exact:true}),upper=page.getByRole('textbox',{name:'Objective 1 maximum',exact:true});await lower.fill('9007199254740995');await upper.fill('9007199254740994');assert.match(await page.locator('#overlay-body').innerText(),/Last valid range kept/);assert.equal(await lower.getAttribute('aria-invalid'),'true');await page.keyboard.press('Escape');assert.equal(await page.locator('.parallel-line').count(),2);
  await page.locator('.parallel-scale').selectOption('zero');await page.locator('.parallel-axis-choice').selectOption('0');await page.locator('.parallel-right').click();assert.equal(await page.locator('.parallel-brush-hit[data-axis="0"]').getAttribute('data-min'),'9007199254740995');assert.equal(await page.locator('.parallel-brush-extent[data-axis="0"]').getAttribute('visibility'),null);
  await page.locator('.parallel-scale').selectOption('minmax');await page.locator('.parallel-reset').click();const accepted=await page.locator('.parallel-brush-hit[data-axis="0"]').getAttribute('data-min');
  await brush(page,'0',0,.3,false);await page.locator('.parallel-plot').dispatchEvent('pointercancel',{pointerId:1});await page.mouse.up();assert.equal(await page.locator('.parallel-brush-hit[data-axis="0"]').getAttribute('data-min'),accepted,'cancelled drag leaves the prior range intact');
  await brush(page,'0',0,.3,false);await page.locator('.parallel-clear-ranges').evaluate((n:HTMLButtonElement)=>n.click());await page.mouse.up();assert.equal(await page.locator('.parallel-brush-hit[data-axis="0"]').getAttribute('data-min'),'','a changed-data gesture cannot restore a stale interval');assert.equal(await page.locator('.parallel-line').count(),4);
  assert.deepEqual(await boxes(page),before);await anchors(page);
  if(process.env.WORKBENCH_SCREENSHOTS){await mkdir(process.env.WORKBENCH_SCREENSHOTS,{recursive:true});await page.screenshot({path:path.join(process.env.WORKBENCH_SCREENSHOTS,'parallel-brush.png')});}
});
// [utest->req~parallel-brushing~1]
test('constant/unavailable axes, captured target cancellation and compact keyboard range controls remain usable',async t=>{
  const{page}=await pageFor(t,{width:1024,height:720});await page.locator('[data-tool="optimize"]').click();await open(page,'n -> int = 7\nextra ?\n<< max n >>\n<< min (sum x : n where x >= 0 | x) >>\n');await page.locator('#backend').selectOption('z3');await page.locator('#run').click();await waitStatus(page,/Complete Pareto front.*2 retained/);await page.locator('[data-view="parallel"]').click();
  await brush(page,'0',.2,.8);assert.equal(await page.locator('.parallel-line').count(),2);await page.locator('[data-view="objectives"]').click();assert.equal(await page.getByRole('textbox',{name:'Objective 1 minimum',exact:true}).inputValue(),'7');await page.locator('[data-view="parallel"]').click();
  await brush(page,'1',.2,.8);assert.match(await page.locator('.parallel-message').innerText(),/no numeric domain/);assert.equal(await page.locator('.parallel-brush-hit[data-axis="1"]').getAttribute('data-min'),'');await clearAxis(page,'1');
  await open(page,'n -> int = 1\n<< max n >>\n','Reference.cfr',true);await page.locator('#backend').selectOption('z3');await page.locator('#run').click();await waitStatus(page,/Complete Pareto front/);await page.locator('[data-view="parallel"]').click();await page.locator('[data-slot="draft"]').click();
  await brush(page,'variant',.2,.8,false);await page.locator('[data-slot="reference"]').evaluate((n:HTMLButtonElement)=>n.click());await page.mouse.up();assert.equal(await page.locator('.parallel-brush-hit[data-axis="variant"]').getAttribute('data-min'),'');await page.locator('[data-slot="draft"]').click();assert.equal(await page.locator('.parallel-brush-hit[data-axis="variant"]').getAttribute('data-min'),'','detaching a captured gesture cannot apply it to either target');
  await page.locator('.parallel-axis-choice').selectOption('variant');await page.locator('.parallel-range').click();assert.match(await page.locator('#overlay-body').innerText(),/optimize \/ draft.*captured revision/);await page.getByRole('textbox',{name:'Variant ID minimum',exact:true}).fill('2');await page.keyboard.press('Escape');assert.equal(await page.locator('.parallel-line').count(),1);await page.locator('.parallel-clear-ranges').click();assert.equal(await page.locator('.parallel-line').count(),2);
  // Disjoint one-sided ranges and huge-exponent bounds keep accurate visual extents on normal and reversed 0–Max axes, and resize cancels an active brush drag.
  await open(page,'n -> int\n[ n >= -5 && n <= -1 ]\n<< max n >>\n<< min n >>\n','Negative.cfr',true);await page.locator('#backend').selectOption('z3');await page.locator('#scope').fill('1');await page.locator('#run').click();await waitStatus(page,/Complete Pareto front.*5 retained/);await page.locator('[data-view="parallel"]').click();await page.locator('.parallel-line').last().waitFor();
  await page.locator('.parallel-axis-choice').selectOption('0');await page.locator('.parallel-range').click();
  await page.getByRole('textbox',{name:'Objective 1 minimum',exact:true}).fill('10');await page.keyboard.press('Escape');
  assert.equal(await page.locator('.parallel-brush-extent[data-axis="0"]').getAttribute('visibility'),'hidden','disjoint lower-only range draws no extent on normal domain');
  await page.locator('.parallel-scale').selectOption('zero');
  assert.equal(await page.locator('.parallel-brush-extent[data-axis="0"]').getAttribute('visibility'),'hidden','disjoint lower-only range draws no extent on reversed 0–Max domain');
  await page.locator('.parallel-range').click();await page.getByRole('textbox',{name:'Objective 1 minimum',exact:true}).fill('-3');await page.getByRole('textbox',{name:'Objective 1 maximum',exact:true}).fill('1e25000');await page.keyboard.press('Escape');
  assert.equal(await page.locator('.parallel-brush-extent[data-axis="0"]').getAttribute('visibility'),null,'huge-exponent out-of-domain upper bound still draws valid brush extent');
  assert.equal(await page.locator('.parallel-brush-hit[data-axis="0"]').getAttribute('data-range-unavailable'),null);
  await page.locator('.parallel-clear-ranges').click();
  await brush(page,'0',.2,.8,false);await page.setViewportSize({width:1024,height:660});await page.waitForFunction(()=>/chart resized/.test(document.querySelector('.parallel-message')?.textContent??''));await page.mouse.up();
  assert.equal(await page.locator('.parallel-brush-hit[data-axis="0"]').getAttribute('data-min'),'','resizing during active brush cancels rather than committing stale coordinates');
  await page.setViewportSize({width:1024,height:720});await page.locator('[data-slot="draft"]').click();
  const b=await boxes(page),help=(await page.locator('.parallel-help').boundingBox())!,plot=(await page.locator('.parallel-plot svg').boundingBox())!;assert.ok(help.x+help.width<=b.results!.x+b.results!.width,'range controls fit without hiding the chart help');assert.ok(plot.y+plot.height<=b.output!.y,'the whole chart remains above Output');await anchors(page);
  if(process.env.WORKBENCH_SCREENSHOTS){await mkdir(process.env.WORKBENCH_SCREENSHOTS,{recursive:true});await page.screenshot({path:path.join(process.env.WORKBENCH_SCREENSHOTS,'parallel-brush-1024.png')});}
});
