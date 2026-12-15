(() => {
  'use strict';
  const release = window.StrategyRelease;
  const $ = id => document.getElementById(id);
  $('current-size').textContent = release.count;
  document.querySelectorAll('[data-release-count]').forEach(element => {
    element.textContent = release.count;
  });
  document.querySelectorAll('[data-submission-deadline]').forEach(element => {
    element.textContent = $('submission-deadline').textContent;
  });
  const downloadURL = release.url;
  document.querySelectorAll('[data-download]').forEach(link => {
    link.href = downloadURL;
    link.download = release.filename;
  });
  window.StrategyGuide.renderGuide($('guide-content'));
  window.StrategyGuide.renderScoring($('scoring-content'));
  const developmentIcons = ['settings-2','code-xml','play','package'];
  document.querySelectorAll('.step-mark').forEach((marker,index) => {
    marker.replaceChildren(window.StrategyIcons.create(developmentIcons[index]));
  });
  window.StrategyIcons.decorate();
  const ids=['overview','guide','check'];
  function show(id,scroll=false) {
    if (!ids.includes(id)) id='overview';
    ids.forEach(key=>{
      $('tab-'+key).setAttribute('aria-selected',String(key===id));
      $('tab-'+key).tabIndex=key===id ? 0 : -1;
      $('pane-'+key).hidden=key!==id;
    });
    $('overview-hero').hidden = id !== 'overview';
    if (id === 'check') window.StrategyPackageCheck.enter();
    if(scroll) window.scrollTo({top:0,behavior:'instant'});
  }
  document.querySelectorAll('[data-to]').forEach(link=>link.addEventListener('click',event=>{
    event.preventDefault();const id=link.dataset.to;
    if(location.hash!=='#'+id) history.pushState(null,'','#'+id);
    show(id,true); if(link.tagName==='A') $('tab-'+id).focus({preventScroll:true});
  }));
  document.querySelector('.tabs').addEventListener('keydown',event=>{
    const keyMap={ArrowLeft:-1,ArrowRight:1};
    if(!(event.key in keyMap) && event.key!=='Home' && event.key!=='End')return;
    event.preventDefault();
    const idx=ids.indexOf(event.target.dataset.to);
    const next=event.key==='Home'?0:event.key==='End'?ids.length-1:(idx+keyMap[event.key]+ids.length)%ids.length;
    $('tab-'+ids[next]).click();$('tab-'+ids[next]).focus();
  });
  window.addEventListener('popstate',()=>show(location.hash.slice(1)));
  window.addEventListener('hashchange',()=>show(location.hash.slice(1)));
  show(location.hash.slice(1));
})();
