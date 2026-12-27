import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseExactBound } from '../src/results/range-bound.ts';
import { chartBound } from '../src/results/chart-scale.ts';
import { compareExact, decimal, rational } from '../src/results/exact.ts';
import { ParallelModel } from '../src/results/parallel.ts';
import { MatrixModel } from '../src/results/matrix.ts';
import { ResultDataset } from '../src/results/store.ts';
import { AnalysisSelection } from '../src/results/selection.ts';
import type { Declaration, ObjectiveDeclaration } from '../src/sessions/contract.ts';
const association={identity:{runId:'brush',documentId:'draft',revision:0,sourceDigest:'source',toolchainRevision:'pinned'},closureDigest:'imports'};
const declaration:Declaration={uid:'n',path:['n'],abstract:false,shape:{parent:null,super:null,cardinality:{min:1,max:1},groupCardinality:{min:0,max:-1,keyword:false},wireReference:'int',reference:{primitive:'int',targets:[],set:false}}};
const goals:ObjectiveDeclaration[]=[{index:0,direction:'min',file:'m.cfr',line:2,source:'<< min n >>',expression:'n',projection:{kind:'reference',argument:{kind:'name',uid:'n'}}}];
const record=(n:string)=>({kind:'instance' as const,json:`{"elements":[{"ident":"n","uid":"n$1","reference":"int","cardMin":1,"cardMax":1,"value":${n},"elements":[]}]}`});
function fixture(values:string[]){const data=new ResultDataset(association,{declarations:[declaration],error:null});data.append(association,values.map(record));const matrix=new MatrixModel(data,goals);return {matrix,parallel:new ParallelModel(matrix)};}
// [utest->req~parallel-brushing~1]
test('exact brush bounds preserve adjacent large integers, rational/scientific fractions and ordinary editing forms',()=>{
  const a=decimal('9007199254740993'),b=decimal('9007199254740996');assert.equal(compareExact(parseExactBound(chartBound(a,b,.25))!,decimal('9007199254740993.75')),0);
  assert.equal(compareExact(parseExactBound(chartBound(rational('1/3'),decimal('1'),.5))!,rational('2/3')),0);
  const lo={...rational('1/3'),exponent:200000n},hi={...decimal('1'),exponent:200000n};assert.equal(compareExact(parseExactBound(chartBound(lo,hi,.5))!,{...rational('2/3'),exponent:200000n}),0);
  assert.equal(compareExact(parseExactBound('+000.5/-2e-1')!,decimal('-2.5')),0);assert.equal(parseExactBound(''),null);
  for(const s of ['1/0','1/0e999999','1/2/3','1//2','Infinity','foo'])assert.throws(()=>parseExactBound(s));
});
// [utest->req~parallel-brushing~1]
test('brushing commits the chosen exact interval, including future append values, rather than snapping to existing records',()=>{
  const{matrix,parallel}=fixture(['0','2']);const domain=parallel.snapshot().domains.get(0)!;parallel.brush(0,domain,.25,.75);assert.equal(matrix.snapshot().matching.length,0);
  matrix.dataset.append(association,[record('1')]);assert.equal(matrix.snapshot().matching.length,1);assert.equal(matrix.snapshot().matching[0]!.ordinal,3);
  assert.equal(compareExact(parseExactBound(parallel.range(0).min)!,decimal('0.5')),0);assert.equal(compareExact(parseExactBound(parallel.range(0).max)!,decimal('1.5')),0);
  const before=parallel.range(0);assert.throws(()=>parallel.setRange(0,{max:'0'}));assert.deepEqual(parallel.range(0),before);assert.throws(()=>parallel.brush(0,domain,NaN,.5));assert.deepEqual(parallel.range(0),before);
});
// [utest->req~parallel-brushing~1]
test('stable ID ranges combine with objective/feature filters and retain selection, working export and reset distinctions',()=>{
  const{matrix,parallel}=fixture(['0','2','4','6']);const selection=new AnalysisSelection(matrix);selection.set(matrix.dataset.records[0]!.id,true);const exported=matrix.exportWorking();
  parallel.setRange('variant',{min:'1.5',max:'3.5'});parallel.setRange(0,{min:'3'});assert.deepEqual(matrix.snapshot().matching.map(v=>v.ordinal),[3]);assert.equal(selection.selected()[0]!.ordinal,1);assert.equal(matrix.exportWorking(),exported);
  matrix.objectives.reset();assert.deepEqual(matrix.snapshot().matching.map(v=>v.ordinal),[2,3]);
  matrix.setFilter(matrix.rows()[0]!.key,{min:'4'});parallel.clearRanges();assert.deepEqual(matrix.snapshot().matching.map(v=>v.ordinal),[3,4]);
  parallel.setRange('variant',{min:'3'});matrix.remove(matrix.dataset.records[0]!.id);assert.deepEqual(matrix.snapshot().matching.map(v=>v.ordinal),[3,4]);matrix.undo();matrix.resetFilters();assert.equal(matrix.snapshot().matching.length,4);assert.deepEqual(matrix.variantRange,{min:'',max:''});assert.equal(selection.selected().length,1);
});
// [utest->req~parallel-brushing~1]
test('reversed raw domains sort actual bounds and constant domains retain their exact value',()=>{
  const{matrix,parallel}=fixture(['-5','-3','-1']);parallel.setScale('zero');parallel.brush(0,parallel.snapshot().domains.get(0)!,0,1);assert.deepEqual(matrix.snapshot().matching.map(v=>v.ordinal),[3]);
  assert.equal(compareExact(parseExactBound(parallel.range(0).min)!,decimal('-1')),0);assert.equal(compareExact(parseExactBound(parallel.range(0).max)!,decimal('0')),0);
  const constant=fixture(['9007199254740993','9007199254740993']);constant.parallel.brush(0,constant.parallel.snapshot().domains.get(0)!, .2,.8);assert.equal(constant.matrix.snapshot().matching.length,2);assert.equal(parseExactBound(constant.parallel.range(0).min)!.numerator,9007199254740993n);
  assert.equal(compareExact(parseExactBound('1 / 3')!,rational('1/3')),0);
  const d=parallel.snapshot().domains.get(0)!;
  assert.throws(()=>parallel.brush(0,d,Infinity,.5),/Unrenderable/);
  assert.throws(()=>parallel.brush(0,d,0,-Infinity),/Unrenderable/);
  const rev=matrix.revision;matrix.setVariantRange({min:'',max:''});assert.equal(matrix.revision,rev,'unchanged variant range does not bump revision');
});
