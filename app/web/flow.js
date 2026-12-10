'use strict';
// Topbar readiness, interactive 4-step stepper, live metrics, and launch gating.
(()=>{
const FLOW=[['dataset','测评工作台'],['analytics','榜单与画像']];
const ICON={done:'✓',warning:'!',blocked:'✗',todo:'○',running:'●'};
const STATE_TEXT={done:'已完成',warning:'需确认',blocked:'未就绪',todo:'未开始',running:'进行中'};
let flow=null,tab='dataset',timer=null,timerMs=0,jumped=false;
const step=key=>flow&&flow.steps.find(s=>s.key===key);

function tip(s){return STATE_TEXT[s.state]+'：'+s.message+(s.missing.length?'\n'+s.missing.join('\n'):'')}

function renderNav(){
  FLOW.forEach(([key])=>{
    const button=$('.flow-nav [data-tab="'+key+'"]');
    if(!button)return;
    const s=step(key==='analytics'?'analytics':'batches')||step(key)||{state:'todo',message:'',missing:[]};
    button.className='state-'+s.state+(tab===key?' active is-current':'');
    button.title=tip(s);
    const dot=button.querySelector('.dot');
    if(dot)dot.textContent=ICON[s.state];
  });
}

function renderStepper(){
  const list=document.querySelectorAll('#flow-steps [data-step]');
  if(!list.length||!flow)return;
  let foundCurrent=false;
  let anyRunning=false;
  const allDone=flow.steps.every(s=>s.state==='done');
  list.forEach(li=>{
    const s=step(li.dataset.step);
    const st=s?s.state:'todo';
    li.classList.remove('done','current','warning','running');
    li.removeAttribute('data-stage-tag');
    if(s)li.title=tip(s);
    if(st==='done'){
      li.classList.add('done');
    }else if(st==='running'){
      li.classList.add('running');
      li.setAttribute('data-stage-tag','进行中');
      anyRunning=true;
      foundCurrent=true;
    }else if(st==='warning'){
      li.classList.add('warning');
      if(!foundCurrent){li.setAttribute('data-stage-tag','需完善');foundCurrent=true}
    }else if(!foundCurrent){
      li.classList.add('current');
      li.setAttribute('data-stage-tag',li.dataset.step==='batches'?'可启动':'当前阶段');
      foundCurrent=true;
    }
  });
  if(allDone){
    const last=list[list.length-1];
    if(last)last.setAttribute('data-stage-tag','已发榜');
  }
  // Sync live counters in Progress Band right side from real API & DOM state
  const dsStep=step('dataset');
  if($('#live-qa-count')&&dsStep&&dsStep.message){
    const qm=dsStep.message.match(/[\d,]+\s*题/);
    if(qm)$('#live-qa-count').textContent=qm[0].replace('题',' 道');
  }
  const teamText=$('#submission-selection-status')?.textContent||'';
  const match=teamText.match(/已选择\s*(\d+)/);
  const subStep=step('submissions');
  if($('#live-team-count')){
    if(match)$('#live-team-count').textContent=match[1]+' 支已选';
    else if(subStep&&subStep.message){
      const sm=subStep.message.match(/(\d+)\s*支/);
      if(sm)$('#live-team-count').textContent=sm[1]+' 支已选';
    }
  }
  if($('#wb-team-badge')&&match)$('#wb-team-badge').textContent=match[1]!=='0'?match[1]+' 队':'';
  const aStep=step('analytics'),bStep=step('batches');
  if($('#live-batch-count')){
    if(anyRunning||aStep?.state==='running'||bStep?.state==='running')$('#live-batch-count').textContent='测评进行中';
    else if(aStep?.state==='done')$('#live-batch-count').textContent='已出榜';
    else if(bStep?.state==='todo')$('#live-batch-count').textContent='就绪待启动';
    else $('#live-batch-count').textContent='待配置';
  }
  // Adjust live polling cadence: 3s while running, 10s when idle
  const wantMs=anyRunning?3000:10000;
  if(timerMs!==wantMs){
    clearInterval(timer);
    timerMs=wantMs;
    timer=setInterval(refresh,timerMs);
  }
}

function renderGate(){
  const s=step('batches'),btn=$('#start-official-batch'),why=$('#start-gate-reason');
  if(!s||!btn)return;
  const gated=s.state==='blocked'||s.state==='running';
  if(gated){btn.disabled=true;btn.dataset.flowGated='1'}
  else if(btn.dataset.flowGated==='1'&&btn.textContent!=='正在处理…'){btn.disabled=false;delete btn.dataset.flowGated}
  if(why)why.textContent=gated?(s.state==='running'?'比赛进行中，设置已冻结':(s.missing[0]||'')):'';
}

function render(){
  renderNav();
  if(!flow)return;
  renderStepper();
  renderGate();
}

async function refresh(){
  try{flow=await api('/competition/status')}catch(_){return}
  if(!jumped){
    jumped=true;
    if(flow.locked&&!location.hash&&typeof switchTab==='function'){
      await switchTab('analytics',true);
      return;
    }
  }
  render();
}

// Clickable stepper items jump straight to the matching workbench pane or analytics section
document.querySelectorAll('#flow-steps .step-trigger').forEach(btn=>{
  btn.addEventListener('click',()=>{
    const li=btn.closest('[data-step]');
    if(!li)return;
    if(li.dataset.wbJump&&typeof setWbTab==='function'){
      setWbTab(li.dataset.wbJump);
      document.getElementById('dataset')?.scrollIntoView({behavior:'smooth',block:'start'});
    }else if(li.dataset.step==='analytics'){
      document.getElementById('analytics')?.scrollIntoView({behavior:'smooth',block:'start'});
    }
  });
});

let pending=null;
function refreshSoon(ms=350){clearTimeout(pending);pending=setTimeout(refresh,ms)}

document.addEventListener('wargame:tab',ev=>{
  tab=ev.detail;
  render();
  refresh();
});
document.addEventListener('click',ev=>{if(ev.target.closest('button'))refreshSoon(450)});
document.addEventListener('change',()=>refreshSoon(250));
document.addEventListener('submit',()=>refreshSoon(700));
document.addEventListener('wargame:dataset-imported',refresh);
if('MutationObserver' in window){
  ['#submission-selection-status','#batch-progress','#competition-summary','#package-list'].forEach(sel=>{
    const el=document.querySelector(sel);
    if(el)new MutationObserver(()=>refreshSoon(250)).observe(el,{childList:true,subtree:true,characterData:true});
  });
}
})();
