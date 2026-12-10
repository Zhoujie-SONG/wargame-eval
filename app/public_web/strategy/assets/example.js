(() => {
  'use strict';
  const data = window.StrategyExampleData;
  const tasks = new Map(data.tasks.map(task => [task.type, task]));
  const $ = id => document.getElementById(id);
  const dialog = $('example-dialog');
  const mapDialog = $('map-dialog');
  const silentClose = new Set();
  let returnHash = '';
  let lastTrigger = null;

  function escapeHTML(value) {
    return String(value).replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  }
  function inline(value) {
    return escapeHTML(value).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  }
  function markdown(value) {
    const lines = String(value).split(/\r?\n/);
    const out = [];
    for (let i = 0; i < lines.length;) {
      const line = lines[i];
      if (!line.trim()) { i++; continue; }
      if (/^```/.test(line.trim())) {
        const code = [];
        for (i++; i < lines.length && !/^```/.test(lines[i].trim()); i++) code.push(lines[i]);
        if (i < lines.length) i++;
        out.push('<pre><code>' + escapeHTML(code.join('\n')) + '</code></pre>');
        continue;
      }
      const heading = /^(#{1,6})\s+(.+)$/.exec(line);
      if (heading) {
        const level = heading[1].length < 3 ? 3 : 4;
        out.push('<h' + level + '>' + inline(heading[2]) + '</h' + level + '>');
        i++; continue;
      }
      if (line.trim().startsWith('|')) {
        const rows = [];
        while (i < lines.length && lines[i].trim().startsWith('|')) {
          rows.push(lines[i].trim().replace(/^\||\|$/g, '').split('|').map(cell => cell.trim())); i++;
        }
        const table = rows.filter(row => !row.every(cell => /^:?-{2,}:?$/.test(cell)));
        out.push('<div class="example-table-scroll"><table><thead><tr>' + table.shift().map(cell => '<th>' + inline(cell) + '</th>').join('') + '</tr></thead><tbody>' + table.map(row => '<tr>' + row.map(cell => '<td>' + inline(cell) + '</td>').join('') + '</tr>').join('') + '</tbody></table></div>');
        continue;
      }
      const paragraph = [line];
      for (i++; i < lines.length && lines[i].trim() && !/^(#{1,6}\s|```|\|)/.test(lines[i]); i++) paragraph.push(lines[i]);
      out.push('<p>' + paragraph.map(inline).join('<br>') + '</p>');
    }
    return out.join('');
  }
  function questionHTML(task) {
    const prompt = task.prompt.replace(/^# [^\n]+\n+/, '');
    const rules = /^## 庙算游戏规则\s*$/m.exec(prompt);
    if (!rules) return markdown(prompt);
    const end = prompt.lastIndexOf('## 作答要求');
    const suffix = end > rules.index ? prompt.slice(end) : '';
    const ruleText = prompt.slice(rules.index, end > rules.index ? end : undefined);
    return markdown(prompt.slice(0, rules.index)) + markdown(suffix) + '<details class="example-rules"><summary>展开本题完整规则</summary>' + markdown(ruleText) + '</details>';
  }
  function showView(view, focus = false) {
    ['question','answer'].forEach(name => {
      const selected = name === view;
      $('example-tab-' + name).setAttribute('aria-selected', String(selected));
      $('example-tab-' + name).tabIndex = selected ? 0 : -1;
      $('example-' + name + '-panel').hidden = !selected;
    });
    dialog.scrollTop = 0;
    if (focus) $('example-tab-' + view).focus();
  }
  function closeForRoute(target) {
    if (!target.open) return;
    silentClose.add(target);
    target.close();
  }
  function remember(trigger) {
    if (!dialog.open && !mapDialog.open) {
      returnHash = location.hash.startsWith('#example') ? '' : location.hash;
      lastTrigger = trigger || document.activeElement;
    }
  }
  function openTask(type, trigger, changeRoute = true) {
    const task = tasks.get(type);
    if (!task) return;
    remember(trigger);
    if (changeRoute && location.hash !== '#example/' + type) history.pushState(null, '', '#example/' + type);
    closeForRoute(mapDialog);
    $('example-title').textContent = task.title;
    $('example-question-content').innerHTML = questionHTML(task);
    $('example-answer').textContent = task.answerText;
    $('example-format').textContent = task.answerFormat;
    const explanation = $('example-explanation');
    explanation.replaceChildren();
    task.explanationText.split(/\n{2,}/).forEach(value => {
      const p = document.createElement('p'); p.textContent = value; explanation.append(p);
    });
    document.querySelectorAll('.example-type-nav [data-example-type]').forEach(link => {
      if (link.dataset.exampleType === type) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    });
    showView('question');
    if (!dialog.open) dialog.showModal();
    document.body.classList.add('example-open');
    $('example-tab-question').focus({preventScroll:true});
  }
  function openMap(trigger, changeRoute = true) {
    remember(trigger);
    if (changeRoute && location.hash !== '#example-map') history.pushState(null, '', '#example-map');
    closeForRoute(dialog);
    if (!mapDialog.open) mapDialog.showModal();
    document.body.classList.add('example-open');
  }
  function closed(target) {
    if (silentClose.delete(target)) return;
    if (!dialog.open && !mapDialog.open) document.body.classList.remove('example-open');
    if (location.hash.startsWith('#example')) history.replaceState(null, '', returnHash || location.pathname + location.search);
    if (lastTrigger && lastTrigger.isConnected) lastTrigger.focus({preventScroll:true});
  }
  function syncRoute() {
    const type = location.hash.startsWith('#example/') ? location.hash.slice(9) : null;
    if (type && tasks.has(type)) { openTask(type, null, false); return; }
    if (location.hash === '#example-map') { openMap(null, false); return; }
    closeForRoute(dialog); closeForRoute(mapDialog);
    document.body.classList.remove('example-open');
  }
  document.querySelectorAll('[data-example-type]').forEach(link => link.addEventListener('click', event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault(); openTask(link.dataset.exampleType, link);
  }));
  document.querySelectorAll('[data-map-open]').forEach(link => link.addEventListener('click', event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault(); openMap(link);
  }));
  document.querySelectorAll('[data-example-view]').forEach(button => button.addEventListener('click', () => showView(button.dataset.exampleView)));
  document.querySelector('.example-view-tabs').addEventListener('keydown', event => {
    if (!['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) return;
    event.preventDefault();
    const view = event.key === 'Home' ? 'question' : event.key === 'End' ? 'answer' : $('example-question-panel').hidden ? 'question' : 'answer';
    showView(view, true);
  });
  document.querySelector('[data-close-example]').addEventListener('click', () => dialog.close());
  document.querySelector('[data-close-map]').addEventListener('click', () => mapDialog.close());
  [dialog,mapDialog].forEach(target => {
    target.addEventListener('close', () => closed(target));
    target.addEventListener('click', event => {
      if (event.target !== target) return;
      const rect = target.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) target.close();
    });
  });
  window.addEventListener('popstate', syncRoute);
  window.addEventListener('hashchange', syncRoute);
  window.StrategyExample = Object.freeze({openTask,openMap,syncRoute});
  syncRoute();
})();
