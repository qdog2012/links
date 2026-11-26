import test from 'node:test';
import assert from 'node:assert/strict';
import {createLayoutSaver,layoutChanges} from '../src/layout-save.js';
const context={key:'project:root',projectId:'project',parentId:null};
const change=(x,from=0)=>({id:'a',x,y:20,from:{x:from,y:0}});
test('连续拖动合并为最后位置，保留最初的并发校验基准',async()=>{
  const writes=[];
  const saver=createLayoutSaver({persist:async(c,positions)=>{writes.push({c,positions});return positions;}});
  saver.schedule(context,[change(10)]);saver.schedule(context,[change(30,10)]);
  await saver.flush(context.key);
  assert.deepEqual(writes,[{c:context,positions:[change(30)]}]);
  assert.equal(saver.hasPending(),false);
});
test('请求期间再次拖动会顺序保存，并以前次成功位置作为基准',async()=>{
  let finish;const writes=[];const states=[];
  const saver=createLayoutSaver({persist:async(c,p)=>{writes.push(p);if(writes.length===1)await new Promise(r=>finish=r);return p;},onState:(c,s)=>states.push(s.kind)});
  saver.schedule(context,[change(10)]);const pending=saver.flush(context.key);
  saver.schedule(context,[change(40)]);finish();await pending;
  assert.deepEqual(writes,[[change(10)],[{id:'a',x:40,y:20,from:{x:10,y:20}}]]);
  assert.equal(states.at(-1),'saved');assert.equal(saver.hasPending(),false);
});
test('切换项目和子图时，待保存位置仍发送到各自项目与图层',async()=>{
  const writes=[];const saver=createLayoutSaver({persist:async(c,p)=>{writes.push({key:c.key,parent:c.parentId,x:p[0].x});return p;}});
  saver.schedule(context,[change(10)]);
  saver.schedule({key:'other:sub',projectId:'other',parentId:'sub'},[change(70)]);
  await saver.flushAll();
  assert.deepEqual(writes,[{key:'project:root',parent:null,x:10},{key:'other:sub',parent:'sub',x:70}]);
});
test('保存失败保留最后草稿，重试成功后才显示已保存',async()=>{
  let offline=true;const states=[],writes=[];
  const saver=createLayoutSaver({persist:async(c,p)=>{if(offline)throw new Error('offline');writes.push(p);return p;},onState:(c,s)=>states.push(s.kind)});
  saver.schedule(context,[change(15)]);await saver.flush(context.key);
  assert.equal(saver.hasPending(),true);assert.equal(states.at(-1),'error');
  saver.schedule(context,[change(60)]);offline=false;await saver.flush(context.key);
  assert.deepEqual(writes,[[change(60)]]);assert.equal(states.at(-1),'saved');assert.equal(saver.hasPending(),false);
});
test('重新加载可以丢弃失败草稿，不再错误重试',async()=>{
  const saver=createLayoutSaver({persist:async()=>{throw new Error('conflict');}});
  saver.schedule(context,[change(10)]);await saver.flush(context.key);saver.discard(context.key);
  assert.equal(saver.hasPending(),false);
});
test('失去权限后可清除不可写草稿，网络失败草稿仍保留',async()=>{
  const saver=createLayoutSaver({persist:async(c)=>{throw Object.assign(new Error('failure'),{status:c.projectId==='denied'?403:503});}});
  saver.schedule({key:'denied',projectId:'denied'},[change(10)]);await saver.flush('denied');
  saver.schedule(context,[change(20)]);await saver.flush(context.key);saver.discardUnauthorized();
  assert.equal(saver.hasPending('denied'),false);assert.equal(saver.hasPending(context.key),true);
});
test('拖动结束自动触发保存，无需主动 flush',async()=>{
  let saved;const completed=new Promise(r=>saved=r);
  const saver=createLayoutSaver({delay:1,persist:async(c,p)=>p,onSaved:(c,records)=>saved(records)});
  saver.schedule(context,[change(80)]);
  assert.deepEqual(await completed,[change(80)]);
});
test('结束会话会清除待保存位置，忽略上一个会话仍在途的结果',async()=>{
  let finish;
  const saved=[], writes=[];
  const saver=createLayoutSaver({
    persist:async(c,positions)=>{
      writes.push(positions);
      return new Promise(resolve=>{finish=()=>resolve(positions);});
    },
    onSaved:(c,records)=>saved.push(records),
  });
  saver.schedule(context,[change(10)]);
  const inFlight=saver.flush(context.key);
  saver.schedule(context,[change(20)]);
  saver.clear();
  assert.equal(saver.hasPending(),false);
  finish();
  await inFlight;
  assert.deepEqual(writes,[[change(10)]]);
  assert.deepEqual(saved,[]);
});
test('仅发送移动的对象，坐标转换后刷新不漂移',()=>{
  assert.deepEqual(layoutChanges({a:{x:87,y:132},b:{x:174,y:66}},[{id:'a',x:0,y:0},{id:'b',x:200,y:100}]),[{id:'a',x:100,y:200,from:{x:0,y:0}}]);
  assert.deepEqual(layoutChanges({missing:{x:5,y:5}},[]),[]);
});
test('保存期间移回原位也会排队，不会被较早的保存请求覆盖',async()=>{
  let finish;const writes=[];
  const saver=createLayoutSaver({persist:async(c,p)=>{writes.push(p);if(writes.length===1)await new Promise(r=>finish=r);return p;}});
  const entity={id:'a',x:0,y:0};
  saver.schedule(context,layoutChanges({a:{x:87,y:66}},[entity]));const saving=saver.flush(context.key);
  saver.schedule(context,layoutChanges({a:{x:0,y:0}},[entity],saver.hasPending(context.key)));
  finish();await saving;
  assert.deepEqual(writes,[[{id:'a',x:100,y:100,from:{x:0,y:0}}],[{id:'a',x:0,y:0,from:{x:100,y:100}}]]);
});
