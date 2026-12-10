"""Read-only competition website served by start.py and the container."""
from pathlib import Path
from typing import Literal

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.responses import FileResponse, RedirectResponse, Response
from fastapi.staticfiles import StaticFiles

from app.api.strategy_participant import router as strategy_participant_router
from app.services.public_results import read_results
from app.services.run_comparison import COLORS, chart_svg


APP_DIR = Path(__file__).resolve().parent
PUBLIC_WEB = APP_DIR / "public_web"
TRACKS = {"situation", "opponent"}
app = FastAPI(title="庙算杯竞赛评测平台", openapi_url=None)
app.include_router(strategy_participant_router)


@app.middleware("http")
async def public_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "same-origin"
    response.headers["Cache-Control"] = "no-cache"
    response.headers["Content-Security-Policy"] = (
        "default-src 'self'; script-src 'self'; style-src 'self'; style-src-attr 'unsafe-inline'; "
        "img-src 'self' data: blob:; font-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
    )
    return response


@app.get("/")
def index():
    return FileResponse(PUBLIC_WEB / "index.html")


@app.get("/tracks/strategy")
def strategy_redirect():
    return RedirectResponse(url="/tracks/strategy/", status_code=307)


@app.get("/tracks/{track}")
def track_home(track: str):
    if track not in TRACKS:
        raise HTTPException(404, "未找到赛道")
    return FileResponse(PUBLIC_WEB / f"{track}.html")


@app.get("/api/health")
def health():
    return {"status": "ok", "site": "public-results"}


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


# Share the existing theme and competition logo, without mounting the organizer UI.
@app.get("/assets/style.css")
def shared_theme():
    return FileResponse(APP_DIR / "web" / "style.css")


@app.get("/assets/favicon-transparent.png")
def transparent_logo():
    return FileResponse(APP_DIR / "web" / "favicon-transparent.png")


@app.get("/assets/favicon.png")
def logo():
    return FileResponse(APP_DIR / "web" / "favicon.png")


app.mount("/tracks/strategy", StaticFiles(directory=PUBLIC_WEB / "strategy", html=True), name="strategy-track")
app.mount("/assets", StaticFiles(directory=PUBLIC_WEB), name="public-assets")
