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
            <h3>准备环境</h3>
            <p>使用 Python 3.11 或 3.12，推荐 3.11 对齐比赛环境。在参赛包解压目录安装依赖，安装入口会读取同包的锁定版本。</p>
            ${code("python -m pip install -r requirements.txt")}
            <p>固定使用 NumPy 1.26.4 和 SciPy 1.11.4，不单独升级或增加依赖。</p>
            <h4>统一评测基准模型</h4>
            <p>基准模型为阿里云百炼华北2（北京）的 <strong>Qwen3.7 Plus 固定快照</strong>，调用ID为 <code>qwen3.7-plus-2026-05-26</code>，关闭思考并支持工具调用。所有队伍使用同一模型快照、服务渠道和每题预算；正式题集拟每次抽取100题。其余统一参数、测评次数及费用承担以赛前公告为准。</p>
            <p>练习包默认已配置同款模型及关闭思考参数。本地练习自行配置API密钥并由服务账户计费；正式评测由平台提供网关访问配置，个人密钥不进入源码提交包。</p>
            <details class="technical-details">
              <summary>模型连接怎么配置</summary>
              <p>当前默认接口为百炼北京的 <code>https://dashscope.aliyuncs.com/compatible-mode/v1</code>，模型为 <code>qwen3.7-plus-2026-05-26</code>，附加参数为 <code>{"enable_thinking":false}</code>。令牌留在本机，不写入提交源码；使用默认配置时只需设置 <code>WARDIAG_ACCESS_TOKEN</code>。</p>
              <p>Windows PowerShell 示例：</p>
              ${code('$env:WARDIAG_MODEL_BASE_URL="https://dashscope.aliyuncs.com/compatible-mode/v1"\n$env:WARDIAG_MODEL_NAME="qwen3.7-plus-2026-05-26"\n$env:WARDIAG_ACCESS_TOKEN="你的访问令牌"\n$env:WARDIAG_MODEL_EXTRA_BODY=\'{"enable_thinking":false}\'\npython run.py --limit 5')}
              <p><code>$env:</code> 仅对当前窗口及其子进程生效。请在同一窗口运行命令；从资源管理器另行双击脚本不会继承这些临时设置。</p>
            </details>
          </div>
        </section>

        <section class="dev-step">
          <div class="step-mark">2</div>
          <div class="step-body">
            <h3>修改 agent.py</h3>
            <p>从提示词和 <code>answer()</code> 开始，改进决策、搜索和工具调用，也可整体重写作答算法。</p>
            <details class="technical-details">
              <summary>可以修改哪些文件</summary>
              <table class="score-table">
                <thead><tr><th scope="col">位置</th><th scope="col">修改范围</th></tr></thead>
                <tbody>
                  <tr><th scope="row"><code>agent.py</code></th><td>可重写提示词、算法和调用流程，保留入口文件名及输入输出接口。</td></tr>
                  <tr><th scope="row"><code>llm.py</code></th><td>可修改模型客户端；沿用示例入口时保留其调用接口。</td></tr>
                  <tr><th scope="row"><code>tools/*.py</code></th><td>可增删改直属 Python 工具。沿用示例工具循环时完成导入与 <code>TOOLS</code> 登记，并同步提示词。</td></tr>
                  <tr><th scope="row"><code>src/</code> 下自编模块</th><td>可拆分自己的决策代码，如 <code>src/my_agent/decision.py</code>，保留实际导入的目录结构。</td></tr>
                  <tr><th scope="row">官方文件</th><td><code>src/wargame_benchmark/</code>、运行清单、锁定依赖、规则、题库、裁判和运行打包脚本保持原样。</td></tr>
                </tbody>
              </table>
              <p>自编模块不使用官方命名空间，只使用比赛环境已有依赖。删除工具时一并清理导入、登记和调用。</p>
            </details>
            <details class="technical-details">
              <summary>每题模型预算</summary>
              <p>每题累计最多 6 次模型请求，包含失败、重试和格式重交；每次最多 4096 输出 token，累计最多 8192 输出 token。累计输入最多 1,200,000 个 UTF-8 JSON 字节，包含消息、工具定义和返回内容。</p>
              <p>多 Agent、线程和子进程共享同一题预算。模型轮数与输出额度只可在上限内调低，本地工具循环不增加模型额度；具体设置见包内 README.md。</p>
            </details>
            <details class="technical-details">
              <summary>入口输入与答卷格式</summary>
              <p>每题独立启动。标准输入接收含 <code>question_id</code> 和 <code>messages</code> 的 UTF-8 JSON；标准输出只写一行答卷，<code>answer</code> 为字符串，日志写标准错误。</p>
              ${code('{"question_id":"原题号","answer":"按题末格式填写的答案文本"}')}
            </details>
          </div>
        </section>

        <section class="dev-step">
          <div class="step-mark">3</div>
          <div class="step-body">
            <h3>本地练习</h3>
            ${code("python run.py")}
            <p><code>python run.py</code> 运行完整100题。首次调试可用 <code>python run.py --limit 5</code>；Windows 也可在配置好模型的同一 PowerShell 窗口运行 <code>.&#92;run.cmd</code>，该脚本只先试5题。检查退出码为 0，各题均有答卷，再查看得分。</p>
            <details class="technical-details">
              <summary>续跑、重新计分与纯本地模式</summary>
              <p>中断后加 <code>--resume</code> 继续同一版本。仅当你已将 Agent 改为不调用模型时，才使用 <code>--no-model</code>；该参数不会将默认示例自动变成本地模型。只对已有答卷重新计分：</p>
              ${code("python score.py answers.json")}
              <p>收到新版练习包后解压到新目录，迁入自己的代码，使用新版裁判重新作答。</p>
            </details>
          </div>
        </section>

        <section class="dev-step">
          <div class="step-mark">4</div>
          <div class="step-body">
            <h3>生成 submission.zip</h3>
            ${code("python -I pack_agent.py")}
            <p>生成的 <code>submission.zip</code> 只包含允许提交的 Python 源码，交付这个源码包即可。</p>
            <a href="#check" data-to="check" class="check-cta">下一步，检测提交包 →</a>
          </div>
        </section>
        <p class="note">正式提交渠道、日期与统一运行条件以赛事公告为准。</p>
      </div>`;
  }

  function renderScoring(container) {
    targetElement(container).innerHTML = `
      <div class="scoring-content">
        <p>每题满分 1 分，当前100题满分100分，空答得 0 分。比赛按累计总分排名，整题正确率单独统计。</p>
        <table class="score-table">
          <thead><tr><th scope="col">题型</th><th scope="col">得分规则</th></tr></thead>
          <tbody>
            <tr><th scope="row">综合策略生成</th><td>完整合法纯策略满足题给达标标准得 1 分，其他答案得 0 分，允许多个达标解。</td></tr>
            <tr><th scope="row">可行动作分析</th><td>按本方非法行动的正确集合与提交集合的交并比计分，两集合均为空得 1 分。</td></tr>
            <tr><th scope="row">行动结果推演</th><td>确定状态按所问字段等权；联合概率按完整结果及其概率评分；条件分支分别评分后等权平均。</td></tr>
            <tr><th scope="row">局面价值评估</th><td>按距最近可接受档的档距计分，每相差一档扣 0.25 分，最低 0 分。</td></tr>
            <tr><th scope="row">博弈策略计算</th><td>提交双方概率策略，两方单独偏离可增加的收益之和不超过 0.01 得 1 分，否则得 0 分。</td></tr>
          </tbody>
        </table>
        <details class="technical-details">
          <summary>格式、概率与特殊情况</summary>
          <p>保留题面完整行动编号、JSON 层级、信息集和模板标签。综合题须填写本方全部信息集；均衡题须填写双方全部信息集与合法行动，包含零概率行动和未到达信息集。概率非负，每集总和为 1，和的数值误差容许 1e-8。</p>
          <p>综合题的达标收益差严格小于题给阈值，等于阈值不通过。均衡题固定另一方策略，分别计算每方单独改变完整策略可增加的最大收益。</p>
          <p>集合题多选、漏选都会扣分，未知编号或无法识别的格式得 0 分。确定状态推演中，遗漏、无效或冲突重复字段只影响对应字段；数值 3 与 3.00 等价，未知值和后继记录缺失分别判断。</p>
          <p>联合概率按完整结果及其概率匹配，在题给概率精度内可满分，其他合法分布按 1 减去总变差计分。条件分支分别评分后等权平均。</p>
          <p>价值题使用题给十档，每档宽 10 个百分点，前九档左闭右开，最后一档为 <code>[0.90,1.00]</code>。参考值距内部档边界不超过 0.005（0.5 个百分点）时，两侧相邻档均可满分；其他答案按距最近可接受档计分。</p>
          <p class="note">按当前题面的格式作答，使用同一题包的运行与评分文件。</p>
        </details>
      </div>`;
  }

  window.StrategyGuide = Object.freeze({
    renderGuide: renderGuide,
    renderScoring: renderScoring
  });
}());
