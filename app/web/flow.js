'use strict';
// Topbar readiness, interactive 4-step stepper, live metrics, and launch gating.
(()=>{
const FLOW=[['dataset','测评工作台'],['analytics','榜单与画像']];
const ICON={done:'✓',warning:'!',blocked:'✗',todo:'○',running:'●'};
const STATE_TEXT={done:'已完成',warning:'需确认',blocked:'未就绪',todo:'未开始',running:'进行中'};
let flow=null,tab='dataset',timer=null,jumped=false;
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
  list.forEach(li=>{
    const s=step(li.dataset.step);
    const done=s&&s.state==='done';
    const running=s&&s.state==='running';
    li.classList.remove('done','current');
    if(done){li.classList.add('done')}
    else if(running||!foundCurrent){li.classList.add('current');foundCurrent=true}
  });
  // Sync live counters in Progress Band right side
  const teamText=$('#submission-selection-status')?.textContent||'';
  const match=teamText.match(/已选择\s*(\d+)/);
  if($('#live-team-count')&&match)$('#live-team-count').textContent=match[1]+' 支已选';
  if($('#wb-team-badge')&&match)$('#wb-team-badge').textContent=match[1]!=='0'?match[1]+' 队':'';
  const aStep=step('analytics');
  if($('#live-batch-count')&&aStep){
    $('#live-batch-count').textContent=aStep.state==='running'?'测评进行中':aStep.state==='done'?'已有正式成绩':'待启动';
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
function refreshSoon(){clearTimeout(pending);pending=setTimeout(refresh,800)}

document.addEventListener('wargame:tab',ev=>{
  tab=ev.detail;
  render();
  refresh();
  if(!timer)timer=setInterval(refresh,10000);
});
document.addEventListener('click',ev=>{if(ev.target.closest('button'))refreshSoon()});
document.addEventListener('change',refreshSoon);
document.addEventListener('wargame:dataset-imported',refresh);
})();
