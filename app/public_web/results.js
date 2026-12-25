'use strict';

(() => {
  const el = id => document.getElementById(id);
  const dimensions = [
    ['L2_main', '态势研判'], ['L3_main', '意图推断'],
    ['L1_sub', '要素识别'], ['L2_sub', '关系推理']
  ];
  const kinds = {official: '正式', test: '测试', mock: '模拟'};
  const limit = 8;
  let rows = [];
  let scoped = [];
  let loaded = false;
  const selected = new Set();

  function element(tag, value, className) {
    const node = document.createElement(tag);
    if (value != null) node.textContent = String(value);
    if (className) node.className = className;
    return node;
  }

  function table(headers, bodyRows) {
    const node = document.createElement('table');
    const heading = node.createTHead().insertRow();
    for (const name of headers) {
      const cell = element('th', name);
      cell.scope = 'col';
      heading.append(cell);
    }
    const body = node.createTBody();
    for (const values of bodyRows) {
      const row = body.insertRow();
      for (const value of values) {
        const cell = row.insertCell();
        if (value instanceof Node) cell.append(value);
        else cell.textContent = value ?? '—';
      }
    }
    return node;
  }

  const percent = n => Number.isFinite(n) ? (n * 100).toFixed(2) + '%' : '—';
  const score = row => {
    const val = Number.isFinite(row.score) ? row.score : null;
    const cell = element('span', null, 'score-cell');
    cell.append(element('span', val !== null ? val.toFixed(2) : '—', 'table-score'));
    if (val !== null) {
      const track = element('span', null, 'score-track');
      const fill = element('span', null, 'score-fill');
      fill.style.width = Math.max(4, Math.min(100, val)).toFixed(1) + '%';
      track.append(fill);
      cell.append(track);
    }
    return cell;
  };
  const rates = row => dimensions.map(([key]) => percent(row.dimensions?.[key]?.accuracy));
  const identity = row => [row.team, row.version, row.model].filter(Boolean).join(' · ');
  const timeOrder = row => Date.parse(row.completed_at) || 0;
  const recency = (a, b) => timeOrder(b) - timeOrder(a) || a.id.localeCompare(b.id);
  const dateFormat = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  });

  // The competition publishes on Monday (Beijing); do not infer a release
  // from a run completion timestamp or include a previous week silently.
  function publicationWeek(row) {
    const instant = Date.parse(row.published_at);
    if (!Number.isFinite(instant)) return 'legacy';
    const date = new Date(instant + 8 * 3600000);
    date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);
    return date.toISOString().slice(0, 10);
  }

  function updateCycles() {
    const field = el('cycle');
    const previous = field.value;
    const weeks = [...new Set(rows.map(publicationWeek))].sort().reverse();
    const options = weeks.filter(w => w !== 'legacy').map(w => new Option(w + ' 当周', w));
    if (weeks.includes('legacy')) options.push(new Option('早期记录（未记发布时间）', 'legacy'));
    field.replaceChildren(new Option('全部周期', ''), ...options);
    if (weeks.includes(previous)) field.value = previous;
    el('group-field').hidden = !rows.length;
  }

  function cycleRows() {
    const week = el('cycle').value;
    return week ? rows.filter(row => publicationWeek(row) === week) : rows;
  }

  function updateGroups() {
    const field = el('group');
    const previous = field.value;
    const available = cycleRows().slice().sort((a, b) => Number(b.kind === 'official') - Number(a.kind === 'official'));
    const groups = [...new Set(available.map(row => row.group))];
    field.replaceChildren(...groups.map(group => new Option(group, group)));
    if (groups.includes(previous)) field.value = previous;
  }

  function checkbox(row) {
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.value = row.id;
    box.setAttribute('aria-label', '对比 ' + identity(row) + ' · ' + row.id);
    return box;
  }

  function renderScope(reset) {
    scoped = cycleRows().filter(row => row.group === el('group').value);
    const demo = rows.length > 0 && rows.every(row =>
      row.kind === 'mock' && row.group === '模拟演示' && row.id.startsWith('demo-'));
    el('standings-title').textContent = demo ? '周期排名 · 模拟演示' : '周期排名';
    el('ranking-rule').textContent = demo
      ? '仅展示模拟成绩，勾选记录可对比四维画像。'
      : '各队取组内最高正式分，同分并列。勾选记录查看画像，最多对比 8 条。';
    const ordered = scoped.filter(row => demo || row.kind === 'official')
      .sort((a, b) => b.score - a.score || recency(a, b));
    const seen = new Set();
    const leaders = ordered.filter(row => {
      if (seen.has(row.team)) return false;
      seen.add(row.team);
      return true;
    });

    const latest = ordered.reduce((ts, row) => Math.max(ts, Date.parse(row.published_at) || 0), 0);
    el('last-updated').textContent = latest ? '最近发布：' + dateFormat.format(latest) + '（北京时间）'
      : ordered.length ? '早期记录未保存发布时间' : '';
    el('load-status').classList.remove('error');
    el('load-status').textContent = leaders.length
      ? leaders.length + ' 支队伍 · ' + ordered.length + (demo ? ' 条模拟成绩' : ' 条正式成绩')
      : scoped.length ? '本组仅有测试或模拟记录' : '公开成绩';
    if (!leaders.length) {
      const box = element('div', null, 'empty-board');
      box.append(
        element('strong', scoped.length ? '当前评测组暂无正式成绩' : '首期榜单尚未发布'),
        element('p', scoped.length ? '测试和模拟成绩只在历史记录中展示。' : '主办方完成评测并发布后，可在这里查看名次和各维度得分。'),
      );
      el('ranking-table').replaceChildren(box);
    } else {
      let rank = 0;
      const items = leaders.map((row, i) => {
        if (i === 0 || row.score !== leaders[i - 1].score) rank = i + 1;
        const badge = element('span', rank, rank <= 3 ? 'rank-badge rank-' + rank : 'rank-badge');
        const team = element('span', row.team, 'team-label');
        return [checkbox(row), badge, team, row.version, score(row), ...rates(row)];
      });
      el('ranking-table').replaceChildren(table(
        ['对比', '排名', '队伍', '版本', '综合分 / 100', ...dimensions.map(d => d[1])], items
      ));
    }
    if (reset) {
      selected.clear();
      el('search').value = '';
      leaders.slice(0, demo ? 1 : 3).forEach(row => selected.add(row.id));
    }
    const available = new Set(scoped.map(row => row.id));
    for (const id of selected) if (!available.has(id)) selected.delete(id);
    el('ranking-actions').hidden = !leaders.length;
    el('history').hidden = !scoped.length;
    renderHistory();
    renderComparison();
  }

  function updateChecks() {
    for (const box of document.querySelectorAll('.table-scroll input[type=checkbox]')) {
      box.checked = selected.has(box.value);
      box.disabled = !box.checked && selected.size >= limit;
      box.closest('tr').classList.toggle('comparison-picked', box.checked);
    }
    const layout = document.querySelector('.ranking-layout');
    if (layout) layout.classList.toggle('is-single-pick', selected.size === 1);
    const guide = el('ranking-rule');
    if (guide) {
      guide.classList.toggle('guide-pill', true);
      guide.classList.toggle('is-active', selected.size >= 1);
      guide.replaceChildren();
      if (selected.size === 0) {
        guide.textContent = '点击任意行查看四维画像';
      } else if (selected.size === 1) {
        guide.append(element('span', null, 'guide-dot'), document.createTextNode('已选 1 队 · 再点任意行开始对比'));
      } else {
        guide.append(element('span', null, 'guide-dot'), document.createTextNode('已选 ' + selected.size + ' / ' + limit + ' 项对比中'));
      }
    }
    const clearInline = el('clear-selection-inline');
    if (clearInline) clearInline.hidden = selected.size < 2;
    el('jump-comparison').hidden = !selected.size;
    el('jump-comparison').textContent = selected.size === 1 ? '查看画像' : '查看对比（' + selected.size + '）';
    el('clear-selection').disabled = selected.size === 0;
    el('selection-count').textContent = '已选 ' + selected.size + ' / ' + limit;
  }

  function renderHistory() {
    const term = el('search').value.trim().toLocaleLowerCase();
    const filtered = scoped.filter(row => identity(row).toLocaleLowerCase().includes(term));
    if (!filtered.length) {
      el('history-table').replaceChildren(element('p', rows.length ? '没有符合搜索条件的评测记录。' : '暂无已发布的评测记录。', 'comparison-empty'));
      updateChecks();
      return;
    }
    const entries = filtered.map(row => {
      const box = checkbox(row);
      const timestamp = Date.parse(row.completed_at);
      const date = Number.isFinite(timestamp) ? dateFormat.format(timestamp) : '—';
      const team = element('div');
      team.append(element('strong', row.team), element('span', row.version, 'comparison-meta'));
      return [box, team, row.model, kinds[row.kind] || row.kind,
        date, row.total, percent(row.overall_accuracy), score(row)];
    });
    el('history-table').replaceChildren(table(
      ['选择', '队伍 / 版本', '模型', '类型', '完成时间（北京时间）', '题数', '总体准确率', '综合分 / 100'],
      entries
    ));
    updateChecks();
  }

  async function downloadPng(image, name, status) {
    try {
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth * 2;
      canvas.height = image.naturalHeight * 2;
      canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
      if (!blob) throw Error();
      const url = URL.createObjectURL(blob);
      const link = element('a');
      link.href = url;
      link.download = name + '.png';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    } catch {
      status.hidden = false;
      status.textContent = 'PNG 导出失败，可下载 SVG 图。';
    }
  }

  function chart(type, title, query) {
    const url = '/api/public/charts/' + type + '.svg?' + query;
    const node = element('article', null, 'comparison-chart');
    const bar = element('div', null, 'chart-head');
    const actions = element('div', null, 'row');
    const svg = element('a', '导出 SVG', 'chart-download');
    svg.href = url;
    svg.download = type + '.svg';
    const png = element('button', '导出 PNG', 'chart-download');
    png.type = 'button';
    actions.append(svg, png);
    bar.append(element('h3', title), actions);
    const image = element('img');
    image.alt = title + '，具体数值见对比明细';
    const message = element('p', '', 'warn');
    message.hidden = true;
    message.setAttribute('role', 'status');
    image.addEventListener('error', () => {
      message.hidden = false;
      message.textContent = '图表加载失败，请刷新成绩重试。';
      image.hidden = true;
      png.disabled = true;
    });
    image.src = url;
    png.addEventListener('click', () => downloadPng(image, type, message));
    node.append(bar, image, message);
    return node;
  }

  let comparisonRevision = 0;
  let activeAnims = [];
  const desktopSplit = matchMedia('(min-width: 1100px)');
  const easePush = 'cubic-bezier(0.22, 1, 0.36, 1)';

  function clearPushAnims() {
    while (activeAnims.length) {
      try { activeAnims.pop().cancel(); } catch (_) {}
    }
    const layout = document.querySelector('.ranking-layout');
    if (!layout) return;
    layout.querySelectorAll('.push-ghost-stage, .is-cmp-ghost').forEach(node => node.remove());
    const tableCard = layout.querySelector(':scope > .panel:first-child');
    const sideCard = el('comparison');
    layout.classList.remove('is-sync-anim');
    if (tableCard) {
      tableCard.style.removeProperty('width');
      tableCard.style.removeProperty('height');
      tableCard.style.removeProperty('overflow');
    }
    if (sideCard) {
      sideCard.style.removeProperty('width');
      sideCard.style.removeProperty('opacity');
    }
  }

  function makeSideGhost(sideCard, rect) {
    const ghost = sideCard.cloneNode(true);
    ghost.setAttribute('aria-hidden', 'true');
    ghost.setAttribute('inert', '');
    ghost.classList.add('is-push-ghost');
    // Remove duplicate #charts/#comparison IDs so :has(#charts:empty) only tracks the real panel
    ghost.removeAttribute('id');
    ghost.querySelectorAll('#charts').forEach(node => {
      if (!node.children.length) node.remove();
      else node.removeAttribute('id');
    });
    // Rename SVG gradient IDs so gradients keep rendering even when the real #portrait is display:none
    ghost.querySelectorAll('linearGradient[id], radialGradient[id]').forEach(def => {
      const oldId = def.id;
      const newId = oldId + '-ghost';
      def.id = newId;
      ghost.querySelectorAll(`[fill="url(#${oldId})"], [stroke="url(#${oldId})"]`).forEach(node => {
        if (node.getAttribute('fill') === `url(#${oldId})`) node.setAttribute('fill', `url(#${newId})`);
        if (node.getAttribute('stroke') === `url(#${oldId})`) node.setAttribute('stroke', `url(#${newId})`);
      });
    });
    ghost.style.width = rect.width + 'px';
    ghost.style.height = rect.height + 'px';
    return ghost;
  }

  function animateTablePadding(tableCard, fromPx, toPx, duration) {
    const cells = tableCard.querySelectorAll('#ranking-table th, #ranking-table td');
    const opts = {duration, easing: easePush, fill: 'forwards'};
    const anims = [];
    for (const cell of cells) {
      anims.push(cell.animate(
        [{paddingLeft: fromPx, paddingRight: fromPx}, {paddingLeft: toPx, paddingRight: toPx}],
        opts
      ));
    }
    return anims;
  }

  function renderPortrait(note) {
    const entry = scoped.find(row => selected.has(row.id));
    const accuracy = dimensions.map(([key]) => entry?.dimensions?.[key]?.accuracy);
    const complete = accuracy.every(Number.isFinite);
    const summary = el('portrait-summary');
    const plot = el('portrait-plot');
    // Keep reserved header space so the radar SVG stays locked at the exact same position (0 <-> 1 team)
    summary.hidden = false;
    summary.classList.toggle('is-empty', !entry);
    plot.style.visibility = 'visible';
    plot.classList.toggle('is-empty', !complete);
    el('portrait-values').querySelectorAll('tspan').forEach((value, i) => {
      value.textContent = percent(accuracy[i]);
    });
    if (!entry) {
      note.textContent = scoped.length ? '勾选成绩查看画像' : '暂无公开成绩';
      return;
    }
    note.textContent = kinds[entry.kind];
    el('portrait-team').textContent = entry.team;
    el('portrait-model').textContent = [entry.version, entry.model].filter(Boolean).join(' · ');
    el('portrait-score').textContent = Number.isFinite(entry.score) ? entry.score.toFixed(2) : '—';
    if (complete) {
      const [top, right, bottom, left] = accuracy.map(n => n * 102);
      const points = [[0, -top], [right, 0], [0, bottom], [-left, 0]];
      el('portrait-shape').setAttribute('d', 'M' + points.join(' L') + ' Z');
      plot.querySelectorAll('circle').forEach((dot, i) => {
        dot.setAttribute('cx', points[i][0]);
        dot.setAttribute('cy', points[i][1]);
      });
    }
  }

  async function renderComparison(animate = true) {
    const revision = ++comparisonRevision;
    const charts = el('charts');
    const note = el('comparison-note');
    const portrait = el('portrait');
    const layout = document.querySelector('.ranking-layout');
    const tableCard = layout ? layout.querySelector(':scope > .panel:first-child') : null;
    const sideCard = el('comparison');
    const multi = selected.size >= 2;
    const changingLayout = multi !== portrait.hidden;
    const next = multi ? buildComparison() : null;
    if (next) {
      // Keep the current plot visible until both replacement images are ready.
      await Promise.allSettled(next.plots.map(plot => plot.querySelector('img').decode()));
      if (revision !== comparisonRevision) return;
    }
    const apply = () => {
      if (revision !== comparisonRevision) return;
      portrait.hidden = multi;
      if (next) {
        note.textContent = next.caption;
        charts.replaceChildren(...next.plots, next.details);
      } else {
        charts.replaceChildren();
        renderPortrait(note);
      }
    };

    clearPushAnims();
    if (!animate || !changingLayout || !layout || !tableCard || !sideCard ||
        matchMedia('(prefers-reduced-motion: reduce)').matches) {
      apply();
      return;
    }

    if (!desktopSplit.matches) {
      apply();
      const slide = sideCard.animate(
        [{opacity: 0, transform: 'translateY(12px)'}, {opacity: 1, transform: 'translateY(0)'}],
        {duration: 240, easing: easePush}
      );
      activeAnims.push(slide);
      try { await slide.finished; } catch (_) {}
      return;
    }

    const gap = parseFloat(getComputedStyle(layout).columnGap) || 24;
    const fullW = layout.getBoundingClientRect().width;
    const duration = 500;

    if (multi) {
      // Measure before-state (2-column grid) and capture a rigid radar ghost
      const tableRect = tableCard.getBoundingClientRect();
      const sideRect = sideCard.getBoundingClientRect();
      const tableW = tableRect.width;
      const sideW = sideRect.width;
      const beforeH = tableRect.height;
      const sampleCell = tableCard.querySelector('#ranking-table th, #ranking-table td');
      const fromCellPx = sampleCell ? getComputedStyle(sampleCell).paddingLeft : '6px';

      const ghostStage = document.createElement('div');
      ghostStage.className = 'push-ghost-stage';
      ghostStage.style.height = (Math.max(beforeH, sideRect.height) + 24) + 'px';
      const radarGhost = makeSideGhost(sideCard, sideRect);
      radarGhost.style.top = '0';
      radarGhost.style.left = (tableW + gap) + 'px';
      ghostStage.append(radarGhost);

      // Switch immediately to stacked layout so top stretch & bottom unroll happen simultaneously
      apply();
      layout.append(ghostStage);
      layout.classList.add('is-sync-anim');
      const afterH = tableCard.getBoundingClientRect().height;
      const pushDist = fullW - tableW;

      const anims = [
        tableCard.animate(
          [
            {width: tableW + 'px', height: beforeH + 'px'},
            {width: fullW + 'px', height: afterH + 'px'},
          ],
          {duration, easing: easePush, fill: 'forwards'}
        ),
        ...animateTablePadding(tableCard, fromCellPx, '12px', duration),
        radarGhost.animate(
          [
            {transform: 'translateX(0px)', opacity: 1, offset: 0},
            {transform: `translateX(${(pushDist * 0.68).toFixed(1)}px)`, opacity: 1, offset: 0.6},
            {transform: `translateX(${pushDist.toFixed(1)}px)`, opacity: 0, offset: 1},
          ],
          {duration, easing: easePush, fill: 'forwards'}
        ),
        sideCard.animate(
          [
            {opacity: 0.1, transform: 'translateY(-18px)', clipPath: 'inset(-12px -24px 100% -24px)'},
            {opacity: 1, transform: 'translateY(0)', clipPath: 'inset(-12px -24px -36px -24px)'},
          ],
          {duration: 460, delay: 45, easing: easePush, fill: 'backwards'}
        ),
      ];
      tableCard.style.overflow = 'hidden';

      charts.querySelectorAll('.comparison-chart, .table-scroll').forEach((box, idx) => {
        anims.push(box.animate(
          [
            {opacity: 0, transform: 'translateY(-22px) scaleY(0.94)', clipPath: 'inset(0 0 100% 0 round 16px)'},
            {opacity: 1, transform: 'translateY(0) scaleY(1)', clipPath: 'inset(0 0 0% 0 round 16px)'},
          ],
          {duration: 420, delay: 80 + idx * 65, easing: easePush, fill: 'backwards'}
        ));
      });

      activeAnims.push(...anims);
      try { await Promise.all(anims.map(a => a.finished)); } catch (_) { return; }
      if (revision === comparisonRevision) clearPushAnims();
      return;
    }

    // Reverse (2+ -> 1/0): simultaneously retract left card, pull radar in from right, and roll comparison ghost up
    const tableRect = tableCard.getBoundingClientRect();
    const sideRect = sideCard.getBoundingClientRect();
    const beforeStackedH = tableRect.height;
    const sampleWideCell = tableCard.querySelector('#ranking-table th, #ranking-table td');
    const fromWidePx = sampleWideCell ? getComputedStyle(sampleWideCell).paddingLeft : '12px';

    const cmpGhost = makeSideGhost(sideCard, sideRect);
    cmpGhost.classList.add('is-cmp-ghost');
    cmpGhost.style.top = (beforeStackedH + gap) + 'px';

    apply();
    layout.append(cmpGhost);
    layout.classList.add('is-sync-anim');

    const targetSideW = 416;
    const targetTableW = Math.max(0, fullW - targetSideW - gap);
    const targetH = Math.max(tableCard.getBoundingClientRect().height, sideCard.getBoundingClientRect().height, 432);
    const pullDist = targetSideW + gap;

    tableCard.style.overflow = 'hidden';
    const revAnims = [
      tableCard.animate(
        [
          {width: fullW + 'px', height: beforeStackedH + 'px'},
          {width: targetTableW + 'px', height: targetH + 'px'},
        ],
        {duration: 460, easing: easePush, fill: 'forwards'}
      ),
      ...animateTablePadding(tableCard, fromWidePx, '6px', 460),
      sideCard.animate(
        [
          {transform: `translateX(${pullDist.toFixed(1)}px)`, opacity: 0, offset: 0},
          {transform: `translateX(${(pullDist * 0.55).toFixed(1)}px)`, opacity: 1, offset: 0.35},
          {transform: 'translateX(0px)', opacity: 1, offset: 1},
        ],
        {duration: 460, easing: easePush, fill: 'forwards'}
      ),
      cmpGhost.animate(
        [
          {opacity: 1, transform: 'translateY(0)', clipPath: 'inset(-12px -24px -36px -24px)'},
          {opacity: 0, transform: 'translateY(-22px)', clipPath: 'inset(-12px -24px 100% -24px)'},
        ],
        {duration: 300, easing: 'cubic-bezier(0.4, 0, 1, 1)', fill: 'forwards'}
      ),
    ];

    activeAnims.push(...revAnims);
    try { await Promise.all(revAnims.map(a => a.finished)); } catch (_) { return; }
    if (revision === comparisonRevision) clearPushAnims();
  }

  new MutationObserver(() => {
    if (selected.size >= 2) renderComparison(false);
  }).observe(document.documentElement, {attributes: true, attributeFilter: ['data-theme']});

  function buildComparison() {
    const ids = [...selected].sort();
    const query = new URLSearchParams();
    ids.forEach(id => query.append('id', id));
    if (document.documentElement.dataset.theme === 'dark') query.set('dark', 'true');
    const entries = scoped.filter(row => selected.has(row.id)).sort((a, b) => b.score - a.score || recency(a, b));
    const caption = entries.some(row => row.kind !== 'official')
      ? '含非正式记录，仅供参考。'
      : '已选 ' + entries.length + ' 条正式成绩';
    const details = element('div', null, 'table-scroll');
    const body = entries.map(row => {
      const name = element('span');
      name.append(element('span', null, 'sw comparison-color-' + ids.indexOf(row.id)),
        document.createTextNode(identity(row)));
      return [name, ...rates(row), score(row)];
    });
    details.append(element('h3', '对比明细'), table(
      ['队伍 / 版本 / 模型', ...dimensions.map(d => d[1]), '综合分 / 100'], body
    ));
    const plots = [chart('radar', '能力雷达图', query), chart('ranking', '综合分对比', query)];
    return {plots, details, caption};
  }

  async function load() {
    el('refresh').disabled = true;
    el('load-status').classList.remove('error');
    el('load-status').textContent = '正在读取评测成绩…';
    try {
      const response = await fetch('/api/public/results', {cache: 'no-store'});
      if (!response.ok) throw Error();
      const data = await response.json();
      if (!Array.isArray(data.results)) throw Error();
      rows = data.results.slice().sort(recency);
      updateCycles();
      updateGroups();
      renderScope(!loaded);
      loaded = true;
    } catch {
      el('load-status').classList.add('error');
      el('load-status').textContent = loaded ? '刷新失败，当前显示上次读取的成绩。' : '成绩加载失败，请点击“刷新榜单”重试。';
    } finally {
      el('refresh').disabled = false;
      window.dispatchEvent(new Event('situation:results-ready'));
    }
  }

  el('cycle').addEventListener('change', () => { updateGroups(); renderScope(true); });
  el('group').addEventListener('change', () => renderScope(true));
  el('search').addEventListener('input', renderHistory);
  el('refresh').addEventListener('click', load);
  el('clear-selection').addEventListener('click', () => {
    selected.clear();
    updateChecks();
    renderComparison();
  });
  const clearInline = el('clear-selection-inline');
  if (clearInline) {
    clearInline.addEventListener('click', () => {
      selected.clear();
      updateChecks();
      renderComparison();
    });
  }
  for (const id of ['ranking-table', 'history-table']) {
    const host = el(id);
    host.addEventListener('change', event => {
      const box = event.target;
      if (!(box instanceof HTMLInputElement) || box.type !== 'checkbox') return;
      if (box.checked && selected.size < limit) selected.add(box.value);
      else selected.delete(box.value);
      updateChecks();
      renderComparison();
    });
    // Cursor-following luminous glass spotlight across leaderboard & history rows
    host.addEventListener('pointermove', event => {
      const row = event.target.closest('tbody tr');
      if (!row) return;
      const rect = row.getBoundingClientRect();
      row.style.setProperty('--rx', (event.clientX - rect.left).toFixed(1) + 'px');
      row.style.setProperty('--ry', (event.clientY - rect.top).toFixed(1) + 'px');
    });
    // Allow clicking anywhere on a row (not just the tiny checkbox) to toggle selection
    host.addEventListener('click', event => {
      if (event.target.closest('input[type="checkbox"], a, button')) return;
      const row = event.target.closest('tbody tr');
      if (!row) return;
      const box = row.querySelector('input[type="checkbox"]');
      if (!box || box.disabled) return;
      box.checked = !box.checked;
      box.dispatchEvent(new Event('change', {bubbles: true}));
    });
  }
  load();
})();
