"""Build the official isolation image and test it without paid model calls."""
import asyncio
import json
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from app.services.agent_runtime import _docker_binary, selftest_package, IMAGE_DEFAULT


def main():
    docker = _docker_binary()
    if not docker:
        print('尚未找到 Docker Desktop。请安装后重试。')
        return 1
    check = subprocess.run([docker, 'info', '--format', '{{.OSType}}'], capture_output=True, timeout=30)
    if check.returncode or check.stdout.strip() != b'linux':
        print('Docker Linux 容器尚未就绪。请先在 BIOS 开启 CPU 虚拟化，完成 Windows 重启，然后启动 Docker Desktop。')
        return 1
    result = subprocess.run([docker, 'build', '-t', IMAGE_DEFAULT, str(ROOT / 'docker' / 'agent')], cwd=ROOT)
    if result.returncode:
        print('镜像构建失败，请检查 Docker 日志和镜像下载网络。')
        return result.returncode
    result = asyncio.run(selftest_package(ROOT / 'submission', ROOT / 'official_resources' / 'rules' / 'rules.md'))
    print(json.dumps({'ok': result['ok'], 'detail': result['detail'], 'paid_model_calls': result['paid_model_calls']}, ensure_ascii=False))
    if result['ok']:
        print('隔离执行验证通过。请打开评测网站，在参赛名单中刷新运行环境。')
    return 0 if result['ok'] else 1


if __name__ == '__main__':
    raise SystemExit(main())
