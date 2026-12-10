'use strict';
const $ = s => document.querySelector(s);
const e = v => String(v ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const labels={dataset:'数据集',submissions:'参赛方案',batches:'设置与启动',analytics:'监控与结果',reports:'监控与结果'};
let state={models:[],prompts:[],tab:'dataset',offset:0,total:0,selectedRun:null};
function notice(text,error=false){const n=$('#notice');if(!n)return;n.hidden=false;n.className=error?'error':'';n.textContent=text;clearTimeout(notice.timer);notice.timer=setTimeout(()=>n.hidden=true,12000)}
async function api(url,method='GET',body){const options={method};if(body instanceof FormData)options.body=body;else if(body!==undefined){options.headers={'Content-Type':'application/json'};options.body=JSON.stringify(body)}const r=await fetch('/api'+url,options);const data=await r.json();if(!r.ok){const err=Error(typeof data.detail==='string'?data.detail:JSON.stringify(data.detail||data));err.status=r.status;err.data=data;throw err}return data}
function action(fn){return async ev=>{if(ev?.type==='submit')ev.preventDefault();const b=ev?.submitter;try{if(b)b.disabled=true;await fn(ev)}catch(err){notice(err.message,true)}finally{if(b)b.disabled=false}}}
function form(id){return Object.fromEntries(new FormData($(id)))}
function percent(n){return n===null||n===undefined?'—':(n*100).toFixed(2)+'%'}
function table(headers,rows){return '<table><thead><tr>'+headers.map(h=>'<th>'+e(h)+'</th>').join('')+'</tr></thead><tbody>'+rows.map(r=>'<tr>'+r.map(c=>'<td>'+c+'</td>').join('')+'</tr>').join('')+'</tbody></table>'}
function options(select,items,selected){if(!select)return;select.innerHTML=items.map(x=>`<option value="${e(x.id)}">${e(x.label||x.name)}</option>`).join('');if(items.some(x=>x.id===selected))select.value=selected}

async function config(){
  const [models,prompts,settings]=await Promise.all([api('/models'),api('/prompts'),api('/settings')]);
  state.models=models;state.prompts=prompts;state.settings=settings;
  if($('#limits-form'))Object.entries(settings.competition).forEach(([k,v])=>{if($('#limits-form').elements[k])$('#limits-form').elements[k].value=v});
  if($('#health'))$('#health').textContent='服务在线 · 上限 '+settings.competition.max_calls_per_question+' 次 / 题';
  if($('#model-list'))$('#model-list').innerHTML=table(['名称 / 模型','类型','聚合代理','凭据','操作'],models.map(m=>[e(m.name)+'<br><span class="muted">'+e(m.model_id)+'</span>',e(m.provider),m.is_aggregator?'是':'否',m.has_key?'已安全配置':'Mock 无需凭据',`<button type="button" data-edit-model="${e(m.id)}">编辑</button><button type="button" data-test-model="${e(m.id)}">连接测试</button><button type="button" class="danger" data-delete-model="${e(m.id)}">删除</button>`]));
}
async function loadImages(){const items=await api('/images');options($('#image-select'),items.map(i=>({id:i.id,label:(i.real?'真实':'Mock')+' · '+i.id.slice(0,18)})),$('#image-select')?.value)}
async function stats(){const s=await api('/dataset/stats');
  const dimText=['L2_main','L3_main','L1_sub','L2_sub'].map(k=>s.counts[k]||0).join(' / ');
  if($('#stats'))$('#stats').innerHTML=[['题库总数',s.total.toLocaleString('en-US'),'L2主 / L3主 / L1子 / L2子 ＝ '+dimText],
    ['已关联真实截图',s.real_image_questions.toLocaleString('en-US')+' / '+s.total.toLocaleString('en-US'),s.missing_image_questions?'尚有题目缺截图':'全部题目已关联'],
    ['待补图题目',s.missing_image_questions,s.missing_image_questions?'见“截图补充上传与关联”':'无缺失'],
    ['唯一截图帧',s.unique_frames,'同一复盘同一 step 共用']].map(([label,n,note])=>`<div class="card"><span>${e(label)}</span><strong>${e(n)}</strong><em>${e(note)}</em></div>`).join('');
  const tag=$('#image-fold-tag');if(tag){tag.textContent=s.missing_image_questions?'缺 '+s.missing_image_questions+' 题':s.total?'无缺失':'';tag.className='tag '+(s.missing_image_questions?'tag-warn':'tag-ok');const fold=$('#image-fold');if(fold&&s.missing_image_questions&&s.total)fold.open=true}
  const q=$('#query-fold-tag');if(q){q.textContent=s.total?'共 '+s.total.toLocaleString('en-US')+' 题':'';q.className='tag'}}
async function search(){const sf=$('#search-form');if(!sf)return;const p=new URLSearchParams(form('#search-form'));p.set('offset',state.offset);const d=await api('/questions?'+p);state.total=d.total;$('#page-label').textContent=`${state.offset+1}–${Math.min(state.offset+20,d.total)} / ${d.total}`;$('#question-table').innerHTML=table(['题目 ID','维度','复盘 / step','图片','操作'],d.items.map(q=>[e(q.question_id),e(q.level+'_'+q.role),e(q.replay_id)+'<br>'+q.image_step,q.image?(q.image.real?'已关联真实':'Mock'):'缺图',`<button type="button" data-question="${e(q.question_id)}">查看 / 关联</button>`]));}
async function showQuestion(id){const q=await api('/questions/'+encodeURIComponent(id));const n=$('#question-detail');n.innerHTML='<h3>'+e(q.question_id)+'</h3><p>父题：'+e(q.parent_id||'无')+' · '+e(q.question_type)+'</p><pre>'+e(q.input_text)+'</pre><p>管理员 GT：'+e(q.gt_answer.join(','))+'</p>'+(q.image?`<img class="preview" src="/api/images/${e(q.image.id)}" alt="关联截图">`:'<p class="warn">尚未关联截图</p>')+'<details><summary>参考标注（仅管理员）</summary><pre>'+e(q.reference_text)+'</pre></details>';if($('#map-form')){$('#map-form').elements.replay_id.value=q.replay_id;$('#map-form').elements.image_step.value=q.image_step}n.scrollIntoView({behavior:'smooth',block:'nearest'});}
function populateCalls(f,preferred){if(!f||!f.elements?.calls||!state.settings)return;const cap=state.settings.competition.max_calls_per_question,old=preferred??+f.elements.calls.value;f.elements.calls.innerHTML=Array.from({length:cap},(_,i)=>`<option value="${i+1}">${i+1} 次</option>`).join('');f.elements.calls.value=String(old>=1?Math.min(old,cap):f.elements.mode.value==='single_pass'?1:cap)}
function updateCallsControl(f,help,resetSingle=false){if(!f||!f.elements?.mode)return;const single=f.elements.mode.value==='single_pass';if(single&&resetSingle)f.elements.calls.value='1';const invalid=single&&+f.elements.calls.value!==1;const message='单次推理固定 1 次调用；如需多次，请选择多轮修正或独立投票';f.elements.calls.setCustomValidity(invalid?message:'');if($(help))$(help).textContent=single?message:'所选次数为每题调用上限，包含首轮作答；提前结束时实际调用可能更少。';f.elements.early_stop.disabled=f.elements.mode.value!=='self_refine';if(f.elements.early_stop.disabled)f.elements.early_stop.checked=false;if(invalid)notice(message,true)}
const STATUS_LABELS={draft:['草稿','gray'],queued:['等待中','yellow'],running:['运行中','green'],stopping:['停止中','yellow'],stopped:['已停止','yellow'],completed:['已完成','green'],suspended:['已暂停','red'],interrupted:['已中断','red'],infrastructure_error:['平台故障','red'],superseded:['已被替代','gray'],stopped_or_interrupted:['已停止或中断','yellow']};
function statusLabel(status){const hit=STATUS_LABELS[status];return hit?{text:hit[0],cls:hit[1]}:{text:String(status??''),cls:'gray'}}
async function loadRuns(){/* Single-page official mode keeps run history under analytics */}
async function board(){const bk=$('#board-kind'),lb=$('#leaderboard');if(!bk||!lb)return;const items=await api('/leaderboard?kind='+bk.value);lb.innerHTML=items.length?table(['组内排名 / 比较组','队伍 / 模型','题数','L2主','L3主','L1子','L2子','综合分','模式 / 调用','报告'],items.map(r=>[r.rank+'<br>'+e(r.ranking_group||r.cohort),e(r.name)+'<br>'+e(r.model.model_id)+(r.model.is_aggregator?'<br>聚合代理':''),r.total,...['L2_main','L3_main','L1_sub','L2_sub'].map(k=>percent(r.dimensions[k].accuracy)),r.weighted_score.toFixed(3),e(r.mode)+' / '+r.actual_calls,`<button type="button" data-run="${e(r.run_id)}">查看</button>`])):'<p>此类别暂无已完成成绩。</p>';}
async function showRun(id){state.selectedRun=id;const r=await api('/runs/'+id);const node=$('#run-detail');node.hidden=false;node.innerHTML=`<div class="row"><h3>${e(r.name)} · ${e(r.status)}</h3><span class="tag">${e(r.kind)} ${r.eligible?'正式可排名':'非正式成绩 / 尚未完成'}</span><button id="close-detail" type="button" class="secondary">关闭</button></div>`+
  `<p>run_id: ${e(id)} · Prompt ${e(r.prompt_version)} · ${e(r.mode)} · 规则组 ${e(r.cohort)}</p><div class="cards"><div class="card"><span>综合分</span><strong>${r.weighted_score.toFixed(3)}</strong></div><div class="card"><span>${r.completed<r.total?'当前准确率（仅已答 '+r.completed+' 题）':'总体准确率'}</span><strong>${percent(r.completed<r.total?r.answered_accuracy:r.overall_accuracy)}</strong></div><div class="card"><span>调用 / 计划</span><strong>${r.actual_calls} / ${r.planned_calls}</strong></div><div class="card"><span>进度</span><strong>${r.completed} / ${r.total}</strong></div></div>`+
  table(['维度','已答 / 总数','答对','准确率（已答）'],Object.entries(r.dimensions).map(([k,d])=>[e(k),d.completed+' / '+d.total,d.correct,percent(d.answered_accuracy===undefined?d.accuracy:d.answered_accuracy)]))+
  `<p>耗时 ${r.elapsed_seconds.toFixed(2)}s · 外部 API ${r.external_api_calls} 次 · Mock ${r.mock_requests} 次 · Token Usage ${e(JSON.stringify(r.token_usage))}</p>`+(r.error?'<p class="warn">'+e(r.error)+'</p>':'')+
  `<div class="row">${['json','csv','html'].map(f=>`<a href="/api/runs/${e(id)}/export/${f}" download>导出 ${f.toUpperCase()}</a>`).join('　')}<label class="inline"><input id="errors-only" type="checkbox">只看答错题</label></div><div id="result-table"></div><div id="call-detail"></div>`+
  `<details><summary>主办方基础设施故障处理</summary><p>仅用于已证实的主办方故障；普通超时和模型错误计错。</p><form id="infra-form"><label>受影响题目 ID（逗号分隔）<input name="question_ids" required></label><label>故障原因<input name="reason" minlength="5" required></label><button>登记基础设施故障</button></form></details>`;
  function results(){const rows=r.results.filter(x=>!$('#errors-only').checked||!x.correct);$('#result-table').innerHTML=table(['题目','维度','最终答案','正确','状态','调用','逐轮输出'],rows.map(x=>[e(x.question_id),e(x.dimension),e(x.answer?.join(',')||'—'),x.correct?'✓':'✗',e(x.status),x.calls,`<button type="button" data-calls="${e(x.question_id)}">推理记录</button>`]));}
  results();$('#errors-only').onchange=results;$('#close-detail').onclick=()=>{node.hidden=true;state.selectedRun=null};
  node.onclick=action(async ev=>{const b=ev.target.closest('[data-calls]');if(b){const qid=b.dataset.calls;$('#call-detail').innerHTML='<h3>'+e(qid)+' · 逐轮记录</h3><pre>'+e(JSON.stringify(r.calls.filter(c=>c.question_id===qid),null,2))+'</pre>';}});
  $('#infra-form').onsubmit=action(async()=>{const d=form('#infra-form');await api('/runs/'+id+'/infrastructure','POST',{question_ids:d.question_ids.split(/[\s,，]+/).filter(Boolean),reason:d.reason});notice('故障已登记。');await showRun(id)});
  node.scrollIntoView({behavior:'smooth',block:'start'});
}

function highlightNav(tab){
  state.tab=tab;
  document.querySelectorAll('.flow-nav [data-tab]').forEach(n=>{
    const on=n.dataset.tab===tab;
    n.classList.toggle('active',on);
    if(on)n.setAttribute('aria-current','page');
    else n.removeAttribute('aria-current');
  });
}

// Single-page smooth-scroll navigation (matching Track 2)
async function switchTab(tab,scroll=true){
  if(tab==='reports')tab='analytics';
  if(!labels[tab])tab='dataset';
  highlightNav(tab);
  if(location.hash!=='#'+tab)history.replaceState(null,'','#'+tab);
  const target=document.getElementById(tab);
  if(scroll&&target)target.scrollIntoView({behavior:'smooth',block:'start'});
  if(tab==='analytics')await board();
  if(tab==='dataset'){await stats();await search();await loadImages();await workspaceCheck().catch(()=>{})}
  document.dispatchEvent(new CustomEvent('wargame:tab',{detail:tab}));
}

document.querySelectorAll('.flow-nav [data-tab]').forEach(b=>b.onclick=action(()=>switchTab(b.dataset.tab,true)));

// Scroll-spy: highlight current step in sticky topbar as user scrolls
if('IntersectionObserver' in window){
  const sections=['dataset','analytics'].map(id=>document.getElementById(id)).filter(Boolean);
  const spy=new IntersectionObserver(entries=>{
    const visible=entries.filter(en=>en.isIntersecting).sort((a,b)=>b.intersectionRatio-a.intersectionRatio)[0];
    if(visible&&visible.target.id!==state.tab){
      highlightNav(visible.target.id);
      document.dispatchEvent(new CustomEvent('wargame:tab',{detail:visible.target.id}));
    }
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
function importSummary(d){return `${d.changed?'导入完成':'数据一致，无需重复导入'}：${d.total} 道 QA，${d.mapped_frames} 个截图帧，全部题目已关联真实截图。`+(d.backup?` 更新前备份：data/raw/${d.backup}；${d.changed_inputs} 道题的输入文字有变化。`:'')}
if($('#import-form'))$('#import-form').onsubmit=action(async()=>{const d=await api('/dataset/import','POST',new FormData($('#import-form')));notice('导入完成：'+d.total+' 题');await stats();await search()});
function setImportMode(mode,automatic=false){if(!automatic)localImportState.modeChosen=true;document.querySelectorAll('[data-import-mode]').forEach(b=>{const selected=b.dataset.importMode===mode;b.classList.toggle('on',selected);b.setAttribute('aria-selected',String(selected))});document.querySelectorAll('[data-import-pane]').forEach(p=>{p.hidden=p.dataset.importPane!==mode});if(mode==='workspace')workspaceCheck().catch(()=>{});if(mode==='local-path')loadLocalSource()}
async function workspaceCheck(){const box=$('#workspace-check');if(!box)return;const w=await api('/dataset/workspace');const row=(ok,name,note)=>'<div class="check"><span class="check-dot '+(ok?'ok':'bad')+'">'+(ok?'✓':'✗')+'</span><b>'+e(name)+'</b><span class="check-note">'+e(note)+'</span></div>';
  box.innerHTML=row(w.qa_found,'qa_all.json',w.qa_found?w.qa_path:'工作区未找到题库，可手动选择文件')+row(w.image_files>0,'截图',w.image_dir+' 内共 '+w.image_files+' 张')}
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
      if(!localImportState.started)sourceStatus.textContent=source.qa_path&&source.images_dir?'已加载本地路径，可直接校验并导入。':'请填写 QA JSON 文件和截图文件夹的完整路径。';
      if(source.qa_path&&source.images_dir&&!localImportState.modeChosen)setImportMode('local-path',true);
    }catch(err){if(!localImportState.started){sourceStatus.className='form-help warn';sourceStatus.textContent='默认路径读取失败：'+err.message}}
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
  result.textContent='正在读取本地 QA、匹配图片并校验完整性，请等待导入结果。';
  let imported=false;
  try{
    const d=await api('/dataset/import-local','POST',data);imported=true;
    const unchanged=d.already_imported||d.changed===false;
    result.textContent=(unchanged?'数据已就绪（相同数据已导入）':'本地路径导入完成')+'：'+d.total+' 道 QA，'+d.mapped_frames+' 个截图帧，'+d.unique_images+' 张唯一图片。';
    state.offset=0;$('#question-detail').innerHTML='';
    document.dispatchEvent(new CustomEvent('wargame:dataset-imported'));
    await Promise.all([stats(),search(),loadImages()]);
  }catch(err){
    result.textContent=(imported?'数据已导入，但页面统计刷新失败：':'导入失败：')+err.message;
    notice(result.textContent,true);
  }finally{
    localImportState.pending=false;controls.forEach(n=>n.disabled=false);f.removeAttribute('aria-busy');button.textContent='一键导入 QA 与截图';
  }
}
if($('#local-import-form'))$('#local-import-form').onsubmit=importLocalDataset;
if($('#import-manual'))$('#import-manual').onsubmit=action(async()=>{const f=$('#import-manual'),result=$('#dataset-import-result'),button=f.querySelector('button');
  const files=[...$('#import-images').files];const data=new FormData();data.append('qa',f.elements.qa.files[0]);
  for(const file of files)data.append('images',file,file.webkitRelativePath||file.name);
  button.disabled=true;result.textContent='正在上传并校验 '+files.length+' 个文件，请稍候…';
  try{const d=await api('/dataset/import-upload','POST',data);result.textContent=importSummary(d);state.offset=0;$('#question-detail').innerHTML='';await stats();await search();await loadImages();document.dispatchEvent(new CustomEvent('wargame:dataset-imported'))}
  catch(err){result.textContent='导入失败：'+err.message;throw err}finally{button.disabled=false}});
if($('#image-form'))$('#image-form').onsubmit=action(async()=>{const f=new FormData($('#image-form'));f.set('real',$('#image-form').elements.real.checked?'true':'false');const d=await api('/images','POST',f);await loadImages();$('#image-select').value=d.id;notice('上传完成，资源 ID：'+d.id)});
if($('#map-form'))$('#map-form').onsubmit=action(async()=>{const d=form('#map-form');d.image_step=+d.image_step;await api('/images/map','POST',[d]);notice('已关联');await stats();await search()});
if($('#batch-map'))$('#batch-map').onclick=action(async()=>{await api('/images/map','POST',JSON.parse($('#mapping-json').value));notice('批量映射已保存');await stats();await search()});
if($('#search-form'))$('#search-form').onsubmit=action(async()=>{state.offset=0;await search()});
if($('#prev'))$('#prev').onclick=action(async()=>{state.offset=Math.max(0,state.offset-20);await search()});
if($('#next'))$('#next').onclick=action(async()=>{if(state.offset+20<state.total){state.offset+=20;await search()}});
if($('#model-reset'))$('#model-reset').onclick=()=>{$('#model-form').reset();$('#model-form').elements.id.value=''};
if($('#model-form'))$('#model-form').onsubmit=action(async()=>{const d=form('#model-form');const id=d.id;delete d.id;d.temperature=+d.temperature;d.max_tokens=+d.max_tokens;d.is_aggregator=d.is_aggregator==='true';await api('/models'+(id?'/'+id:''),id?'PUT':'POST',d);$('#model-form').elements.api_key.value='';notice('模型配置已安全保存');await config()});
if($('#limits-form'))$('#limits-form').onsubmit=action(async()=>{const d=form('#limits-form');Object.keys(d).forEach(k=>d[k]=+d[k]);await api('/settings','PUT',d);notice('主办方规则已保存；新任务使用新上限');await config()});
if($('#board-kind'))$('#board-kind').onchange=action(board);
if($('#refresh-board'))$('#refresh-board').onclick=action(board);
const pkgFile=$('#package-upload input[type="file"]');
if(pkgFile)pkgFile.addEventListener('change',()=>{const lbl=pkgFile.closest('.file-pill');if(lbl&&pkgFile.files[0])lbl.childNodes[0].textContent=pkgFile.files[0].name});

document.body.addEventListener('click',action(async ev=>{
  const b=ev.target.closest('button');if(!b)return;const d=b.dataset;
  if(d.question)await showQuestion(d.question);
  if(d.run)await showRun(d.run);
  if(d.stop){await api('/runs/'+d.stop+'/stop','POST');notice('已请求安全停止')}
  if(d.rerun){const r=await api('/runs/'+d.rerun+'/rerun','POST');notice('冻结配置重跑已创建：'+r.run_id)}
  if(d.editModel){const m=state.models.find(x=>x.id===d.editModel);const f=$('#model-form');if(f&&m){for(const k of ['id','name','provider','base_url','model_id','api_key_env','temperature','max_tokens'])f.elements[k].value=m[k]??'';f.elements.is_aggregator.value=String(m.is_aggregator);f.elements.api_key.value='';f.scrollIntoView({behavior:'smooth',block:'nearest'})}}
  if(d.testModel){b.disabled=true;try{const r=await api('/models/'+d.testModel+'/test','POST');notice('连接成功 · '+r.requests+' 次'+(r.mock?'模拟请求':' API 请求'))}finally{b.disabled=false}}
  if(d.deleteModel){await api('/models/'+d.deleteModel,'DELETE');notice('配置已删除');await config()}
}));

// Initialize all 4 sections on one-page boot
action(async()=>{
  await config();
  await Promise.all([stats(),search(),loadImages(),workspaceCheck().catch(()=>{}),loadLocalSource().catch(()=>{}),board().catch(()=>{})]);
  for(const step of ['submissions','batches','analytics']){
    document.dispatchEvent(new CustomEvent('wargame:tab',{detail:step}));
  }
  const initial=labels[location.hash.slice(1)]?location.hash.slice(1):'dataset';
  await switchTab(initial,Boolean(location.hash));
})();

// Dark mode toggle
function currentTheme(){const t=document.documentElement.dataset.theme;return t||(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light')}
function syncChartTheme(){const th=currentTheme();document.querySelectorAll('img.competition-chart[src*="/charts/"],[data-png]').forEach(n=>{const k=n.tagName==='IMG'?'src':'data-png';const u=new URL(n.getAttribute(k),location.href);u.searchParams.set('theme',th);n.setAttribute(k,u.pathname+u.search)})}
(function(){try{const saved=localStorage.getItem('theme');if(saved==='dark'||saved==='light')document.documentElement.dataset.theme=saved}catch(_){}
  const btn=document.getElementById('theme-toggle');if(btn)btn.onclick=()=>{const next=currentTheme()==='dark'?'light':'dark';document.documentElement.dataset.theme=next;try{localStorage.setItem('theme',next)}catch(_){}syncChartTheme()}})();
