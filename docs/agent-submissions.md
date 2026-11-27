# 参赛程序提交与主办方运行说明

开发者提交 `submission.zip`，其中包含 `agent.json`、`agent.py`、`requirements.lock` 和 `src/participant/` 等目录。可以直接压缩 submission 的内容，也可保留外层 submission 文件夹。原始参考文件 submission_demo.zip 仅作设计参考，不是当前协议模板。

## 分工和可优化内容

| 开发者可调整 | 位置和作用 |
| --- | --- |
| 提示词 | `src/participant/prompts.py`，系统指令、解题及复核指令 |
| 规则检索 | `retriever.py`，切分、索引、排序、查询扩展及上下文选择 |
| 工具函数 | `tools.py`，结构化处理、计算、答案格式校验，可提供纯 Python 工具 |
| 求解流程 | `solver.py`，模型调用顺序、多轮复核、投票、停止策略 |
| 公开示例和自建索引 | `resources/`，不得包含模型密钥、隐藏题库或评测答案 |
| 推理参数 | 网关允许 0～2 的 temperature 和不超过平台上限的 max_tokens |

平台统一控制题目与图像、底层模型及密钥、每题请求上限、每次输出上限、整题超时、规则版本、隔离镜像和评分逻辑。开发者不能选择其他远程模型或自行提高限额。第一版是 Python 标准库环境，requirements.lock 仅允许注释；Pillow 裁剪示例为可选扩展，当前官方镜像未安装 Pillow，不能直接启用。模型网关第一版只支持非流式文本/图像消息，工具在 Python 求解流程中显式调用。

## 开发者交付

1. 网页“参赛名单”下载**完整开发套件**。它含 submission 模板、官方规则和本地打包、自检工具。
2. 修改 `submission/agent.json` 的 name、display_name、version。相同队伍 name 不变，每份新策略提高 version。
3. 修改 participant 文件，在开发套件根目录执行 `python scripts/build_submission.py local-mock`，仅检查模拟接口，不产生模型费用。
4. 执行 `python scripts/build_submission.py build`，提交 `dist/submission_demo.zip`。不要提交整个开发套件 ZIP。

随包指南位于 `submission/docs/participant_guide_zh.md`。官方规则原文位于 `official_resources/rules/rules.md`；manifest 记录版本和哈希，chunks.jsonl 提供带原始行号的检索材料。开发者可以自行构建索引。原文缺失的引用表格或图片不会补造为规则。

## 主办方网页操作

1. 在“参赛名单”上传 ZIP。上传只做结构检查，不执行选手代码。
2. 点击“运行离线自检”。Linux Docker 中使用合成图片题与模拟模型检查协议，不连接付费模型。
3. 自检通过后绑定一个已配置的平台真实模型，点击“注册参赛”。绑定不可原地修改，新方案使用新版本。
4. 在名单中选择要评测的队伍和版本；本批全部选择程序提交。
5. 在“设置并启动”选择“参赛程序自主流程”，设置统一每题调用上限与并发数，预览后明确确认正式评测。

程序提交与历史 Prompt 提交分批运行。旧 JSON/CSV 导入、旧策略、历史成绩和图表对比继续保留。ZIP 上限 20 MiB，解压总量 32 MB，最多 512 项；只接收模板允许的文本代码/资源类型，拒绝路径穿越、链接和依赖安装脚本。

## 隔离运行和预算

每道题创建独立 Linux 容器，选手进程为非特权用户；无外网，只读挂载提交代码与指定官方规则，临时写入空间 64 MiB，内存 512 MiB，CPU 1 核，进程数上限 64。真实模型凭据、数据库、隐藏答案、主机目录和 Docker socket 不进入容器。模型调用经平台网关转发并记账，最多支持现有 16 路队内并发，具体吞吐取决于机器资源。

Agent 的每次已发送模型请求均计入调用预算，包括失败、402 和 429；平台不自动重试 Agent 请求。整题超时包括容器启动、代码执行、网关等待和模型调用。中止无法确认是否计费的请求会标记未知用量，不宣称免费。失败题按原评分规则处理。

提交包、整套规则资源和实际镜像 ID 都冻结并校验。镜像/规则变化后需要重新自检和新建批次。平台不把不同镜像或规则条件混为同一正式排名组。断电或中断不会自动重放可能已经计费的请求。

## Windows 运行环境

安装 Docker Desktop，使用 Linux 容器和 WSL 2 后端；BIOS/UEFI 需开启 CPU 虚拟化，Windows 的 WSL 与 Virtual Machine Platform 功能需启用。启用后若系统要求重启，请先保存其他工作。首次准备完成后，在项目目录执行：

```powershell
docker build -t wargame-agent-python:v1 docker/agent
$env:WARGAME_TEST_DOCKER='1'
.\.venv\Scripts\python.exe -m pytest tests/test_agent_runtime.py -q
```

也可双击项目根目录的 `准备参赛程序环境.cmd`，它会构建官方镜像并运行免费模拟自检。以上隔离验证用模拟模型，不产生评测费用。镜像未就绪时平台允许上传和下载，禁止自检、注册和启动程序评测；不会直接在宿主机执行上传代码。已有 Prompt 评测入口不受 Docker 状态影响。

## 验证集边界

完整开发套件提供公开测试题 v1。开发者的运行和评分步骤见 [公开测试指南](public-test-v1.md)。主办方的回放划分清单保存在 `data/public_splits/v1.json`，不随开发套件分发。使用当前平台的全量正式入口仍会包含已公开题；按独立隐藏集出新成绩时需使用该版本的隐藏候选清单。
