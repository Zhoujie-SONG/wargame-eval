'use strict';
const $ = s => document.querySelector(s);
const e = v => String(v ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const labels={dataset:'测评工作台',submissions:'测评工作台',batches:'测评工作台',analytics:'榜单与画像',reports:'榜单与画像'};
let state={models:[],prompts:[],tab:'dataset',wbPane:'wb-data',wbAutoDone:false,offset:0,total:0,selectedRun:null};
function notice(text,error=false){const n=$('#notice');if(!n)return;n.hidden=false;n.className=error?'error':'';n.textContent=text;clearTimeout(notice.timer);notice.timer=setTimeout(()=>n.hidden=true,12000)}
async function api(url,method='GET',body){const options={method};if(body instanceof FormData)options.body=body;else if(body!==undefined){options.headers={'Content-Type':'application/json'};options.body=JSON.stringify(body)}const r=await fetch('/api'+url,options);const data=await r.json();if(!r.ok){const err=Error(typeof data.detail==='string'?data.detail:JSON.stringify(data.detail||data));err.status=r.status;err.data=data;throw err}return data}
function action(fn){return async ev=>{if(ev?.type==='submit')ev.preventDefault();const b=ev?.submitter;try{if(b)b.disabled=true;await fn(ev)}catch(err){notice(err.message,true)}finally{if(b)b.disabled=false}}}
function form(id){return Object.fromEntries(new FormData($(id)))}
function percent(n){return n===null||n===undefined?'—':(n*100).toFixed(2)+'%'}
function table(headers,rows){return '<table><thead><tr>'+headers.map(h=>'<th>'+e(h)+'</th>').join('')+'</tr></thead><tbody>'+rows.map(r=>'<tr>'+r.map(c=>'<td>'+c+'</td>').join('')+'</tr>').join('')+'</tbody></table>'}
function options(select,items,selected){if(!select)return;select.innerHTML=items.map(x=>`<option value="${e(x.id)}">${e(x.label||x.name)}</option>`).join('');if(items.some(x=>x.id===selected))select.value=selected}

/* ---------- Flat Segmented Workbench & Sub-tabs ---------- */
function setWbTab(paneId){
  state.wbPane=paneId;
  document.querySelectorAll('[data-wb-tab]').forEach(btn=>{
    btn.setAttribute('aria-selected',String(btn.dataset.wbTab===paneId));
  });
  document.querySelectorAll('.wb-pane').forEach(p=>{p.hidden=p.id!==paneId});
  if(paneId==='wb-submissions')document.dispatchEvent(new CustomEvent('wargame:tab',{detail:'submissions'}));
  if(paneId==='wb-launch')document.dispatchEvent(new CustomEvent('wargame:tab',{detail:'batches'}));
}

function setSubMode(mode){
  document.querySelectorAll('[data-sub-mode]').forEach(b=>b.classList.toggle('on',b.dataset.subMode===mode));
  document.querySelectorAll('[data-sub-pane]').forEach(p=>{p.hidden=p.dataset.subPane!==mode});
  if(mode==='sub-agent')document.dispatchEvent(new CustomEvent('wargame:tab',{detail:'submissions'}));
}

document.querySelectorAll('[data-wb-tab]').forEach(b=>b.addEventListener('click',()=>setWbTab(b.dataset.wbTab)));
document.querySelectorAll('[data-wb-next]').forEach(b=>b.addEventListener('click',()=>setWbTab(b.dataset.wbNext)));
document.querySelectorAll('[data-sub-mode]').forEach(b=>b.addEventListener('click',()=>setSubMode(b.dataset.subMode)));
document.querySelectorAll('[data-jump-wb]').forEach(a=>a.addEventListener('click',()=>{
  setWbTab(a.dataset.jumpWb);
}));

if($('#toggle-dataset-manage')){
  $('#toggle-dataset-manage').addEventListener('click',()=>{
    const body=$('#dataset-manage-body');
    if(!body)return;
    body.hidden=!body.hidden;
    $('#toggle-dataset-manage').textContent=body.hidden?'管理 / 抽查题目':'收起管理';
  });
}

async function config(){
  const [models,prompts,settings]=await Promise.all([api('/models'),api('/prompts'),api('/settings')]);
  state.models=models;state.prompts=prompts;state.settings=settings;
  if($('#limits-form'))Object.entries(settings.competition).forEach(([k,v])=>{if($('#limits-form').elements[k])$('#limits-form').elements[k].value=v});
  if($('#health'))$('#health').textContent='上限 '+settings.competition.max_calls_per_question+' 次 / 题';
  if($('#model-list'))$('#model-list').innerHTML=table(['名称 / 模型','类型','聚合代理','凭据','操作'],models.map(m=>[e(m.name)+'<br><span class="muted">'+e(m.model_id)+'</span>',e(m.provider),m.is_aggregator?'是':'否',m.has_key?'已配置':'Mock',`<button type="button" data-edit-model="${e(m.id)}">编辑</button> <button type="button" data-test-model="${e(m.id)}">测通</button> <button type="button" class="danger" data-delete-model="${e(m.id)}">删除</button>`]));
}

async function loadImages(){const items=await api('/images');options($('#image-select'),items.map(i=>({id:i.id,label:(i.real?'真实':'Mock')+' · '+i.id.slice(0,18)})),$('#image-select')?.value)}

async function stats(){
  const s=await api('/dataset/stats');
  const ready=s.total>0&&s.missing_image_questions===0&&s.real_image_questions===s.total;
  if($('#live-qa-count'))$('#live-qa-count').textContent=s.total?s.total.toLocaleString('en-US')+' 道':'未导入';
  if($('#wb-data-badge'))$('#wb-data-badge').textContent=ready?'已就绪':(s.total?s.total+' 题':'待导入');
  const readyBar=$('#dataset-ready-bar'),manageBody=$('#dataset-manage-body');
  if(readyBar&&manageBody){
    readyBar.hidden=!ready;
    if(ready){
      $('#dataset-ready-meta').textContent=`${s.total.toLocaleString('en-US')} 道 QA · ${s.unique_frames} 帧真实截图全部关联`;
      if(!state.wbAutoDone){
        manageBody.hidden=true;
        state.wbAutoDone=true;
        if(state.wbPane==='wb-data')setWbTab('wb-submissions');
      }
    }else{
      manageBody.hidden=false;
    }
  }
  const tag=$('#image-fold-tag');if(tag){tag.textContent=s.missing_image_questions?'缺 '+s.missing_image_questions+' 题':s.total?'无缺失':'';tag.className='tag '+(s.missing_image_questions?'tag-warn':'tag-ok')}
  const q=$('#query-fold-tag');if(q){q.textContent=s.total?'共 '+s.total.toLocaleString('en-US')+' 题':'';q.className='tag'}
}

async function search(){const sf=$('#search-form');if(!sf)return;const p=new URLSearchParams(form('#search-form'));p.set('offset',state.offset);const d=await api('/questions?'+p);state.total=d.total;$('#page-label').textContent=`${state.offset+1}–${Math.min(state.offset+20,d.total)} / ${d.total}`;$('#question-table').innerHTML=table(['题目 ID','维度','复盘 / step','图片','操作'],d.items.map(q=>[e(q.question_id),e(q.level+'_'+q.role),e(q.replay_id)+'<br>'+q.image_step,q.image?(q.image.real?'真实':'Mock'):'缺图',`<button type="button" data-question="${e(q.question_id)}">查看</button>`]));}
async function showQuestion(id){const q=await api('/questions/'+encodeURIComponent(id));const n=$('#question-detail');n.innerHTML='<h3>'+e(q.question_id)+'</h3><p>父题：'+e(q.parent_id||'无')+' · '+e(q.question_type)+'</p><pre>'+e(q.input_text)+'</pre><p>管理员 GT：'+e(q.gt_answer.join(','))+'</p>'+(q.image?`<img class="preview" src="/api/images/${e(q.image.id)}" alt="关联截图">`:'<p class="warn">尚未关联截图</p>');if($('#map-form')){$('#map-form').elements.replay_id.value=q.replay_id;$('#map-form').elements.image_step.value=q.image_step}n.scrollIntoView({behavior:'smooth',block:'nearest'});}
function populateCalls(f,preferred){if(!f||!f.elements?.calls||!state.settings)return;const cap=state.settings.competition.max_calls_per_question,old=preferred??+f.elements.calls.value;f.elements.calls.innerHTML=Array.from({length:cap},(_,i)=>`<option value="${i+1}">${i+1} 次</option>`).join('');f.elements.calls.value=String(old>=1?Math.min(old,cap):f.elements.mode.value==='single_pass'?1:cap)}
function updateCallsControl(f,help,resetSingle=false){if(!f||!f.elements?.mode)return;const single=f.elements.mode.value==='single_pass';if(single&&resetSingle)f.elements.calls.value='1';const invalid=single&&+f.elements.calls.value!==1;const message='单次推理固定 1 次调用；如需多次，请选择多轮修正或独立投票';f.elements.calls.setCustomValidity(invalid?message:'');if($(help))$(help).textContent=single?message:'所选次数为每题调用上限，包含首轮作答；提前结束时实际调用可能更少。';f.elements.early_stop.disabled=f.elements.mode.value!=='self_refine';if(f.elements.early_stop.disabled)f.elements.early_stop.checked=false;if(invalid)notice(message,true)}
const STATUS_LABELS={draft:['草稿','gray'],queued:['等待中','yellow'],running:['运行中','green'],stopping:['停止中','yellow'],stopped:['已停止','yellow'],completed:['已完成','green'],suspended:['已暂停','red'],interrupted:['已中断','red'],infrastructure_error:['平台故障','red'],superseded:['已被替代','gray'],stopped_or_interrupted:['已停止或中断','yellow']};
function statusLabel(status){const hit=STATUS_LABELS[status];return hit?{text:hit[0],cls:hit[1]}:{text:String(status??''),cls:'gray'}}
async function loadRuns(){}
async function board(){const bk=$('#board-kind'),lb=$('#leaderboard');if(!bk||!lb)return;const items=await api('/leaderboard?kind='+bk.value);lb.innerHTML=items.length?table(['排名','队伍 / 模型','题数','L2主','L3主','L1子','L2子','综合分','详情'],items.map(r=>[r.rank,e(r.name)+'<br><span class="muted">'+e(r.model.model_id)+'</span>',r.total,...['L2_main','L3_main','L1_sub','L2_sub'].map(k=>percent(r.dimensions[k].accuracy)),r.weighted_score.toFixed(2),`<button type="button" data-run="${e(r.run_id)}">查看</button>`])):'<p class="empty-hint">暂无已完成记录。</p>';}

async function showRun(id){state.selectedRun=id;const r=await api('/runs/'+id);const node=$('#run-detail');node.hidden=false;node.innerHTML=`<div class="row"><h3>${e(r.name)} · ${e(r.status)}</h3><span class="tag">${e(r.kind)} ${r.eligible?'正式可排名':'非正式成绩 / 尚未完成'}</span><button id="close-detail" type="button" class="secondary">关闭</button></div>`+
  `<p>run_id: ${e(id)} · ${e(r.mode)} · 规则组 ${e(r.cohort)}</p><div class="kpis"><div class="kpi"><small>综合分</small><strong>${r.weighted_score.toFixed(3)}</strong></div><div class="kpi"><small>${r.completed<r.total?'已答题准确率':'总体准确率'}</small><strong>${percent(r.completed<r.total?r.answered_accuracy:r.overall_accuracy)}</strong></div><div class="kpi"><small>调用 / 计划</small><strong>${r.actual_calls} / ${r.planned_calls}</strong></div><div class="kpi"><small>进度</small><strong>${r.completed} / ${r.total}</strong></div></div>`+
  table(['维度','已答 / 总数','答对','准确率'],Object.entries(r.dimensions).map(([k,d])=>[e(k),d.completed+' / '+d.total,d.correct,percent(d.answered_accuracy===undefined?d.accuracy:d.answered_accuracy)]))+
  `<div class="row">${['json','csv','html'].map(f=>`<a class="pill-btn" href="/api/runs/${e(id)}/export/${f}" download>导出 ${f.toUpperCase()}</a>`).join('')}<label class="inline"><input id="errors-only" type="checkbox">只看答错题</label></div><div id="result-table"></div><div id="call-detail"></div>`+
  `<details class="subtle-fold"><summary>主办方基础设施故障登记</summary><div class="subtle-body"><form id="infra-form" class="row"><input name="question_ids" placeholder="受影响题目 ID（逗号分隔）" required><input name="reason" minlength="5" placeholder="故障原因" required><button>登记故障</button></form></div></details>`;
  function results(){const rows=r.results.filter(x=>!$('#errors-only').checked||!x.correct);$('#result-table').innerHTML=table(['题目','维度','答案','正确','状态','调用','逐轮'],rows.map(x=>[e(x.question_id),e(x.dimension),e(x.answer?.join(',')||'—'),x.correct?'✓':'✗',e(x.status),x.calls,`<button type="button" data-calls="${e(x.question_id)}">查看</button>`]));}
  results();$('#errors-only').onchange=results;$('#close-detail').onclick=()=>{node.hidden=true;state.selectedRun=null};
  node.onclick=action(async ev=>{const b=ev.target.closest('[data-calls]');if(b){const qid=b.dataset.calls;$('#call-detail').innerHTML='<h3>'+e(qid)+' · 逐轮记录</h3><pre>'+e(JSON.stringify(r.calls.filter(c=>c.question_id===qid),null,2))+'</pre>';}});
  $('#infra-form').onsubmit=action(async()=>{const d=form('#infra-form');await api('/runs/'+id+'/infrastructure','POST',{question_ids:d.question_ids.split(/[\s,，]+/).filter(Boolean),reason:d.reason});notice('故障已登记。');await showRun(id)});
  node.scrollIntoView({behavior:'smooth',block:'start'});
}

function highlightNav(sectionId){
  state.tab=sectionId;
  document.querySelectorAll('#site-nav a[data-nav], #site-nav button[data-nav-section]').forEach(node=>{
    const key=node.dataset.navSection||(node.getAttribute('href')||'').slice(1);
    const on=key===sectionId;
    node.classList.toggle('is-current',on);
    node.classList.toggle('active',on);
    if(on)node.setAttribute('aria-current','page');
    else node.removeAttribute('aria-current');
  });
}

async function switchTab(tab,scroll=true){
  if(tab==='reports')tab='analytics';
  if(tab==='submissions'){setWbTab('wb-submissions');tab='dataset'}
  else if(tab==='batches'){setWbTab('wb-launch');tab='dataset'}
  else if(tab==='dataset'&&state.wbPane==='wb-data'&&state.wbAutoDone){}
  const targetId=tab==='analytics'?'analytics':'dataset';
  highlightNav(targetId);
  const target=document.getElementById(targetId);
  if(scroll&&target)target.scrollIntoView({behavior:'smooth',block:'start'});
  if(targetId==='analytics')await board();
  if(targetId==='dataset'){await stats();await search();await loadImages();await workspaceCheck().catch(()=>{})}
  document.dispatchEvent(new CustomEvent('wargame:tab',{detail:targetId}));
}

document.querySelectorAll('#site-nav button[data-tab]').forEach(b=>b.onclick=action(()=>switchTab(b.dataset.tab,true)));

// Mobile menu + anchor highlight
const navToggle=$('#nav-toggle'),siteNav=$('#site-nav');
if(navToggle&&siteNav){
  navToggle.addEventListener('click',()=>{const open=siteNav.classList.toggle('is-open');navToggle.setAttribute('aria-expanded',String(open))});
  siteNav.addEventListener('click',ev=>{
    const a=ev.target.closest('a[data-nav]');
    if(a){highlightNav(a.getAttribute('href').slice(1))}
    siteNav.classList.remove('is-open');navToggle.setAttribute('aria-expanded','false');
  });
}

if('IntersectionObserver' in window){
  const sections=['overview','dimensions','dataset','analytics'].map(id=>document.getElementById(id)).filter(Boolean);
  const spy=new IntersectionObserver(entries=>{
    const visible=entries.filter(en=>en.isIntersecting).sort((a,b)=>b.intersectionRatio-a.intersectionRatio)[0];
    if(visible)highlightNav(visible.target.id);
  },{rootMargin:'-18% 0px -60% 0px',threshold:[0.1,0.35,0.6]});
  sections.forEach(s=>spy.observe(s));
}

if($('#bundled'))$('#bundled').onclick=action(async()=>{notice('正在导入…');const d=await api('/dataset/import-bundled','POST');notice('导入完成：'+d.total+' 题');await stats();await search()});
if($('#import-local'))$('#import-local').onclick=action(async()=>{
  const button=$('#import-local'),result=$('#dataset-import-result');
  button.disabled=true;result.textContent='正在校验题库、截图与关联，请稍候…';
  try{
    const d=await api('/dataset/import-local','POST');
    result.textContent=importSummary(d);
    state.offset=0;$('#question-detail').innerHTML='';
    await stats();await search();await loadImages();
    document.dispatchEvent(new CustomEvent('wargame:dataset-imported'));
  }catch(err){result.textContent='导入失败：'+err.message;throw err}
  finally{button.disabled=false}
});
function importSummary(d){return `${d.changed?'导入完成':'数据一致，无需重复导入'}：${d.total} 道 QA，${d.mapped_frames} 个截图帧，全部题目已关联真实截图。`+(d.backup?` 更新前备份：data/raw/${d.backup}`:'')}
if($('#import-form'))$('#import-form').onsubmit=action(async()=>{const d=await api('/dataset/import','POST',new FormData($('#import-form')));notice('导入完成：'+d.total+' 题');await stats();await search()});
function setImportMode(mode,automatic=false){if(!automatic)localImportState.modeChosen=true;document.querySelectorAll('[data-import-mode]').forEach(b=>{const selected=b.dataset.importMode===mode;b.classList.toggle('on',selected);b.setAttribute('aria-selected',String(selected))});document.querySelectorAll('[data-import-pane]').forEach(p=>{p.hidden=p.dataset.importPane!==mode});if(mode==='workspace')workspaceCheck().catch(()=>{});if(mode==='local-path')loadLocalSource()}
async function workspaceCheck(){const box=$('#workspace-check');if(!box)return;const w=await api('/dataset/workspace');const row=(ok,name,note)=>'<div class="check"><span class="check-dot '+(ok?'ok':'bad')+'">'+(ok?'✓':'✗')+'</span><b>'+e(name)+'</b><span class="check-note">'+e(note)+'</span></div>';
  box.innerHTML=row(w.qa_found,'qa_all.json',w.qa_found?w.qa_path:'未找到题库')+' '+row(w.image_files>0,'截图目录',w.image_dir+' · '+w.image_files+' 张')}
document.querySelectorAll('[data-import-mode]').forEach(b=>{b.onclick=()=>setImportMode(b.dataset.importMode)});
const localImportState={sourceRequest:null,modeChosen:false,pending:false,started:false};
async function loadLocalSource(){
  if(localImportState.sourceRequest)return localImportState.sourceRequest;
  localImportState.sourceRequest=(async()=>{
    const sourceStatus=$('#local-source-status');
    if(!sourceStatus)return;
    try{
      const source=await api('/dataset/local-source'),f=$('#local-import-form');
      for(const key of ['qa_path','images_dir'])if(!f.elements[key].value)f.elements[key].value=source[key]||'';
      if(!localImportState.started)sourceStatus.textContent=source.qa_path&&source.images_dir?'已加载已保存路径。':'';
      if(source.qa_path&&source.images_dir&&!localImportState.modeChosen)setImportMode('local-path',true);
    }catch(err){if(!localImportState.started){sourceStatus.className='status-quiet warn';sourceStatus.textContent='默认路径读取失败：'+err.message}}
  })();
  return localImportState.sourceRequest;
}
async function importLocalDataset(ev){
  ev.preventDefault();
  if(localImportState.pending)return;
  const f=$('#local-import-form'),button=$('#local-import-submit'),result=$('#dataset-import-result'),data=form('#local-import-form');
  for(const key of ['qa_path','images_dir'])data[key]=data[key].trim();
  localImportState.started=true;$('#local-source-status').textContent='';
  if(!data.qa_path||!data.images_dir){result.textContent='请填写 QA JSON 文件和截图文件夹的完整路径。';return}
  localImportState.pending=true;
  const controls=[...f.querySelectorAll('input,button')];
  controls.forEach(n=>n.disabled=true);f.setAttribute('aria-busy','true');button.textContent='正在校验并导入…';
  let imported=false;
  try{
    const d=await api('/dataset/import-local','POST',data);imported=true;
    const unchanged=d.already_imported||d.changed===false;
    result.textContent=(unchanged?'数据已就绪':'导入完成')+'：'+d.total+' 道 QA，'+d.mapped_frames+' 个截图帧。';
    state.offset=0;$('#question-detail').innerHTML='';
    document.dispatchEvent(new CustomEvent('wargame:dataset-imported'));
    await Promise.all([stats(),search(),loadImages()]);
  }catch(err){
    result.textContent=(imported?'数据已导入，统计刷新失败：':'导入失败：')+err.message;
    notice(result.textContent,true);
  }finally{
    localImportState.pending=false;controls.forEach(n=>n.disabled=false);f.removeAttribute('aria-busy');button.textContent='校验并导入';
  }
}
if($('#local-import-form'))$('#local-import-form').onsubmit=importLocalDataset;
if($('#import-manual'))$('#import-manual').onsubmit=action(async()=>{const f=$('#import-manual'),result=$('#dataset-import-result'),button=f.querySelector('button');
  const files=[...$('#import-images').files];const data=new FormData();data.append('qa',f.elements.qa.files[0]);
  for(const file of files)data.append('images',file,file.webkitRelativePath||file.name);
  button.disabled=true;result.textContent='正在上传并校验 '+files.length+' 个文件…';
  try{const d=await api('/dataset/import-upload','POST',data);result.textContent=importSummary(d);state.offset=0;$('#question-detail').innerHTML='';await stats();await search();await loadImages();document.dispatchEvent(new CustomEvent('wargame:dataset-imported'))}
  catch(err){result.textContent='导入失败：'+err.message;throw err}finally{button.disabled=false}});
if($('#image-form'))$('#image-form').onsubmit=action(async()=>{const f=new FormData($('#image-form'));f.set('real',$('#image-form').elements.real.checked?'true':'false');const d=await api('/images','POST',f);await loadImages();$('#image-select').value=d.id;notice('上传完成，资源 ID：'+d.id)});
if($('#map-form'))$('#map-form').onsubmit=action(async()=>{const d=form('#map-form');d.image_step=+d.image_step;await api('/images/map','POST',[d]);notice('已关联');await stats();await search()});
if($('#batch-map'))$('#batch-map').onclick=action(async()=>{await api('/images/map','POST',JSON.parse($('#mapping-json').value));notice('批量映射已保存');await stats();await search()});
if($('#search-form'))$('#search-form').onsubmit=action(async()=>{state.offset=0;await search()});
if($('#prev'))$('#prev').onclick=action(async()=>{state.offset=Math.max(0,state.offset-20);await search()});
if($('#next'))$('#next').onclick=action(async()=>{if(state.offset+20<state.total){state.offset+=20;await search()}});
if($('#model-reset'))$('#model-reset').onclick=()=>{$('#model-form').reset();$('#model-form').elements.id.value=''};
if($('#model-form'))$('#model-form').onsubmit=action(async()=>{const d=form('#model-form');const id=d.id;delete d.id;d.temperature=+d.temperature;d.max_tokens=+d.max_tokens;d.is_aggregator=d.is_aggregator==='true';await api('/models'+(id?'/'+id:''),id?'PUT':'POST',d);$('#model-form').elements.api_key.value='';notice('模型配置已保存');await config()});
if($('#limits-form'))$('#limits-form').onsubmit=action(async()=>{const d=form('#limits-form');Object.keys(d).forEach(k=>d[k]=+d[k]);await api('/settings','PUT',d);notice('调用上限已保存');await config()});
if($('#board-kind'))$('#board-kind').onchange=action(board);
if($('#refresh-board'))$('#refresh-board').onclick=action(board);

document.querySelectorAll('.file-pill input[type="file"]').forEach(inp=>{
  inp.addEventListener('change',()=>{
    const lbl=inp.closest('.file-pill');
    if(!lbl||!inp.files.length)return;
    lbl.childNodes[0].textContent=inp.files.length>1?`已选 ${inp.files.length} 个文件`:inp.files[0].name;
  });
});

document.body.addEventListener('click',action(async ev=>{
  const b=ev.target.closest('button');if(!b)return;const d=b.dataset;
  if(d.question)await showQuestion(d.question);
  if(d.run)await showRun(d.run);
  if(d.stop){await api('/runs/'+d.stop+'/stop','POST');notice('已请求安全停止')}
  if(d.rerun){const r=await api('/runs/'+d.rerun+'/rerun','POST');notice('冻结配置重跑已创建：'+r.run_id)}
  if(d.editModel){const m=state.models.find(x=>x.id===d.editModel);const f=$('#model-form');if(f&&m){setSubMode('sub-models');for(const k of ['id','name','provider','base_url','model_id','api_key_env','temperature','max_tokens'])f.elements[k].value=m[k]??'';f.elements.is_aggregator.value=String(m.is_aggregator);f.elements.api_key.value='';f.scrollIntoView({behavior:'smooth',block:'nearest'})}}
  if(d.testModel){b.disabled=true;try{const r=await api('/models/'+d.testModel+'/test','POST');notice('连接成功 · '+r.requests+' 次'+(r.mock?'模拟请求':' API 请求'))}finally{b.disabled=false}}
  if(d.deleteModel){await api('/models/'+d.deleteModel,'DELETE');notice('配置已删除');await config()}
}));

// Keep live top metrics & placeholder radar synced automatically
const obsTarget=document.getElementById('comparison-results');
if(obsTarget&&'MutationObserver' in window){
  new MutationObserver(()=>{
    const guide=document.getElementById('radar-empty-guide');
    if(guide)guide.hidden=!obsTarget.hidden;
  }).observe(obsTarget,{attributes:true,attributeFilter:['hidden']});
}

action(async()=>{
  await config();
  await Promise.all([stats(),search(),loadImages(),workspaceCheck().catch(()=>{}),loadLocalSource().catch(()=>{}),board().catch(()=>{})]);
  for(const step of ['submissions','batches','analytics']){
    document.dispatchEvent(new CustomEvent('wargame:tab',{detail:step}));
  }
  const initial=labels[location.hash.slice(1)]?location.hash.slice(1):'overview';
  if(initial!=='overview')await switchTab(initial,true);
  else highlightNav('overview');
})();

// Cursor-following luminous glass glow ("光感模式", smooth damped rAF lerp)
(function initGlassGlow(){
  if(matchMedia('(prefers-reduced-motion: reduce)').matches)return;
  const targets=document.querySelectorAll('.dim-card, .progress-band, .wb-card, .ready-bar, .board-col, .portrait-col, .btn-hero-solid, .btn-hero-ghost');
  targets.forEach(el=>{
    let tx=0,ty=0,cx=0,cy=0,raf=0,active=false;
    const step=()=>{
      cx+=(tx-cx)*0.16;
      cy+=(ty-cy)*0.16;
      el.style.setProperty('--mx',cx.toFixed(1)+'px');
      el.style.setProperty('--my',cy.toFixed(1)+'px');
      if(Math.abs(tx-cx)>0.35||Math.abs(ty-cy)>0.35){raf=requestAnimationFrame(step)}
      else{el.style.setProperty('--mx',tx.toFixed(1)+'px');el.style.setProperty('--my',ty.toFixed(1)+'px');raf=0}
    };
    el.addEventListener('pointerenter',ev=>{
      const r=el.getBoundingClientRect();
      tx=cx=ev.clientX-r.left;
      ty=cy=ev.clientY-r.top;
      el.style.setProperty('--mx',cx.toFixed(1)+'px');
      el.style.setProperty('--my',cy.toFixed(1)+'px');
      active=true;
    });
    el.addEventListener('pointermove',ev=>{
      const r=el.getBoundingClientRect();
      tx=ev.clientX-r.left;
      ty=ev.clientY-r.top;
      if(!active){cx=tx;cy=ty;active=true}
      if(!raf)raf=requestAnimationFrame(step);
    });
    el.addEventListener('pointerleave',()=>{active=false});
  });
})();

// Dark mode toggle
function currentTheme(){const t=document.documentElement.dataset.theme;return t||(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light')}
function syncChartTheme(){const th=currentTheme();document.querySelectorAll('img.competition-chart[src*="/charts/"],[data-png]').forEach(n=>{const k=n.tagName==='IMG'?'src':'data-png';const u=new URL(n.getAttribute(k),location.href);u.searchParams.set('theme',th);n.setAttribute(k,u.pathname+u.search)})}
(function(){try{const saved=localStorage.getItem('theme');if(saved==='dark'||saved==='light')document.documentElement.dataset.theme=saved}catch(_){}
  const btn=document.getElementById('theme-toggle');if(btn)btn.onclick=()=>{const next=currentTheme()==='dark'?'light':'dark';document.documentElement.dataset.theme=next;try{localStorage.setItem('theme',next)}catch(_){}syncChartTheme()}})();
