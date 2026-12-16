"""Unified competition portal & three-track evaluation website served by start.py."""
from functools import lru_cache
import io
import json
import os
import re
from pathlib import Path
from typing import Literal
from zipfile import ZIP_DEFLATED, ZipFile

from fastapi import APIRouter, FastAPI, HTTPException, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, RedirectResponse, Response
from fastapi.staticfiles import StaticFiles
from starlette.routing import Route

from app import organizer
from app.api import agent_packages
from app.api.competition import router as competition_router
from app.api.entry_json import router as json_entry_router
from app.api.run_comparison import router as run_comparison_router
from app.api.strategy_participant import router as strategy_participant_router
from app.services.public_results import read_website_results as read_results
from app.services.public_charts import comparison_svg


APP_DIR = Path(__file__).resolve().parent
REPO_DIR = APP_DIR.parent
PUBLIC_WEB = APP_DIR / "public_web"
WEB_DIR = APP_DIR / "web"


@lru_cache(maxsize=1)
def _public_sample_zip() -> bytes:
    """Package public_test/v1 and public runner/scorer scripts into a downloadable ZIP."""
    buf = io.BytesIO()
    with ZipFile(buf, "w", compression=ZIP_DEFLATED) as zf:
        sample_dir = REPO_DIR / "public_test" / "v1"
        questions = json.loads((sample_dir / "questions.json").read_text(encoding="utf-8"))
        images = sorted({q["image"] for q in questions})
        if any(not re.fullmatch(r"images/[0-9a-f]{64}\.png", name) for name in images):
            raise ValueError("公开题库图片路径无效")
        for name in ("questions.json", "answers.json", "manifest.json", "predictions.example.jsonl", *images):
            zf.write(sample_dir / name, f"public_test/v1/{name}")
        for name in ("scripts/run_public.py", "scripts/score_public.py", "docs/public-test-v1.md"):
            zf.write(REPO_DIR / name, name)
    return buf.getvalue()


# Two ASGI entry points, not a URL-prefix check. Only the local app starts
# the organizer or includes its APIs; the contestant app is opt-in by route.
public_app = FastAPI(title="庙算杯参赛门户", openapi_url=None)
public = APIRouter()
public_app.include_router(strategy_participant_router)
public_app.get("/api/agent-packages/developer-kit.zip")(agent_packages.developer_kit)
public_app.get("/api/agent-packages/template.zip")(agent_packages.template)
public_app.get("/api/agent-packages/rules.zip")(agent_packages.rules)

app = FastAPI(title="庙算杯竞赛评测平台", version="1.4.0", lifespan=organizer.lifespan, openapi_url=None)
app.include_router(competition_router)
app.include_router(json_entry_router)
app.include_router(run_comparison_router)
app.include_router(agent_packages.router)
app.include_router(strategy_participant_router)

# Reuse organizer's direct /api/* routes (/api/dataset/*, /api/models/*, /api/images/*, /api/runs/*, /api/settings, etc.)
for route in organizer.app.router.routes:
    if isinstance(route, Route) and route.path.startswith("/api/") and route.path != "/api/health":
        app.router.routes.append(route)


@public_app.exception_handler(ValueError)
@app.exception_handler(ValueError)
async def value_error(request, exc):
    return JSONResponse({"detail": str(exc)}, status_code=400)


@public_app.exception_handler(RequestValidationError)
@app.exception_handler(RequestValidationError)
async def validation_error(request, exc):
    return JSONResponse(
        {"detail": [{"loc": list(e["loc"]), "msg": e["msg"], "type": e["type"]} for e in exc.errors()]},
        status_code=422,
    )


@public_app.middleware("http")
@app.middleware("http")
async def site_headers(request: Request, call_next):
    origin = request.headers.get("origin")
    if request.method not in ("GET", "HEAD", "OPTIONS") and (
        request.headers.get("sec-fetch-site") == "cross-site"
        or (origin and origin.rstrip("/") != str(request.base_url).rstrip("/"))
    ):
        return JSONResponse({"detail": "禁止跨站请求"}, status_code=403)
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "same-origin"
    response.headers["Cache-Control"] = "no-cache"
    response.headers["Content-Security-Policy"] = (
        "default-src 'self'; script-src 'self'; style-src 'self'; style-src-attr 'unsafe-inline'; "
        "img-src 'self' data: blob:; font-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
    )
    return response


@public.get("/")
def index():
    return FileResponse(PUBLIC_WEB / "index.html")


def _submission_email() -> str:
    """Only enable sending to a configured, single, non-placeholder mailbox."""
    address = os.getenv("WARGAME_SUBMISSION_EMAIL", "").strip()
    if not re.fullmatch(r"[a-zA-Z0-9_+-]+(?:\.[a-zA-Z0-9_+-]+)*@(?:[a-zA-Z0-9-]+\.)+[a-zA-Z]{2,}", address):
        return ""
    domain = address.split("@")[1].lower()
    if any(domain == d or domain.endswith("." + d) for d in
           ("example.com", "example.org", "example.net", "invalid", "test", "example", "localhost")):
        return ""
    return address


@public.get("/tracks/situation")
@public.get("/tracks/situation/participant")
@public.get("/tracks/situation/results")
def situation_participant():
    page = (PUBLIC_WEB / "situation.html").read_text(encoding="utf-8")
    return HTMLResponse(page.replace('data-recipient=""', f'data-recipient="{_submission_email()}"'))


@public.get("/api/public/participant-guide.md")
def participant_guide():
    return FileResponse(REPO_DIR / "submission/docs/participant_guide_zh.md", filename="participant_guide_zh.md")


@app.get("/admin/situation")
def situation_admin_workbench():
    return FileResponse(WEB_DIR / "index.html")


@public.get("/api/public/sample-questions.zip")
def public_sample_questions():
    return Response(
        _public_sample_zip(),
        media_type="application/zip",
        headers={"Content-Disposition": "attachment; filename=wargame-situation-public-test-v1.zip"},
    )


@public.get("/tracks/opponent")
@public.get("/tracks/opponent/preview")
def opponent_preview():
    return FileResponse(PUBLIC_WEB / "opponent.html")


@public.get("/tracks/strategy/participant")
def strategy_participant():
    # Keep assets/ and downloads/ at their original relative URLs.
    return FileResponse(PUBLIC_WEB / "strategy" / "index.html")


@public.get("/tracks/strategy")
def strategy_redirect():
    return RedirectResponse(url="/tracks/strategy/", status_code=307)


@app.get("/api/health")
def health():
    return {"status": "ok", "version": "1.4.0", "site": "unified-portal"}


@public.get("/api/public/results")
def results():
    return {"results": read_results()}


@public.get("/api/public/charts/{chart}.svg")
def comparison_chart(chart: Literal["radar", "ranking"], id: list[str] = Query(...), dark: bool = False):
    if not 2 <= len(id) <= 8 or len(set(id)) != len(id):
        raise HTTPException(400, "请选择 2 至 8 条不同的成绩")
    published = {row["id"]: row for row in read_results()}
    if any(key not in published for key in id):
        raise HTTPException(404, "未找到所选的已发布成绩")
    selected = sorted((published[key] for key in id), key=lambda r: (-r["score"], r["id"]))
    return Response(comparison_svg(selected, chart, dark), media_type="image/svg+xml")


@public.get("/assets/style.css")
def shared_theme():
    return FileResponse(WEB_DIR / "style.css")


@public.get("/assets/favicon-transparent.png")
def transparent_logo():
    return FileResponse(WEB_DIR / "favicon-transparent.png")


@public.get("/assets/favicon.png")
def logo():
    return FileResponse(WEB_DIR / "favicon.png")


@public_app.get("/api/health")
def public_health():
    return {"status": "ok", "site": "contestant-portal"}


@public_app.get("/static/{name}")
def shared_static(name: str):
    if name not in {"theme.js", "nav-glass.js", "style.css", "favicon-transparent.png", "situation-hero.jpg"}:
        raise HTTPException(404)
    return FileResponse(WEB_DIR / name)


app.mount("/static", StaticFiles(directory=WEB_DIR), name="static")
for site in (app, public_app):
    site.include_router(public)
    site.mount("/tracks/strategy", StaticFiles(directory=PUBLIC_WEB / "strategy", html=True), name="strategy-track")
    site.mount("/assets", StaticFiles(directory=PUBLIC_WEB), name="public-assets")
