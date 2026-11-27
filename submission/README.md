# 图像 QA 智能体提交样例

本目录既是可修改的开发样例，也是最终上传 ZIP 的内容来源。协议为 `wargame_qa_agent_v1`，统一环境为 `wargame-python-v1`。模型与规则资源由主办方提供，包内不放供应商 API Key、隐藏题库或评测成绩。

平台每题启动 `python -u agent.py`，输入一条 UTF-8 JSON 后关闭标准输入；Agent 输出一条答案 JSON 后退出。日志写标准错误。默认流程是“公开题干检索规则 → 保留截图与题干 → 调用模型一次 → 校验选项”。

可修改位置：

| 文件 | 用途 |
| --- | --- |
| `agent.json` | 队伍编号、显示名称、版本及固定协议声明 |
| `src/participant/prompts.py` | 提示词和检索上下文数量 |
| `src/participant/retriever.py` | 文本切分、查询、检索与排序 |
| `src/participant/tools.py` | 答案验证、可选的图像裁剪等工具 |
| `src/participant/solver.py` | 输入组织和显式多步骤推理流程 |
| `resources/examples.json` | 允许使用的公开开发样例，初始为空 |
| `src/runtime/agent/client.py` | 轻量网关 SDK；不承担平台安全隔离 |

推荐让 ZIP 根目录直接放 `agent.json`、`agent.py`、`requirements.lock`、`README.md`、`docs/`、`src/` 和 `resources/`；平台也接受整个包统一放在一层 `submission/` 下。保留固定入口和依赖声明；名称仅使用英文字母、数字、点、下划线、连字符。正文可为中文。

网页上的“提交模板 ZIP”仅包含最终提交内容。首次开发请下载“完整开发套件”，解压后会同时得到 `submission/`、`official_resources/rules/` 和 `scripts/`。下面命令须在该套件的根目录运行，不能在提交模板 ZIP 内直接运行；不要把完整开发套件作为参赛提交上传。

从官方开发工程根目录进行无需外部模型的接口检查：

```text
python scripts/build_submission.py local-mock --calls 3
python scripts/build_submission.py build
```

第一条命令只启动本机临时假网关，检查入口、模拟输入和输出协议，不代表答题能力。`--calls` 是允许的模型请求上限（默认 3，可设 1～100）；允许策略在 0 次到上限之间自行安排，基线仍只调用 1 次，超额请求会被假网关拒绝。第二条生成 `dist/submission_demo.zip`。官方规则从 `official_resources/rules/` 读取，不会重复放进提交 ZIP。

仅拿到提交 ZIP 时，可以修改后自行将这些文件压缩为 ZIP，或另行下载完整开发套件使用调试和打包工具。规则资料通过单独的“规则资料”下载提供，正式提交不重复包含官方原文。需要真实模型调试时，由主办方另行提供受额度控制的模型网关环境；不要自行把主密钥写进包里。详见 [参赛指南](docs/participant_guide_zh.md)。
