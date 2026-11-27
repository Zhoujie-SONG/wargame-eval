"""Edit these instructions and evidence limits to optimize your strategy."""
SYSTEM_PROMPT = '''你正在回答图像选择题。以本题题干和截图为事实依据；检索到的规则仅说明通用机制，不能代替截图中未显示的事实。
检查各选项与可见证据和适用规则是否一致。最终只输出选项字母；多选用英文逗号分隔，例如 A,C。不输出解释、Markdown 或无关字段。'''
MAX_RULE_CHUNKS = 4
MAX_RULE_CHARACTERS = 5000
MAX_EXAMPLES = 2
