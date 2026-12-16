"""Unified competition portal & three-track evaluation website served by start.py."""
from functools import lru_cache
import io
from pathlib import Path
from typing import Literal
from zipfile import ZIP_DEFLATED, ZipFile

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse, Response
from fastapi.staticfiles import StaticFiles
from starlette.routing import Route

from app import organizer
from app.api.agent_packages import router as agent_packages_router
from app.api.competition import router as competition_router
from app.api.entry_json import router as json_entry_router
from app.api.run_comparison import router as run_comparison_router
from app.api.strategy_participant import router as strategy_participant_router
from app.services.public_results import read_results
from app.services.run_comparison import COLORS, chart_svg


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
        if sample_dir.is_dir():
            for file in sorted(sample_dir.rglob("*")):
                if file.is_file():
                    arc = Path("public_test/v1") / file.relative_to(sample_dir)
                    zf.write(file, arc.as_posix())
        for script_name in ("run_public.py", "score_public.py"):
            script_path = REPO_DIR / "scripts" / script_name
            if script_path.is_file():
                zf.write(script_path, f"scripts/{script_name}")
    return buf.getvalue()

app = FastAPI(title="庙算杯竞赛评测平台", version="1.4.0", lifespan=organizer.lifespan, openapi_url=None)
app.include_router(competition_router)
app.include_router(json_entry_router)
app.include_router(run_comparison_router)
app.include_router(agent_packages_router)
app.include_router(strategy_participant_router)

# Reuse organizer's direct /api/* routes (/api/dataset/*, /api/models/*, /api/images/*, /api/runs/*, /api/settings, etc.)
for route in organizer.app.router.routes:
    if isinstance(route, Route) and route.path.startswith("/api/") and route.path != "/api/health":
        app.router.routes.append(route)


@app.exception_handler(ValueError)
async def value_error(request, exc):
    return JSONResponse({"detail": str(exc)}, status_code=400)


@app.exception_handler(RequestValidationError)
async def validation_error(request, exc):
    return JSONResponse(
        {"detail": [{"loc": list(e["loc"]), "msg": e["msg"], "type": e["type"]} for e in exc.errors()]},
        status_code=422,
    )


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


@app.get("/")
def index():
    return FileResponse(PUBLIC_WEB / "index.html")


@app.get("/tracks/situation")
def situation_track():
    return FileResponse(PUBLIC_WEB / "situation.html")


@app.get("/tracks/situation/results")
def situation_public_results():
    return FileResponse(PUBLIC_WEB / "situation.html")


@app.get("/admin/situation")
def situation_admin_workbench():
    return FileResponse(WEB_DIR / "index.html")


@app.get("/api/public/sample-questions.zip")
def public_sample_questions():
    return Response(
        _public_sample_zip(),
        media_type="application/zip",
        headers={"Content-Disposition": "attachment; filename=wargame-situation-public-test-v1.zip"},
    )


@app.get("/tracks/opponent")
def opponent_track():
    return FileResponse(PUBLIC_WEB / "opponent.html")


@app.get("/tracks/strategy")
def strategy_redirect():
    return RedirectResponse(url="/tracks/strategy/", status_code=307)


@app.get("/api/health")
def health():
    return {"status": "ok", "version": "1.4.0", "site": "unified-portal"}


@app.get("/api/public/results")
def results():
    return {"results": read_results()}


@app.get("/api/public/charts/{chart}.svg")
def comparison_chart(chart: Literal["radar", "ranking"], id: list[str] = Query(...)):
    if not 2 <= len(id) <= 8 or len(set(id)) != len(id):
        raise HTTPException(400, "请选择 2 至 8 条不同的成绩")
    published = {row["id"]: row for row in read_results()}
    if any(key not in published for key in id):
        raise HTTPException(404, "未找到所选的已发布成绩")
    selected = sorted((published[key] for key in id), key=lambda r: (-r["score"], r["id"]))
    colors = dict(zip(sorted(id), COLORS))
    entries = []
    previous_score = None
    rank = 0
    for index, row in enumerate(selected, 1):
        if row["score"] != previous_score:
            rank = index
            previous_score = row["score"]
        label = " · ".join(filter(None, (row["team"], row["version"], row["model"], row["id"])))
        entries.append({
            "rank": rank, "color": colors[row["id"]], "label": label,
            "run_id": row["id"], "weighted_score": row["score"], "dimensions": row["dimensions"],
        })
    return Response(chart_svg({"entries": entries}, chart), media_type="image/svg+xml")


@app.get("/assets/style.css")
def shared_theme():
    return FileResponse(WEB_DIR / "style.css")


@app.get("/assets/favicon-transparent.png")
def transparent_logo():
    return FileResponse(WEB_DIR / "favicon-transparent.png")


@app.get("/assets/favicon.png")
def logo():
    return FileResponse(WEB_DIR / "favicon.png")


app.mount("/static", StaticFiles(directory=WEB_DIR), name="static")
app.mount("/tracks/strategy", StaticFiles(directory=PUBLIC_WEB / "strategy", html=True), name="strategy-track")
app.mount("/assets", StaticFiles(directory=PUBLIC_WEB), name="public-assets")
