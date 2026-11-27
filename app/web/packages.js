'use strict';
(() => {
 const panel=$('#package-panel');
 if(!panel)return;
 const ps={packages:[],models:[],runtime:{available:false,reason:'尚未检查运行环境'},rules:{},modelChoices:new Map(),loaded:false,loading:false,busy:false,revision:0};
 const node=id=>$('#'+id);
 const testNames={not_run:'未自检',passed:'自检通过',failed:'自检失败'};
 const short=value=>String(value||'').slice(0,12);
 const usable=model=>model.provider!=='mock'&&model.has_key===true;
 function detailText(value){if(value==null)return '';return (typeof value==='string'?value:JSON.stringify(value)).slice(0,2000)}
 function status(message,error=false){node('packages-status').textContent=message;node('packages-status').className=error?'warn':''}
 function updateControls(){
  node('packages-refresh').disabled=ps.loading||ps.busy;
  node('package-upload-button').disabled=ps.busy;
  node('package-upload').querySelectorAll('input').forEach(input=>input.disabled=ps.busy);
 }
 function modelId(pkg){return pkg.model_id||ps.modelChoices.get(pkg.id)||''}
 function renderPackages(){
  const blocked=!ps.loaded||!ps.runtime.available;
  node('packages-runtime').className=blocked?'package-runtime-blocked':'package-runtime-ok';
  node('packages-runtime').textContent=blocked?'程序运行环境不可用：'+(ps.runtime.reason||'请安装或启用运行环境后刷新')+'。可以上传 ZIP；自检与注册暂不可用。':'程序运行环境已就绪'+(ps.runtime.image?' · '+ps.runtime.image:'')+'。请逐个点击自检，不会自动运行参赛程序。';
  node('packages-rules').textContent=ps.rules.version?'规则版本 '+ps.rules.version+' · SHA-256 '+ps.rules.sha256:'';
  if(!ps.packages.length){node('package-list').innerHTML='<p>'+ (ps.loading?'正在读取参赛程序…':ps.loaded?'暂无参赛程序，请先上传 submission.zip。':'列表尚未加载，请刷新重试。')+'</p>';updateControls();return}
  node('package-list').innerHTML=table(['参赛程序 / 版本','结构检查','离线自检','绑定平台模型','操作'],ps.packages.map(pkg=>{
   const id=e(pkg.id),locked=ps.busy||ps.loading,registered=!!pkg.submission_id,selected=modelId(pkg),passed=pkg.selftest_status==='passed';
   const model=ps.models.find(item=>item.id===selected),options='<option value="">请选择平台模型</option>'+ps.models.filter(m=>m.provider!=='mock').map(m=>'<option value="'+e(m.id)+'"'+(selected===m.id?' selected':'')+(!usable(m)?' disabled':'')+'>'+e(m.name+' · '+m.model_id+(!usable(m)?'（缺少凭据）':''))+'</option>').join('');
   const binding=registered?'<strong>'+e(model?model.name+' · '+model.model_id:selected||'已绑定')+'</strong><span class="package-meta">注册后绑定已冻结</span>':'<select data-package-model="'+id+'" aria-label="'+e((pkg.display_name||pkg.name)+' 绑定模型')+'"'+(locked?' disabled':'')+'>'+options+'</select>'+(ps.models.some(usable)?'':'<span class="package-meta">请先在“模型配置”保存真实模型与凭据，再刷新列表。</span>');
   return [e(pkg.display_name||pkg.name)+'<span class="package-meta">版本 '+e(pkg.version)+' · '+e(pkg.name)+'</span><span class="package-meta">SHA-256 '+e(short(pkg.sha256))+' · '+e(pkg.created_at||'')+'</span>',
    '<span class="status status-green">结构校验通过</span>',
    '<span class="status status-'+(passed?'green':pkg.selftest_status==='failed'?'red':'gray')+'">'+e(testNames[pkg.selftest_status]||'未自检')+'</span>'+(pkg.selftest_detail?'<details><summary>自检详情</summary><pre>'+e(detailText(pkg.selftest_detail))+'</pre></details>':''),
    binding,
    '<button type="button" class="secondary" data-package-selftest="'+id+'"'+(locked||blocked?' disabled':'')+'>'+(pkg.selftest_status==='not_run'?'运行离线自检':'重新自检')+'</button> '+(registered?'<span class="status status-green">已注册参赛</span>':'<button type="button" data-package-register="'+id+'"'+(locked||blocked||!passed||!model||!usable(model)?' disabled':'')+'>注册参赛</button>')+(registered?'<span class="package-meta">方案 '+e(short(pkg.submission_id))+'</span>':!passed?'<span class="package-meta">自检通过后才可注册</span>':'')];
  }));
  updateControls();
 }
 async function loadPackages(){
  const revision=++ps.revision;ps.loading=true;updateControls();
  try{
   const [data,models]=await Promise.all([api('/agent-packages'),api('/models')]);
   if(revision!==ps.revision)return false;
   if(!Array.isArray(data.packages)||!Array.isArray(models))throw Error('程序列表或模型列表格式异常');
   ps.packages=data.packages;ps.models=models;ps.runtime=data.runtime||{available:false,reason:'未返回运行环境状态'};ps.rules=data.rules||{};ps.loaded=true;
   for(const [id,choice] of ps.modelChoices)if(!ps.packages.some(p=>p.id===id)||!ps.models.some(m=>m.id===choice&&usable(m)))ps.modelChoices.delete(id);
   return true;
  }catch(err){
   if(revision!==ps.revision)return false;
   ps.loaded=false;ps.runtime={available:false,reason:'无法检查运行环境'};
   status('加载失败：'+err.message+'。可上传文件，稍后刷新以核对列表和运行环境。',true);return false;
  }finally{if(revision===ps.revision){ps.loading=false;renderPackages()}}
 }
 function changed(){document.dispatchEvent(new CustomEvent('wargame:packages-updated'))}
 async function uploadPackage(ev){
  ev.preventDefault();if(ps.busy)return;
  const form=node('package-upload'),data=new FormData(form),file=data.get('file');
  if(!file||!file.name||!file.name.toLowerCase().endsWith('.zip')){status('请选择一个 submission.zip 文件。',true);return}
  ps.busy=true;ps.revision++;ps.loading=false;renderPackages();status('正在上传并检查 ZIP 结构…');
  try{
   const pkg=await api('/agent-packages/upload','POST',data);form.reset();changed();
   const refreshed=await loadPackages();
   if(refreshed)status('上传成功：'+(pkg.display_name||pkg.name)+' · '+pkg.version+'。结构检查通过；'+(ps.runtime.available?'请点击“运行离线自检”。':'运行环境尚未就绪，请按上方提示处理后刷新，再运行离线自检。'));
  }catch(err){status('上传失败：'+err.message,true)}
  finally{ps.busy=false;renderPackages()}
 }
 async function packageAction(id,actionName){
  if(ps.busy||ps.loading)return;
  const pkg=ps.packages.find(item=>item.id===id);
  if(!pkg){status('程序记录已失效，请刷新列表。',true);return}
  if(!ps.loaded||!ps.runtime.available){status('运行环境不可用：'+(ps.runtime.reason||'请检查运行环境')+'。自检与注册已阻止。',true);return}
  if(!['selftest','register'].includes(actionName))return;
  const selected=modelId(pkg),model=ps.models.find(item=>item.id===selected);
  if(actionName==='register'){
   if(pkg.submission_id){status('该程序已注册，请在下方参赛名单选择对应版本。');return}
   if(pkg.selftest_status!=='passed'){status('请先通过离线自检，再注册参赛。',true);return}
   if(!model||!usable(model)){status('请选择已配置凭据的真实平台模型；ZIP 中不能提供密钥。',true);return}
  }
  ps.busy=true;ps.revision++;renderPackages();status(actionName==='selftest'?'正在运行离线自检，使用模拟模型，不产生付费调用…':'正在绑定平台模型并注册参赛…');
  try{
   const result=await api('/agent-packages/'+encodeURIComponent(id)+'/'+actionName,'POST',actionName==='register'?{model_id:selected}:undefined);
   changed();const refreshed=await loadPackages();
   if(refreshed)status(actionName==='register'?'已注册参赛，请在下方名单核对版本；正式比赛选择“参赛程序自主流程”。':(result.ok?'离线自检通过。可选择平台模型并注册参赛。':'离线自检未通过：'+detailText(result.detail||'请查看列表中的自检详情。')),actionName==='selftest'&&!result.ok);
  }catch(err){status((actionName==='register'?'注册失败：':'自检失败：')+err.message,true)}
  finally{ps.busy=false;renderPackages()}
 }
 node('packages-refresh').onclick=()=>{if(!ps.busy){status('正在刷新列表…');return loadPackages().then(ok=>{if(ok)status('列表已刷新。')})}};
 node('package-upload').onsubmit=uploadPackage;
 node('package-list').onchange=ev=>{const target=ev.target;if(target.dataset.packageModel!==undefined&&!ps.busy&&!ps.loading){ps.modelChoices.set(target.dataset.packageModel,target.value);renderPackages()}};
 node('package-list').onclick=ev=>{const button=ev.target.closest('button');if(!button)return;if(button.dataset.packageSelftest)return packageAction(button.dataset.packageSelftest,'selftest');if(button.dataset.packageRegister)return packageAction(button.dataset.packageRegister,'register')};
 document.addEventListener('wargame:tab',ev=>{if(ev.detail==='submissions'&&!ps.busy&&!ps.loading)loadPackages()});
 if(state.tab==='submissions')loadPackages();
})();
