import React, { useEffect, useMemo, useRef, useState, useCallback, useId } from 'react';
import { createPortal } from 'react-dom';
import { ReactFlow, Background, Controls, MiniMap, Handle, Position, MarkerType, useReactFlow, ReactFlowProvider } from '@xyflow/react';
import { Network, Boxes, GitBranch, History, Users, Search, Plus, ArrowUpRight, ArrowRight, ArrowLeft, ChevronDown, ChevronRight, X, SlidersHorizontal, Check, CheckCircle2, Circle, CircleHelp, RefreshCw, Download, Upload, Link2, Unlink, Route, Maximize2, Filter, Server, KeyRound, UserRound, Folder, FileText, Database, Pencil, Trash2, Layers, LogOut, ShieldCheck, Eye, PanelRightClose, PanelRightOpen, LoaderCircle, MoreHorizontal, Archive, AlertCircle, Grip, ExternalLink } from 'lucide-react';
import { colorOf, isStale, needsReview, neighborhood, findPath, activeRelation, statusNames, roles } from './model.js';
import TypeInput from './TypeInput.jsx';
import ColorInput from './ColorInput.jsx';
import {createLayoutSaver,layoutChanges} from './layout-save.js';
import { mergeCanvasNodes, finishedPositions } from './canvas-nodes.js';
import { parentOf, canvasRecords, descendantsOf, scopeTrail, hierarchyOrder } from './subgraphs.js';

const nodeIcons = { '系统': Server, '账号': KeyRound, '人员': UserRound, '项目': Folder, '资源': Database, '文档': FileText };
const IconOf = ({type,...props}) => { const I = nodeIcons[type] || Boxes; return <I {...props}/>; };
const today = () => new Date().toLocaleDateString('en-CA');
const date = v => v ? new Date(v).toLocaleDateString('zh-CN') : '尚未确认';
const time = v => new Date(v).toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false});
const fieldLabels = { name:'名称',type:'类型',owner:'负责人',status:'状态',description:'说明',tags:'标签',fields:'扩展字段',verified_at:'最近核实',source:'起点对象',target:'终点对象',role:'权限 / 角色',evidence:'信息来源',start_date:'生效日期',end_date:'结束日期',x:'位置 X',y:'位置 Y',password:'密码',active:'是否启用',parent_id:'所属图层',has_subgraph:'包含子图',color:'颜色' };
function normalizeTypes(types = []) {
  return [...new Set(types.filter(t=>typeof t==='string'&&t.trim()).map(t=>t.trim()))].sort((a,b)=>a.localeCompare(b,'zh-CN'));
}
function changes(entry) {
  const before=entry.before||{}, after=entry.after||{};
  return [...new Set([...Object.keys(before),...Object.keys(after)])].filter(k=>!['id','created_at','updated_at','version'].includes(k) && JSON.stringify(before[k])!==JSON.stringify(after[k]));
}
const EMPTY_WORKSPACE = { user: null, project: null, entities: [], relations: [], entries: [] };
let currentProjectId = null;
async function api(path, method='GET', body, projectId=currentProjectId) {
  const res=await fetch('/api/'+path,{method,credentials:'same-origin',headers:{'Content-Type':'application/json','X-Zhilian-Request':'1',...(projectId?{'X-Project-Id':projectId}:{})},...(body?{body:JSON.stringify(body)}:{})});
  const result=await res.json();
  if(!res.ok) { const e=new Error(result.error||'请求失败');e.status=res.status;throw e; }
  return result;
}
function ObjectNode({data,selected}) {
  return <div className={`object-node ${selected?'selected':''} ${data.dim?'dim':''} ${data.path?'in-path':''} ${data.color?'custom-color':''}`} style={{'--node-color':data.color||colorOf(data.type)}}>
    {[['left',Position.Left],['right',Position.Right],['top',Position.Top],['bottom',Position.Bottom]].map(([id,position])=><React.Fragment key={id}><Handle type="source" id={'s-'+id} position={position}/><Handle type="target" id={'t-'+id} position={position}/></React.Fragment>)}
    <div className="node-top"><span className="node-type"><IconOf type={data.type} size={13}/>{data.type}</span>{data.stale?<span className="stale-dot" title="超过 90 天未核实"/>:<span className="node-indicator"/>}</div>
    <div className="node-name" title={data.name}>{data.name}</div>
    <div className="node-meta"><span>{data.owner||'负责人待补充'}</span><span>{data.degree} 条关联</span></div>
    {data.has_subgraph&&<div className="node-subgraph"><Layers size={12}/><span>子图 · {data.childCount} 个对象</span><ChevronRight size={12}/></div>}
  </div>;
}
const nodeTypes={object:ObjectNode};
const flowOptions={hideAttribution:true};
function Graph({entities,relations,childCounts,selected,selectedKind,onSelect,onOpen,onEdit,focus,depth,includeEnded,search,types,owner,reviewOnly,pathIds,showDetail,canEdit,onMove,onDragStart,viewStore,isSubgraph,saveState,onRetry,onReload,arrangeOpen,onAskArrange,onCloseArrange}) {
  const flow=useReactFlow();
  const {setNodes}=flow;
  const [positions,setPositions]=useState(viewStore.positions||{});
  const [initialViewport]=useState(viewStore.viewport);
  const firstFit=useRef(true);
  const fitTimer=useRef();
  useEffect(()=>{viewStore.positions=positions;},[positions,viewStore]);
  useEffect(()=>{setPositions(old=>{const next={...old};let changed=false;for(const n of entities)if(next[n.id]&&Math.abs(next[n.id].x-n.x*.87)<.000001&&Math.abs(next[n.id].y-n.y*.66)<.000001){delete next[n.id];changed=true;}return changed?next:old;});},[entities]);
  const visible=useMemo(()=>{
    let result=entities.filter(n=>(includeEnded||n.status==='active') && types.includes(n.type) && (!owner||n.owner===owner) && (!reviewOnly||needsReview(n,relations)));
    if(focus && selectedKind==='entity' && selected) {const around=neighborhood(selected,entities,relations,depth,includeEnded);result=result.filter(n=>around.has(n.id));}
    if(search.trim()) { const q=search.toLowerCase();const matches=new Set(entities.filter(n=>[n.name,n.owner,n.type,n.description,...n.tags].join(' ').toLowerCase().includes(q)).map(n=>n.id));const ids=new Set(matches);relations.filter(r=>includeEnded||activeRelation(r)).forEach(r=>{if(matches.has(r.source)) ids.add(r.target);if(matches.has(r.target)) ids.add(r.source);});result=result.filter(n=>ids.has(n.id)); }
    if(pathIds) result=result.filter(n=>pathIds.includes(n.id));
    return result;
  },[entities,relations,types,owner,reviewOnly,focus,selectedKind,selected,depth,includeEnded,search,pathIds]);
  const connected=useMemo(()=>selectedKind==='entity'?neighborhood(selected,entities,relations,1,includeEnded):new Set(),[selected,selectedKind,entities,relations,includeEnded]);
  const activeEdges=useMemo(()=>relations.filter(r=>includeEnded||activeRelation(r)),[relations,includeEnded]);
  const baseNodes=useMemo(()=>{
    const degrees=new Map();
    for(const {source,target} of activeEdges){
      degrees.set(source,(degrees.get(source)||0)+1);
      if(source!==target)degrees.set(target,(degrees.get(target)||0)+1);
    }
    const places=[{x:0,y:100},{x:0,y:250},{x:245,y:0},{x:490,y:100},{x:490,y:250},{x:245,y:310},{x:490,y:-40},{x:0,y:-40}];
    let neighborIndex=0;
    return visible.map((n,i)=>{
      const center=n.id===selected;
      const slot=center?-1:neighborIndex++;
      const position=focus&&depth===1&&n.x==null&&n.y==null
        ? (center?{x:245,y:155}:places[slot]||{x:(slot%3)*245,y:Math.floor(slot/3)*160+470})
        : {x:(n.x??(i%4)*280)*.87,y:(n.y??Math.floor(i/4)*190)*.66};
      return {id:n.id,type:'object',position,selected:selectedKind==='entity'&&center,draggable:canEdit,
        data:{...n,childCount:childCounts[n.id]||0,stale:isStale(n),degree:degrees.get(n.id)||0,
          dim:!pathIds&&selectedKind==='entity'&&selected&&!connected.has(n.id),path:!!pathIds}};
    });
  },[visible,activeEdges,selected,selectedKind,focus,depth,canEdit,childCounts,pathIds,connected]);
  const nodes=useMemo(()=>baseNodes.map(node=>positions[node.id]?{...node,position:positions[node.id]}:node),[baseNodes,positions]);
  const lastProjection=useRef(nodes);
  useEffect(()=>{
    if(lastProjection.current===nodes)return;
    lastProjection.current=nodes;
    setNodes(current=>mergeCanvasNodes(current,nodes));
  },[nodes,setNodes]);
  const edges=useMemo(()=>{
    const byId=new Map(nodes.map(node=>[node.id,node.position]));
    return activeEdges.filter(r=>byId.has(r.source)&&byId.has(r.target)).map(r=>{
      const a=byId.get(r.source), b=byId.get(r.target);
      const horizontal=Math.abs(b.x-a.x)>Math.abs(b.y-a.y)*.8;
      const out=horizontal?(b.x>a.x?'right':'left'):(b.y>a.y?'bottom':'top');const into={right:'left',left:'right',top:'bottom',bottom:'top'}[out];
      const inPath=pathIds && pathIds.some((id,i)=>i<pathIds.length-1&&((id===r.source&&pathIds[i+1]===r.target)||(id===r.target&&pathIds[i+1]===r.source)));
      const hot=inPath || (selectedKind==='relation'&&selected===r.id) || (selectedKind==='entity'&&(r.source===selected||r.target===selected));
      const faded=selectedKind==='entity'&&selected&&!hot;
      const edgeColor=r.color||(hot?'#397f74':'#b6bcb5');
      return {id:r.id,source:r.source,target:r.target,sourceHandle:'s-'+out,targetHandle:'t-'+into,type:'default',label:r.type+(r.role?' · '+r.role:''),markerEnd:{type:MarkerType.ArrowClosed,width:16,height:16,color:r.color||(hot?'#397f74':'#a8aea8')},
        style:{stroke:edgeColor,strokeWidth:hot?2.6:(r.color?1.8:1.1),opacity:faded?.33:1,strokeDasharray:activeRelation(r)?undefined:'5 4'},labelStyle:{fill:r.color||(hot?'#376a60':'#838b83'),fontSize:13,fontWeight:hot?500:400,opacity:faded?.45:1},labelBgStyle:{fill:'#f6f7f3',fillOpacity:.95},labelBgPadding:[5,3],labelBgBorderRadius:3,interactionWidth:20};
    });
  },[nodes,activeEdges,pathIds,selected,selectedKind]);
  const fitKey=useMemo(()=>baseNodes.map(n=>n.id).sort().join('|'),[baseNodes]);
  function scheduleFit(options){
    clearTimeout(fitTimer.current);
    fitTimer.current=setTimeout(()=>{if(!viewStore.dragging)flow.fitView(options);},80);
  }
  useEffect(()=>{
    if(firstFit.current){firstFit.current=false;if(initialViewport)return;}
    scheduleFit({padding:.08,duration:300,maxZoom:1.15});
    return()=>clearTimeout(fitTimer.current);
  },[fitKey,showDetail,focus]);
  useEffect(()=>()=>{viewStore.dragging=false;clearTimeout(fitTimer.current);},[viewStore]);
  const handleNodesChange=useCallback(changes=>{
    const updated=finishedPositions(changes);
    if(!Object.keys(updated).length)return;
    viewStore.dragging=false;
    setPositions(previous=>({...previous,...updated}));
    onMove(updated);
  },[viewStore,onMove]);
  function beginDrag(){
    viewStore.dragging=true;
    clearTimeout(fitTimer.current);
    onDragStart();
  }
  const canArrange=canEdit&&visible.length>0;
  function confirmArrangement(){
    if(!arrangeOpen||!canArrange)return;
    const order=['人员','账号','系统','资源','项目','文档'];
    const lanes=[...new Set([...order,...visible.map(node=>node.type)])];
    const rows=new Map();
    const updated=Object.fromEntries(visible.map(node=>{
      const row=rows.get(node.type)||0;
      rows.set(node.type,row+1);
      return [node.id,{x:lanes.indexOf(node.type)*260,y:row*145}];
    }));
    onCloseArrange();
    setPositions(previous=>({...previous,...updated}));
    onMove(updated);
    scheduleFit({padding:.15,duration:350});
  }
  const saving=saveState?.kind==='pending'||saveState?.kind==='saving';
  const saveFailed=saveState?.kind==='error';
  return <div className="graph-wrap">
    <ReactFlow defaultNodes={nodes} edges={edges} nodeTypes={nodeTypes} onNodesChange={handleNodesChange}
      onNodeClick={(_,n)=>onSelect('entity',n.id)} onEdgeClick={(_,r)=>onSelect('relation',r.id)}
      onNodeDoubleClick={(_,n)=>onOpen(n.id)} onEdgeDoubleClick={(_,r)=>onEdit('relation',r.id)}
      onNodeDragStart={beginDrag} onNodeDragStop={()=>{viewStore.dragging=false;}} autoPanOnNodeDrag={false}
      defaultViewport={initialViewport} onMoveEnd={(_,viewport)=>{viewStore.viewport=viewport;}}
      zoomOnDoubleClick={false} minZoom={.2} maxZoom={1.8} nodesConnectable={false}
      deleteKeyCode={null} selectionKeyCode={null} proOptions={flowOptions}>
      <Background color="#d5d9d0" gap={22} size={1}/>
      <Controls showInteractive={false}/>
    </ReactFlow>
    {!nodes.length&&<div className="graph-empty"><Network size={38}/><h3>{isSubgraph&&!entities.length?'这张子图还没有对象':'还没有可展示的对象'}</h3><p>{entities.length?'调整筛选条件，或查看本层全图。':isSubgraph?'点击「新建对象」添加步骤、系统或账号，再建立关系。':'从一个系统、账号或项目开始，逐步建立关联。'}</p></div>}
    <div className="graph-corner"><span className="tiny-label">{isSubgraph?'SUBGRAPH':'RELATION MAP'}</span><div>{nodes.length} 个对象 <span>／</span> {edges.length} 条关系</div></div>
    <div className="graph-actions">
      <button onClick={onAskArrange} disabled={!canArrange} title="整理布局" aria-label="整理布局"><Grip size={15}/>整理布局</button>
      <button onClick={()=>flow.fitView({padding:.16,duration:350})} title="适应画布" aria-label="适应画布"><Maximize2 size={16}/></button>
    </div>
    {canEdit&&(saving||saveFailed)&&<div className={`layout-status ${saveFailed?'error':'saving'}`} role="status" title={saveState?.error?.message}>
      {saving?<><LoaderCircle size={13} className="spin"/>正在保存位置…</>:<><AlertCircle size={13}/><span>位置未保存</span><button onClick={saveState.error?.status===409?onReload:onRetry}>{saveState.error?.status===409?'重新加载':'重试'}</button></>}
    </div>}
    <div className="canvas-hint">双击含子图的对象进入{canEdit?' · 普通对象或关系双击编辑':' · 点击查看属性'}</div>
    {arrangeOpen&&createPortal(
      <Modal title="整理布局？" subtitle={`将按类型重新排列当前显示的 ${visible.length} 个对象，并保存新位置。原布局无法恢复。`} onClose={onCloseArrange}>
        <div className="modal-footer arrange-confirm">
          <button type="button" className="button" data-initial-focus onClick={onCloseArrange}>取消</button>
          <button type="button" className="button danger solid" disabled={!canArrange} onClick={confirmArrangement}>确认整理</button>
        </div>
      </Modal>, document.body)}
  </div>;
}
function WorkspaceActions({pathButton,canEdit,onExport,onImport,onRelate,onNew}) {
  const exportButton=<button className="button action-export" onClick={onExport} disabled={!canEdit} title="导出" aria-label="导出">
      <Download size={15}/><span>导出</span>
    </button>;
  const importButton=<button className="button" onClick={onImport} disabled={!canEdit} title="导入织联 JSON" aria-label="导入织联 JSON">
      <Upload size={15}/>{pathButton&&<span>导入</span>}
    </button>;
  const relationButton=<button className="button" onClick={onRelate} disabled={!canEdit} title="建立关系" aria-label="建立关系">
      <Link2 size={15}/><span>建立关系</span>
    </button>;
  const newButton=<button className={pathButton?'button':'button primary'} onClick={onNew} disabled={!canEdit} title="新建对象" aria-label="新建对象">
      <Plus size={15}/><span>新建对象</span>
    </button>;
  return <div className={pathButton?'graph-tools':'page-actions'} aria-label="项目操作" role="group">
    {pathButton?<>{newButton}{relationButton}{pathButton}{importButton}{exportButton}</>:<>{exportButton}{importButton}{relationButton}{newButton}</>}
  </div>;
}

function ScopeNavigation({scope,trail,onNavigate,onEdit}) {
  return <nav className="scope-navigation" aria-label="子图导航">
    <button type="button" className="icon-button scope-back" onClick={()=>onNavigate(parentOf(scope),scope.id)} title="返回上层" aria-label="返回上层">
      <ArrowLeft size={16}/>
    </button>
    <div className="scope-path">
      <button type="button" className="icon-button scope-ancestor" onClick={()=>onNavigate(null,trail[0]?.id)} title="返回项目总览" aria-label="返回项目总览"><Network size={15}/></button>
      {trail.slice(0,-1).map(item=><button key={item.id} type="button" className="scope-ancestor" title={item.name} onClick={()=>onNavigate(item.id)}>{item.name}</button>)}
    </div>
    <span className="scope-current" aria-current="page" title={scope.name}>{scope.name}</span>
    {onEdit&&<button type="button" className="icon-button scope-properties" onClick={onEdit} title="对象属性" aria-label="对象属性"><Pencil size={15}/></button>}
  </nav>;
}

function Modal({title,subtitle,onClose,children,wide=false}) {
  const ref=useRef();
  useEffect(()=>{const previous=document.activeElement;const el=ref.current;const first=el.querySelector('[data-initial-focus]')||el.querySelector('input,select,textarea,button');first?.focus();function key(e){if(e.key==='Escape')onClose();if(e.key==='Tab'){const els=[...el.querySelectorAll('button,input,select,textarea,a[href]')].filter(e=>!e.disabled&&e.tabIndex>=0);if(e.shiftKey&&document.activeElement===els[0]){e.preventDefault();els.at(-1)?.focus();}else if(!e.shiftKey&&document.activeElement===els.at(-1)){e.preventDefault();els[0]?.focus();}}}window.addEventListener('keydown',key);return()=>{window.removeEventListener('keydown',key);previous?.focus();};},[]);
  return <div className="modal-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)onClose();}}><section className={'modal '+(wide?'wide':'')} role="dialog" aria-modal="true" aria-label={title} ref={ref}><div className="modal-head"><div><h2>{title}</h2>{subtitle&&<p>{subtitle}</p>}</div><button className="icon-button" onClick={onClose} aria-label="关闭"><X size={19}/></button></div>{children}</section></div>;
}
function Field({label,children,full=false}) {const generatedId=useId();const id=children.props.id||generatedId;return <div className={'field '+(full?'full':'')}><label htmlFor={id}>{label}</label>{React.cloneElement(children,{id})}</div>;}
function ObjectForm({record,allTypes,relationTypes,entities,source,parentId,childCount,onSave,onClose,busy}) {
  const [form,setForm]=useState(record||{name:'',type:'',owner:'',status:'active',description:'',tags:[],fields:{},parent_id:parentId,has_subgraph:false,verified_at:new Date().toISOString()});
  const [tags,setTags]=useState(form.tags.join('，')); const [extras,setExtras]=useState(Object.entries(form.fields||{})); const [error,setError]=useState('');
  const [link,setLink]=useState({enabled:!!source,source:source||'',type:''});
  const change=(k,v)=>setForm(f=>({...f,[k]:v}));
  async function submit(e){e.preventDefault();setError('');if(!form.name.trim()||!form.type.trim()){setError('请填写对象名称和类型');return;}const nonempty=extras.filter(([k])=>k.trim());if(new Set(nonempty.map(([k])=>k.trim())).size!==nonempty.length){setError('扩展字段名称不能重复');return;}if(!record&&link.enabled&&(!link.source||!link.type.trim())){setError('请选择起点对象并填写关系类型');return;}try{await onSave({...form,name:form.name.trim(),type:form.type.trim(),tags:tags.split(/[,，]/).map(t=>t.trim()).filter(Boolean),fields:Object.fromEntries(nonempty.map(([k,v])=>[k.trim(),v])),...(!record&&link.enabled?{initial_relation:{source:link.source,type:link.type.trim()}}:{})});}catch(e){setError(e.message);}}
  return <form onSubmit={submit}>{!record&&source&&<div className="initial-relation"><label className="checkbox-line"><input type="checkbox" checked={link.enabled} onChange={e=>setLink({...link,enabled:e.target.checked})}/><span>同时建立从起点对象到新对象的关系</span></label>{link.enabled&&<><div className="relation-preview"><span>{entities.find(n=>n.id===link.source)?.name||'起点对象'}</span><ArrowRight size={18}/><span>{form.name.trim()||'新对象'}</span></div><div className="form-grid"><Field label="起点对象 *"><select required value={link.source} onChange={e=>setLink({...link,source:e.target.value})}><option value="">选择起点</option>{entities.map(n=><option key={n.id} value={n.id}>{n.name} · {n.type}</option>)}</select></Field><Field label="关系类型 *"><TypeInput required maxLength={60} label="关系类型" value={link.type} onChange={value=>setLink({...link,type:value})} options={relationTypes}/></Field></div></>}</div>}<div className="form-grid"><Field label="对象名称 *" full><input required maxLength={160} value={form.name} onChange={e=>change('name',e.target.value)} placeholder="例如：客户管理系统"/></Field><Field label="对象类型 *"><TypeInput required maxLength={40} label="对象类型" value={form.type} onChange={value=>change('type',value)} options={allTypes}/></Field><Field label="负责人"><input value={form.owner} onChange={e=>change('owner',e.target.value)} placeholder="谁维护这条信息"/></Field><Field label="状态"><select value={form.status} onChange={e=>change('status',e.target.value)}><option value="active">有效</option><option value="inactive">停用</option><option value="archived">已归档</option></select></Field><Field label="最近核实"><input type="date" value={form.verified_at?.slice(0,10)||''} onChange={e=>change('verified_at',e.target.value)}/></Field><Field label="标签（逗号分隔）" full><input value={tags} onChange={e=>setTags(e.target.value)} placeholder="核心业务，生产环境"/></Field><Field label="说明" full><textarea rows={3} value={form.description} onChange={e=>change('description',e.target.value)} placeholder="用途、维护说明或背景信息"/></Field></div>
    <ColorInput label="对象颜色" value={form.color||''} fallback={colorOf(form.type)} onChange={value=>change('color',value)}/><label className="checkbox-line subgraph-option"><input type="checkbox" checked={!!form.has_subgraph} disabled={!!childCount} onChange={e=>change('has_subgraph',e.target.checked)}/><span>此对象包含子图<small>{childCount?'子图中已有对象，保留全部属性并继续管理内部关系。':'保留全部对象属性，内部可放步骤、系统、账号等任意对象。'}</small></span></label><div className="extras"><div className="section-line"><span>扩展字段</span><button type="button" className="text-button" onClick={()=>setExtras(a=>[...a,['','']])}><Plus size={14}/>添加字段</button></div>{extras.map(([k,v],i)=><div className="extra-row" key={i}><input aria-label={'字段名称 '+(i+1)} placeholder="例如：环境" value={k} onChange={e=>setExtras(a=>a.map((x,j)=>j===i?[e.target.value,x[1]]:x))}/><input aria-label={'字段内容 '+(i+1)} placeholder="例如：生产" value={v} onChange={e=>setExtras(a=>a.map((x,j)=>j===i?[x[0],e.target.value]:x))}/><button type="button" className="icon-button" aria-label="移除字段" onClick={()=>setExtras(a=>a.filter((_,j)=>j!==i))}><X size={15}/></button></div>)}</div><p className="form-note">账号对象记录用途和权限。密码请保存在密码管理工具中。</p>{error&&<p className="error" role="alert">{error}</p>}<div className="modal-footer"><button type="button" className="button" onClick={onClose}>取消</button><button className="button primary" disabled={busy}>{busy?<LoaderCircle className="spin" size={15}/>:<Check size={15}/>}保存对象</button></div></form>;
}
function RelationForm({record,relationTypes,entities,source,onSave,onClose,busy}) {
  const [f,setF]=useState(record||{source:source||'',target:'',type:'',role:'',owner:'',status:'active',description:'',evidence:'',start_date:'',end_date:'',verified_at:new Date().toISOString()});const [error,setError]=useState('');
  const change=(k,v)=>setF(s=>({...s,[k]:v}));
  async function submit(e){e.preventDefault();setError('');if(f.source===f.target){setError('请选择两个不同的对象');return;}if(!f.type.trim()){setError('请填写关系类型');return;}try{await onSave({...f,type:f.type.trim()});}catch(e){setError(e.message);}}
  return <form onSubmit={submit}><div className="relation-preview"><span>{entities.find(n=>n.id===f.source)?.name||'起点对象'}</span><ArrowRight size={18}/><span>{entities.find(n=>n.id===f.target)?.name||'终点对象'}</span></div><div className="form-grid"><Field label="起点对象 *"><select required value={f.source} onChange={e=>change('source',e.target.value)}><option value="">选择起点</option>{entities.map(n=><option key={n.id} value={n.id}>{n.name} · {n.type}</option>)}</select></Field><Field label="终点对象 *"><select required value={f.target} onChange={e=>change('target',e.target.value)}><option value="">选择终点</option>{entities.filter(n=>n.id!==f.source).map(n=><option key={n.id} value={n.id}>{n.name} · {n.type}</option>)}</select></Field><Field label="关系类型 *"><TypeInput required maxLength={60} label="关系类型" value={f.type} onChange={value=>change('type',value)} options={relationTypes}/></Field><Field label="权限 / 角色"><input value={f.role} onChange={e=>change('role',e.target.value)} placeholder="例如：管理员、只读"/></Field><Field label="维护负责人"><input value={f.owner} onChange={e=>change('owner',e.target.value)}/></Field><Field label="最近核实"><input type="date" value={f.verified_at?.slice(0,10)||''} onChange={e=>change('verified_at',e.target.value)}/></Field><Field label="生效日期"><input type="date" value={f.start_date} onChange={e=>change('start_date',e.target.value)}/></Field><Field label="结束日期"><input type="date" value={f.end_date} min={f.start_date||undefined} onChange={e=>change('end_date',e.target.value)}/></Field><Field label="状态"><select value={f.status} onChange={e=>change('status',e.target.value)}><option value="active">有效</option><option value="ended">已结束</option></select></Field><Field label="信息来源"><input value={f.evidence} onChange={e=>change('evidence',e.target.value)} placeholder="例如：管理员确认、工单编号"/></Field><Field label="关系说明" full><textarea rows={2} value={f.description} onChange={e=>change('description',e.target.value)}/></Field></div><ColorInput label="关系线颜色" value={f.color||''} onChange={value=>change('color',value)}/>{error&&<p className="error" role="alert">{error}</p>}<div className="modal-footer"><button type="button" className="button" onClick={onClose}>取消</button><button className="button primary" disabled={busy}><Link2 size={15}/>保存关系</button></div></form>;
}
function AuthForm({register, onSubmit, busy, onMode}) {
  const [form,setForm] = useState({username:'',name:'',password:'',password_confirmation:'',project_name:'我的关联信息库'});
  const [error,setError] = useState('');
  function change(field,value) { setForm(previous=>({...previous,[field]:value})); }
  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    setError('');
    if (register && form.password!==form.password_confirmation) {
      setError('两次输入的密码不一致');
      return;
    }
    try { await onSubmit(form); }
    catch (error) { setError(error instanceof TypeError?'连接失败，请重试。':error.message); }
  }
  return <form className="sign-in-form" onSubmit={submit}>
    <div className="form-grid">
      {register&&<Field label="你的姓名" full><input required maxLength={80} autoComplete="name" value={form.name} onChange={e=>change('name',e.target.value)}/></Field>}
      <Field label="登录账号" full><input required maxLength={80} autoComplete="username" value={form.username} onChange={e=>change('username',e.target.value)}/></Field>
      <Field label="密码" full><input required type="password" minLength={register?8:1} maxLength={register?72:256} autoComplete={register?'new-password':'current-password'} value={form.password} onChange={e=>change('password',e.target.value)} placeholder={register?'至少 8 个字符':undefined}/></Field>
      {register&&<>
        <Field label="确认密码" full><input required type="password" minLength={8} maxLength={72} autoComplete="new-password" value={form.password_confirmation} onChange={e=>change('password_confirmation',e.target.value)}/></Field>
        <Field label="第一个项目名称" full><input required maxLength={80} value={form.project_name} onChange={e=>change('project_name',e.target.value)}/></Field>
      </>}
    </div>
    {error&&<p className="error" role="alert">{error}</p>}
    <button className="button primary sign-in-submit" disabled={busy}>
      {busy?<LoaderCircle className="spin" size={16}/>:<ShieldCheck size={16}/>}
      {register?'注册并创建项目':'登录'}
    </button>
    <div className="auth-mode">
      <span>{register?'已有账号？':'还没有账号？'}</span>
      <button type="button" className="text-button" disabled={busy} onClick={()=>onMode(register?'login':'register')}>
        {register?'返回登录':'注册账号'}<ArrowRight size={14}/>
      </button>
    </div>
  </form>;
}

function SignInPage({mode, loading, connected, busy, onSubmit, onMode, onRetry, toast}) {
  const register = mode === 'register';
  return <main className="sign-in-page">
    <div className="sign-in-content">
      <div className="sign-in-brand">
        <span className="brand-mark" aria-hidden="true"><span/><span/><span/></span>
        <span><strong>织联</strong><small>通用关联信息库</small></span>
      </div>
      {loading
        ? <p className="sign-in-loading" role="status"><LoaderCircle className="spin" size={17}/>正在恢复登录状态…</p>
        : <section aria-labelledby="sign-in-title">
          <h1 id="sign-in-title">{register?'注册账号':'登录织联'}</h1>
          {!connected&&<div className="sign-in-connection">
            <p role="status">暂时无法连接服务。</p>
            <button type="button" className="text-button" disabled={busy} onClick={onRetry}>重新连接<RefreshCw size={14}/></button>
          </div>}
          <AuthForm key={mode} register={register} onSubmit={onSubmit} busy={busy} onMode={onMode}/>
        </section>}
    </div>
    {toast&&<div className="toast" role="status">{toast}</div>}
  </main>;
}

function ProjectManager({projects,current,user,onSwitch,onSave,busy}) {
  const [editing,setEditing]=useState(null),[f,setF]=useState({name:'',description:''}),[error,setError]=useState('');
  function edit(p){setEditing(p?.id||'new');setF(p?{...p}:{name:'',description:''});setError('');}
  async function submit(e){e.preventDefault();setError('');try{await onSave(f,editing==='new'?null:editing);setEditing(null);}catch(e){setError(e.message);}}
  const owned=projects.filter(p=>p.owner_id===user?.id), shared=projects.filter(p=>p.owner_id!==user?.id);
  return <>{!editing?<><div className="project-section-label">我的项目 <span>{owned.length}</span></div>{owned.map(p=><ProjectRow key={p.id} project={p} current={current} onSwitch={onSwitch} onEdit={()=>edit(p)} busy={busy}/>)}{!!shared.length&&<><div className="project-section-label">参与协作 <span>{shared.length}</span></div>{shared.map(p=><ProjectRow key={p.id} project={p} current={current} onSwitch={onSwitch} busy={busy}/>)}</>}<button className="button primary project-create" onClick={()=>edit(null)}><Plus size={15}/>新建项目</button><p className="form-note">每个项目独立保存对象、关系和变更记录。只有加入该项目的成员可以访问。</p></>:<form onSubmit={submit}><div className="form-grid"><Field label="项目名称 *" full><input required maxLength={80} value={f.name} onChange={e=>setF({...f,name:e.target.value})} placeholder="例如：内部系统关联信息"/></Field><Field label="项目说明" full><textarea rows={3} maxLength={2000} value={f.description} onChange={e=>setF({...f,description:e.target.value})} placeholder="这个项目用于记录哪些关联信息"/></Field></div>{error&&<p className="error" role="alert">{error}</p>}<div className="modal-footer"><button type="button" className="button" onClick={()=>setEditing(null)}>返回项目列表</button><button className="button primary" disabled={busy}><Check size={15}/>{editing==='new'?'创建项目':'保存资料'}</button></div></form>}</>;
}
function ProjectRow({project:p,current,onSwitch,onEdit,busy}) {
  const active=p.id===current?.id;
  return <div className={'project-row '+(active?'active':'')}><span className="project-icon"><Folder size={20}/></span><div><b>{p.name}</b><p>{p.description||'暂无项目说明'}</p><small>{p.owned?'我创建的项目':roles[p.role]+' · 参与协作'}</small></div>{onEdit&&<button className="icon-button" aria-label={'编辑项目 '+p.name} onClick={onEdit}><Pencil size={14}/></button>}<button className={'button small '+(active?'':'primary')} disabled={active||busy} onClick={()=>onSwitch(p.id)}>{active?<><Check size={13}/>当前项目</>:<>进入<ArrowRight size={13}/></>}</button></div>;
}
function AuditItem({entry,compact=false}) {
  const [expanded,setExpanded]=useState(false);const keys=changes(entry);
  function format(k,v){if(v==null)return '—';if(k==='status')return statusNames[v]||v;if(typeof v==='object')return JSON.stringify(v);return String(v);}
  return <div className={'audit-item '+(compact?'compact':'')}><span className="audit-mark"><History size={13}/></span><div className="audit-body"><div className="audit-title"><b>{entry.actor}</b> {entry.action}了{entry.kind} <b>{entry.label}</b></div><div className="audit-meta">{time(entry.at)}{keys.length>0&&<button onClick={()=>setExpanded(!expanded)}>{expanded?'收起详情':`${keys.length} 项变更`}<ChevronDown size={12}/></button>}</div>{expanded&&<dl className="change-list">{keys.map(k=><div key={k}><dt>{fieldLabels[k]||k}</dt><dd><span className="old">{format(k,entry.before?.[k])}</span><ArrowRight size={12}/><span>{format(k,entry.after?.[k])}</span></dd></div>)}</dl>}</div></div>;
}
function DeleteConfirm({kind,record,related,descendants,entities,onDelete,onReload,onClose,busy}) {
  const [error,setError]=useState(''),[conflict,setConflict]=useState(false);
  const label=kind==='entity'?'对象':'关系';
  const name=id=>entities.find(n=>n.id===id)?.name||'未知对象';
  async function submit(e){e.preventDefault();setError('');setConflict(false);try{await onDelete();}catch(e){setError(e.message);setConflict(e.status===409);}}
  async function reload(){try{setError('');await onReload();}catch(e){setError(e.message);}}
  return <form onSubmit={submit}><div className="delete-summary"><span className="delete-symbol"><Trash2 size={23}/></span><div><span>{label}</span><strong>{record.name||record.type}</strong>{kind==='relation'&&<p>{name(record.source)} → {name(record.target)}</p>}</div></div>
    <p className="delete-warning">{kind==='entity'?<>将永久删除此对象{descendants.length>0&&<>、子图内全部 <b>{descendants.length}</b> 个对象</>}及相关的全部 <b>{related.length}</b> 条关系（包括停用或已结束的关系）。其余对象会保留。</>:<>将永久删除此关系，两端对象会保留。</>}此操作无法撤销。</p>
    {descendants.length>0&&<div className="delete-relations"><h3>将一并删除的子图对象 <span>{descendants.length}</span></h3><ul>{descendants.map(n=><li key={n.id}><span>{n.name}</span><small>{n.type}</small></li>)}</ul></div>}{kind==='entity'&&related.length>0&&<div className="delete-relations"><h3>将一并删除的关系 <span>{related.length}</span></h3><ul>{related.map(r=><li key={r.id}><span>{name(r.source)} → {name(r.target)}</span><small>{r.type}{r.role?' · '+r.role:''} · {statusNames[r.status]||r.status}</small></li>)}</ul></div>}
    <p className="form-note">删除前的内容、操作人和时间会保留在变更记录中。曾使用的类型仍保留在个人下拉列表。</p>
    {error&&<p className="error" role="alert">{error}</p>}<div className="modal-footer"><button type="button" className="button" disabled={busy} onClick={onClose}>取消</button>{conflict?<button type="button" className="button" disabled={busy} onClick={reload}><RefreshCw size={15}/>更新删除预览</button>:<button className="button danger solid" disabled={busy}>{busy?<LoaderCircle className="spin" size={15}/>:<Trash2 size={15}/>}确认删除{label}</button>}</div></form>;
}
function Detail({kind,record,entities,relations,entries,onSelect,onEdit,onDelete,onSubgraph,childCount,onClose,onRelate,onVerify,canEdit}) {
  const [tab,setTab]=useState('relations');useEffect(()=>setTab('relations'),[record?.id,kind]);
  if(!record) return <aside className="detail"><div className="detail-empty"><Network size={30}/><h3>每个对象都有上下文</h3><p>点击图中的对象或关系，查看它的属性、关联和变更记录。</p></div></aside>;
  const related=kind==='entity'?relations.filter(r=>r.source===record.id||r.target===record.id):[];
  const history=entries.filter(e=>e.object_id===record.id);
  const find=id=>entities.find(n=>n.id===id);
  return <aside className="detail"><div className="detail-top"><span className="eyebrow">{kind==='entity'?'对象详情':'关系详情'}</span><button className="icon-button" onClick={onClose} aria-label="收起详情"><PanelRightClose size={17}/></button></div><div className="detail-title"><div className="detail-symbol" style={{color:record.color||colorOf(record.type),background:(record.color||colorOf(record.type))+'12'}}>{kind==='entity'?<IconOf type={record.type} size={24}/>:<Link2 size={24}/>}</div><span className="type-label">{kind==='entity'?record.type:'关联关系'}</span><h2>{record.name||record.type}</h2><span className={'status '+(record.status==='active'?'':'muted')}><i/>{statusNames[record.status]}</span></div>
    {kind==='relation'&&<div className="relation-endpoints"><button onClick={()=>onSelect('entity',record.source)}>{find(record.source)?.name}<ArrowUpRight size={13}/></button><div><ArrowRight size={15}/>{record.type}</div><button onClick={()=>onSelect('entity',record.target)}>{find(record.target)?.name}<ArrowUpRight size={13}/></button></div>}
    <dl className="attributes"><div><dt>负责人</dt><dd>{record.owner?<><span className="avatar tiny">{record.owner[0]}</span>{record.owner}</>:'待补充'}</dd></div><div><dt>最近核实</dt><dd>{date(record.verified_at)}{isStale(record)&&<span className="review-tag">待核实</span>}</dd></div>{kind==='relation'&&record.role&&<div><dt>权限 / 角色</dt><dd>{record.role}</dd></div>}{kind==='relation'&&record.start_date&&<div><dt>生效日期</dt><dd>{record.start_date}</dd></div>}{kind==='relation'&&record.end_date&&<div><dt>结束日期</dt><dd>{record.end_date}</dd></div>}{kind==='relation'&&record.evidence&&<div><dt>信息来源</dt><dd>{record.evidence}</dd></div>}</dl>
    {Object.keys(record.fields||{}).length>0&&<details className="additional-fields"><summary>扩展属性 <span>{Object.keys(record.fields).length} 项</span></summary><dl className="attributes">{Object.entries(record.fields).map(([k,v])=><div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl></details>}
    {record.description&&<p className="detail-description">{record.description}</p>}{record.tags?.length>0&&<div className="tag-list">{record.tags.map(t=><span key={t}>{t}</span>)}</div>}
    {canEdit&&<div className="detail-buttons"><button className="button" onClick={()=>onEdit(kind,record)}><Pencil size={13}/>编辑</button>{kind==='entity'?<button className="button" onClick={()=>onRelate(record.id)}><Plus size={13}/>关联对象</button>:<button className="button" onClick={()=>onVerify(kind,record)}><CheckCircle2 size={13}/>确认有效</button>}<button className="button danger" onClick={()=>onDelete(kind,record)} aria-label={'删除'+(kind==='entity'?'对象':'关系')}><Trash2 size={13}/>删除</button></div>}
    {kind==='entity'&&(record.has_subgraph||canEdit)&&<button className="detail-subgraph" onClick={()=>onSubgraph(record)}><Layers size={17}/><span><b>{record.has_subgraph?'进入子图':'创建子图'}</b><small>{record.has_subgraph?`${childCount} 个对象 · 保留当前对象全部属性`:'在此对象内绘制流程或记录更多关联'}</small></span><ChevronRight size={16}/></button>}
    <div className="detail-tabs">{kind==='entity'&&<button className={tab==='relations'?'active':''} onClick={()=>setTab('relations')}>关联对象 <span>{related.length}</span></button>}<button className={tab==='history'||kind==='relation'?'active':''} onClick={()=>setTab('history')}>变更记录 <span>{history.length}</span></button></div>
    <div className="detail-scroll">{tab==='relations'&&kind==='entity'?<>{related.length?related.map(r=>{const out=r.source===record.id,n=find(out?r.target:r.source);return <div className="related-item" key={r.id}><div className="related-caption"><span>{out?'→':'←'} {r.type}{r.role?' · '+r.role:''}</span><button title="查看关系详情" onClick={()=>onSelect('relation',r.id)}><MoreHorizontal size={15}/></button></div><button className="related-object" onClick={()=>onSelect('entity',n.id)}><span className="related-symbol" style={{color:n.color||colorOf(n.type)}}><IconOf type={n.type} size={16}/></span><div><b>{n.name}</b><small>{n.type} · {n.owner||'暂无负责人'}</small></div><ChevronRight size={14}/></button>{!activeRelation(r)&&<span className="ended-note">已结束或尚未生效</span>}</div>}):<div className="empty-small">暂无关联，从「关联对象」开始。</div>}</>:<>{history.length?history.slice(0,20).map(e=><AuditItem key={e.id} entry={e} compact/>):<div className="empty-small">暂无变更记录</div>}</>}</div>
    {canEdit&&kind==='entity'&&<button className="verify-button" onClick={()=>onVerify(kind,record)}><CheckCircle2 size={15}/>我已核实这条信息<span>更新核实时间</span></button>}
  </aside>;
}
function MemberManager({users,current,project,onSave,onAdd,busy}) {
  const [adding,setAdding]=useState(false),[f,setF]=useState({username:'',role:'editor'}),[error,setError]=useState('');
  async function action(fn){try{setError('');await fn();}catch(e){setError(e.message);}}
  return <><div className="member-list">{users.map(u=><div className="member-row" key={u.id}><span className="avatar">{u.name[0]}</span><div><b>{u.name}{u.id===current?.id&&<small>你</small>}{u.id===project?.owner_id&&<small>创建者</small>}</b><span>{u.username} · {Number(u.active)?'已加入':'已移出'}</span></div><select aria-label={u.name+'的项目角色'} disabled={u.id===project?.owner_id||busy} value={u.role} onChange={e=>action(()=>onSave(u,{role:e.target.value}))}>{Object.entries(roles).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select><button className="icon-button" disabled={u.id===project?.owner_id||busy} title={Number(u.active)?'移出项目':'重新加入项目'} onClick={()=>action(()=>onSave(u,{active:!Number(u.active)}))}>{Number(u.active)?<Unlink size={16}/>:<CheckCircle2 size={16}/>}</button></div>)}</div>
    {adding?<form onSubmit={e=>{e.preventDefault();action(async()=>{await onAdd(f);setAdding(false);setF({username:'',role:'editor'});});}}><div className="form-grid"><Field label="对方的登录账号"><input required value={f.username} onChange={e=>setF({...f,username:e.target.value})} placeholder="对方需要先完成注册"/></Field><Field label="项目权限"><select value={f.role} onChange={e=>setF({...f,role:e.target.value})}>{Object.entries(roles).map(([k,v])=><option value={k} key={k}>{v}</option>)}</select></Field></div><div className="modal-footer"><button type="button" className="button" onClick={()=>setAdding(false)}>取消</button><button className="button primary" disabled={busy}>添加到当前项目</button></div></form>:<button className="button primary" onClick={()=>setAdding(true)}><Plus size={15}/>添加协作者</button>}{error&&<p className="error" role="alert">{error}</p>}<p className="form-note">权限仅适用于当前项目。移出项目不会停用对方账号，也不会影响对方的其他项目。</p></>;
}
export default function App() {
  const [data,setData]=useState(EMPTY_WORKSPACE);
  const [connection,setConnection]=useState(false),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[page,setPage]=useState('graph');
  const [search,setSearch]=useState(''),[selected,setSelected]=useState(null),[selectedKind,setSelectedKind]=useState('entity'),[showDetail,setShowDetail]=useState(false);
  const [types,setTypes]=useState(null),[owner,setOwner]=useState(''),[focus,setFocus]=useState(false),[depth,setDepth]=useState(1),[includeEnded,setIncludeEnded]=useState(false),[reviewOnly,setReviewOnly]=useState(false),[pathIds,setPathIds]=useState(null);
  const [scopeId,setScopeId]=useState(null);
  const graphViews=useRef({});
  const dataRef=useRef(data);dataRef.current=data;
  const [layoutStates,setLayoutStates]=useState({});
  const layoutSaver=useRef(null);
  const [authMode,setAuthMode]=useState('login');
  const [modal,setModal]=useState(null),[toast,setToast]=useState(''),[users,setUsers]=useState([]),[pathForm,setPathForm]=useState({source:'',target:''}),[pathError,setPathError]=useState('');
  const [importData,setImportData]=useState(null),[importError,setImportError]=useState('');
  const searchRef=useRef(),importRef=useRef(),toastTimer=useRef(),refreshSequence=useRef(0),deletingRef=useRef(false);
  const {entities:allEntities,relations:allRelations,user,entries=[]}=data;
  const scope=allEntities.find(n=>n.id===scopeId&&n.has_subgraph)||null;
  const effectiveScope=scope?.id||null;
  const {entities,relations}=useMemo(()=>canvasRecords(allEntities,allRelations,effectiveScope),[allEntities,allRelations,effectiveScope]);
  const trail=useMemo(()=>scopeTrail(effectiveScope,allEntities),[effectiveScope,allEntities]);
  const childCounts=useMemo(()=>{const counts={};for(const n of allEntities)if(parentOf(n))counts[n.parent_id]=(counts[n.parent_id]||0)+1;return counts;},[allEntities]);
  const viewKey=effectiveScope||'root';
  if(!graphViews.current[viewKey])graphViews.current[viewKey]={};
  useEffect(()=>{if(scopeId&&!scope){setScopeId(null);setSelected(null);setFocus(false);setPathIds(null);setTypes(null);setOwner('');setSearch('');setReviewOnly(false);setIncludeEnded(false);setModal(null);}},[scopeId,scope]);
  const allTypes=useMemo(()=>normalizeTypes(data.entity_types),[data.entity_types]);
  const allRelationTypes=useMemo(()=>normalizeTypes(data.relation_types),[data.relation_types]);
  const projectTypes=useMemo(()=>[...new Set(entities.map(n=>n.type))],[entities]);
  const activeTypes=types??projectTypes;
  const owners=[...new Set(entities.map(n=>n.owner).filter(Boolean))];
  const canEdit=!loading&&!busy&&!!data.project&&!!user&&user.role!=='viewer';
  const layoutContext={key:(data.project?.id||'no-project')+':'+viewKey,projectId:data.project?.id||null,parentId:effectiveScope};
  if(!layoutSaver.current)layoutSaver.current=createLayoutSaver({
    async persist(context,positions){
      return (await api('layout','PUT',{parent_id:context.parentId,positions},context.projectId)).records;
    },
    onSaved(context,records){
      ++refreshSequence.current;setLoading(false);
      const merge=d=>{if(d.project?.id!==context.projectId)return d;const byId=new Map(records.map(n=>[n.id,n]));return {...d,entities:d.entities.map(n=>{const saved=byId.get(n.id);return saved&&saved.version>=n.version?saved:n;})};};
      dataRef.current=merge(dataRef.current);setData(merge);
    },
    onState(context,state){setLayoutStates(old=>({...old,[context.key]:{...old[context.key],error:undefined,...state}}));}
  });
  useEffect(()=>{const handler=e=>{if(layoutSaver.current.hasPending()){e.preventDefault();e.returnValue='';}};window.addEventListener('beforeunload',handler);return()=>window.removeEventListener('beforeunload',handler);},[]);
  const notify=message=>{clearTimeout(toastTimer.current);setToast(message);toastTimer.current=setTimeout(()=>setToast(''),4000);};
  const refresh=useCallback(async (silent=false,projectId=currentProjectId)=>{
    const sequence=++refreshSequence.current;
    if(!silent)setLoading(true);
    const readState=async id=>{
      const state=await api('state','GET',null,id);
      if(sequence!==refreshSequence.current)return;
      if(!state||!Object.hasOwn(state,'user'))throw new Error('无法读取登录状态，请重试。');
      if(!state.project)return {...state,entries:[]};
      try {
        const audit=await api('audit','GET',null,state.project.id);
        return {...state,entries:audit.entries};
      } catch(error) {
        if(error.status===401||error.status===403)throw error;
        const previous=dataRef.current;
        const sameProject=previous.user?.id===state.user?.id&&previous.project?.id===state.project.id;
        return {...state,entries:sameProject?previous.entries:[]};
      }
    };
    function apply(state){
      if(sequence!==refreshSequence.current||!state)return;
      const previous=dataRef.current;
      const next=state.user?state:EMPTY_WORKSPACE;
      if(previous.user?.id!==next.user?.id) {
        clearWorkspace();
        if(!next.user)notify('登录已失效，请重新登录');
      }else if(previous.project?.id!==next.project?.id){
        resetProjectView();
        setModal(null);
      }
      currentProjectId=next.project?.id||null;
      dataRef.current=next;
      setData(next);
      setConnection(true);
      return next;
    }
    try {
      try {
        return apply(await readState(projectId));
      } catch(error) {
        if(sequence!==refreshSequence.current)return;
        if(error.status!==403||!projectId)throw error;
        const state=apply(await readState(null));
        if(state?.user)notify('项目访问权限已变更，已切换至可访问的项目。');
        return state;
      }
    } catch(error) {
      if(sequence!==refreshSequence.current)return;
      if(error.status===401)return apply(EMPTY_WORKSPACE);
      setConnection(false);
      throw error;
    } finally {
      if(sequence===refreshSequence.current)setLoading(false);
    }
  },[]);
  useEffect(()=>{refresh().catch(()=>{});return()=>clearTimeout(toastTimer.current);},[refresh]);
  useEffect(()=>{
    if(!user)return;
    const timer=setInterval(()=>{
      const dragging=Object.values(graphViews.current).some(view=>view.dragging);
      if(!modal&&!busy&&!dragging&&!layoutSaver.current.hasPending())refresh(true).catch(()=>{});
    },20000);
    return()=>clearInterval(timer);
  },[user?.id,modal,busy,refresh]);
  useEffect(()=>{function key(e){if((e.ctrlKey||e.metaKey)&&e.key==='k'){e.preventDefault();searchRef.current?.focus();}}window.addEventListener('keydown',key);return()=>window.removeEventListener('keydown',key);},[]);
  const record=(selectedKind==='entity'?entities:relations).find(r=>r.id===selected);
  function select(kind,id){setSelectedKind(kind);setSelected(id);setShowDetail(true);if(kind==='relation')setFocus(false);}
  function openEntity(record=null){const source=!record&&page==='graph'&&selectedKind==='entity'&&entities.some(n=>n.id===selected)?selected:null;setModal({type:'entity',record,source});}
  async function editRecord(kind,id){if(!canEdit)return;try{await finishLayout();const current=dataRef.current,item=(kind==='entity'?current.entities:current.relations).find(r=>r.id===id);if(!item)return;if(kind!=='entity'||parentOf(item)===effectiveScope)select(kind,id);setModal({type:kind,record:item});}catch(e){notify(e.message);}}
  function navigateScope(id,selection=null){setScopeId(id);setSelected(selection);setSelectedKind('entity');setFocus(false);setDepth(1);setTypes(null);setOwner('');setSearch('');setReviewOnly(false);setIncludeEnded(false);setPathIds(null);setPathForm({source:'',target:''});setPathError('');setPage('graph');setShowDetail(false);}
  function openNode(id){const n=entities.find(n=>n.id===id);if(n?.has_subgraph)navigateScope(id);else editRecord('entity',id);}
  async function openSubgraph(record){if(busy)return;if(record.has_subgraph){navigateScope(record.id);return;}if(!canEdit)return;try{await finishLayout();record=dataRef.current.entities.find(n=>n.id===record.id);const saved=await save('entity',{...record,has_subgraph:true},false);navigateScope(saved.id);notify('已创建子图，当前对象的全部属性和上层关系已保留');}catch(e){notify(e.message);}}
  function deletionPreview(kind,record,nodes=allEntities,edges=allRelations){const descendants=kind==='entity'?descendantsOf(record.id,nodes):[],ids=new Set([record.id,...descendants.map(n=>n.id)]);return {type:'delete',kind,record,descendants,related:kind==='entity'?edges.filter(r=>ids.has(r.source)||ids.has(r.target)):[]};}
  async function openDelete(kind,record){if(!canEdit||deletingRef.current)return;try{await finishLayout();const current=dataRef.current,item=(kind==='entity'?current.entities:current.relations).find(n=>n.id===record.id);if(item)setModal(deletionPreview(kind,item,current.entities,current.relations));}catch(e){notify(e.message);}}
  function closeDelete(){if(!deletingRef.current)setModal(null);}
  async function reloadDelete(){if(deletingRef.current)return;deletingRef.current=true;setBusy(true);try{const state=await refresh(true);if(!state?.user||state.project?.id!==data.project?.id||state.user?.role==='viewer'){setModal(null);return;}const item=(modal.kind==='entity'?state.entities:state.relations).find(r=>r.id===modal.record.id);if(!item){setModal(null);notify('这条记录已被其他成员删除');return;}setModal({...deletionPreview(modal.kind,item,state.entities,state.relations),revision:(modal.revision||0)+1});}finally{deletingRef.current=false;setBusy(false);}}
  async function deleteRecord(){
    if(!canEdit)throw new Error('当前项目仅有查看权限');
    if(deletingRef.current)return;
    deletingRef.current=true;setBusy(true);
    try {
      const {kind,record,related,descendants}=modal;
      const snapshot = records=>records.map(({id,version})=>({id,version}));
      const body = { version:record.version };
      if(kind==='entity'){
        body.relations=snapshot(related);
        body.descendants=snapshot(descendants);
      }
      const table=kind==='entity'?'entities':'relations';
      await api(table+'/'+record.id,'DELETE',body);
      setSelected(null);setSelectedKind('entity');setFocus(false);setPathIds(null);setPathForm({source:'',target:''});setPathError('');setModal(null);
      try{await refresh(true);}catch{notify('删除已完成，数据同步失败，请刷新页面');return;}
      notify(kind==='entity'?`对象已删除${descendants.length?`，含 ${descendants.length} 个子图对象`:''}，同时删除 ${related.length} 条关系`:'关系已删除，两端对象已保留');
    }finally{deletingRef.current=false;setBusy(false);}
  }
  function openRelation(source=''){if(entities.length<2){notify('先创建至少两个对象，再建立关系。');return;}setModal({type:'relation',source});}
  async function save(kind,input,close=true) {
    if(kind==='entity'&&input.id){
      const {x,y,...attributes}=input;
      input=attributes;
    }
    setBusy(true);
    try{
      const table=kind==='entity'?'entities':'relations';
      const {record:saved}=await api(table+(input.id?'/'+input.id:''),input.id?'PUT':'POST',input);
      await refresh(true);
      if(input.initial_relation){
        setTypes(prev=>prev===null?null:[...new Set([...prev,saved.type])]);
        setOwner('');setSearch('');setReviewOnly(false);setPathIds(null);
      }
      if(kind!=='entity'||parentOf(saved)===effectiveScope)select(kind,saved.id);
      if(close)setModal(null);
      notify(input.initial_relation?'新对象已保存，已建立从起点对象到新对象的关系':'已保存，变更记录已更新');
      return saved;
    }finally{setBusy(false);}
  }
  async function verify(kind,input){try{await save(kind,{...input,verified_at:new Date().toISOString()},false);}catch(e){notify(e.message);}}
  function startLayoutDrag(){++refreshSequence.current;}
  function queueLayout(positions){
    if(!canEdit)return;
    const changes=layoutChanges(positions,entities,layoutSaver.current.hasPending(layoutContext.key));if(!changes.length)return;
    ++refreshSequence.current;setLoading(false);layoutSaver.current.schedule(layoutContext,changes);
  }
  async function reloadLayout(){
    layoutSaver.current.discard(layoutContext.key);delete graphViews.current[viewKey];
    // Remount the canvas after replacing its local position drafts.
    setLayoutStates(old=>({...old,[layoutContext.key]:{kind:'idle',revision:(old[layoutContext.key]?.revision||0)+1}}));
    try{await refresh(true);}catch(e){notify(e.message);}
  }
  async function finishLayout(){await layoutSaver.current.flushAll();layoutSaver.current.discardUnauthorized();if(layoutSaver.current.hasPending())throw new Error('位置尚未保存，请先重试或重新加载');}
  async function auth(form) {
    if(busy)return;
    const registering=authMode==='register';
    setBusy(true);
    try{
      const result=await api(registering?'register':'login','POST',form,null);
      const state=await refresh(true,result.project?.id||null);
      if(!state?.user)throw new Error('未能恢复登录，请确认浏览器允许本站使用 Cookie。');
      notify(registering?'注册成功，已创建你的项目':'已登录');
    }finally{setBusy(false);}
  }
  async function openMembers(){if(!data.project){setModal({type:'projects'});return;}if(user.role!=='admin'){notify('成员管理需要当前项目的管理员权限。');return;}try{const res=await api('users');setUsers(res.users);setModal({type:'members'});}catch(e){notify(e.message);}}
  async function updateMember(u,patch){setBusy(true);try{const pid=currentProjectId;await api('users/'+u.id,'PUT',patch);const state=await refresh(true);if(state?.project?.id===pid&&state.user?.role==='admin'){setUsers((await api('users')).users);}else{setUsers([]);setModal(null);notify('项目权限已更新');}}finally{setBusy(false);}}
  async function addMember(f){setBusy(true);try{await api('users','POST',f);setUsers((await api('users')).users);await refresh(true);}finally{setBusy(false);}}
  async function logout() {
    if(busy)return;
    setBusy(true);
    try{
      await layoutSaver.current.flushAll();
      const unsaved=layoutSaver.current.hasPending();
      await api('logout','POST',{},null);
      ++refreshSequence.current;
      currentProjectId=null;
      dataRef.current=EMPTY_WORKSPACE;
      setData(EMPTY_WORKSPACE);
      setLoading(false);
      setConnection(true);
      clearWorkspace();
      notify(unsaved?'已退出登录，未保存的位置已舍弃':'已退出登录');
    }catch(e){notify(e instanceof TypeError?'暂时无法退出，请恢复网络后重试。':e.message);}
    finally{setBusy(false);}
  }
  function resetProjectView(){layoutSaver.current.discardUnauthorized();setScopeId(null);graphViews.current={};setSelected(null);setSelectedKind('entity');setFocus(false);setDepth(1);setTypes(null);setOwner('');setSearch('');setReviewOnly(false);setIncludeEnded(false);setPathIds(null);setPathForm({source:'',target:''});setPathError('');setPage('graph');setShowDetail(false);setUsers([]);setImportData(null);setImportError('');}
  function clearWorkspace(){
    layoutSaver.current.clear();
    resetProjectView();
    setLayoutStates({});
    setModal(null);
    setAuthMode('login');
  }
  function openProjects(){setModal({type:'projects'});}
  async function switchProject(id){setBusy(true);try{await finishLayout();const state=await refresh(true,id);resetProjectView(state);setModal(null);notify('已切换项目');}catch(e){notify(e.message);}finally{setBusy(false);}}
  async function saveProject(f,id){setBusy(true);try{await finishLayout();const result=await api('projects'+(id?'/'+id:''),id?'PUT':'POST',f);const state=await refresh(true,result.project.id);resetProjectView(state);notify(id?'项目资料已更新':'项目已创建，仅你可访问');}finally{setBusy(false);}}
  async function exportJSON(){try{await finishLayout();const content=await api('export');const url=URL.createObjectURL(new Blob([JSON.stringify(content,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='织联-'+today()+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);notify('对象与关系已导出为 JSON');}catch(e){notify(e.message);}}
  async function pickImport(e){const file=e.target.files[0];if(!file)return;setImportError('');setImportData(null);setModal({type:'import'});try{if(file.size>5_000_000)throw new Error('文件不能超过 5 MB');const d=JSON.parse(await file.text());if(d.format!=='zhilian-library'||![1,2].includes(d.schema_version)||!Array.isArray(d.entities)||!Array.isArray(d.relations))throw new Error('请选择织联导出的 JSON 文件（版本 1 或 2）');if(d.entities.length>2000||d.relations.length>10000)throw new Error('最多支持 2000 个对象、10000 条关系');const ids=new Set(d.entities.map(n=>n.id));if(ids.size!==d.entities.length||d.entities.some(n=>!n.id||!n.name||!n.type)||d.relations.some(r=>!ids.has(r.source)||!ids.has(r.target)||r.source===r.target))throw new Error('对象编号或关系引用不正确');if([...d.entities,...d.relations].some(n=>Object.hasOwn(n,'color')&&(typeof n.color!=='string'||n.color!==''&&!/^#[a-f0-9]{6}$/i.test(n.color))))throw new Error('颜色必须为空或六位十六进制色值');hierarchyOrder(d.entities);const imported=new Map(d.entities.map(n=>[n.id,n]));if(d.relations.some(r=>parentOf(imported.get(r.source))!==parentOf(imported.get(r.target))))throw new Error('关系两端必须在同一图层');setImportData(d);}catch(e){setImportError(e.message);}e.target.value='';}
  async function doImport(){
    setBusy(true);
    try{
      await api('import','POST',importData);
      await refresh(true);
      setModal(null);
      navigateScope(null);
      notify('已导入为新的对象和关系，子图层级已保留');
    }catch(e){setImportError(e.message);}
    finally{setBusy(false);}
  }
  function showPath(e){e.preventDefault();const path=findPath(pathForm.source,pathForm.target,entities,relations,includeEnded);if(!path){setPathError('这两个对象之间暂无可用的关联路径。');return;}setPathIds(path);setTypes(null);setOwner('');setReviewOnly(false);setFocus(false);setSearch('');setPage('graph');setSelected(null);setModal(null);notify(`找到 ${path.length-1} 步关联路径`);}
  const filteredNodes=entities.filter(n=>activeTypes.includes(n.type)&&(!owner||n.owner===owner)&&(!reviewOnly||needsReview(n,relations))&&(includeEnded||n.status==='active')&&[n.name,n.type,n.owner,n.description,...n.tags].join(' ').toLowerCase().includes(search.toLowerCase()));
  const filteredRelations=relations.filter(r=>activeTypes.includes(entities.find(n=>n.id===r.source)?.type)&&activeTypes.includes(entities.find(n=>n.id===r.target)?.type)&&(includeEnded||activeRelation(r))&&(!reviewOnly||isStale(r)||!r.owner)&&(!owner||r.owner===owner)&&[r.type,r.role,r.owner,entities.find(n=>n.id===r.source)?.name,entities.find(n=>n.id===r.target)?.name].join(' ').toLowerCase().includes(search.toLowerCase()));
  const reviewCount=entities.filter(n=>needsReview(n,relations)).length;
  const pages={graph:['关系图谱'],entities:['对象目录','系统、账号、人员与更多对象，统一管理。'],relations:['关联关系','每条关联都有方向、依据与有效期。'],audit:['变更记录','查看谁在什么时间，修改了哪些信息。']};
  const workspaceActions={
    canEdit,
    onExport:exportJSON,
    onImport:()=>importRef.current?.click(),
    onRelate:()=>openRelation(selectedKind==='entity'?selected:''),
    onNew:()=>openEntity(),
  };
  function openPath(){
    setPathError('');
    setPathForm({source:selectedKind==='entity'?selected||'':'',target:''});
    setModal({type:'path'});
  }
  const pathButton=pathIds
    ? <button className="button" aria-label="退出路径查看" title={`${pathIds.length-1} 步路径，点击退出`} onClick={()=>setPathIds(null)}><X size={15}/><span>{pathIds.length-1} 步路径</span></button>
    : <button className="button" aria-label="查找路径" title="查找路径" onClick={openPath}><Route size={15}/><span>查找路径</span></button>;
  const scopedHeader=scope&&page!=='audit';
  if(!user)return <SignInPage mode={authMode} loading={loading} connected={connection} busy={busy}
    onSubmit={auth} onMode={setAuthMode} onRetry={()=>refresh().catch(()=>{})} toast={toast}/>;
  return <div className="app-shell"><aside className="sidebar"><a className="brand" href="#" onClick={e=>{e.preventDefault();setPage('graph');}}><span className="brand-mark"><span/><span/><span/></span><div><strong>织联</strong><small>RELATION LIBRARY</small></div></a><button className="workspace" onClick={openProjects} aria-label="切换或管理项目"><span className="workspace-symbol"><Folder size={15}/></span><div><b>{data.workspace}</b><small>{!data.project||data.project.owned?'我的项目':'参与协作'}</small></div><ChevronDown size={13}/></button><div className="sidebar-label">工作空间</div><nav>{[[Network,'graph','关系图谱',null],[Boxes,'entities','对象目录',entities.length],[GitBranch,'relations','关联关系',relations.length],[History,'audit','变更记录',null]].map(([I,id,label,count])=><button key={id} className={page===id?'active':''} onClick={()=>setPage(id)}><I size={17}/><span>{label}</span>{count!==null&&<small>{count}</small>}</button>)}</nav>
    <div className="sidebar-divider"/><div className="sidebar-label">筛选对象<button className="icon-button" title="重置筛选" onClick={()=>{setTypes(null);setOwner('');setSearch('');setReviewOnly(false);setIncludeEnded(false);setPathIds(null);setFocus(false);}}><RefreshCw size={12}/></button></div><div className="type-filters">{allTypes.map(t=><button key={t} className={activeTypes.includes(t)?'checked':''} onClick={()=>setTypes(prev=>{const a=prev??projectTypes;return a.includes(t)?a.filter(x=>x!==t):[...a,t];})} aria-pressed={activeTypes.includes(t)}><span className="type-dot" style={{background:colorOf(t)}}/><span>{t}</span><small>{entities.filter(n=>n.type===t).length}</small><span className="check-box">{activeTypes.includes(t)&&<Check size={10}/>}</span></button>)}</div><label className="owner-filter"><span>负责人</span><select aria-label="筛选负责人" value={owner} onChange={e=>setOwner(e.target.value)}><option value="">所有负责人</option>{owners.map(o=><option key={o}>{o}</option>)}</select></label><button className={'review-filter '+(reviewOnly?'active':'')} onClick={()=>setReviewOnly(!reviewOnly)} aria-pressed={reviewOnly}><CircleHelp size={15}/><span>待核实信息</span><b>{reviewCount}</b></button><label className="include-filter"><input type="checkbox" checked={includeEnded} onChange={e=>setIncludeEnded(e.target.checked)}/><span>包含停用 / 已结束</span></label>
    <div className="sidebar-bottom">
      <button className="member-nav" onClick={openMembers} title="项目成员" aria-label="项目成员"><Users size={16}/><span>项目成员</span><ArrowUpRight size={13}/></button>
      <div className="sidebar-meta">
        {data.project&&roles[user.role]&&<div className="sidebar-role" title={`项目角色：${roles[user.role]}`}>
          <ShieldCheck size={15} aria-hidden="true"/><span>{roles[user.role]}</span>
        </div>}
        {!connection&&<div className="sidebar-warning" role="status" title="连接异常">
          <AlertCircle size={15} aria-hidden="true"/><span>连接异常</span>
        </div>}
      </div>
    </div></aside>
    <div className="main-shell"><header className={scopedHeader?'topbar is-scoped':'topbar'}>
      {scopedHeader?<ScopeNavigation scope={scope} trail={trail} onNavigate={navigateScope} onEdit={canEdit?()=>editRecord('entity',scope.id):null}/>
        :<div className="breadcrumb">工作空间 <ChevronRight size={13}/> <span>{pages[page][0]}</span></div>}
      <div className="topbar-actions"><label className="search"><Search size={16}/><input ref={searchRef} aria-label="搜索对象与关系" value={search} onChange={e=>setSearch(e.target.value)} placeholder="搜索对象、负责人、标签…"/><kbd>Ctrl K</kbd>{search&&<button onClick={()=>setSearch('')} aria-label="清空搜索"><X size={13}/></button>}</label><button className="icon-button" title="刷新数据" onClick={()=>refresh().catch(e=>notify(e.message))}><RefreshCw size={17} className={loading?'spin':''}/></button><button className="project-top-button" onClick={openProjects} title="我的项目" aria-label="我的项目"><Folder size={16}/><span>{data.project?.name||'我的项目'}</span></button><button className="user-chip" disabled={busy} onClick={logout} title="退出登录" aria-label="退出登录"><span className="avatar small">{user.name[0]}</span><span>{user.name}</span><LogOut size={13}/></button></div></header>
    {page!=='graph'&&<div className="page-head">
      <div><h1>{pages[page][0]}</h1><p>{pages[page][1]}</p></div>
      <WorkspaceActions {...workspaceActions}/>
    </div>}
    <input type="file" accept=".json,application/json" ref={importRef} onChange={pickImport} hidden/>
    <div className={page==='graph'?'content-shell canvas-shell':'content-shell'}><section className="workspace-content" aria-label={pages[page][0]}>{page==='graph'?<><div className="graph-toolbar">
      <div className="graph-modes">
        <div className="segmented">
          <button className={!focus?'active':''} aria-pressed={!focus} onClick={()=>{setFocus(false);setPathIds(null);}}>{scope?'本层全图':'全局图谱'}</button>
          <button className={focus?'active':''} aria-pressed={focus} onClick={()=>{if(selectedKind!=='entity'||!selected){notify('请先选择一个对象，再查看它的关联。');return;}setFocus(true);setPathIds(null);}}>局部关联</button>
        </div>
        {focus&&<select className="depth-select" aria-label="关系层数" value={depth} onChange={e=>setDepth(Number(e.target.value))}><option value={1}>1 层关系</option><option value={2}>2 层关系</option><option value={3}>3 层关系</option></select>}
      </div>
      <div className="toolbar-right">
        <WorkspaceActions pathButton={pathButton} {...workspaceActions}/>
        <button className="icon-button" aria-label={showDetail?'收起详情':'显示详情'} title={showDetail?'收起详情':'显示详情'} onClick={()=>setShowDetail(!showDetail)}>
          {showDetail?<PanelRightClose size={17}/>:<PanelRightOpen size={17}/>}
        </button>
      </div>
    </div>
    <ReactFlowProvider key={(data.project?.id||'no-project')+':'+viewKey+':'+(layoutStates[layoutContext.key]?.revision||0)}><Graph entities={entities} relations={relations} childCounts={childCounts} viewStore={graphViews.current[viewKey]} isSubgraph={!!scope} onOpen={openNode} selected={selected} selectedKind={selectedKind} onSelect={select} onEdit={editRecord} focus={focus} depth={depth} includeEnded={includeEnded} search={search} types={activeTypes} owner={owner} reviewOnly={reviewOnly} pathIds={pathIds} showDetail={showDetail} canEdit={canEdit} onMove={queueLayout} onDragStart={startLayoutDrag} saveState={layoutStates[layoutContext.key]} onRetry={()=>layoutSaver.current.flush(layoutContext.key)} onReload={reloadLayout}
      arrangeOpen={modal?.type==='layout'} onAskArrange={()=>setModal({type:'layout'})} onCloseArrange={()=>setModal(null)}
    /></ReactFlowProvider><div className="graph-footer"><div className="legend">{allTypes.filter(t=>activeTypes.includes(t)).map(t=><span key={t}><i style={{background:colorOf(t)}}/>{t}</span>)}</div><span><i className="stale-dot"/>超过 90 天未核实</span></div></>:page==='entities'?<div className="list-page"><div className="list-heading"><span>{filteredNodes.length} 个对象</span><small>点击对象查看属性与关联</small></div><div className="table-wrap"><table><thead><tr><th>对象名称</th><th>类型</th><th>负责人</th><th>关联</th><th>最近核实</th><th>状态</th><th/></tr></thead><tbody>{filteredNodes.map(n=><tr key={n.id} className={selected===n.id?'selected':''} onClick={()=>select('entity',n.id)}><td><button className="table-object" onClick={()=>select('entity',n.id)}><span style={{color:n.color||colorOf(n.type)}}><IconOf type={n.type} size={17}/></span>{n.name}{n.has_subgraph&&<Layers size={14} aria-label="包含子图"/>}</button></td><td>{n.type}</td><td>{n.owner||'待补充'}</td><td>{relations.filter(r=>(r.source===n.id||r.target===n.id)&&activeRelation(r)).length}</td><td>{date(n.verified_at)}{isStale(n)&&<i className="stale-dot"/>}</td><td><span className={'status '+(n.status==='active'?'':'muted')}><i/>{statusNames[n.status]}</span></td><td><ChevronRight size={14}/></td></tr>)}</tbody></table></div>{!filteredNodes.length&&<div className="empty-small">暂无符合条件的对象</div>}</div>:page==='relations'?<div className="list-page"><div className="list-heading"><span>{filteredRelations.length} 条关系</span><small>起点 → 关系 → 终点</small></div><div className="table-wrap"><table><thead><tr><th>起点对象</th><th>关系</th><th>终点对象</th><th>维护人</th><th>状态</th><th/></tr></thead><tbody>{filteredRelations.map(r=><tr key={r.id} className={selected===r.id?'selected':''} onClick={()=>select('relation',r.id)}><td>{entities.find(n=>n.id===r.source)?.name}</td><td><button className="relationship-cell" onClick={()=>select('relation',r.id)}>{r.type}<ArrowRight size={13}/></button>{r.role&&<small className="cell-role">{r.role}</small>}</td><td>{entities.find(n=>n.id===r.target)?.name}</td><td>{r.owner||'待补充'}</td><td><span className={'status '+(!activeRelation(r)?'muted':'')}><i/>{activeRelation(r)?'有效':r.status==='ended'?'已结束':'未生效 / 已到期'}</span></td><td><ChevronRight size={14}/></td></tr>)}</tbody></table></div>{!filteredRelations.length&&<div className="empty-small">暂无符合条件的关系</div>}</div>:<div className="audit-page"><div className="list-heading"><span>最近 {entries.length} 条记录</span><small>保留修改前后的内容</small></div>{entries.filter(e=>[e.label,e.actor,e.action].join(' ').toLowerCase().includes(search.toLowerCase())).map(e=><AuditItem key={e.id} entry={e}/>)}{!entries.length&&<div className="audit-empty"><History size={30}/><h3>每一次更新，都有迹可循</h3><p>新增或修改对象、建立关系后，记录会出现在这里。</p></div>}</div>}</section>
    {showDetail&&page!=='audit'&&<Detail kind={selectedKind} record={record} entities={entities} relations={relations} entries={entries} onSelect={select} onEdit={(kind,record)=>editRecord(kind,record.id)} onDelete={openDelete} onSubgraph={openSubgraph} childCount={childCounts[record?.id]||0} onClose={()=>setShowDetail(false)} onRelate={openRelation} onVerify={verify} canEdit={canEdit}/>}</div>
    </div>
    {modal?.type==='delete'&&<Modal title={'删除'+(modal.kind==='entity'?'对象':'关系')} subtitle="确认删除内容与影响范围。" onClose={closeDelete}><DeleteConfirm key={modal.revision||0} kind={modal.kind} record={modal.record} related={modal.related} descendants={modal.descendants} entities={allEntities} onDelete={deleteRecord} onReload={reloadDelete} onClose={closeDelete} busy={busy}/></Modal>}
    {modal?.type==='entity'&&<Modal title={modal.record?'编辑对象':'新建对象'} subtitle={modal.record?'编辑对象属性，子图内容和上层关系会保留。':scope?`新对象将创建在「${scope.name}」子图中。`:'任何需要记录的信息，都可以成为一个对象。'} onClose={()=>setModal(null)}><ObjectForm record={modal.record} parentId={effectiveScope} childCount={childCounts[modal.record?.id]||0} allTypes={allTypes} relationTypes={allRelationTypes} entities={entities} source={modal.source} onClose={()=>setModal(null)} busy={busy} onSave={f=>save('entity',f)}/></Modal>}
    {modal?.type==='relation'&&<Modal title={modal.record?'编辑关系':'建立关系'} subtitle="用一条有方向的关系，连接两个对象。" onClose={()=>setModal(null)}><RelationForm record={modal.record} relationTypes={allRelationTypes} entities={entities} source={modal.source} onClose={()=>setModal(null)} busy={busy} onSave={f=>save('relation',f)}/></Modal>}
    {modal?.type==='projects'&&<Modal wide title="我的项目" subtitle="在不同项目间切换，每份关联信息都有自己的空间。" onClose={()=>setModal(null)}><ProjectManager projects={data.projects||[]} current={data.project} user={user} onSwitch={switchProject} onSave={saveProject} busy={busy}/></Modal>}
    {modal?.type==='path'&&<Modal title="查找关联路径" subtitle="双向查找两个对象之间最短的关联路径。箭头保留原始关系方向。" onClose={()=>setModal(null)}><form onSubmit={showPath}><div className="form-grid"><Field label="起点对象"><select required value={pathForm.source} onChange={e=>{setPathForm({...pathForm,source:e.target.value});setPathError('');}}><option value="">选择对象</option>{entities.map(n=><option key={n.id} value={n.id}>{n.name}</option>)}</select></Field><Field label="终点对象"><select required value={pathForm.target} onChange={e=>{setPathForm({...pathForm,target:e.target.value});setPathError('');}}><option value="">选择对象</option>{entities.filter(n=>n.id!==pathForm.source).map(n=><option key={n.id} value={n.id}>{n.name}</option>)}</select></Field></div>{pathError&&<p className="error" role="alert">{pathError}</p>}<div className="modal-footer"><button type="button" className="button" onClick={()=>setModal(null)}>取消</button><button className="button primary"><Route size={15}/>查找路径</button></div></form></Modal>}
    {modal?.type==='members'&&<Modal wide title="项目成员" subtitle={data.project?.name+' · 只管理当前项目的协作权限'} onClose={()=>setModal(null)}><MemberManager users={users} current={user} project={data.project} onSave={updateMember} onAdd={addMember} busy={busy}/></Modal>}
    {modal?.type==='import'&&<Modal title="导入关联信息" subtitle="导入到项目总览，保留文件内全部子图层级；已有记录会保留。" onClose={()=>setModal(null)}>{importData&&<div className="import-summary"><Boxes size={22}/><span><b>{importData.entities.length}</b> 个对象</span><GitBranch size={22}/><span><b>{importData.relations.length}</b> 条关系</span></div>}<p className="form-note">每个导入对象会分配新编号，子图归属会同步映射。重复导入会产生重复对象，请确认文件内容。</p>{importError&&<p className="error" role="alert">{importError}</p>}<div className="modal-footer"><button className="button" onClick={()=>setModal(null)}>取消</button><button className="button primary" disabled={!importData||busy} onClick={doImport}><Upload size={15}/>确认导入</button></div></Modal>}
    {toast&&<div className="toast" role="status"><CheckCircle2 size={16}/>{toast}</div>}
  </div>;
}
