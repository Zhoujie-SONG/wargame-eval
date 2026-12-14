(function () {
  "use strict";

  function escapeHTML(value) {
    return String(value).replace(/[&<>"']/g, function (char) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char];
    });
  }

  function targetElement(container) {
    var element = typeof container === "string" ? document.querySelector(container) : container;
    if (!element || typeof element.innerHTML !== "string") {
      throw new TypeError("请提供有效的内容容器。");
    }
    return element;
  }

  function code(text) {
    return '<pre class="code-line"><code>' + escapeHTML(text) + "</code></pre>";
  }

  function renderGuide(container) {
    targetElement(container).innerHTML = `
      <div class="development-content">
        <section class="dev-step">
          <div class="step-mark">1</div>
          <div class="step-body">
            <h3>安装依赖并试跑</h3>
            <p>解压练习包，用 VS Code 打开包含 <code>run.py</code> 的文件夹。在终端安装依赖。</p>
            ${code("python -m pip install -r requirements.lock")}
            <p>打开 <code>model_config.json</code>，把自己的百炼北京 API Key 填入 <code>"api_key": ""</code> 的空引号中。保存后，在终端试跑 5 题。</p>
            ${code("python run.py --limit 5 --resume")}
            <p>密钥以明文保存在本地，请勿分享配置文件或整个练习目录。正式评测由平台提供凭证。</p>
            <details class="technical-details">
              <summary>查看默认模型配置</summary>
              <p>模型 ID　<code>qwen3.7-plus-2026-05-26</code></p>
              <p>北京接口　<code>https://dashscope.aliyuncs.com/compatible-mode/v1</code></p>
              <p>关闭深度思考　<code>{"enable_thinking":false}</code></p>
            </details>
          </div>
        </section>

        <section class="dev-step">
          <div class="step-mark">2</div>
          <div class="step-body">
            <h3>开发智能体</h3>
            <p>打开 <code>agent.py</code>，在 <code>answer()</code> 中调整作答流程，在 <code>tool_definitions()</code> 中选择工具。示例提供规则检索和 2×2 零和博弈求解器。详见包内 <code>README.md</code>。</p>
            <details class="technical-details">
              <summary>哪些文件可以修改</summary>
              <table class="score-table">
                <thead><tr><th scope="col">位置</th><th scope="col">修改范围</th></tr></thead>
                <tbody>
                  <tr><th scope="row"><code>model_config.json</code></th><td>仅在个人练习目录填写 <code>api_key</code>，提交时排除该文件。</td></tr>
                  <tr><th scope="row"><code>agent.py</code></th><td>可重写作答逻辑。请保留文件名和输入输出接口。</td></tr>
                  <tr><th scope="row"><code>llm.py</code></th><td>可修改模型客户端。沿用示例入口时，保留原调用接口。</td></tr>
                  <tr><th scope="row"><code>tools/*.py</code></th><td>可增删或修改工具文件，直接放在 <code>tools/</code> 下。沿用示例时，记得更新导入语句、<code>TOOLS</code> 和提示词。</td></tr>
                  <tr><th scope="row"><code>src/</code></th><td>可添加自编模块，如 <code>src/my_agent/decision.py</code>。请保留导入所需的目录结构。</td></tr>
                  <tr><th scope="row">官方文件</th><td><code>src/wargame_benchmark/</code>、运行清单、依赖文件、规则、题库、裁判程序、运行脚本和打包脚本均须保持原样。</td></tr>
                </tbody>
              </table>
              <p>自编模块请使用独立的包名。可用依赖为 Python 标准库、NumPy 1.26.4 和 SciPy 1.11.4。</p>
            </details>
            <details class="technical-details">
              <summary>输入与答卷格式</summary>
              <p>每道题单独启动一次程序。程序从标准输入读取 UTF-8 编码的 JSON，包含 <code>question_id</code> 和 <code>messages</code>。标准输出仅写一行 JSON，<code>answer</code> 为字符串。日志写入标准错误。</p>
              ${code('{"question_id":"原题号","answer":"按题末格式填写的答案文本"}')}
            </details>
          </div>
        </section>

        <section class="dev-step">
          <div class="step-mark">3</div>
          <div class="step-body">
            <h3>继续练习</h3>
            ${code("python run.py --resume")}
            <p>在 <code>answers.json</code> 中查看答卷，在 <code>results.json</code> 中查看得分。</p>
          </div>
        </section>

        <section class="dev-step">
          <div class="step-mark">4</div>
          <div class="step-body">
            <h3>打包与提交</h3>
            ${code("python -I pack_agent.py")}
            <p>在下一页检测生成的 <code>submission.zip</code>。检测通过后，将该文件作为邮件附件提交。</p>
            <a href="#check" data-to="check" class="check-cta">检测与提交 →</a>
          </div>
        </section>
      </div>`;
  }

  function renderScoring(container) {
    targetElement(container).innerHTML = `
      <div class="scoring-content">
        <p>每题满分 1 分，未作答得 0 分。比赛按总分排名。整题正确率单独统计，指满分题数占全部题数的比例。</p>
        <table class="score-table">
          <thead><tr><th scope="col">题型</th><th scope="col">得分规则</th></tr></thead>
          <tbody>
            <tr><th scope="row">综合策略生成</th><td>提交本方完整的行动概率分布。保底收益损失严格小于题设阈值时得 1 分，否则得 0 分。满分策略可以不止一种。</td></tr>
            <tr><th scope="row">可行动作分析</th><td>按所选非法行动与正确答案的交并比计分。如果没有非法行动，按题目格式填“无”得 1 分。</td></tr>
            <tr><th scope="row">行动结果推演</th><td>确定状态按所问字段等权计分。联合概率按完整结果及其概率计分。各条件分支分别计分后取平均值。</td></tr>
            <tr><th scope="row">局面价值评估</th><td>选中满分档得 1 分。与最近的满分档相差 1 档得 0.5 分，差 2 档得 0.25 分，差 3 档及以上得 0 分。</td></tr>
            <tr><th scope="row">博弈策略计算</th><td>提交双方的概率策略。分别计算双方单独调整策略能增加的最大收益。两者之和不超过 0.01 时得 1 分，否则得 0 分。</td></tr>
          </tbody>
        </table>
        <details class="technical-details">
          <summary>作答格式与计分细则</summary>
          <p><strong>作答格式</strong>　请保留题目中的完整行动编号、JSON 层级、信息集和模板标签。</p>
          <p><strong>行动概率</strong>　综合策略生成填写本方的行动概率，博弈策略计算填写双方的行动概率。两类题都要覆盖所有信息集和合法行动，包括未到达的信息集和概率为 0 的行动。各项概率不得为负。每个信息集内的概率之和应为 1，允许误差为 <code>1e-8</code>。</p>
          <p><strong>综合策略生成</strong>　保底收益指对手做出最佳应对时，本方的期望收益。用最优保底收益减去提交策略的保底收益，即为损失。若题设阈值为 1，损失为 10 − 9.4 = 0.6 时得 1 分，损失恰好为 1 时得 0 分。</p>
          <p><strong>可行动作分析</strong>　选对 3 项、错选 1 项、漏选 1 项时，得分为 3 ÷（3 + 1 + 1）= 0.6 分。若出现题目中没有的编号，或答案格式无法识别，得 0 分。</p>
          <p><strong>行动结果推演</strong>　确定状态题中，漏填、填错或重复填写且内容冲突，只影响对应字段的得分。数值 3 与 3.00 等价。“值未知”和“没有后继记录”分开判断。联合概率题中，完整结果须逐项匹配，概率在要求的精度内得满分。其他合法分布的得分为 1 减去总变差距离。</p>
          <p>把每种完整结果的预测概率与参考概率相减，取绝对值后相加，再除以 2，就是总变差距离。例如，两种结果的参考概率为 70% 和 30%，预测为 60% 和 40%，得分为 1 − (0.10 + 0.10) ÷ 2 = 0.90 分。</p>
          <p><strong>局面价值评估</strong>　从 10 个胜率区间中选一档。每档宽 10 个百分点，前 9 档含下限、不含上限，最后一档为 <code>[0.90, 1.00]</code>。参考值距两档分界线不超过 0.005（0.5 个百分点）时，选任一相邻档均得满分。例如参考胜率为 49.8% 时，选 40% 至 50% 档或 50% 至 60% 档均得 1 分，选 60% 至 70% 档得 0.5 分，选 70% 至 80% 档得 0.25 分。</p>
          <p><strong>博弈策略计算</strong>　计算一方的最大收益增量时，该方可以调整自己的完整策略，另一方的策略保持不变。</p>
        </details>
      </div>`;
  }

  window.StrategyGuide = Object.freeze({
    renderGuide: renderGuide,
    renderScoring: renderScoring
  });
}());
