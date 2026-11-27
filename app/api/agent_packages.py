from fastapi import APIRouter, File, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel, ConfigDict, Field
from app.services import agent_packages as packages

router = APIRouter(prefix='/api/agent-packages')


class Registration(BaseModel):
    model_config = ConfigDict(extra='forbid')
    model_id: str = Field(min_length=1, max_length=100)


@router.get('')
def listing():
    return packages.list_packages()


@router.get('/template.zip')
def template():
    return Response(packages.download_bundle('template'), media_type='application/zip',
                    headers={'Content-Disposition': 'attachment; filename=submission.zip'})


@router.get('/rules.zip')
def rules():
    return Response(packages.download_bundle('rules'), media_type='application/zip',
                    headers={'Content-Disposition': 'attachment; filename=wargame-rules-v1.zip'})


@router.get('/developer-kit.zip')
def developer_kit():
    return Response(packages.developer_kit(), media_type='application/zip',
                    headers={'Content-Disposition': 'attachment; filename=wargame-developer-kit.zip'})


@router.post('/upload')
async def upload(file: UploadFile = File(...)):
    if not (file.filename or '').lower().endswith('.zip'):
        raise ValueError('请上传 submission ZIP 项目文件')
    raw = await file.read(packages.MAX_ZIP + 1)
    import asyncio
    return await asyncio.to_thread(packages.upload, raw)


@router.post('/{identity}/selftest')
async def selftest(identity: str):
    return await packages.selftest(identity)


@router.post('/{identity}/register')
def register(identity: str, data: Registration):
    return packages.register(identity, data.model_id)
