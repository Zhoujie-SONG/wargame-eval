"""Serve non-executing source-ZIP checks using the published practice runtime."""
from __future__ import annotations

import asyncio
from pathlib import Path
import sys
import tempfile
from zipfile import ZipFile

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse
from starlette.concurrency import run_in_threadpool


# Import only the official runtime shipped with the site, never an uploaded ZIP.
_ARCHIVE = Path(__file__).resolve().parents[1] / 'public_web/strategy/downloads/miaosuan_100_practice.zip'
_RUNTIME = tempfile.TemporaryDirectory(prefix='strategy_official_runtime_')
with ZipFile(_ARCHIVE) as archive:
    for name in (
        'wargame_benchmark/__init__.py',
        'wargame_benchmark/common/errors.py',
        'wargame_benchmark/common/jsonutil.py',
        'wargame_benchmark/workflows/controlled_correction/agent/packages.py',
        'wargame_benchmark/workflows/controlled_correction/agent/submission_check.py',
    ):
        target = Path(_RUNTIME.name) / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(archive.read('src/' + name))
sys.path.insert(0, _RUNTIME.name)
from wargame_benchmark.workflows.controlled_correction.agent.submission_check import (  # noqa: E402
    MAX_ARCHIVE_BYTES, _result, check_status, check_submission,
)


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
