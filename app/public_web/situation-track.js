'use strict';

(() => {
  const toggle = document.getElementById('nav-toggle');
  const nav = document.getElementById('site-nav');
  const navLinks = [...document.querySelectorAll('[data-nav]')];

  if (toggle && nav) {
    toggle.addEventListener('click', () => {
      const open = nav.classList.toggle('is-open');
      toggle.setAttribute('aria-expanded', String(open));
    });
    navLinks.forEach((link) => {
      link.addEventListener('click', () => {
        nav.classList.remove('is-open');
        toggle.setAttribute('aria-expanded', 'false');
      });
    });
  }

  // Highlight active section in topbar on scroll
  const sections = navLinks
    .map((link) => ({ link, el: document.querySelector(link.getAttribute('href')) }))
    .filter((item) => item.el);

  if (sections.length && 'IntersectionObserver' in window) {
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];
        if (!visible) return;
        navLinks.forEach((l) => {
          const active = l.getAttribute('href') === '#' + visible.target.id;
          l.classList.toggle('is-current', active);
          if (active) l.setAttribute('aria-current', 'true');
          else l.removeAttribute('aria-current');
        });
      },
      { rootMargin: '-25% 0px -60% 0px', threshold: [0.1, 0.35] },
    );
    sections.forEach(({ el }) => observer.observe(el));
  }

  // Copy email & email body template
  const emailEl = document.getElementById('submit-email');
  const copyEmailBtn = document.getElementById('copy-email');
  const copyTemplateBtn = document.getElementById('copy-template');
  const feedback = document.getElementById('copy-feedback');

  function showFeedback(text) {
    if (!feedback) return;
    feedback.textContent = text;
    clearTimeout(showFeedback.timer);
    showFeedback.timer = setTimeout(() => {
      feedback.textContent = '';
    }, 3200);
  }

  async function copyText(text, successMsg) {
    try {
      await navigator.clipboard.writeText(text);
      showFeedback(successMsg);
    } catch {
      const area = document.createElement('textarea');
      area.value = text;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      document.execCommand('copy');
      area.remove();
      showFeedback(successMsg);
    }
  }

  if (copyEmailBtn && emailEl) {
    copyEmailBtn.addEventListener('click', () => {
      copyText(emailEl.textContent.trim(), '已复制收件邮箱地址。');
    });
  }

  if (copyTemplateBtn && emailEl) {
    copyTemplateBtn.addEventListener('click', () => {
      const template = [
        '收件人：' + emailEl.textContent.trim(),
        '主题：[态势感知提交] 队伍名称_版本号',
        '',
        '队伍名称：',
        '提交版本：v1.0',
        '基座模型：',
        '联系人与手机：',
        '附件文件名：队伍名称_v1.0.zip',
        '备注（如使用网盘请附链接与 SHA-256）：',
      ].join('\n');
      copyText(template, '已复制邮件提交模板，可直接粘贴至邮件客户端。');
    });
  }
})();
