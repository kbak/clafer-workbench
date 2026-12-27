import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ParallelModel } from '../src/results/parallel.ts';
import { MatrixModel } from '../src/results/matrix.ts';
import { AnalysisSelection } from '../src/results/selection.ts';
import { ResultDataset } from '../src/results/store.ts';
import type { Declaration, ObjectiveDeclaration } from '../src/sessions/contract.ts';
const association={identity:{runId:'parallel',documentId:'draft',revision:0,sourceDigest:'source',toolchainRevision:'pinned'},closureDigest:'imports'};
function fixture(rows:(string|undefined)[][],count=rows[0]!.length){
  const declarations:Declaration[]=Array.from({length:count},(_,i)=>({uid:`q${i}`,path:[`q${i}`],abstract:false,shape:{parent:null,super:null,cardinality:{min:1,max:1},groupCardinality:{min:0,max:-1,keyword:false},wireReference:'int',reference:{primitive:'int',targets:[],set:false}}}));
  const goals:ObjectiveDeclaration[]=declarations.map((d,index)=>({index,direction:'min',file:'model.cfr',line:index+1,source:`<< min ${d.uid} >>`,expression:d.uid,projection:{kind:'reference',argument:{kind:'name',uid:d.uid}}}));
  const data=new ResultDataset(association,{declarations,error:null});data.append(association,rows.map(row=>({kind:'instance',json:'{"elements":['+row.slice(0,count).map((v,i)=>`{"ident":"q${i}","uid":"q${i}$1","cardMin":1,"cardMax":1,"reference":"int","elements":[]${v===undefined?'':',"value":'+v}}`).join(',')+']}'})));
  const matrix=new MatrixModel(data,goals);return {matrix,parallel:new ParallelModel(matrix)};
}
// [utest->req~parallel-chart~1]
test('parallel includes every native objective and stable ID, while reorder and scale leave matching/selection intact',()=>{
  for(let count=1;count<=5;count++){const{parallel}=fixture([['1','2','3','4','5']],count);assert.deepEqual(parallel.axes,['variant',...Array.from({length:count},(_,i)=>i)]);}
  const{matrix,parallel}=fixture([['0','4','7'],['2','3','8'],['4','1','9']]);const selection=new AnalysisSelection(matrix);selection.set(matrix.dataset.records[0]!.id,true);matrix.objectives.setRange(0,{min:'2'});
  parallel.move(2,0);parallel.move('variant',3);parallel.setScale('zero');assert.deepEqual(parallel.axes,[2,0,1,'variant']);assert.equal(parallel.snapshot().matching.length,2);assert.equal(selection.selected().length,1);
  parallel.resetOrder();assert.deepEqual(parallel.axes,['variant',0,1,2]);assert.equal(parallel.scale,'zero');assert.equal(matrix.objectives.range(0).min,'2');assert.throws(()=>parallel.move(9,0));assert.throws(()=>parallel.move(0,99));
  assert.deepEqual(fixture([[]],0).parallel.axes,[]);
});
// [utest->req~parallel-chart~1]
test('raw Min-Max and 0-Max preserve reversed negative domains, unclamped positions and ID extents',()=>{
  const{parallel}=fixture([['-5','9007199254740993'],['-3','9007199254740994'],['-1','9007199254740995']]);
  assert.deepEqual(parallel.snapshot().lines.map(l=>l.vertices.map(v=>v.position)),[[0,0,0],[.5,.5,.5],[1,1,1]]);
  parallel.setScale('zero');const s=parallel.snapshot();assert.equal(s.domains.get(0)!.start.text,'0');assert.equal(s.domains.get(0)!.end.text,'-1');assert.deepEqual(s.lines.map(l=>l.vertices[1]!.position),[5,3,1]);assert.equal(s.domains.get('variant')!.start.text,'1');assert.equal(s.domains.get('variant')!.end.text,'3');
  const constant=fixture([['-4'],['-4']]).parallel.snapshot();assert.deepEqual(constant.lines.map(l=>l.vertices[1]!.position),[.5,.5]);
});
// [utest->req~parallel-chart~1]
test('filters retain working context/domains, missing coordinates stay gaps, and removal/Undo recomputes only working extents',()=>{
  const{matrix,parallel}=fixture([['0',undefined,'1'],['2','3','2'],['4','4','3']]);let s=parallel.snapshot();assert.equal(s.incomplete,1);assert.equal(s.lines[0]!.vertices[2]!.position,null);assert.match(s.lines[0]!.vertices[2]!.reason!,/unavailable/);
  matrix.objectives.setRange(0,{min:'2'});s=parallel.snapshot();assert.equal(s.lines.length,3);assert.equal(s.matching.length,2);assert.equal(s.lines[0]!.matching,false);assert.equal(s.domains.get(0)!.start.text,'0');assert.equal(s.incomplete,0);
  matrix.remove(matrix.dataset.records[0]!.id);assert.equal(parallel.snapshot().domains.get(0)!.start.text,'2');matrix.undo();assert.equal(parallel.snapshot().domains.get(0)!.start.text,'0');
});
// [utest->req~parallel-chart~1]
test('parallel retains every tied and off-page variant and all objectives without a rendering cap',()=>{
  const{matrix,parallel}=fixture(Array.from({length:10001},(_,i)=>[String(i%3),'2','3','4','5']));const s=parallel.snapshot();assert.equal(s.lines.length,10001);assert.equal(s.axes.length,6);assert.equal(new Set(s.lines.map(l=>l.variant.id)).size,10001);
  matrix.objectives.setRange(0,{min:'2'});assert.equal(parallel.snapshot().lines.length,10001);assert.equal(parallel.snapshot().matching.length,3333);
});
