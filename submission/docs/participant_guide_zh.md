# 图像 QA 策略开发与提交指南

完整开发套件的 `public_test/v1/` 含第一版公开测试题。请在套件根目录打开 `docs/public-test-v1.md`，按说明运行公开题并评分。正式提交仍只打包 `submission/`。

本模板面向当前单选／多选图像问答评测。输入不含标准答案、题目解析或内部回放状态；规则知识库说明通用机制，不能替代题干与截图中未显示的信息。

## 1. 提交内容

```text
agent.json
agent.py
requirements.lock
README.md
docs/participant_guide_zh.md
src/participant/prompts.py
src/participant/retriever.py
src/participant/tools.py
src/participant/solver.py
src/runtime/agent/client.py
resources/examples.json
```

保留各层 `__init__.py`。可以在 `src/participant/` 中增加策略代码，在 `resources/` 中放允许使用的公开示例或规则衍生索引。不得随包放虚拟环境、主办方密钥、数据库、隐藏测试集或历史题目答案缓存。

清单示例：

```json
{
  "protocol_version": "wargame_qa_agent_v1",
  "name": "demo_team",
  "display_name": "示例参赛队伍",
  "version": "1.0.0",
  "runtime": "wargame-python-v1",
  "entrypoint": ["python", "-u", "agent.py"],
  "dependency_lock": "requirements.lock",
  "rules_version": "wargame-rules-v1"
}
```

`name` 用作队伍稳定编号，同一队更新策略时增加 `version`。`display_name` 与 `rules_version` 为可选字段；声明规则版本时必须与比赛提供资源一致。首次运行环境只允许官方预装依赖，`requirements.lock` 保持空文件或注释，不支持上传后任意安装软件。

## 2. 逐题输入输出

平台启动新进程，写入一个 JSON 对象后关闭 stdin。输入字段如下：

```json
{
  "question_id": "example-001",
  "question_type": "single_choice",
  "options": ["A", "B", "C", "D"],
  "messages": [
    {"role": "user", "content": [
      {"type": "text", "text": "公开题干及选项内容"},
      {"type": "image_url", "image_url": {"url": "data:image/png;base64,..."}}
    ]}
  ]
}
```

`question_type` 为 `single_choice` 或 `multiple_choice`；`options` 只列允许的字母，选项正文在 messages 中。消息 content 可以是文本，也可以是文本和 `image_url` 组成的多模态数组。基线会完整保留原图及原题干；禁止把数组直接转字符串导致模型看不到图片。

成功输出一行，且只含这两个字段：

```json
{"question_id":"example-001","answer":"A"}
```

多选用 `"answer":"A,C"`。题号须原样返回，答案必须是允许的选项且不能重复。stdout 不放日志、解释或 Markdown。出错时 stderr 输出简短诊断并以非零退出码结束。模板不会从任意解释文本中猜字母，也不会在失败时默认选 A。

每题是独立进程、独立上下文和临时工作目录；不跨题共享模型答案或可写缓存。代码目录和官方资源目录只读。可读的静态规则索引与公开示例不属于跨题答案缓存。读取随包文件使用 `Path(__file__).resolve()`，不能依赖启动时的当前目录。

## 3. 模型网关与预算

平台逐题注入：

| 环境变量 | 含义 |
| --- | --- |
| `WARGAME_MODEL_BASE_URL` | 允许使用的模型网关基础地址 |
| `WARGAME_MODEL_NAME` | 指定基础模型 |
| `WARGAME_ACCESS_TOKEN` | 该题的短期网关令牌，不能写入文件或日志 |
| `WARGAME_MAX_CALLS` | 每题模型请求上限 |
| `WARGAME_MAX_OUTPUT_TOKENS` | 单次请求输出 Token 上限 |
| `WARGAME_TIMEOUT_SECONDS` | 当前题剩余可用时间上限 |
| `WARGAME_RULES_PATH` | 官方只读规则文件绝对路径 |

`ModelClient.complete(messages, temperature=0, max_tokens=None)` 返回 `{"output": "模型原始文本", "usage": {...}}`。SDK 使用兼容 Chat Completions 的非流式请求；不自动重试。失败尝试也消耗本地调用槽位。实际可执行额度、已用 Token 和总时间由平台网关与隔离执行器控制，修改 SDK 或环境变量不能增加平台额度。

默认 solver 只发一次模型请求，关键词检索和答案格式检查在本地执行。开发者可以用 Python 显式编排多步流程，但所有步骤共同消耗同一道题的预算。第一版不支持模型返回 `tool_calls` 后自动执行任意工具；需要调用检索、图像或校验函数时，由 solver 直接调用。

## 4. 官方规则与检索

官方统一提供 `rules.md`、`manifest.json`、`chunks.jsonl`；原文按字节保留，manifest 记录版本和哈希。片段提供语义条款编号、章节路径和原文行号。可直接读取原文，也可重写关键词检索、切块和排序，或携带基于同版公开规则生成的索引。模板默认最多检索 4 段、总计 5,000 字符，不在中途截断表格。

当前原文提到的 `adjudication_tables_v1.1.json` 与图示尚未随资料提供；请勿假定这些附件存在。当前表格保持原始文本、制表符和空白，不自动填零或补齐数据。正式规则如有勘误应由主办方统一发布新版本，选手不能自行替换比赛的规范来源。

`resources/examples.json` 初始为空，可加入获准公开开发集样例，格式为 `[{"question":"...","answer":"A"}]`。本地模拟题与公开开发集用于调试，不代表隐藏测试集成绩。

## 5. 图像工具

默认流程只使用标准库，原图原样转发。`tools.crop_image(data_url, [left, top, right, bottom])` 是可选工具，只有官方运行环境预装的 Pillow 可用时才能调用；返回 PNG data URL，并限制坐标范围。它不默认裁剪图片，也不会自动编造截图中不存在的内容。新增图片会增加模型输入用量，应计入统一预算。参赛者不能通过依赖锁自行安装其他版本。

## 6. 自检与打包

网页提供的“提交模板 ZIP”用于查看、编辑和上交策略，其内没有本地调试脚本。首次开发请下载“完整开发套件”，解压后确认根目录同时有 `submission/`、`official_resources/rules/` 和 `scripts/`。单独下载的规则资料也可用于阅读或生成规则索引。

在完整开发套件的根目录运行，而不是在 `submission/` 内运行：

```text
python scripts/build_submission.py local-mock --calls 3
python scripts/build_submission.py build --output dist/my_submission.zip
```

模拟检查只访问本机临时假网关，不发送外部 API 请求，不花费模型额度。`--calls` 指定每题调用上限，默认 3，可设 1～100；允许 0 次到上限之间的合法策略，默认基线仍只调用 1 次。假网关本身也会拒绝超额请求，因此改动 SDK 不会让这个检查放行超额。自检结果中 `mock_calls` 是实际模拟调用次数，`external_api_calls` 为 0；这不是正式比赛的模型额度设置。

它验证包结构、入口、模拟输入和答案格式及请求数；合成题中带有图片，但成功返回本身不能证明策略确实利用了图片，也不能证明答题准确率。该工具只供开发者检查自己编写的代码，不替代平台正式隔离环境检查。

打包脚本生成的最终 ZIP 根目录直接是 agent.json 等文件；不要上传含 `scripts/` 和官方规则的整个开发套件。也可以不用打包脚本，自行压缩修改后的提交文件：既支持根目录直接放 agent.json，也支持所有文件统一位于唯一一层 `submission/` 内，其他项目外层目录不受支持。

默认打包仅收集规定目录与文本源码，排除 Python 缓存。手动压缩也应排除 `__pycache__`、`.pyc`、虚拟环境和本地凭据。当前限制为 512 个成员、单文件 16 MiB、全部文件 32,000,000 字节、压缩后 20 MiB；实际平台校验规则以发布版本为准。上传后先做平台隔离自检，通过后才可注册参赛和启动正式评测。本地模拟检查不能替代该步骤；主办方电脑的隔离环境不可用时，网页允许上传，但会阻止自检、注册和智能体正式启动。

## 7. 成绩与复现

四个维度沿用平台准确率和固定权重；Agent 外层返回格式符合规范不代表答对。模型原答无效、接口失败和最终选项错误分别保留诊断状态。多步骤策略与单次推理须在明确预算条件下比较。平台保存提交包摘要、规则版本、模型与预算快照、模型调用用量；私有密钥和隐藏参考答案不提供给 Agent。
