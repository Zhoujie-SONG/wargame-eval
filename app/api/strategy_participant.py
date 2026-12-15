"""Serve non-executing source-ZIP checks using the published practice runtime."""
from __future__ import annotations

import asyncio
import hashlib
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path
import tempfile
from zipfile import ZipFile

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse
from starlette.concurrency import run_in_threadpool


# Import only the official runtime shipped with the site, never an uploaded ZIP.
_APP_DIR = Path(__file__).resolve().parents[1]
_ARCHIVE = next(
    (
        path
        for path in (
            _APP_DIR / 'public_web/strategy/downloads/miaosuan_100_practice.zip',
            _APP_DIR / 'web/strategy/downloads/miaosuan_100_practice.zip',
        )
        if path.is_file()
    ),
    _APP_DIR / 'public_web/strategy/downloads/miaosuan_100_practice.zip',
)


def _load_validator():
    # The published ZIP is trusted. Uploaded ZIPs are only passed to inspect_code_zip.
    member = 'src/wargame_benchmark/workflows/controlled_correction/agent/submission_zip.py'
    with tempfile.TemporaryDirectory(prefix='strategy_runtime_') as folder, ZipFile(_ARCHIVE) as archive:
        module_file = Path(folder) / 'submission_zip.py'
        module_file.write_bytes(archive.read(member))
        spec = spec_from_file_location('strategy_submission_zip', module_file)
        if spec is None or spec.loader is None:
            raise ImportError('Cannot load the official submission validator')
        validator = module_from_spec(spec)
        spec.loader.exec_module(validator)
        return validator


_validator = _load_validator()
MAX_ARCHIVE_BYTES = _validator.MAX_ARCHIVE_BYTES
inspect_code_zip = _validator.inspect_code_zip
SCOPE_MESSAGE = "仅检测源码包结构，不运行程序或计分。"
ERROR_MESSAGES = {
    "PACKAGE_ARCHIVE_SIZE_INVALID": f"请选择非空的 ZIP 文件，大小不超过 {MAX_ARCHIVE_BYTES // (1024 * 1024)} MiB。",
    "PACKAGE_ARCHIVE_INVALID": "无法读取 ZIP 文件，请重新打包。",
    "PACKAGE_ARCHIVE_DIRECTORY_INVALID": "ZIP 目录无效，请重新打包。",
    "PACKAGE_MEMBER_COUNT_INVALID": "源码包内的文件数量不符合要求。",
    "PACKAGE_MEMBER_PATH_INVALID": "请按练习包的目录结构存放源码。",
    "PACKAGE_MEMBER_FORBIDDEN": "请移除允许提交范围以外的文件。",
    "PACKAGE_MEMBER_LOCATION_INVALID": "请上传打包脚本生成的 submission.zip。",
    "PACKAGE_TOOL_PATH_INVALID": "请将 .py 工具文件直接放在 tools/ 下。",
    "PACKAGE_DOCUMENT_PATH_INVALID": "提交包只允许规定路径内的 Python 源码。",
    "PACKAGE_WHEEL_PATH_INVALID": "提交包只允许规定路径内的 Python 源码。",
    "PACKAGE_CODE_ONLY_REQUIRED": "源码包仅可包含 agent.py、llm.py、tools/*.py 和 src/ 下的自编 Python 模块。",
    "PACKAGE_MEMBER_DUPLICATE": "ZIP 包含重复文件，请重新打包。",
    "PACKAGE_MEMBER_CASE_COLLISION": "有文件路径仅大小写不同，请修改名称。",
    "PACKAGE_MEMBER_TYPE_INVALID": "源码包只允许普通文件和目录。",
    "PACKAGE_CREDENTIAL_FORBIDDEN": "请移除源码包中的密钥等访问凭证，重新打包。",
    "PACKAGE_ENCRYPTION_FORBIDDEN": "请上传未加密的 ZIP。",
    "PACKAGE_COMPRESSION_UNSUPPORTED": "不支持此压缩方式，请用练习包中的 pack_agent.py 重新打包。",
    "PACKAGE_MEMBER_SIZE_INVALID": "源码文件大小无效或超过限制。",
    "PACKAGE_COMPRESSION_RATIO_EXCEEDED": "源码包压缩比例超过限制，请重新打包。",
    "PACKAGE_DIRECTORY_DATA_INVALID": "ZIP 目录条目无效，请重新打包。",
    "PACKAGE_EXPANDED_SIZE_EXCEEDED": "源码包解压后的总大小超过限制。",
    "PACKAGE_MEMBER_PATH_CONFLICT": "文件与目录重名，请改名后重新打包。",
    "PACKAGE_REQUIRED_FILE_MISSING": "源码包根目录须包含 agent.py。",
    "PACKAGE_REQUIRED_FILE_EMPTY": "根目录的 agent.py 不能为空。",
    "PACKAGE_TEXT_ENCODING_INVALID": "Python 源码须使用 UTF-8 编码。",
}


def _result(code: str, message: str) -> dict:
    return {"accepted": False, "code": code, "message": message, "check_kind": "structure",
            "checks": [], "execution_checked": False, "scope_message": SCOPE_MESSAGE}


def check_status() -> dict:
    return {"available": True, "check_kind": "structure", "max_archive_bytes": MAX_ARCHIVE_BYTES,
            "execution_checked": False, "scope_message": SCOPE_MESSAGE}


def check_submission(payload: bytes) -> dict:
    """Present the shared source-package validator's result for the participant page."""
    try:
        files = inspect_code_zip(payload)
    except ValueError as error:
        code = str(error)
        if code in ERROR_MESSAGES:
            return _result(code, ERROR_MESSAGES[code])
        return _result("CHECK_UNAVAILABLE", "检测暂时无法完成，请稍后重试。")
    result = _result("PACKAGE_STRUCTURE_ACCEPTED", "源码包结构符合要求。")
    result.update(accepted=True, file_count=len(files), total_bytes=sum(map(len, files.values())),
                  archive_bytes=len(payload), archive_sha256=hashlib.sha256(payload).hexdigest(),
                  checks=[{"label": label, "pass": True}
                          for label in ("ZIP 文件", "入口文件 agent.py", "文件和目录", "源码编码")])
    return result


router = APIRouter(prefix='/api/participant', tags=['strategy participant'])


def _error(status, code, message):
    return JSONResponse(_result(code, message), status_code=status)


@router.get('/check/status')
def status():
    return check_status()


@router.post('/check')
async def check(request: Request):
    if request.headers.getlist('origin') != [str(request.base_url).rstrip('/')]:
        return _error(403, 'REQUEST_ORIGIN_INVALID', '请从当前页面上传源码包。')
    types = request.headers.getlist('content-type')
    if len(types) != 1 or types[0].split(';', 1)[0].strip().lower() != 'application/zip':
        return _error(415, 'REQUEST_CONTENT_TYPE_INVALID', '上传内容须为 application/zip 格式的源码包。')
    lengths = request.headers.getlist('content-length')
    if not lengths:
        return _error(411, 'REQUEST_LENGTH_REQUIRED', '上传请求须声明文件大小。')
    if (len(lengths) != 1 or not lengths[0].isascii() or not lengths[0].isdigit()
            or len(lengths[0]) > 12 or request.headers.get('transfer-encoding') is not None):
        return _error(400, 'REQUEST_LENGTH_INVALID', '上传文件大小声明无效。')
    size = int(lengths[0])
    if not 0 < size <= MAX_ARCHIVE_BYTES:
        return _error(413, 'PACKAGE_ARCHIVE_SIZE_INVALID', '压缩包为空或超过允许大小，请重新打包。')

    async def read_body():
        body = bytearray()
        async for chunk in request.stream():
            if len(body) + len(chunk) > MAX_ARCHIVE_BYTES:
                return _error(413, 'PACKAGE_ARCHIVE_SIZE_INVALID', '压缩包超过允许大小，请重新打包。')
            if len(body) + len(chunk) > size:
                return _error(400, 'REQUEST_BODY_INCOMPLETE', '上传内容与声明大小不一致。')
            body.extend(chunk)
        if len(body) != size:
            return _error(400, 'REQUEST_BODY_INCOMPLETE', '上传内容不完整，请重新上传。')
        return bytes(body)

    try:
        payload = await asyncio.wait_for(read_body(), timeout=15)
        if isinstance(payload, JSONResponse):
            return payload
        return await run_in_threadpool(check_submission, payload)
    except asyncio.TimeoutError:
        return _error(408, 'REQUEST_BODY_TIMEOUT', '上传未完成，请重新上传。')
    except Exception:
        return _error(500, 'CHECK_UNAVAILABLE', '检测暂时无法完成，请稍后重试。')
