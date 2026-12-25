<p align="center">
  <img src="app/web/favicon-transparent.png" width="108" height="108" alt="庙算杯标志">
</p>

<h1 align="center">第五届庙算杯 · 多赛道评测平台</h1>

<p align="center">人机混合大模型对抗赛</p>

<p align="center">
  <a href="#界面预览">界面预览</a> ·
  <a href="#本地启动">本地启动</a> ·
  <a href="#三赛道入口">三赛道入口</a> ·
  <a href="#分组开发与同步">分组开发与同步</a> ·
  <a href="#态势感知测评与成绩发布">测评与成绩发布</a>
</p>

![第五届庙算杯门户首页，含态势感知、策略和智能体三个赛道入口](docs/images/portal-home.jpg)

---

## 界面预览

### 01 态势感知赛道（亮 / 暗双模式 · 沉浸光感）

- **沉浸光感磨砂界面**：全页采用半透明磨砂玻璃面板与高光描边，亮色 / 暗色双模式自适应，保留纯净背景；鼠标跟随微光严格限定于可点击组件（按钮、下载行、筛选下拉框与可点击表格行）。
- **核心参赛闭环**：一键下载完整开发套件 / 公开样例题包 / 提交模板 / 官方规则包 / 接口说明；邮件提交弹窗按队伍名称与版本号生成主题、附件名和正文模板；排行榜按周一周期更新并支持历史记录筛选搜索。
- **交互式四维画像与多队对比**：排行榜整行可点击勾选，0/1 队切换时雷达图位置锁定无抖动；选择 2～8 队后触发左表向右推拉与下方对比图同步向下展开动画，支持能力雷达图、综合分对比图及 SVG / PNG 导出。

<table>
  <tr>
    <th width="50%">亮色模式（全页）</th>
    <th width="50%">暗色模式（全页）</th>
  </tr>
  <tr>
    <td><img src="docs/images/situation-light.jpg" alt="态势感知赛道亮色模式全页截图"></td>
    <td><img src="docs/images/situation-dark.jpg" alt="态势感知赛道暗色模式全页截图"></td>
  </tr>
</table>

<p align="center">
  <img src="docs/images/situation-compare.jpg" alt="态势感知赛道多队对比雷达图、综合分对比与明细表">
  <br>
  <sub>多队对比展开视图：能力雷达图、综合分对比与对比明细表</sub>
</p>

### 02 策略赛道与 03 智能体赛道

<table>
  <tr>
    <th width="50%">02 策略赛道（运筹帷幄）</th>
    <th width="50%">03 多任务智能体赛道（智胜千里 · 预览）</th>
  </tr>
  <tr>
    <td><img src="docs/images/strategy-track.jpg" alt="策略赛道页面截图"></td>
    <td><img src="docs/images/opponent-track.jpg" alt="多任务智能体赛道预览截图"></td>
  </tr>
</table>

---

## 本地启动

需要 **Python 3.10+**，推荐 Python 3.11。首次开发可克隆仓库并创建虚拟环境。

```powershell
git clone https://github.com/Zhoujie-SONG/wargame-eval.git
cd wargame-eval
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe start.py --open-browser
```

Windows 也可双击 [启动评测.cmd](启动评测.cmd)。依赖已安装时，运行 `python start.py --open-browser`。门户默认监听 [127.0.0.1:8000](http://127.0.0.1:8000/)，端口已占用时可加 `--port 8010`。macOS 或 Linux 将上面的 Python 路径替换为 `.venv/bin/python`。

统一入口是 [app/main.py](app/main.py)，包含门户、赛道页面及态势感知测评 API。主办方也可以单独启动历史后台入口。

```powershell
python -m uvicorn app.organizer:app --host 127.0.0.1 --port 8001
```

同一份测评数据库只运行一个评测服务进程。并行做界面开发时，可为各自的实例设置不同的 `WARGAME_DATA_DIR` 和端口。**默认启动的 `app.main:app` 含主办方 API，只用于本机或受控环境，不要将此端口转发给选手。**

### 单独启动选手门户

```powershell
# 可选：在当前终端设置已由主办方核实的邮箱；留空时只允许准备模板。
$env:WARGAME_SUBMISSION_EMAIL = Read-Host "收件邮箱（可留空）"
python -m uvicorn app.main:public_app --host 127.0.0.1 --port 8010
```

对外仅代理选手服务端口。该入口不启动主办方评测流程，也不注册主办方页面和管理 API。保留其他赛道及策略赛道的参赛包自检。独立部署时只提供公开资源与只读的 `WARGAME_DATA_DIR/published/results.sqlite`，不拷贝后台数据库与密钥。请从干净的发布副本打包，避免把个人文件放在公开下载目录中。

## 三赛道入口

| 区域 | 页面地址 | 主要文件 | 当前内容 |
| --- | --- | --- | --- |
| 总门户 | `/` | [app/public_web/index.html](app/public_web/index.html) | 三个赛道入口、首页视觉、共用转场 |
| 01 参赛入口 | `/tracks/situation` | [app/public_web/situation.html](app/public_web/situation.html) | 公开下载、邮件提交模板、周期排行榜 |
| 01 公开成绩 | `/tracks/situation/results` | [app/public_web/situation.html](app/public_web/situation.html) | 已发布成绩、四维雷达图与综合分对比 |
| 02 参赛入口 | `/tracks/strategy/` | [app/public_web/strategy/index.html](app/public_web/strategy/index.html) | 参赛指南、练习包下载和提交包检查 |
| 03 功能预览 | `/tracks/opponent` | [app/public_web/opponent.html](app/public_web/opponent.html) | 已有的智能体测试预览，排名与画像为示例 |
| 01 主办方工作台 | `/admin/situation` | [app/web/index.html](app/web/index.html) | 仅本机或受控环境，题库、参赛方案、批次与监控 |

## 分组开发与同步

### 文件与接口边界

| 负责组 | 分支来源 | 日常修改范围 | 接入约定 |
| --- | --- | --- | --- |
| 02 对手 | `wangtong` | `app/public_web/opponent.html`、`app/public_web/agent-track.css`、`app/public_web/agent-track.js`、`app/public_web/agent/` | 预览保留在 `/tracks/opponent/preview`，独立资源通过 `/assets/agent/` 引用 |
| 03 策略 | `cuilei` | `app/public_web/strategy/`，以及该赛道提交包检查接口 [app/api/strategy_participant.py](app/api/strategy_participant.py) | 参赛工具保留在 `/tracks/strategy/participant`，同时保留 `/api/participant/check` 系列接口；`assets/` 和 `downloads/` 使用相对于赛道页面的路径 |
| 门户与 01 | `main` | 门户 `home.css`、`home.js` 与 `index.html`，共用 `portal-transition.*`，以及 `app/web/` 下的 01 工作台 | 共享路由集中在 `app/main.py`，三赛道链接和各自的返回入口保持稳定 |

两组可以独立修改自己的页面、样式、脚本和素材。新增后端功能时，在 `app/api/` 下使用独立的 FastAPI `APIRouter` 和赛道专属前缀，再由 `app/main.py` 注册。涉及共享文件的变更请单独标注，方便两组一起核对。

### 每次修改的 GitHub 流程

1. **同步基线。** 工作区干净时先运行 `git fetch origin`。如果自己的组分支已接入新版目录，可切回该分支、快进远程同名分支，再合并 `origin/main`。例如 02 组可执行下方命令。首次使用且没有同名本地分支时，用 `git switch --track origin/wangtong` 建立跟踪。
2. **在本地修改和验证。** 启动门户，检查自己的赛道、资源加载和返回首页。执行 `git status --short` 与 `git diff`，只暂存这次涉及的文件。
3. **推送组分支并开 PR。** 在 GitHub 将 **base** 设为 `main`，**compare** 设为本次组分支。说明修改范围、验证结果及是否涉及共享文件，检查通过后由维护者合并。没有仓库写权限时，推送到自己的 fork，再向原仓库的 `main` 发 PR。
4. **合并后同步。** 用 `git fetch origin` 更新本地记录。下次开始改动时，从最新 `origin/main` 建新的组内任务分支，或把 `origin/main` 合并回自己的组分支。

**02 对手组示例**

```powershell
git fetch origin
git switch wangtong
git merge --ff-only origin/wangtong
git merge origin/main

# 修改并验证后，只加入对手赛道文件
git add app/public_web/opponent.html app/public_web/agent-track.css app/public_web/agent-track.js app/public_web/agent
git commit -m "更新对手赛道页面"
git push origin wangtong
```

如果两组要并行处理多个改动，可从最新 `origin/main` 各开一个任务分支，如 `opponent-ranking-update` 或 `strategy-guide-update`，并用该分支开 PR。

### 03 策略组第一次迁移旧分支

现有 `cuilei` 分支使用旧位置 `app/web/strategy/`。统一门户已把赛道搬到 `app/public_web/strategy/`。从最新 `origin/main` 开一个新分支，提取已接入基线 `c435a50` 之后的策略文件差异，映射到现用目录。

```powershell
git fetch origin
git switch -c strategy-portal-sync origin/main
$strategyPatch = Join-Path ([System.IO.Path]::GetTempPath()) 'wargame-strategy-update.patch'
git diff --binary --output="$strategyPatch" c435a50..origin/cuilei -- app/web/strategy/
git apply --3way -p3 --directory=app/public_web "$strategyPatch"
git status --short
```

如果旧分支还有尚未推送的改动，先在原工作区提交并推送，再生成补丁。若应用补丁时出现冲突，在 **新分支** 的 `app/public_web/strategy/` 下逐一合并。当前 `cuilei` 更新与门户在 `guide.js`、`participant.css`、`release.js` 有重叠，处理时保留现有门户接入和需要的组内改动。单独核对下载 ZIP、导航、返回门户和提交包检查。旧分支的根 README 变更可按需要手工写入赛道自己的 README。

```powershell
git add app/public_web/strategy
git diff --cached --check
git commit -m "同步策略赛道更新到统一门户"
git push -u origin strategy-portal-sync
```

从 `strategy-portal-sync` 向 `main` 发 PR。迁移完成后，后续策略分支直接从 `origin/main` 创建，在新目录编辑，按普通 PR 流程合入。

## 态势感知测评与成绩发布

在 01 赛道的 **测评工作台** 依次操作。

1. **题库与截图。** 选择「工作区一键导入」，默认读取 [datasets/competition/v1](datasets/competition/v1/) 中的 `qa_all.json` 和 240 张截图。根目录有 `images/qa_all.json` 时优先使用该本地数据。也可浏览器上传、本地路径导入或导入兼容 ZIP，按页面提示补齐截图。
2. **方案与名单。** 选手交付参赛程序 ZIP，主办方上传、用 Docker 模拟模型离线自检、绑定平台模型并注册；每队在本批选定一个版本。历史方案仍可导入 JSON、Excel 或 CSV。程序提交和历史 Prompt 提交分别开批。
3. **参数与启动。** 核对全量题库、真实截图、队伍版本、模型、并发和预算，再确认正式批次。批次冻结题目、截图、模型、方案和规则。默认每题最大 3 次请求、总超时 120 秒。队内并发在不同套题间执行。
4. **监控与榜单。** 运行时的暂估准确率按已作答题目计算。完成后可看正式排名、四维画像和跨运行对比，也可导出报告。进程中断后由主办方核对冻结配置再处理，服务不会自动重放已发出的请求。

| 评测维度 | 题目数 | 综合分权重 |
| --- | ---: | ---: |
| L2 主问题 | 179 | 35% |
| L3 主问题 | 61 | 35% |
| L1 子问题 | 757 | 15% |
| L2 子问题 | 282 | 15% |

综合分是四个维度的准确率按表加权后乘以 100。每个维度按答对题数除以该维度的总题数计算，单选严格匹配，多选要求答案集合完全一致。

公开成绩页读取 `data/published/results.sqlite`。主办方可导入外部评测的汇总成绩，也可发布已符合条件的历史结果。更多格式与操作见[发布成绩说明](docs/public-results.md)。

```powershell
python scripts/publish_results.py 本轮成绩.json
# 从本地测评历史发布
python scripts/publish_results.py --from-history
```

## 数据与配置

| 位置 | 内容 |
| --- | --- |
| `datasets/competition/v1/` | 仓库内置的 1,279 道 QA、标准答案及 240 张配图，截图目录按 `qa_all.json` 的相对路径对应 |
| `public_test/v1/` | 随开发套件使用的公开测试集与预测文件示例 |
| `config/settings.yaml` | 期望题量、四维权重、主办方请求上限和超时 |
| `data/` | 本地 SQLite、截图缓存、发布库、运行记录和密钥文件 |
| `submission/` | 01 态势感知赛道开发与提交模板 |

把本机数据库、运行记录、未公开的回放归档和 API 密钥留在本地。交接运行环境时单独备份 `data/`、主办方配置和解密密钥。通过 `WARGAME_DATA_DIR` 与 `WARGAME_CONFIG` 可指定数据目录和配置文件。

## 验证与文档

提交赛道 PR 前，可运行门户路由检查和前端测试。仓库 CI 还会运行后端全量回归及模拟数据库性能测试。

```powershell
python -m pytest -q tests/test_public_site.py
node --test tests/frontend_batch_mode.test.cjs tests/frontend_comparison.test.cjs tests/frontend_local_source.test.cjs tests/frontend_packages.test.cjs
```

| 需要了解 | 文档 |
| --- | --- |
| 01 新版参赛程序、自检与隔离运行 | [参赛程序提交与主办方运行说明](docs/agent-submissions.md) |
| 01 公开测试题与本地评分 | [公开测试集指南](docs/public-test-v1.md) |
| 01 历史 JSON/CSV 与 Prompt 兼容方式 | [参赛须知](docs/participant-guide.md) · [三段 Prompt](docs/prompt-submission.md) · [批量评测](docs/v1.2-competition.md) |
| 03 练习与交付规范 | [策略赛道参赛指南](app/public_web/strategy/README.md) |
| 公布成绩与迁移 | [发布成绩说明](docs/public-results.md) |
