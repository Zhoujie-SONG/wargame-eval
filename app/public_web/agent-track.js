/* Design-preview sample. These numbers are not measured results. */
const AGENTS = [
  {
    name: "Agent-01", delta: 1,
    overall: 90.8, attack: 91.5, recon: 90.1, defense: 90.7,
    follow: 88.4, planning: 90.2, coop: 84.2, situation: 89.5, point: 86.4, combat: 91.0,
    trait: "示例刻画：指令执行连贯，接近路线多贴着掩蔽，火力调用次数不多。"
  },
  {
    name: "Agent-02", delta: -1,
    overall: 87.6, attack: 88.2, recon: 86.9, defense: 87.8,
    follow: 91.2, planning: 85.0, coop: 90.6, situation: 84.2, point: 83.5, combat: 86.1,
    trait: "示例刻画：协同动作更密，侦察路线更绕，态势更新节奏中等。"
  },
  {
    name: "Agent-03", delta: 2,
    overall: 83.9, attack: 84.0, recon: 83.5, defense: 84.3,
    follow: 84.6, planning: 81.2, coop: 86.8, situation: 91.0, point: 85.1, combat: 80.4,
    trait: "示例刻画：搜索覆盖较开，在要点停留更久，武器调用偏少。"
  },
  {
    name: "Agent-04", delta: 0,
    overall: 78.6, attack: 79.1, recon: 77.9, defense: 78.8,
    follow: 80.1, planning: 82.4, coop: 79.4, situation: 78.6, point: 81.8, combat: 76.2,
    trait: "示例刻画：路线选择保守，绕行较多，交战窗口较短。"
  },
  {
    name: "Agent-05", delta: -1,
    overall: 72.4, attack: 73.0, recon: 71.8, defense: 72.6,
    follow: 76.5, planning: 71.4, coop: 73.1, situation: 74.8, point: 75.6, combat: 70.8,
    trait: "示例刻画：指令响应有间隔，侦察路径较短，要点控制不连续。"
  }
];

const REFERENCE = { follow: 78, planning: 76, coop: 75, situation: 77, point: 76, combat: 76 };
const AXES = [
  ["follow", "指令跟随"],
  ["planning", "路径规划"],
  ["coop", "协同决策"],
  ["situation", "态势获取"],
  ["point", "要点控制"],
  ["combat", "交战效能"]
];
const VIEWS = {
  overall: {
    label: "综合表现", sort: "overall", showDelta: true,
    columns: [["overall", "综合得分", true], ["attack", "进攻夺控", false], ["recon", "侦察", false], ["defense", "要点防守", false]]
  },
  follow: {
    label: "指令跟随", sort: "follow", showDelta: false,
    columns: [["follow", "指令跟随", true], ["planning", "路径规划", false], ["combat", "交战效能", false], ["overall", "综合得分", false]]
  },
  coop: {
    label: "协同决策", sort: "coop", showDelta: false,
    columns: [["coop", "协同决策", true], ["point", "要点控制", false], ["recon", "侦察", false], ["overall", "综合得分", false]]
  },
  situation: {
    label: "态势获取", sort: "situation", showDelta: false,
    columns: [["situation", "态势获取", true], ["recon", "侦察", false], ["planning", "路径规划", false], ["overall", "综合得分", false]]
  }
};
const NOTICES = {
  submit: {
    title: "提交尚未开放",
    paragraphs: [
      "当前页面是设计预览。这里不会上传智能体，也不会把这次点击记成一次提交。",
      "正式开放前需要接入登录与身份校验、智能体包上传、提交记录查询，以及统一测评结果回填。"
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
    title: "环境与 SDK 尚未提供下载",
    paragraphs: [
      "开放环境与 SDK 会用于本地自主迭代。当前还没有下载地址。",
      "这里不会开始下载，也不会跳转到站外页面。"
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

function polar(cx, cy, radius, index, total) {
  const angle = -Math.PI / 2 + (index * 2 * Math.PI) / total;
  return [cx + radius * Math.cos(angle), cy + radius * Math.sin(angle), angle];
}

function ringPoints(cx, cy, radius) {
  return AXES.map((_, index) => polar(cx, cy, radius, index, AXES.length).slice(0, 2).map((n) => n.toFixed(1)).join(",")).join(" ");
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
  const cx = 180;
  const cy = 168;
  const radius = 104;
  const svg = svgEl("svg", { viewBox: "0 0 360 336", role: "img" });
  svg.setAttribute("aria-label", `${agent.name} 的示例能力画像。六个轴只用于设计预览，不是实测结果。虚线是示例参考均值。`);

  [0.25, 0.5, 0.75, 1].forEach((level) => {
    svg.append(svgEl("polygon", {
      points: ringPoints(cx, cy, radius * level),
      fill: "none",
      stroke: "#d7e3ec",
      "stroke-width": "1"
    }));
  });
  AXES.forEach((_, index) => {
    const [x, y] = polar(cx, cy, radius, index, AXES.length);
    svg.append(svgEl("line", {
      x1: cx, y1: cy, x2: x.toFixed(1), y2: y.toFixed(1),
      stroke: "#e1eaf1", "stroke-width": "1"
    }));
  });

  const shape = (source) => AXES.map(([key], index) => {
    const [x, y] = polar(cx, cy, radius * (Number(source[key]) / 100), index, AXES.length);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(" ");

  svg.append(svgEl("polygon", {
    points: shape(REFERENCE),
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
  AXES.forEach(([key], index) => {
    const [x, y] = polar(cx, cy, radius * (Number(agent[key]) / 100), index, AXES.length);
    svg.append(svgEl("circle", { cx: x.toFixed(1), cy: y.toFixed(1), r: "3.2", fill: "#14a37a" }));
  });
  AXES.forEach(([, label], index) => {
    const [x, y, angle] = polar(cx, cy, radius + 28, index, AXES.length);
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    let anchor = "middle";
    if (cos > 0.35) anchor = "start";
    else if (cos < -0.35) anchor = "end";
    const text = svgEl("text", {
      x: x.toFixed(1),
      y: y.toFixed(1),
      "text-anchor": anchor,
      "font-size": "13",
      fill: "#5c6e80"
    });
    text.textContent = label;
    if (sin < -0.5) text.setAttribute("dominant-baseline", "auto");
    else if (sin > 0.5) text.setAttribute("dominant-baseline", "hanging");
    else text.setAttribute("dominant-baseline", "middle");
    svg.append(text);
  });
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
  title.textContent = notice.title;
  body.replaceChildren();
  notice.paragraphs.forEach((text) => body.append(el("p", "", text)));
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
  document.getElementById("notice-close").addEventListener("click", () => dialog.close());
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
