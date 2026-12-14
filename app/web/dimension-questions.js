'use strict';

{
  const dialog = $('#dimension-questions');
  const browser = dialog.querySelector('.dimension-browser');
  const list = $('#dimension-question-list');
  const status = $('#dimension-question-status');
  const previous = $('#dimension-question-prev');
  const next = $('#dimension-question-next');
  const retry = $('#dimension-question-retry');
  const detail = dialog.querySelector('.dimension-question');
  const image = detail.querySelector('.dimension-image');
  const imageMessage = detail.querySelector('.dimension-image-message');
  const pageSize = 12;
  let dimension;
  let offset = 0;
  let revision = 0;

  function showQuestionPreview(question, button) {
    list.querySelector('[aria-current="true"]')?.removeAttribute('aria-current');
    button.setAttribute('aria-current', 'true');
    $('#dimension-question-id').textContent = question.question_id;
    detail.querySelector('.dimension-prompt').textContent = question.input_text;
    image.hidden = !question.image;
    imageMessage.hidden = Boolean(question.image);
    imageMessage.textContent = '这道题暂无关联截图。';
    if (question.image) image.src = '/api/images/' + encodeURIComponent(question.image.id);
    else image.removeAttribute('src');
    detail.scrollTop = 0;
  }

  image.addEventListener('error', () => {
    if (!image.hasAttribute('src')) return;
    image.hidden = true;
    imageMessage.textContent = '关联截图加载失败。';
    imageMessage.hidden = false;
  });

  async function loadQuestions(newOffset) {
    const request = ++revision;
    offset = newOffset;
    previous.disabled = true;
    next.disabled = true;
    retry.hidden = true;
    browser.hidden = true;
    status.textContent = '正在加载赛题…';
    const params = new URLSearchParams({ ...dimension, offset, limit: pageSize });
    try {
      const { items, total } = await api('/questions?' + params);
      if (request !== revision || !dialog.open) return;
      if (!items.length) {
        if (total > 0 && offset > 0) return loadQuestions(Math.floor((total - 1) / pageSize) * pageSize);
        status.textContent = '题库中暂未导入该维度的赛题。';
        return;
      }

      list.replaceChildren(...items.map(question => {
        const item = document.createElement('li');
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = question.question_id;
        button.addEventListener('click', () => showQuestionPreview(question, button));
        item.append(button);
        return item;
      }));
      showQuestionPreview(items[0], list.querySelector('button'));
      status.textContent = '第 ' + (offset + 1) + '–' + (offset + items.length) + ' 题，共 ' + total + ' 题';
      previous.disabled = offset === 0;
      next.disabled = offset + items.length >= total;
      browser.hidden = false;
    } catch {
      if (request !== revision || !dialog.open) return;
      status.textContent = '赛题加载失败，请重试。';
      retry.hidden = false;
    }
  }

  previous.addEventListener('click', () => loadQuestions(offset - pageSize));
  next.addEventListener('click', () => loadQuestions(offset + pageSize));
  retry.addEventListener('click', () => loadQuestions(offset));
  const pointerLighting = matchMedia('(hover: hover) and (prefers-reduced-motion: no-preference) and (forced-colors: none)');
  document.querySelectorAll('.dim-trigger').forEach(button => {
    const card = button.closest('.dim-card');
    card.addEventListener('pointermove', event => {
      if (!pointerLighting.matches || event.pointerType === 'touch') return;
      const { left, top } = card.getBoundingClientRect();
      card.style.setProperty('--dim-light-x', (event.clientX - left) + 'px');
      card.style.setProperty('--dim-light-y', (event.clientY - top) + 'px');
      card.setAttribute('data-dim-light', '');
    }, { passive: true });
    card.addEventListener('pointerleave', () => card.removeAttribute('data-dim-light'));
    button.addEventListener('click', () => {
      dimension = { level: button.dataset.level, role: button.dataset.role };
      $('#dimension-questions-title').textContent = button.textContent + '赛题';
      dialog.showModal();
      loadQuestions(0);
    });
  });
}
