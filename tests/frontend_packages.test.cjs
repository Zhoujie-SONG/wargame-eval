const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const crypto=require('node:crypto');
const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const pkg={id:'pkg-1',name:'team-agent',display_name:'参赛程序',version:'1.0',sha256:'a'.repeat(64),created_at:'2026-11-03',selftest_status:'not_run',selftest_detail:'',submission_id:null,model_id:null};
const model={id:'platform-model-1',name:'主办方模型',model_id:'model-v1',provider:'openai',has_key:true};
const runtime={available:true,reason:'',image:'wargame-agent:local'};
function setup(){
  const nodes=new Map(),events=[],listeners=new Map(),calls=[];
  const $=id=>{if(!nodes.has(id))nodes.set(id,{value:'',textContent:'',innerHTML:'',disabled:false,querySelectorAll(){return []},reset(){this.file=null}});return nodes.get(id)};
  const fileInput={disabled:false};$('#package-upload').querySelectorAll=()=>[fileInput];
  const context={$,e:escape,state:{tab:'dataset'},
    table:(heads,rows)=>'<table>'+heads.map(h=>'<th>'+escape(h)+'</th>').join('')+rows.map(row=>'<tr>'+row.map(cell=>'<td>'+cell+'</td>').join('')+'</tr>').join('')+'</table>',
    FormData:class{constructor(form){this.file=form.file}get(key){return key==='file'?this.file:null}},
    document:{addEventListener:(name,fn)=>listeners.set(name,fn),dispatchEvent:ev=>events.push(ev.type)},CustomEvent:class{constructor(type){this.type=type}},
    api:async(url,method,body)=>{calls.push({url,method,body});if(url==='/agent-packages')return {packages:[pkg],runtime,rules:{version:'rules-v1',sha256:'b'.repeat(64)}};if(url==='/models')return [model];throw Error('Unexpected API call '+url)}};
  vm.createContext(context);
  const source=fs.readFileSync('app/web/packages.js','utf8').replace(/\}\)\(\);\s*$/,'globalThis.testAPI={ps,loadPackages,uploadPackage,packageAction,renderPackages};})();');
  vm.runInContext(source,context);return {context,$,a:context.testAPI,events,listeners,calls,fileInput};
}
const submit={preventDefault(){}};

test('submission ZIP and resource downloads are primary while all legacy import IDs remain',()=>{
  const html=fs.readFileSync('app/web/index.html','utf8');
  assert.ok(html.indexOf('id="package-panel"')<html.indexOf('id="import-panel"'));
  assert.match(html,/<details class="panel" id="import-panel"><summary>/);
  for(const value of ['/api/agent-packages/developer-kit.zip','/api/agent-packages/template.zip','/api/agent-packages/rules.zip','id="json-upload"','id="json-example"','id="submission-upload"','id="confirm-import"','value="agent"'])assert.ok(html.includes(value),value);
  assert.ok(html.indexOf('/static/packages.js')>html.indexOf('/static/competition.js'));
  assert.doesNotMatch(html.match(/<form id="package-upload"[\s\S]*?<\/form>/)[0],/multiple|api_key/);
});

test('loading packages only reads lists and shows structure, rules, hash and selftest status',async()=>{
  const t=setup();await t.a.loadPackages();assert.deepEqual(t.calls.map(x=>x.url),['/agent-packages','/models']);
  for(const text of ['结构校验通过','未自检','aaaaaaaaaaaa','主办方模型','运行离线自检','自检通过后才可注册'])assert.ok(t.$('#package-list').innerHTML.includes(text),text);
  assert.match(t.$('#packages-rules').textContent,/rules-v1/);assert.match(t.$('#packages-runtime').textContent,/已就绪/);
  assert.deepEqual(t.events,[]);assert.ok(t.calls.every(c=>!c.method||c.method==='GET'));
});

test('runtime unavailable blocks even direct selftest and registration but allows ZIP upload',async()=>{
  const t=setup();t.context.api=async(url,method)=>{t.calls.push({url,method});if(url==='/models')return [model];if(url==='/agent-packages')return {packages:[{...pkg,selftest_status:'passed'}],runtime:{available:false,reason:'Docker 未安装'},rules:{}};if(url.endsWith('/upload'))return pkg;throw Error('unexpected mutation')};
  await t.a.loadPackages();await t.a.packageAction(pkg.id,'selftest');await t.a.packageAction(pkg.id,'register');
  assert.equal(t.calls.filter(c=>c.method==='POST').length,0);assert.match(t.$('#packages-runtime').textContent,/Docker 未安装/);assert.match(t.$('#packages-status').textContent,/已阻止/);
  assert.equal(t.$('#package-upload-button').disabled,false);t.$('#package-upload').file={name:'submission.zip'};await t.a.uploadPackage(submit);
  assert.equal(t.calls.filter(c=>c.url.endsWith('/upload')).length,1);assert.match(t.$('#packages-status').textContent,/上传成功.*运行环境尚未就绪/);assert.doesNotMatch(t.$('#packages-status').textContent,/请点击/);
});

test('upload validates a single ZIP and duplicate submits issue one request without automatic selftest',async()=>{
  const t=setup();await t.a.loadPackages();t.calls.length=0;
  t.$('#package-upload').file={name:'credentials.json'};await t.a.uploadPackage(submit);assert.equal(t.calls.length,0);
  let resolve;const get=t.context.api;t.context.api=(url,method,body)=>url.endsWith('/upload')?(t.calls.push({url,method,body}),new Promise(r=>resolve=r)):get(url,method,body);
  t.$('#package-upload').file={name:'submission.zip'};const first=t.a.uploadPackage(submit);await t.a.uploadPackage(submit);
  assert.equal(t.$('#package-upload-button').disabled,true);assert.equal(t.fileInput.disabled,true);assert.equal(t.calls.filter(c=>c.method==='POST').length,1);
  resolve(pkg);await first;assert.equal(t.$('#package-upload-button').disabled,false);assert.equal(t.fileInput.disabled,false);assert.deepEqual(t.events,['wargame:packages-updated']);
  assert.equal(t.calls.some(c=>c.url.endsWith('/selftest')),false);
});

test('selftest is explicit, uncharged, duplicate-safe and reports failure details',async()=>{
  const t=setup();await t.a.loadPackages();let resolve;const get=t.context.api;t.context.api=(url,method,body)=>url.endsWith('/selftest')?(t.calls.push({url,method,body}),new Promise(r=>resolve=r)):get(url,method,body);
  const first=t.a.packageAction(pkg.id,'selftest');await t.a.packageAction(pkg.id,'selftest');assert.equal(t.calls.filter(c=>c.method==='POST').length,1);
  assert.match(t.$('#packages-status').textContent,/模拟模型，不产生付费调用/);resolve({ok:false,detail:'answer 字段无效'});await first;
  assert.match(t.$('#packages-status').textContent,/自检未通过.*answer/);assert.equal(t.a.ps.busy,false);assert.deepEqual(t.events,['wargame:packages-updated']);
});

test('register requires a passed selftest and credentialed platform model and sends only its config ID',async()=>{
  const t=setup();await t.a.loadPackages();await t.a.packageAction(pkg.id,'register');assert.match(t.$('#packages-status').textContent,/先通过离线自检/);
  t.a.ps.packages=[{...pkg,selftest_status:'passed'}];await t.a.packageAction(pkg.id,'register');assert.match(t.$('#packages-status').textContent,/请选择已配置凭据/);
  t.a.ps.models.push({id:'mock',provider:'mock',has_key:true});t.a.ps.modelChoices.set(pkg.id,'mock');await t.a.packageAction(pkg.id,'register');assert.equal(t.calls.filter(c=>c.method==='POST').length,0);
  t.a.ps.modelChoices.set(pkg.id,model.id);const get=t.context.api;t.context.api=async(url,method,body)=>{if(url.endsWith('/register')){t.calls.push({url,method,body});return {submission_id:'registered'}}return get(url,method,body)};
  await t.a.packageAction(pkg.id,'register');const request=t.calls.find(c=>c.url.endsWith('/register'));
  assert.deepEqual(JSON.parse(JSON.stringify(request.body)),{model_id:model.id});assert.match(t.$('#packages-status').textContent,/已注册参赛/);assert.deepEqual(t.events,['wargame:packages-updated']);
});

test('registered packages retain their bound model and cannot be registered again',async()=>{
  const t=setup();await t.a.loadPackages();t.a.ps.packages=[{...pkg,selftest_status:'passed',submission_id:'registered',model_id:model.id}];t.a.renderPackages();
  assert.match(t.$('#package-list').innerHTML,/注册后绑定已冻结/);assert.doesNotMatch(t.$('#package-list').innerHTML,/data-package-register=/);
  await t.a.packageAction(pkg.id,'register');assert.equal(t.calls.filter(c=>c.method==='POST').length,0);
});

test('loading failures block actions, stale responses are discarded, and upload errors unlock controls',async()=>{
  const t=setup();t.context.api=async()=>{throw Error('offline')};await t.a.loadPackages();assert.match(t.$('#packages-status').textContent,/加载失败.*offline/);assert.equal(t.a.ps.loaded,false);
  t.$('#package-upload').file={name:'submission.zip'};await t.a.uploadPackage(submit);assert.match(t.$('#packages-status').textContent,/上传失败.*offline/);assert.equal(t.fileInput.disabled,false);
  const resolves=[];t.context.api=url=>url==='/models'?Promise.resolve([model]):new Promise(resolve=>resolves.push(resolve));
  const first=t.a.loadPackages(),second=t.a.loadPackages();resolves[1]({packages:[{...pkg,version:'new'}],runtime,rules:{}});await second;resolves[0]({packages:[{...pkg,version:'old'}],runtime:{available:false},rules:{}});await first;
  assert.equal(t.a.ps.packages[0].version,'new');assert.equal(t.a.ps.runtime.available,true);
});

test('package labels, details and model names are escaped and mock or uncredentialed models cannot register',async()=>{
  const t=setup();await t.a.loadPackages();t.a.ps.packages=[{...pkg,display_name:'<img onerror=1>',selftest_detail:'<script>alert(1)</script>',selftest_status:'passed'}];
  t.a.ps.models=[{...model,name:'<svg onload=1>',has_key:false},{id:'mock',name:'hidden mock',provider:'mock',has_key:true}];t.a.renderPackages();
  const html=t.$('#package-list').innerHTML;assert.match(html,/&lt;img onerror/);assert.match(html,/&lt;script&gt;/);assert.match(html,/&lt;svg onload/);assert.match(html,/缺少凭据/);assert.doesNotMatch(html,/<script>|hidden mock/);
});

function competitionSetup(){
  const nodes=new Map(),listeners=new Map();
  const $=id=>{if(!nodes.has(id))nodes.set(id,{value:'',textContent:'',innerHTML:'',disabled:false,checked:false,querySelectorAll(){return []},setCustomValidity(text){this.validationMessage=text}});return nodes.get(id)};
  const fields=Object.fromEntries(['name','mode','calls','early_stop','concurrency'].map(name=>[name,$('field-'+name)]));fields.mode.value='self_refine';fields.calls.value='3';fields.concurrency.value='4';fields.concurrency.options=[1,2,4,8,16].map(value=>({value:String(value)}));
  $('#batch-form').elements=fields;
  const context={$,crypto,URLSearchParams,Set,labels:{},state:{settings:{competition:{max_calls_per_question:5}}},e:escape,table:(_,rows)=>JSON.stringify(rows),action:fn=>fn,options(){},notice(){},setInterval(){},percent:String,
    sessionStorage:{getItem:()=>null,setItem(){},removeItem(){}},document:{addEventListener:(name,fn)=>listeners.set(name,fn),body:{addEventListener(){}},querySelectorAll:()=>[]},api:async()=>{throw Error('Unexpected API call')}};
  vm.createContext(context);const app=fs.readFileSync('app/web/app.js','utf8');vm.runInContext(app.slice(app.indexOf('function populateCalls('),app.indexOf('function selectPrompt(')),context);
  vm.runInContext(fs.readFileSync('app/web/competition.js','utf8').replace(/\}\)\(\);\s*$/,'globalThis.testAPI={cs,syncAgentMode,agentModeIssue,batchPayload,renderTeamSelection,renderLaunchSummary};})();'),context);
  return {context,$,fields,listeners,a:context.testAPI};
}
test('all-Agent roster selects autonomous mode with shared budget, and pending launches are unchanged',()=>{
  const t=competitionSetup();t.a.cs.submissions=[{id:'agent',submission_type:'agent'}];t.a.cs.selected=new Set(['agent']);t.a.syncAgentMode();
  assert.equal(t.fields.mode.value,'agent');assert.equal(t.fields.calls.value,'3');assert.equal(t.fields.early_stop.disabled,true);assert.match(t.$('#batch-calls-help').textContent,/所有模型调用统一计入每题预算/);
  const body=t.a.batchPayload();assert.equal(body.mode,'agent');assert.equal(body.calls,3);assert.equal(body.early_stop,false);
  t.fields.mode.value='self_refine';t.a.cs.pendingLaunch={payload:{mode:'self_refine'}};t.a.syncAgentMode();assert.equal(t.fields.mode.value,'self_refine');
});

test('mixed rosters and mismatched Agent/Prompt modes are rejected before any launch request',()=>{
  const t=competitionSetup();t.a.cs.submissions=[{id:'a',submission_type:'agent'},{id:'p'}];t.a.cs.selected=new Set(['a','p']);assert.throws(()=>t.a.batchPayload(),/需分开建立批次/);
  t.a.cs.selected=new Set(['a']);assert.throws(()=>t.a.batchPayload(),/必须使用/);
  t.fields.mode.value='agent';t.a.cs.selected=new Set(['p']);assert.throws(()=>t.a.batchPayload(),/Prompt 方案不能使用/);
  t.fields.mode.value='self_refine';assert.equal(t.a.batchPayload().mode,'self_refine');
});

test('429 help and concurrency warnings follow the selected mode without promising free Agent retries',()=>{
  const t=competitionSetup();t.a.cs.probePick=2;
  t.fields.mode.value='agent';t.fields.mode.onchange();
  assert.match(t.$('#batch-rate-limit-help').textContent,/HTTP 429.*计入每题预算.*不自动重试/);
  assert.doesNotMatch(t.$('#batch-rate-limit-help').textContent,/不占调用次数|不占.*答题时间/);
  assert.match(t.$('#launch-summary').innerHTML,/HTTP 429 计入调用预算，平台不自动重试/);
  for(const mode of ['single_pass','self_refine','majority_vote']){
    t.fields.mode.value=mode;t.fields.mode.onchange();
    assert.match(t.$('#batch-rate-limit-help').textContent,/自动等待重试，不计错、不占调用次数和答题时间/);
    assert.match(t.$('#launch-summary').innerHTML,/限流会自动等待重试/);
    assert.doesNotMatch(t.$('#launch-summary').innerHTML,/HTTP 429 计入/);
  }
  const html=fs.readFileSync('app/web/index.html','utf8');
  assert.match(html,/id="batch-rate-limit-help"/);
  assert.doesNotMatch(html.match(/id="batch-conc-help"[\s\S]*?<\/p>/)[0],/429|自动等待重试/);
});

test('packages-updated refreshes the official roster and never performs model tests',async()=>{
  const t=competitionSetup(),urls=[];t.context.api=async url=>{urls.push(url);if(url==='/submissions')return [];if(url==='/submissions/official-roster')return {submission_ids:[]};throw Error('Unexpected request')};
  await t.listeners.get('wargame:packages-updated')();assert.deepEqual(urls,['/submissions','/submissions/official-roster']);
});
