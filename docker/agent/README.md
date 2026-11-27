# 智能体隔离镜像

在本目录构建（需要 Docker Linux 容器模式）：

```sh
docker build -t wargame-agent-python:v1 .
```

平台通过 `WARGAME_AGENT_IMAGE` 选择镜像；每次运行解析为不可变 image ID。
此镜像由主办方维护，选手包不能替换 supervisor。不支持宿主机裸执行降级。
基础环境为 Python 3.12 标准库，无网络安装依赖；升级依赖时统一发布新镜像版本。

每题使用独立容器，包和官方规则以只读方式挂载，仅 `/scratch` 可写。
选手进程为 UID/GID 65534 且不保留 Linux capabilities；受信任 supervisor
仅保留 SETUID、SETGID、KILL，用于降权启动及超限时终止选手进程，
并用独立管道代理到平台模型客户端。
平台限制真实转发调用次数、单次输出 token、整题时间、16 MiB JSON 输入，
容器限制 1 CPU、512 MiB 内存、64 个进程及 64 MiB 临时空间。
本地 Python 工具调用次数不伪装为可计量额度；其消耗受容器资源和整题时限约束。
HTTP 错误请求也计入调用额度，429 不自动重试，选手重试须使用剩余额度。

所有题目模型请求经平台统一代理，不把模型主密钥、数据库或答案挂入容器。
远程图片地址及 function/tool_calls API 暂不支持；可在程序内部调用检索和计算工具。
运行 `tests/test_agent_runtime.py` 中可选 Docker 测试前设置 `WARGAME_TEST_DOCKER=1`。
