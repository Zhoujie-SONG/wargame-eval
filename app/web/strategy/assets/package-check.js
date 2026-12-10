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
    if (file && (file.size === 0 || file.size > maxBytes)) {
      selected.textContent += ' · 文件为空或超过上传限额';
    }
    updateButton();
  }

  async function enter() {
    if (ready || loading) return;
    if (location.protocol === 'file:') {
      service.textContent = '通过本地服务打开后可检测';
      detail.replaceChildren();
      const link = document.createElement('a');
      link.href = 'http://127.0.0.1:8791/#check';
      link.className = 'text-link';
      link.textContent = '打开可运行的检测页面 →';
      detail.append(link);
      return;
    }
    loading = true;
    try {
      const response = await fetch('/api/participant/check/status', {cache: 'no-store'});
      if (!response.ok) throw new Error('检测服务暂时无法连接，请稍后重新进入此页。');
      const data = await response.json();
      if (data.available !== true || data.check_kind !== 'structure') {
        throw new Error('检测服务正在准备，请稍后重新进入此页。');
      }
      ready = true;
      maxBytes = data.max_archive_bytes;
      document.getElementById('check-size-limit').textContent = `${maxBytes / 1024 / 1024} MiB`;
      service.textContent = '源码结构检查已连接';
      service.classList.add('ready');
      detail.textContent = '核对 ZIP 结构、入口文件、源码范围与编码。结果对应本次上传的文件。';
    } catch (error) {
      service.textContent = '检测服务暂时不可用';
      detail.textContent = error.message;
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
    result.append(textElement('h3', report.accepted ? '源码结构检查通过' : '请修正提交包'));
    result.append(textElement('p', report.message));
    if (report.accepted) {
      result.append(textElement('p', `${report.file_count} 个源码文件 · 展开后 ${(report.total_bytes / 1024).toFixed(1)} KiB`));
    }
    const list = document.createElement('ul');
    for (const check of report.checks) {
      const item = document.createElement('li');
      item.append(textElement('strong', check.label));
      item.append(textElement('span', check.pass === true ? '通过' : check.pass === false ? '需修改' : '未独立确认'));
      list.append(item);
    }
    result.append(list);
    if (report.archive_sha256) {
      result.append(textElement('p', `本次文件 SHA-256  ${report.archive_sha256}`, 'hash'));
    }
    if (report.accepted) {
      const email = document.getElementById('submission-email');
      const deadline = document.getElementById('submission-deadline');
      const emailHref = email ? email.getAttribute('href') : '';
      const emailText = email ? email.textContent.trim() : '';
      const deadlineText = deadline ? deadline.textContent.trim() : '';
      const followup = textElement('p', '', 'small-print');
      if (emailHref && /^mailto:/i.test(emailHref) && emailText) {
        followup.append('请将本次检查对应的 submission.zip 通过邮件发送至 ');
        const link = textElement('a', emailText, 'text-link');
        link.href = emailHref;
        followup.append(link, '。');
      } else {
        followup.textContent = '请按本页正式提交说明，通过邮件发送本次检查对应的 submission.zip。';
      }
      if (deadlineText) followup.append(`提交截止日期：${deadlineText}。`);
      result.append(followup);
      result.append(textElement('p', '网页检测不会自动发送邮件，请在邮箱中确认完成发送。', 'small-print'));
    } else {
      result.append(textElement('p', '请根据报告修正源码并重新打包，再次检查。', 'small-print'));
    }
    const download = document.createElement('button');
    download.type = 'button';
    download.className = 'text-link';
    download.textContent = '下载检查报告';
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
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (submit.disabled) return;
    busy = true;
    submit.textContent = '正在检查';
    result.hidden = true;
    updateButton();
    try {
      const response = await fetch('/api/participant/check', {
        method: 'POST',
        headers: {'Content-Type': 'application/zip'},
        body: file,
      });
      const report = await response.json();
      if (!response.ok) throw new Error(report.message || '检测未完成，请稍后重试。');
      showResult(report);
    } catch (error) {
      result.replaceChildren(textElement('h3', '检测未完成'), textElement('p', error.message));
      result.hidden = false;
      result.classList.add('is-rejected');
    } finally {
      busy = false;
      submit.textContent = '开始检查';
      updateButton();
    }
  });
  window.StrategyPackageCheck = {enter};
})();
