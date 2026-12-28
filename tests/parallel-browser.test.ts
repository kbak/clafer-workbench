import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pageFor, open, boxes, anchors, waitStatus } from './browser-support.ts';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
// [utest->req~parallel-chart~1]
test('native five-objective parallel chart retains raw scales, direct/keyboard axis reorder, shared selection and filters',async t=>{
  const{page}=await pageFor(t);await page.locator('[data-tool="optimize"]').click();
  await open(page,'n -> int\n[ n >= 0 && n <= 3 ]\nwhole -> int = 9007199254740993 + n\nextra ?\n<< max whole >>\n<< min whole >>\n<< max n >>\n<< min n >>\n<< max whole + n >>\n');
  await page.locator('#backend').selectOption('z3');await page.locator('#scope').fill('1');await page.locator('#run').click();await waitStatus(page,/Complete Pareto front.*8 retained/);
  const before=await boxes(page);await page.locator('[data-view="parallel"]').click();await page.locator('.parallel-line').last().waitFor();
  const order=()=>page.locator('[data-parallel-axis]').evaluateAll(nodes=>nodes.map(n=>(n as HTMLElement).dataset.parallelAxis));
  assert.deepEqual(await order(),['variant','0','1','2','3','4']);assert.equal(await page.locator('.parallel-line').count(),8);assert.equal(await page.locator('.parallel-background > g').count(),8);
  assert.deepEqual(await page.locator('[data-parallel-axis="0"] .parallel-domain title').allTextContents(),['9007199254740993','9007199254740993.75','9007199254740994.5','9007199254740995.25','9007199254740996']);
  await page.locator('.parallel-line').first().focus();
  assert.equal(await page.locator('.parallel-foreground').evaluate(el => el.classList.contains('parallel-has-hover')), true, 'focusing/hovering a parallel line dims non-hovered foreground polylines');
  const node=await page.locator('.parallel-line').first().elementHandle();await page.keyboard.press('Enter');await page.keyboard.press('ArrowRight');await page.keyboard.press('Space');assert.ok(await page.locator('.parallel-line').first().evaluate((n,old)=>n===old,node));
  const ids=await page.locator('.parallel-line').evaluateAll(nodes=>nodes.map(n=>(n as HTMLElement).dataset.variant!));for(const id of ids.slice(2,5)){await page.locator('.parallel-variant').selectOption(id);await page.locator('.parallel-toggle').click();}
  const segment=await page.locator('.parallel-line .parallel-stroke').last().getAttribute('d'), coordinates=[...segment!.matchAll(/[ML]([\d.e+-]+),([\d.e+-]+)/g)].slice(0,2).map(m=>[Number(m[1]),Number(m[2])]);
  const svgBox=(await page.locator('.parallel-plot svg').boundingBox())!;
  await page.mouse.click(svgBox.x+(coordinates[0]![0]!+coordinates[1]![0]!)/2,svgBox.y+(coordinates[0]![1]!+coordinates[1]![1]!)/2);
  assert.equal(await page.locator('.parallel-line').last().getAttribute('aria-pressed'),'true','pointer selection keeps the hovered path clickable');
  await page.locator('.parallel-toggle').click();
  assert.match(await page.locator('.parallel-counts').innerText(),/5 selected/);await page.locator('[data-view="matrix"]').click();assert.equal(await page.locator('.variant-selection:checked').count(),5);await page.locator('[data-view="bubble"]').click();assert.match(await page.locator('.bubble-counts').innerText(),/5 selected/);await page.locator('[data-view="parallel"]').click();
  const from=(await page.locator('.parallel-axis-label[data-axis="4"]').boundingBox())!,to=(await page.locator('.parallel-axis-label[data-axis="variant"]').boundingBox())!;
  await page.mouse.move(from.x+from.width/2,from.y+from.height/2);await page.mouse.down();await page.mouse.move(to.x+to.width/2,to.y+to.height/2,{steps:5});assert.equal(await page.locator('.parallel-guide').getAttribute('visibility'),null);await page.mouse.up();assert.deepEqual(await order(),['4','variant','0','1','2','3']);
  const leftSvg=(await page.locator('.parallel-plot svg').boundingBox())!,firstDomain=(await page.locator('[data-parallel-axis="4"] .parallel-domain').first().boundingBox())!;
  assert.ok(firstDomain.x>=leftSvg.x,'long domain label on axis 0 stays inside the SVG left edge');
  await page.locator('.parallel-axis-label[data-axis="variant"]').focus();await page.keyboard.press('Alt+ArrowRight');assert.deepEqual(await order(),['4','0','variant','1','2','3']);assert.equal(await page.locator('.parallel-axis-label[data-axis="variant"]').evaluate(n=>n===document.activeElement),true);
  await page.locator('.parallel-axis-choice').selectOption('variant');await page.locator('.parallel-left').click();assert.deepEqual(await order(),['4','variant','0','1','2','3']);
  await page.locator('.parallel-scale').selectOption('zero');assert.deepEqual(await page.locator('[data-parallel-axis="0"] .parallel-domain title').allTextContents(),['0','2251799813685249','4503599627370498','6755399441055747','9007199254740996']);assert.deepEqual(await page.locator('[data-parallel-axis="variant"] .parallel-domain title').allTextContents(),['1','2.75','4.5','6.25','8']);
  await page.locator('.parallel-inspect').click();assert.match(await page.locator('#overlay-body').innerText(),/Exact value: 900719925474099[3-6]/);await page.keyboard.press('Escape');
  await page.locator('[data-view="objectives"]').click();await page.getByRole('textbox',{name:'Objective 1 minimum',exact:true}).fill('9007199254740995');await page.locator('[data-view="parallel"]').click();assert.equal(await page.locator('.parallel-line').count(),4);assert.equal(await page.locator('.parallel-background > g').count(),8);assert.deepEqual(await order(),['4','variant','0','1','2','3']);assert.equal(await page.locator('.parallel-scale').inputValue(),'zero');assert.match(await page.locator('.parallel-counts').innerText(),/5 selected/);
  const appended='{"elements":[{"ident":"n","uid":"n$1","reference":"int","cardMin":1,"cardMax":1,"value":0,"elements":[]},{"ident":"whole","uid":"whole$1","reference":"int","cardMin":1,"cardMax":1,"value":9007199254740993,"elements":[]}]}\n';
  const extra=page.waitForEvent('filechooser');await page.locator('#add-instances').click();await(await extra).setFiles({name:'extra.data',mimeType:'text/plain',buffer:Buffer.from(appended)});await waitStatus(page,/Mixed analysis.*1 imported/);
  assert.deepEqual(await order(),['4','variant','0','1','2','3']);assert.equal(await page.locator('.parallel-scale').inputValue(),'zero');assert.equal(await page.locator('.parallel-line').count(),4);assert.equal(await page.locator('.parallel-background > g').count(),9);
  await open(page,'n -> int = 7\n<< max n >>\n','Reference.cfr',true);await page.locator('#backend').selectOption('z3');await page.locator('#run').click();await waitStatus(page,/Complete Pareto front/);await page.locator('[data-view="parallel"]').click();assert.deepEqual(await order(),['variant','0']);assert.equal(await page.locator('.parallel-scale').inputValue(),'minmax');
  await page.locator('[data-slot="draft"]').click();assert.deepEqual(await order(),['4','variant','0','1','2','3']);assert.equal(await page.locator('.parallel-scale').inputValue(),'zero');assert.deepEqual(await boxes(page),before);await anchors(page);
  await page.locator('.parallel-reset').click();assert.deepEqual(await order(),['variant','0','1','2','3','4']);assert.equal(await page.locator('.parallel-line').count(),4);assert.equal(await page.locator('.parallel-scale').inputValue(),'zero');
  await page.locator('.parallel-scale').selectOption('minmax');
  if(process.env.WORKBENCH_SCREENSHOTS){await mkdir(process.env.WORKBENCH_SCREENSHOTS,{recursive:true});await page.screenshot({path:path.join(process.env.WORKBENCH_SCREENSHOTS,'parallel-chart.png')});}
});
// [utest->req~parallel-chart~1]
test('incomplete native paths show gaps and every imported record remains reachable at compact width',async t=>{
  const{page}=await pageFor(t,{width:1024,height:720});await page.locator('[data-tool="optimize"]').click();
  await open(page,'n -> int = 1\n<< max n >>\n<< min (sum x : n where x >= 0 | x) >>\n<< max n + 1 >>\n');await page.locator('#run-optimization').uncheck();await page.locator('#run').click();await waitStatus(page,/Model loaded/);
  const record='{"elements":[{"ident":"n","uid":"n$1","reference":"int","cardMin":1,"cardMax":1,"value":1,"elements":[]}]}\n';const chooser=page.waitForEvent('filechooser');await page.locator('#add-instances').click();await(await chooser).setFiles({name:'many.data',mimeType:'text/plain',buffer:Buffer.from(record.repeat(1001))});await waitStatus(page,/1001 imported/);
  const before=await boxes(page);await page.locator('[data-view="parallel"]').click();await page.locator('.parallel-line').last().waitFor();assert.equal(await page.locator('.parallel-line').count(),1001);assert.match(await page.locator('.parallel-message').innerText(),/1001 matching paths have unavailable coordinates/);
  assert.equal((await page.locator('.parallel-line .parallel-stroke').first().getAttribute('d'))?.match(/M/g)?.length,2,'unsupported middle coordinate leaves separate path segments');
  await page.locator('.parallel-line').first().focus();await page.keyboard.press('End');assert.equal(await page.locator('.parallel-line').last().evaluate(n=>n===document.activeElement),true);await page.keyboard.press('Enter');await page.locator('.parallel-inspect').click();assert.match(await page.locator('#overlay-title').innerText(),/1001/);assert.match(await page.locator('#overlay-body').innerText(),/Incomplete path/);assert.match(await page.locator('#overlay-body').innerText(),/imported; feasibility and optimality not verified/);await page.keyboard.press('Escape');
  assert.deepEqual(await boxes(page),before);await anchors(page);
  const chart=(await page.locator('.parallel-plot svg').boundingBox())!,lastAxis=(await page.locator('.parallel-axis-label').last().boundingBox())!;
  assert.ok(chart.y+chart.height<=before.output!.y,'the full parallel chart fits above Output');
  assert.ok(lastAxis.x+lastAxis.width<=chart.x+chart.width,'the last axis label is not clipped at the SVG edge');
  if(process.env.WORKBENCH_SCREENSHOTS){await mkdir(process.env.WORKBENCH_SCREENSHOTS,{recursive:true});await page.screenshot({path:path.join(process.env.WORKBENCH_SCREENSHOTS,'parallel-chart-1024.png')});}
  await open(page,'Feature ?\n','Reference.cfr',true);await page.locator('#run').click();await waitStatus(page,/Complete feasible-instance search/);await page.locator('[data-view="parallel"]').click();assert.equal(await page.locator('[data-parallel-axis]').count(),0);assert.equal(await page.locator('.parallel-line').count(),0);assert.equal(await page.locator('.parallel-background > g').count(),0);assert.match(await page.locator('.parallel-message').innerText(),/no objectives/);
});
