'use strict';

(() => {
  const el = id => document.getElementById(id);
  const toggle = el('nav-toggle');
  const nav = el('site-nav');
  const links = [...nav.querySelectorAll('[data-nav]')];
  const sections = links.map(link => document.querySelector(link.hash));

  function setMenu(open) {
    nav.classList.toggle('is-open', open);
    toggle.setAttribute('aria-expanded', String(open));
  }
  toggle.addEventListener('click', () => setMenu(!nav.classList.contains('is-open')));
  document.addEventListener('click', event => {
    if (!toggle.contains(event.target)) setMenu(false);
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && nav.classList.contains('is-open')) {
      setMenu(false);
      toggle.focus();
    }
  });

  // Prefer the explicit anchor until the reader scrolls away. On a
  // short page, two different anchors may land at the same document bottom.
  let frame;
  let anchor = -1;
  let displayed = -1;

  function activate(index) {
    if (displayed === index) return;
    if (displayed >= 0) links[displayed].removeAttribute('aria-current');
    else nav.querySelector('[aria-current]')?.removeAttribute('aria-current');
    links[index].setAttribute('aria-current', 'location');
    displayed = index;
  }

  function anchorAt(hash) {
    anchor = links.findIndex(link => link.hash === hash);
    if (anchor >= 0) activate(anchor);
    scheduleHighlight();
  }

  function highlight() {
    frame = null;
    const maxY = Math.max(0, document.documentElement.scrollHeight - innerHeight);
    const y = scrollY;
    if (anchor >= 0) return;
    const navEdge = nav.closest('header').getBoundingClientRect().bottom + 32;
    let active = 0;
    sections.forEach((section, index) => {
      if (section.getBoundingClientRect().top <= navEdge) active = index;
    });
    if (maxY > 0 && y >= maxY - 2) active = links.length - 1;
    activate(active);
  }

  function scheduleHighlight() {
    if (!frame) frame = requestAnimationFrame(highlight);
  }

  const rankingLink = document.querySelector('.hero-actions a[href="#ranking"]');
  for (const link of [...links, rankingLink]) {
    link.addEventListener('click', event => {
      if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      // Native fragment navigation also fires popstate, which restores the
      // position instantly and interrupts the in-progress scroll.
      event.preventDefault();
      setMenu(false);
      if (location.hash !== link.hash) history.pushState(null, '', link.hash);
      anchorAt(link.hash);
      const section = sections[anchor];
      section.tabIndex = -1;
      section.focus({preventScroll: true});
      section.scrollIntoView({block: 'start', behavior: 'auto'});
    });
  }

  // Delegated cursor-following optical glint strictly for clickable controls
  // (non-clickable cards/panels never receive pointer light; navbar stays untouched).
  const OPTICAL_CLICKABLE = [
    '.btn-hero-solid',
    '.btn-hero-ghost',
    '.primary-link',
    '#open-mail',
    '.secondary',
    '#close-mail',
    '.resource-list > a',
    '#group-field select',
  ].join(', ');
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
  document.addEventListener('pointermove', event => {
    if (event.pointerType === 'touch' || reduceMotion.matches) return;
    if (!(event.target instanceof Element)) return;
    const target = event.target.closest(OPTICAL_CLICKABLE);
    if (!target || target.closest('header.topbar')) return;
    const rect = target.getBoundingClientRect();
    target.style.setProperty('--mx', (event.clientX - rect.left).toFixed(1) + 'px');
    target.style.setProperty('--my', (event.clientY - rect.top).toFixed(1) + 'px');
  }, {passive: true});
  function releaseAnchor() { anchor = -1; }
  window.addEventListener('wheel', event => {
    if (!event.ctrlKey && Math.abs(event.deltaY) > Math.abs(event.deltaX)) releaseAnchor();
  }, {passive: true});
  window.addEventListener('touchmove', releaseAnchor, {passive: true});
  document.addEventListener('pointerdown', event => {
    if (event.clientX >= document.documentElement.clientWidth) releaseAnchor();
  });
  window.addEventListener('keydown', event => {
    if (['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End', ' '].includes(event.key)
        && !(event.target instanceof Element && event.target.closest('input, textarea, select, button, [contenteditable]'))) releaseAnchor();
  });
  function alignAnchor() {
    if (anchor >= 0) sections[anchor].scrollIntoView({block: 'start', behavior: 'instant'});
  }
  window.addEventListener('hashchange', () => anchorAt(location.hash));
  // Loading the first public result can extend a page that originally
  // clamped the native anchor to the bottom, especially after reloading.
  window.addEventListener('situation:results-ready', () => {
    if (anchor >= 0) sections[anchor].scrollIntoView({block: 'start'});
  }, {once: true});
  window.addEventListener('popstate', () => {
    const hash = location.hash;
    // Browsers can restore the old scroll position after popstate, before
    // the next paint. On history entries with anchors, align that section.
    requestAnimationFrame(() => {
      if (location.hash !== hash) return;
      anchorAt(hash);
      alignAnchor();
    });
  });
  window.addEventListener('scroll', scheduleHighlight, {passive: true});
  window.addEventListener('resize', scheduleHighlight);
  if (/\/tracks\/situation\/results\/?$/.test(location.pathname) && !location.hash) {
    history.replaceState(null, '', location.pathname + location.search + '#ranking');
    el('ranking').scrollIntoView({behavior: 'instant'});
  }
  anchorAt(location.hash);

  const mailDialog = el('mail-dialog');
  el('open-mail').addEventListener('click', () => mailDialog.showModal());
  el('close-mail').addEventListener('click', () => mailDialog.close());

  const recipient = el('submit').dataset.recipient;
  const team = el('team-name');
  const version = el('team-version');
  const mailto = el('mailto-btn');
  const body = el('mail-body');
  const preview = el('preview-toggle');
  const feedback = el('copy-feedback');
  if (recipient) {
    el('submit-email').textContent = recipient;
    el('copy-email').hidden = false;
  }

  function showPreview(open) {
    body.hidden = !open;
    preview.setAttribute('aria-expanded', String(open));
    preview.textContent = open ? '收起正文' : '预览正文';
  }
  preview.addEventListener('click', () => showPreview(body.hidden));
  function updateTemplate() {
    const name = team.value.trim() || '队伍名称';
    const release = version.value.trim() || '版本号';
    const base = name + '_' + release;
    const subject = '[态势感知提交] ' + base;
    el('mail-subject').textContent = subject;
    el('mail-filename').textContent = base + '.zip';
    body.value = [
      '队伍名称：' + name,
      '提交版本：' + release,
      '基座模型：',
      '联系人与手机：',
      '附件文件名：' + base + '.zip',
      '备注（如使用网盘请附链接与 SHA-256）：',
    ].join('\n');

    const invalid = /[<>:"/\\|?*\x00-\x1f]/.test(base) || base.endsWith('.');
    const ready = team.value.trim() && version.value.trim() && !invalid;
    feedback.textContent = invalid ? '请移除文件名中的特殊符号或末尾的句点。' : '';
    document.querySelectorAll('[data-copy]').forEach(button => {
      button.disabled = invalid && button.id !== 'copy-email';
    });
    if (!recipient) return;
    if (ready) {
      mailto.href = 'mailto:' + recipient + '?subject=' + encodeURIComponent(subject)
        + '&body=' + encodeURIComponent(body.value.replaceAll('\n', '\r\n'));
    } else {
      mailto.removeAttribute('href');
      if (!invalid) feedback.textContent = '填好队伍名称和版本号后，即可打开邮件客户端。';
    }
    mailto.hidden = !ready;
  }
  team.addEventListener('input', updateTemplate);
  version.addEventListener('input', updateTemplate);
  updateTemplate();

  async function copy(button) {
    const source = el(button.dataset.copy);
    const value = source === body ? body.value : source.textContent;
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      feedback.textContent = '已' + button.textContent + '。';
    } catch {
      if (source === body) {
        showPreview(true);
        body.select();
      } else {
        const range = document.createRange();
        range.selectNodeContents(source);
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
      }
      feedback.textContent = '浏览器无法自动复制，已选中文本，请手动复制。';
    }
  }
  document.querySelectorAll('[data-copy]').forEach(button => {
    button.addEventListener('click', () => copy(button));
  });
})();
