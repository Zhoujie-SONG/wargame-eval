(() => {
  'use strict';

  const form = document.getElementById('package-check-form');
  const input = document.getElementById('package-file');
  const drop = document.getElementById('package-drop');
  const submit = document.getElementById('check-package');
  const service = document.getElementById('check-service');
  const detail = document.getElementById('check-service-detail');
  const selected = document.getElementById('selected-package');
  const result = document.getElementById('check-result');
  let file = null;
  let ready = false;
  let loading = false;
  let busy = false;
  let maxBytes = 20 * 1024 * 1024;

  function updateButton() {
    submit.disabled = !ready || !file || busy || file.size === 0 || file.size > maxBytes;
    input.disabled = busy;
  }

  function chooseFile(next) {
    if (busy) return;
    file = next;
    result.hidden = true;
    selected.textContent = file
      ? `${file.name} · ${(file.size / 1024).toFixed(1)} KiB`
      : '尚未选择文件';
    if (file && file.size === 0) selected.textContent += ' · 文件为空，请重新打包';
    if (file && file.size > maxBytes) selected.textContent += ` · 文件超过 ${maxBytes / 1024 / 1024} MiB`;
    updateButton();
  }

  async function enter() {
    if (ready || loading) return;
    if (document.documentElement.dataset.staticSite === '1') {
      service.textContent = '静态站点暂不支持在线检测';
      detail.textContent = '请下载上方练习包，并在本地运行 pack_agent.py 完成源码打包与结构自检。';
      updateButton();
      return;
    }
    if (location.protocol === 'file:') {
      service.textContent = '离线预览不支持检测';
      detail.replaceChildren();
      const link = document.createElement('a');
      link.href = 'http://127.0.0.1:8791/#check';
      link.className = 'text-link';
      link.textContent = '打开本地检测页 →';
      detail.append(link);
      return;
    }
    loading = true;
    try {
      const response = await fetch('/api/participant/check/status', {cache: 'no-store'});
      if (!response.ok) throw new Error();
      const data = await response.json();
      if (data.available !== true || data.check_kind !== 'structure') {
        throw new Error();
      }
      ready = true;
      maxBytes = data.max_archive_bytes;
      document.getElementById('check-size-limit').textContent = `${maxBytes / 1024 / 1024} MiB`;
      service.textContent = '检测服务已就绪';
      service.classList.add('ready');
      detail.textContent = '仅检测源码包结构，不运行你的程序。';
    } catch {
      service.textContent = '检测服务暂时不可用';
      detail.textContent = '请稍后刷新页面重试。';
    } finally {
      loading = false;
      updateButton();
    }
  }

  function textElement(tag, text, className) {
    const element = document.createElement(tag);
    element.textContent = text;
    if (className) element.className = className;
    return element;
  }

  function showResult(report) {
    result.replaceChildren();
    result.hidden = false;
    result.classList.toggle('is-rejected', !report.accepted);
    result.append(textElement('h3', report.accepted ? '源码包检测通过' : '源码包未通过检测'));
    if (!report.accepted) result.append(textElement('p', report.message));
    if (report.accepted) {
      result.append(textElement('p', `${report.file_count} 个源码文件 · 解压后 ${(report.total_bytes / 1024).toFixed(1)} KiB`));
    }
    const list = document.createElement('ul');
    for (const check of report.checks) {
      const item = document.createElement('li');
      item.append(textElement('strong', check.label));
      item.append(textElement('span', check.pass === true ? '通过' : check.pass === false ? '需修改' : '未检测'));
      list.append(item);
    }
    result.append(list);
    if (report.archive_sha256) {
      result.append(textElement('p', `文件校验值（SHA-256）  ${report.archive_sha256}`, 'hash'));
    }
    if (report.accepted) {
      const email = document.getElementById('submission-email');
      const deadline = document.getElementById('submission-deadline');
      const emailHref = email ? email.getAttribute('href') : '';
      const emailText = email ? email.textContent.trim() : '';
      const deadlineText = deadline ? deadline.textContent.trim() : '';
      const followup = textElement('p', '', 'small-print');
      if (emailHref && /^mailto:/i.test(emailHref) && emailText) {
        followup.append('请将 submission.zip 作为附件发送至 ');
        const link = textElement('a', emailText, 'text-link');
        link.href = emailHref;
        followup.append(link, '。');
      } else {
        followup.textContent = '请按本页说明，将 submission.zip 作为邮件附件提交。';
      }
      if (deadlineText) followup.append(`提交截止日期为${deadlineText}。`);
      result.append(followup);
    } else {
      result.append(textElement('p', '请按提示修改后重新检测。', 'small-print'));
    }
    const download = document.createElement('button');
    download.type = 'button';
    download.className = 'text-link';
    download.textContent = '下载检测报告';
    download.style.cssText = 'border:0;background:transparent;padding:0';
    download.addEventListener('click', () => {
      const blob = new Blob([JSON.stringify(report, null, 2)], {type: 'application/json'});
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'submission-check.json';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
    result.append(download);
  }

  input.addEventListener('change', () => chooseFile(input.files[0] || null));
  drop.addEventListener('dragover', event => {
    event.preventDefault();
    if (!busy) drop.classList.add('drag-over');
  });
  drop.addEventListener('dragleave', () => drop.classList.remove('drag-over'));
  drop.addEventListener('drop', event => {
    event.preventDefault();
    drop.classList.remove('drag-over');
    chooseFile(event.dataTransfer.files[0] || null);
  });
  function showIncomplete(message) {
    result.replaceChildren(textElement('h3', '检测未完成'), textElement('p', message || '请稍后重试。'));
    result.hidden = false;
    result.classList.add('is-rejected');
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (submit.disabled) return;
    busy = true;
    submit.textContent = '正在检测';
    result.hidden = true;
    updateButton();
    try {
      const response = await fetch('/api/participant/check', {
        method: 'POST',
        headers: {'Content-Type': 'application/zip'},
        body: file,
      });
      const report = await response.json();
      if (!response.ok || report.code === 'CHECK_UNAVAILABLE') {
        showIncomplete(report.message);
      } else {
        showResult(report);
      }
    } catch {
      showIncomplete('未收到检测结果，请稍后重试。');
    } finally {
      busy = false;
      submit.textContent = '开始检测';
      updateButton();
    }
  });
  window.StrategyPackageCheck = {enter};
  if (document.documentElement.dataset.staticSite === '1') enter();
})();
