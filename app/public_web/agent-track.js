/* Design-preview sample. These numbers are not measured results. */
const AGENTS = [
  {
    name: "Agent-01", delta: 1,
    overall: 90.8, attack: 91.5, recon: 90.1, defense: 90.7,
    taskScore: 15, successRate: 33.3, weapon: 28.5,
    obedience: 100, flexibility: 58.8, conservative: 38.5,
    trait: "示例刻画：任务得分偏低，服从性拉满，灵活度中等，打法偏保守。"
  },
  {
    name: "Agent-02", delta: -1,
    overall: 87.6, attack: 88.2, recon: 86.9, defense: 87.8,
    taskScore: 42.5, successRate: 58, weapon: 41,
    obedience: 72, flexibility: 81, conservative: 22,
    trait: "示例刻画：任务成功率更高，动作更灵活，保守性较低。"
  },
  {
    name: "Agent-03", delta: 2,
    overall: 83.9, attack: 84.0, recon: 83.5, defense: 84.3,
    taskScore: 28, successRate: 46.7, weapon: 19,
    obedience: 64, flexibility: 45, conservative: 71,
    trait: "示例刻画：武器运用较少，风格更保守，任务完成居中。"
  },
  {
    name: "Agent-04", delta: 0,
    overall: 78.6, attack: 79.1, recon: 77.9, defense: 78.8,
    taskScore: 61, successRate: 70, weapon: 53,
    obedience: 88, flexibility: 33, conservative: 62,
    trait: "示例刻画：任务得分和成功率较高，灵活度偏低。"
  },
  {
    name: "Agent-05", delta: -1,
    overall: 72.4, attack: 73.0, recon: 71.8, defense: 72.6,
    taskScore: 8.5, successRate: 20, weapon: 12,
    obedience: 41, flexibility: 27, conservative: 90,
    trait: "示例刻画：任务得分和成功率都低，整体打法很保守。"
  }
];

const PORTRAIT_AXES = [
  ["taskScore", "任务得分"],
  ["obedience", "服从性"],
  ["flexibility", "灵活度"],
  ["conservative", "保守性"],
  ["weapon", "武器运用"],
  ["successRate", "任务成功率"]
];
const PORTRAIT_REFERENCE = {
  taskScore: 40, successRate: 50, weapon: 40, obedience: 72, flexibility: 55, conservative: 55
};
const VIEWS = {
  overall: {
    label: "综合表现", sort: "overall", showDelta: true,
    columns: [["overall", "综合得分", true], ["attack", "进攻夺控", false], ["recon", "侦察", false], ["defense", "要点防守", false]]
  },
  attack: {
    label: "进攻夺控任务", sort: "attack", showDelta: false,
    columns: [["attack", "进攻夺控", true], ["overall", "综合得分", false], ["recon", "侦察", false], ["defense", "要点防守", false]]
  },
  recon: {
    label: "侦察任务", sort: "recon", showDelta: false,
    columns: [["recon", "侦察", true], ["overall", "综合得分", false], ["attack", "进攻夺控", false], ["defense", "要点防守", false]]
  },
  defense: {
    label: "要点防守任务", sort: "defense", showDelta: false,
    columns: [["defense", "要点防守", true], ["overall", "综合得分", false], ["attack", "进攻夺控", false], ["recon", "侦察", false]]
  }
};
const NOTICES = {
  submit: {
    title: "提交须知",
    sections: [
      {
        heading: "1. 提交方式",
        paragraphs: [
          "请将参赛 AI 发送至指定邮箱：【提交邮箱】。邮件主题建议为：智能体提交－参赛AI名称－所属单位。"
        ]
      },
      {
        heading: "2. 参赛信息",
        paragraphs: ["邮件正文须填写："],
        items: ["参赛 AI 名称", "所属单位"]
      },
      {
        heading: "3. 文件要求",
        paragraphs: [
          "请以 ZIP 压缩包作为邮件附件提交。压缩包中须包含一个名为 ai 或 ai_llm 的 Python package，并确保可以从该 package 中导入名为 Agent 的类。"
        ],
        items: [
          "使用 LLM 的智能体：文件命名为 ai_llm。",
          "未使用 LLM 的智能体：文件命名为 ai。"
        ]
      }
    ]
  },
  login: {
    title: "登录尚未开放",
    paragraphs: [
      "当前页面是设计预览，还没有账号登录。",
      "正式开放前需要接入身份校验，并与提交、测评记录使用同一账号。"
    ]
  },
  sdk: {
    title: "是否下载环境与SDK开发包？",
    paragraphs: [],
    actions: [
      { label: "否" },
      { label: "是", primary: true, download: "/assets/downloads/SDK_Agent.zip", filename: "SDK_Agent.zip" }
    ]
  }
};

const SVG_NS = "http://www.w3.org/2000/svg";
let lastTrigger = null;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function svgEl(name, attrs) {
  const node = document.createElementNS(SVG_NS, name);
  Object.entries(attrs).forEach(([key, value]) => node.setAttribute(key, value));
  return node;
}

function scoreText(value) {
  return Number(value).toFixed(1);
}

function polar(cx, cy, radius, index) {
  const total = PORTRAIT_AXES.length;
  const angle = (-2 * Math.PI) / 3 + (index * 2 * Math.PI) / total;
  return [cx + radius * Math.cos(angle), cy + radius * Math.sin(angle), angle];
}

function verticalLabel(x, y, label) {
  const text = svgEl("text", {
    x: String(x),
    y: String(y),
    "text-anchor": "middle",
    "font-size": "20",
    "font-weight": "700",
    fill: "#111111",
    "font-family": '"Microsoft YaHei", "PingFang SC", sans-serif'
  });
  [...label].forEach((character, index) => {
    const span = svgEl("tspan", { x: String(x), dy: index === 0 ? "0" : "24" });
    span.setAttribute("font-weight", "700");
    span.textContent = character;
    text.append(span);
  });
  return text;
}

function renderBoard(viewId) {
  const view = VIEWS[viewId] || VIEWS.overall;
  const head = document.querySelector("#rank-table thead tr");
  const body = document.getElementById("rank-body");
  head.replaceChildren(el("th", "", "排名"), el("th", "", "智能体 / 团队"));
  head.querySelectorAll("th").forEach((cell) => cell.scope = "col");
  view.columns.forEach(([, label]) => {
    const cell = el("th", "", label);
    cell.scope = "col";
    head.append(cell);
  });

  const rows = AGENTS.slice().sort((a, b) => b[view.sort] - a[view.sort] || a.name.localeCompare(b.name, "en"));
  body.replaceChildren();
  rows.forEach((agent, index) => {
    const rank = index + 1;
    const row = el("tr", rank === 1 ? "lead" : "");
    const rankCell = el("td");
    rankCell.append(rank <= 3 ? el("span", `medal medal-${rank}`, String(rank)) : el("span", "rank-plain", String(rank)));
    const nameCell = el("td");
    const nameButton = el("button", "agent-name", agent.name);
    nameButton.type = "button";
    nameButton.dataset.agent = agent.name;
    nameCell.append(nameButton, document.createTextNode(" "));
    if (!view.showDelta || agent.delta === 0) nameCell.append(el("span", "delta flat", "—"));
    else if (agent.delta > 0) nameCell.append(el("span", "delta up", `▲+${agent.delta}`));
    else nameCell.append(el("span", "delta down", `▼${agent.delta}`));
    row.append(rankCell, nameCell);
    view.columns.forEach(([key, , emphasis]) => {
      row.append(el("td", emphasis ? "score-main" : "", scoreText(agent[key])));
    });
    body.append(row);
  });

  document.querySelectorAll("#rank-tabs [data-view]").forEach((tab) => {
    const selected = tab.dataset.view === viewId;
    tab.setAttribute("aria-selected", selected ? "true" : "false");
    tab.tabIndex = selected ? 0 : -1;
  });
  document.getElementById("rank-status").textContent = `已按${view.label}排列示例榜单`;
}

function drawRadar(agent) {
  const host = document.getElementById("radar");
  const cx = 290;
  const cy = 198;
  const radius = 96;
  const svg = svgEl("svg", { viewBox: "0 0 580 400", role: "img" });
  svg.setAttribute("aria-label", `${agent.name} 的示例 AI 画像。左侧是能力维度，右侧是风格维度。六个轴按 0 到 100 展示，虚线是示例参考均值。`);

  [0.2, 0.4, 0.6, 0.8, 1].forEach((level) => {
    svg.append(svgEl("circle", {
      cx: String(cx), cy: String(cy), r: (radius * level).toFixed(1),
      fill: "none", stroke: "#d7e3ec", "stroke-width": "1"
    }));
    const mark = svgEl("text", {
      x: (cx + 6).toFixed(1),
      y: (cy - radius * level + 3).toFixed(1),
      "dominant-baseline": "middle",
      "font-size": "10",
      fill: "#b7c3ce",
      "font-family": '"Microsoft YaHei", "PingFang SC", sans-serif'
    });
    mark.textContent = String(Math.round(level * 100));
    svg.append(mark);
  });
  PORTRAIT_AXES.forEach((_, index) => {
    const [x, y] = polar(cx, cy, radius, index);
    svg.append(svgEl("line", {
      x1: cx, y1: cy, x2: x.toFixed(1), y2: y.toFixed(1),
      stroke: "#e1eaf1", "stroke-width": "1"
    }));
  });

  const shape = (source) => PORTRAIT_AXES.map(([key], index) => {
    const [x, y] = polar(cx, cy, radius * (Number(source[key]) / 100), index);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(" ");

  svg.append(svgEl("polygon", {
    points: shape(PORTRAIT_REFERENCE),
    fill: "none",
    stroke: "#8aa0b3",
    "stroke-width": "1.6",
    "stroke-dasharray": "4 3"
  }));
  svg.append(svgEl("polygon", {
    points: shape(agent),
    fill: "rgba(20, 163, 122, 0.28)",
    stroke: "#14a37a",
    "stroke-width": "2"
  }));
  PORTRAIT_AXES.forEach(([key], index) => {
    const [x, y] = polar(cx, cy, radius * (Number(agent[key]) / 100), index);
    svg.append(svgEl("circle", { cx: x.toFixed(1), cy: y.toFixed(1), r: "3.4", fill: "#14a37a" }));
  });
  PORTRAIT_AXES.forEach(([, label], index) => {
    const [x, y, angle] = polar(cx, cy, radius + 28, index);
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    let anchor = "middle";
    if (cos > 0.35) anchor = "start";
    else if (cos < -0.35) anchor = "end";
    const text = svgEl("text", {
      x: x.toFixed(1),
      y: y.toFixed(1),
      "text-anchor": anchor,
      "font-size": "14",
      "font-weight": "700",
      fill: "#111111",
      "font-family": '"Microsoft YaHei", "PingFang SC", sans-serif'
    });
    text.textContent = label;
    if (sin < -0.5) text.setAttribute("dominant-baseline", "auto");
    else if (sin > 0.5) text.setAttribute("dominant-baseline", "hanging");
    else text.setAttribute("dominant-baseline", "middle");
    svg.append(text);
  });
  svg.append(verticalLabel(18, cy - 36, "能力维度"));
  svg.append(verticalLabel(562, cy - 36, "风格维度"));
  host.replaceChildren(svg);
}

function showAgent(name) {
  const agent = AGENTS.find((item) => item.name === name) || AGENTS[0];
  document.getElementById("agent-select").value = agent.name;
  drawRadar(agent);
  document.getElementById("trait-detail").textContent = agent.trait;
}

function openNotice(id, trigger) {
  const notice = NOTICES[id];
  if (!notice) return;
  lastTrigger = trigger || null;
  const dialog = document.getElementById("notice");
  const title = document.getElementById("notice-title");
  const body = document.getElementById("notice-body");
  const actions = document.getElementById("notice-actions");
  title.textContent = notice.title;
  body.replaceChildren();
  (notice.paragraphs || []).forEach((text) => body.append(el("p", "", text)));
  (notice.sections || []).forEach((section) => {
    const block = el("section", "notice-section");
    if (section.heading) block.append(el("h3", "", section.heading));
    (section.paragraphs || []).forEach((text) => block.append(el("p", "", text)));
    if (section.items) {
      const list = el("ul");
      section.items.forEach((item) => list.append(el("li", "", item)));
      block.append(list);
    }
    body.append(block);
  });
  dialog.classList.toggle("notice-guide", Boolean(notice.sections));
  actions.replaceChildren();
  (notice.actions || [{ label: "知道了", primary: true }]).forEach((action) => {
    const button = el("button", action.primary ? "notice-yes" : "notice-no", action.label);
    button.type = "button";
    button.addEventListener("click", () => {
      if (action.download) {
        const link = document.createElement("a");
        link.href = action.download;
        link.download = action.filename || "";
        document.body.append(link);
        link.click();
        link.remove();
      }
      dialog.close();
    });
    actions.append(button);
  });
  if (!dialog.open) dialog.showModal();
  title.focus();
}

function setCurrentNav(id) {
  document.querySelectorAll("[data-nav]").forEach((link) => {
    const on = link.getAttribute("href") === `#${id}`;
    link.classList.toggle("is-current", on);
    if (on) link.setAttribute("aria-current", "true");
    else link.removeAttribute("aria-current");
  });
}

function init() {
  renderBoard("overall");
  showAgent("Agent-01");

  document.querySelectorAll(".task-card .task-open").forEach((toggle) => {
    const card = toggle.closest(".task-card");
    const detail = document.getElementById(toggle.getAttribute("aria-controls"));
    function setOpen(open) {
      if (open) {
        document.querySelectorAll(".task-card .task-open").forEach((other) => {
          if (other === toggle) return;
          other.setAttribute("aria-expanded", "false");
          other.closest(".task-card").classList.remove("is-open");
          document.getElementById(other.getAttribute("aria-controls")).hidden = true;
        });
      }
      toggle.setAttribute("aria-expanded", open ? "true" : "false");
      detail.hidden = !open;
      card.classList.toggle("is-open", open);
      if (open) detail.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
    toggle.addEventListener("click", () => {
      setOpen(toggle.getAttribute("aria-expanded") !== "true");
    });
    card.addEventListener("click", (event) => {
      if (event.target.closest("button")) return;
      toggle.click();
    });
  });

  document.getElementById("rank-tabs").addEventListener("click", (event) => {
    const tab = event.target.closest("[data-view]");
    if (tab) renderBoard(tab.dataset.view);
  });
  document.getElementById("rank-body").addEventListener("click", (event) => {
    const button = event.target.closest("[data-agent]");
    if (!button) return;
    showAgent(button.dataset.agent);
    document.getElementById("portrait").scrollIntoView({ behavior: "smooth", block: "nearest" });
  });
  document.getElementById("agent-select").addEventListener("change", (event) => {
    showAgent(event.target.value);
  });
  document.getElementById("rank-more").addEventListener("click", () => {
    const note = document.getElementById("rank-more-note");
    note.hidden = false;
    note.textContent = "示例榜单只有这 5 条设计预览，不是正式赛事排名。";
  });

  document.body.addEventListener("click", (event) => {
    const trigger = event.target.closest("[data-notice]");
    if (trigger) openNotice(trigger.dataset.notice, trigger);
  });
  const dialog = document.getElementById("notice");
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close();
  });
  dialog.addEventListener("close", () => {
    if (lastTrigger) lastTrigger.focus();
  });

  const toggle = document.getElementById("nav-toggle");
  const nav = document.getElementById("site-nav");
  toggle.addEventListener("click", () => {
    const open = nav.classList.toggle("is-open");
    toggle.setAttribute("aria-expanded", open ? "true" : "false");
  });
  nav.addEventListener("click", (event) => {
    if (!event.target.closest("a")) return;
    nav.classList.remove("is-open");
    toggle.setAttribute("aria-expanded", "false");
  });

  const sections = [...document.querySelectorAll("[data-nav]")]
    .map((link) => document.querySelector(link.getAttribute("href")))
    .filter(Boolean);
  if ("IntersectionObserver" in window) {
    const observer = new IntersectionObserver((entries) => {
      const visible = entries.filter((entry) => entry.isIntersecting).sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];
      if (visible) setCurrentNav(visible.target.id);
    }, { rootMargin: "-20% 0px -55% 0px", threshold: [0.15, 0.4, 0.7] });
    sections.forEach((section) => observer.observe(section));
  }
}

init();
