# 公开测试题 v1 开发指南

请用 Python 3.10 或更高版本，在完整开发套件的根目录执行以下命令。主要修改 `submission/src/participant/` 下的提示词、规则检索、工具和求解流程。

**题包。** `public_test/v1/questions.json` 含 102 道原题，`images/` 含 51 张对应截图，来自 26 个回放。每道题的 `text` 包含原题和选项正文，`options` 列出可选字母，`image` 是相对 questions.json 的路径。`answers.json` 单独保存标准答案，供作答后评分。v1 用于调试游戏界面上的标记归属、算子标签和标记归属变化。

**1. 先验证评分。** 用随包的三行格式样例跑通以下命令。样例没有覆盖的题按缺答计入分母。

```powershell
python scripts/score_public.py --questions public_test/v1/questions.json --answers public_test/v1/answers.json --predictions public_test/v1/predictions.example.jsonl --output example-score.json
```

**2. 生成自己的预测。** 在 PowerShell 设置自己的兼容模型服务地址、视觉模型名和凭据，再运行自己的程序。首次可在命令末尾加 `--limit 3` 检查接口。请求真实模型会按服务商规则计费。

```powershell
$env:WARGAME_MODEL_BASE_URL = "https://你的服务地址/v1"
$env:WARGAME_MODEL_NAME = "你的视觉模型名称"
$env:WARGAME_ACCESS_TOKEN = Read-Host "输入自己的模型 API Key" -MaskInput
python scripts/run_public.py --questions public_test/v1/questions.json --output predictions.jsonl
```

上述凭据输入写法适用于 PowerShell 7。Windows PowerShell 5.1 可将已配置的 API Key 环境变量赋给 `WARGAME_ACCESS_TOKEN`。已有预测也可直接进入评分步骤，每行格式为 `{"question_id":"题号","answer":"A"}`，多选写为 `"A,C"`。

**3. 评分并查看错题。**

```powershell
python scripts/score_public.py --questions public_test/v1/questions.json --answers public_test/v1/answers.json --predictions predictions.jsonl --output score.json
```

比较版本时看总体准确率、各维度准确率、答题覆盖率和错题。单选须选中正确字母。多选须与标准答案集合完全一致，顺序不限。缺答、无效答案、答错均计 0。总体准确率的分母是全部 102 题。

平台综合分为 100 ×（0.35 × L2 主问题准确率 + 0.35 × L3 主问题准确率 + 0.15 × L1 子问题准确率 + 0.15 × L2 子问题准确率）。v1 收录 94 道 L1 子问题和 8 道 L2 子问题。依平台公式，缺少的维度贡献 0，**本题包全部答对时，总体准确率为 100%，加权分为 30 分**。公开试跑建议以准确率为主，正式全量成绩应单独比较。

**4. 提交版本。** 在 `submission/agent.json` 更新版本号，运行 `python scripts/build_submission.py build --output dist/submission.zip`，上交该 ZIP。
