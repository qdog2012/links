import { nodeHasDimensions, adoptUserNodes } from '@xyflow/system';
import { applyNodeChanges } from '@xyflow/react';
import assert from 'node:assert/strict';
import test from 'node:test';
import { mergeCanvasNodes, finishedPositions } from '../src/canvas-nodes.js';

const start = {x:0,y:0};
const destination = {x:36,y:72};
const node = (id, position = start) => ({id,type:'object',position,selected:false,data:{name:id}});
const positionChange = (id, position, dragging) => ({type:'position',id,position,dragging});

test('保存回执更新坐标和属性时，React Flow 保留节点尺寸和连线端点', () => {
  const projected = [node('a'), node('b')];
  const measured = {width:180,height:80};
  const current = projected.map(n=>({...n,measured}));
  const lookup = new Map(), parents = new Map();
  adoptUserNodes(current,lookup,parents,{checkEquality:true});
  const bounds = {source:[{id:'s-right',x:180,y:40}],target:[]};
  lookup.get('a').internals.handleBounds = bounds;

  const drag = applyNodeChanges([positionChange('a',destination,true)],current);
  adoptUserNodes(drag,lookup,parents,{checkEquality:true});
  assert.equal(drag[1],current[1]);
  assert.ok(nodeHasDimensions(lookup.get('a')));
  assert.equal(lookup.get('a').internals.handleBounds,bounds);

  const drop = applyNodeChanges([positionChange('a',destination,false)],drag);
  const saved = {...projected[0],position:destination,data:{name:'已更新'}};
  const synced = mergeCanvasNodes(drop,[saved,projected[1]]);
  adoptUserNodes(synced,lookup,parents,{checkEquality:true});
  assert.equal(lookup.get('a').data.name,'已更新');
  assert.ok(nodeHasDimensions(lookup.get('a')));
  assert.equal(lookup.get('a').internals.handleBounds,bounds);
  assert.equal(synced[1],current[1]);
});

test('同步中的图谱数据不会把仍在拖动的节点拉回原位', () => {
  const moving = {...node('a',destination),dragging:true};
  const [synced] = mergeCanvasNodes([moving],[node('a')]);
  assert.deepEqual(synced.position,destination);
});

test('只在位置移动完成后提交坐标，支持同一次移动里的多个节点', () => {
  assert.deepEqual(finishedPositions([positionChange('a',destination,true)]),{});
  assert.deepEqual(finishedPositions([
    {type:'dimensions',id:'a',dimensions:{width:180,height:80}},
    positionChange('a',destination,false),
    positionChange('b',start,false),
  ]),{a:destination,b:start});
});
