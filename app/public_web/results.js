'use strict';

(() => {
  const el = id => document.getElementById(id);
  const dimensions = [
    ['L2_main', 'L2 主问题'], ['L3_main', 'L3 主问题'],
    ['L1_sub', 'L1 子问题'], ['L2_sub', 'L2 子问题']
  ];
  const kinds = {official: '正式', test: '测试', mock: '模拟'};
  const limit = 8;
  let rows = [];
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
  const score = row => element('span', Number.isFinite(row.score) ? row.score.toFixed(2) : '—', 'table-score');
  const rates = row => dimensions.map(([key]) => percent(row.dimensions?.[key]?.accuracy));
  const identity = row => [row.team, row.version, row.model].filter(Boolean).join(' · ');
  const timeOrder = row => Date.parse(row.completed_at) || 0;
  const recency = (a, b) => timeOrder(b) - timeOrder(a) || a.id.localeCompare(b.id);
  const dateFormat = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  });

  function renderRankings() {
    const group = el('group').value;
    const ordered = rows.filter(row => row.kind === 'official' && row.group === group)
      .sort((a, b) => b.score - a.score || recency(a, b));
    const seen = new Set();
    const leaders = ordered.filter(row => {
      if (seen.has(row.team)) return false;
      seen.add(row.team);
      return true;
    });
    if (!leaders.length) {
      const box = element('div', null, 'empty-board');
      box.append(
        element('strong', '首期周期榜单将于每周一统一更新'),
        element('p', '主办方在内部隔离环境完成当周有效提交代码的统一评测后，将结果上传发布至此处。'),
      );
      el('ranking-table').replaceChildren(box);
      return;
    }
    let rank = 0;
    const items = leaders.map((row, i) => {
      if (i === 0 || row.score !== leaders[i - 1].score) rank = i + 1;
      return [rank, row.team, row.version, score(row), ...rates(row)];
    });
    el('ranking-table').replaceChildren(table(
      ['排名', '队伍', '版本', '综合分 / 100', ...dimensions.map(d => d[1])],
      items
    ));
  }

  function updateGroups() {
    const select = el('group');
    const previous = select.value;
    const groups = [...new Set(rows.filter(row => row.kind === 'official').map(row => row.group))];
    select.replaceChildren(...groups.map(group => new Option(group, group)));
    if (groups.includes(previous)) select.value = previous;
    el('group-field').hidden = groups.length === 0;
  }

  function updateChecks() {
    for (const box of el('history-table').querySelectorAll('input[type=checkbox]')) {
      box.checked = selected.has(box.value);
      box.disabled = !box.checked && selected.size >= limit;
      box.closest('tr').classList.toggle('comparison-picked', box.checked);
    }
    el('clear-selection').disabled = selected.size === 0;
    el('selection-count').textContent = '已选 ' + selected.size + ' / ' + limit;
  }

  function renderHistory() {
    const term = el('search').value.trim().toLocaleLowerCase();
    const filtered = rows.filter(row => identity(row).toLocaleLowerCase().includes(term));
    if (!filtered.length) {
      el('history-table').replaceChildren(element('p', rows.length ? '没有符合搜索条件的评测记录。' : '暂无已发布的评测记录。', 'comparison-empty'));
      updateChecks();
      return;
    }
    const entries = filtered.map(row => {
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.value = row.id;
      box.setAttribute('aria-label', '对比 ' + identity(row));
      const timestamp = Date.parse(row.completed_at);
      const date = Number.isFinite(timestamp) ? dateFormat.format(timestamp) : '—';
      const team = element('div');
      team.append(element('strong', row.team), element('span', row.version, 'comparison-meta'));
      return [box, team, row.model, row.group, kinds[row.kind] || row.kind,
        date, row.total, percent(row.overall_accuracy), score(row)];
    });
    el('history-table').replaceChildren(table(
      ['选择', '队伍 / 版本', '模型', '评测组', '类型', '完成时间（北京时间）', '题数', '总体准确率', '综合分 / 100'],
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

  function renderComparison() {
    const charts = el('charts');
    const note = el('comparison-note');
    charts.replaceChildren();
    if (selected.size < 2) {
      note.textContent = '请选择至少 2 条评测记录。';
      return;
    }
    const ids = [...selected].sort();
    const query = new URLSearchParams();
    ids.forEach(id => query.append('id', id));
    const entries = rows.filter(row => selected.has(row.id)).sort((a, b) => b.score - a.score || recency(a, b));
    const mixedGroups = new Set(entries.map(row => row.group)).size > 1;
    note.textContent = mixedGroups
      ? '所选记录来自不同评测组，图表仅供参考。选手排行榜按各组正式成绩计算。'
      : '图表比较所选 ' + entries.length + ' 条评测记录。';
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
    charts.append(chart('radar', '能力雷达图', query), chart('ranking', '综合分对比', query), details);
  }

  async function load() {
    el('refresh').disabled = true;
    el('load-status').textContent = '正在读取评测成绩…';
    try {
      const response = await fetch('/api/public/results', {cache: 'no-store'});
      if (!response.ok) throw Error();
      const data = await response.json();
      if (!Array.isArray(data.results)) throw Error();
      rows = data.results.slice().sort(recency);
      const available = new Set(rows.map(row => row.id));
      for (const id of selected) if (!available.has(id)) selected.delete(id);
      updateGroups();
      if (!loaded && rows.length) {
        const group = el('group').value || rows[0].group;
        rows.filter(row => row.group === group).slice(0, 3).forEach(row => selected.add(row.id));
      }
      loaded = true;
      renderRankings();
      renderHistory();
      renderComparison();
      el('ranking').hidden = false;
      el('history').hidden = rows.length === 0;
      el('comparison').hidden = rows.length < 2;
      const lastUpdated = el('last-updated');
      if (lastUpdated) {
        const latestTs = rows.length ? Date.parse(rows[0].completed_at) : NaN;
        lastUpdated.textContent = Number.isFinite(latestTs)
          ? '最近更新：' + dateFormat.format(latestTs)
          : '等待首期周一发榜';
      }
      el('load-status').textContent = rows.length
        ? '已发布 ' + rows.length + ' 条评测记录（同组取各队最高正式分，同分并列）。'
        : '当前暂无已发布的周期榜单，每周一更新。';
    } catch {
      el('load-status').textContent = loaded ? '刷新失败，当前显示上一次读取的成绩。' : '成绩加载失败，请点击“刷新成绩”重试。';
    } finally {
      el('refresh').disabled = false;
    }
  }

  el('group').addEventListener('change', renderRankings);
  el('search').addEventListener('input', renderHistory);
  el('refresh').addEventListener('click', load);
  el('clear-selection').addEventListener('click', () => {
    selected.clear();
    updateChecks();
    renderComparison();
  });
  el('history-table').addEventListener('change', event => {
    const box = event.target;
    if (!(box instanceof HTMLInputElement) || box.type !== 'checkbox') return;
    if (box.checked && selected.size < limit) selected.add(box.value);
    else selected.delete(box.value);
    updateChecks();
    renderComparison();
  });
  load();
})();
