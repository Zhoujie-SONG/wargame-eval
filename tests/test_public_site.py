import json
import sqlite3
from contextlib import closing
from io import BytesIO
from zipfile import ZipFile
from xml.etree import ElementTree

from fastapi.testclient import TestClient

from app import main
from app.services import public_results


def test_unified_portal_routes_and_tracks(monkeypatch):
    monkeypatch.delenv("WARGAME_SUBMISSION_EMAIL", raising=False)
    with TestClient(main.app) as client:
        home = client.get("/")
        assert home.status_code == 200
        for slug in ("situation", "opponent", "strategy"):
            assert f"/tracks/{slug}" in home.text
            page = client.get(f"/tracks/{slug}")
            assert page.status_code == 200
        situation = client.get("/tracks/situation/participant")
        assert "多模态兵棋态势感知测评" in situation.text
        assert "开发者选项" not in situation.text
        assert "← 返回门户" in situation.text
        assert "/api/public/sample-questions.zip" in situation.text
        assert 'data-recipient=""' in situation.text
        assert 'href="mailto:' not in situation.text
        assert "example.com" not in situation.text
        assert 'id="copy-subject"' in situation.text
        assert "每周一更新" in situation.text
        assert 'type="file"' not in situation.text
        sample_zip = client.get("/api/public/sample-questions.zip")
        assert sample_zip.status_code == 200
        assert sample_zip.headers["content-type"] == "application/zip"
        assert client.get("/admin/situation").status_code == 200
        assert client.get("/tracks/situation/results").status_code == 200
        assert client.get("/tracks/unknown").status_code == 404
        assert client.get("/api/competition/status").status_code == 200
        status = client.get("/api/participant/check/status")
        assert status.status_code == 200
        assert status.json()["available"] is True
        assert client.post("/api/public/results").status_code == 405


def test_home_links_open_full_track_pages():
    with TestClient(main.public_app) as client:
        home = client.get("/").text
        for word in ("计分", "得分", "满分", "排行榜"):
            assert word not in home
        destinations = {
            "/tracks/situation": ("/tracks/situation/participant", "多模态兵棋态势感知测评"),
            "/tracks/strategy/": ("/tracks/strategy/participant", "检测并提交源码"),
            "/tracks/opponent": ("/tracks/opponent/preview", "任务驱动的智能体测试"),
        }
        for path, (alias, marker) in destinations.items():
            assert home.count(f'href="{path}"') == 2
            page = client.get(path)
            assert page.status_code == 200
            assert marker in page.text
            assert page.content == client.get(alias).content

        assert client.get("/tracks/strategy/assets/participant.css").status_code == 200
        assert client.get("/tracks/strategy/downloads/miaosuan_100_practice.zip").status_code == 200


def test_opponent_preview_remains_available():
    with TestClient(main.app) as client:
        page = client.get("/tracks/opponent/preview")
        assert page.status_code == 200
        assert "智胜千里——" in page.text
        assert "多任务智能体赛道" in page.text
        assert "示例数据" in page.text
        assert 'type="file"' not in page.text
        for name in ("hero_tasks.png", "task_attack.png", "task_recon.png", "task_defense.png"):
            asset = client.get(f"/assets/agent/{name}")
            assert asset.status_code == 200
            assert asset.headers["content-type"].startswith("image/")
        assert client.get("/assets/agent-track.css").status_code == 200
        assert client.get("/assets/agent-track.js").status_code == 200


def test_comparisons_select_only_published_records(monkeypatch):
    dims = {key: {"accuracy": 0.5} for key in ("L2_main", "L3_main", "L1_sub", "L2_sub")}
    rows = [{"id": key, "team": "<script>测试</script>", "version": key, "model": "A",
             "score": 50, "dimensions": dims} for key in ("r1", "r2")]
    monkeypatch.setattr(main, "read_results", lambda: rows)
    with TestClient(main.app) as client:
        assert client.get("/api/public/results").json()["results"] == rows
        for chart in ("radar", "ranking"):
            path = f"/api/public/charts/{chart}.svg"
            response = client.get(path, params=[("id", "r2"), ("id", "r1")])
            assert response.headers["content-type"].startswith("image/svg+xml")
            svg = ElementTree.fromstring(response.content)
            assert {node.get("data-run-id") for node in svg.iter() if node.get("data-run-id")} == {"r1", "r2"}
            assert b"<script>" not in response.content
            assert client.get(path, params=[("id", "r1"), ("id", "r1")]).status_code == 400
            assert client.get(path, params=[("id", "r1"), ("id", "unpublished")]).status_code == 404


def test_contestant_entry_and_public_downloads(monkeypatch, tmp_path):
    monkeypatch.setattr(public_results, "STORE", tmp_path / "published" / "results.sqlite")
    with TestClient(main.public_app) as client:
        for path in ("/", "/tracks/situation", "/tracks/situation/results", "/tracks/opponent",
                     "/tracks/strategy/", "/api/participant/check/status", "/static/nav-glass.js",
                     "/static/theme.js", "/static/style.css", "/static/situation-hero.jpg"):
            assert client.get(path).status_code == 200
        assert client.get("/api/public/results").json() == {"results": []}
        assert not public_results.STORE.exists()
        assert client.post("/api/public/results").status_code == 405
        for path in ("/admin/situation", "/static/index.html", "/api/competition/status",
                     "/api/settings", "/api/agent-packages"):
            assert client.get(path).status_code == 404
        assert client.post("/api/agent-packages/upload").status_code == 404
        for name in ("developer-kit", "rules", "template"):
            response = client.get(f"/api/agent-packages/{name}.zip")
            assert response.status_code == 200
            with ZipFile(BytesIO(response.content)) as bundle:
                assert bundle.namelist()
        guide = client.get("/api/public/participant-guide.md")
        assert "participant_guide_zh.md" in guide.headers["content-disposition"]
        with ZipFile(BytesIO(client.get("/api/public/sample-questions.zip").content)) as sample:
            questions = json.loads(sample.read("public_test/v1/questions.json"))
            images = {"public_test/v1/" + q["image"] for q in questions}
            assert len(questions) == 102 and len(images) == 51
            assert set(sample.namelist()) == images | {
                "public_test/v1/questions.json", "public_test/v1/answers.json",
                "public_test/v1/manifest.json", "public_test/v1/predictions.example.jsonl",
                "scripts/run_public.py", "scripts/score_public.py", "docs/public-test-v1.md",
            }


def test_contestant_email_requires_one_configured_address(monkeypatch):
    with TestClient(main.public_app) as client:
        for address in ("", "entry@contest.example.com", "broken", "a@b.edu?subject=test", "a@b.edu,c@b.edu"):
            monkeypatch.setenv("WARGAME_SUBMISSION_EMAIL", address)
            assert 'data-recipient=""' in client.get("/tracks/situation/participant").text
        monkeypatch.setenv("WARGAME_SUBMISSION_EMAIL", "team+entries@contest.edu")
        for path in ("/tracks/situation/participant", "/tracks/situation/results"):
            assert 'data-recipient="team+entries@contest.edu"' in client.get(path).text


def test_publication_time_is_not_completion_time_and_legacy_reads_are_safe(tmp_path):
    store = tmp_path / "results.sqlite"
    record = dict(id="r1", team="Alpha", version="v1", model="A", group="A", kind="official",
                  completed_at="2025-01-02T00:00:00Z",
                  dimensions={key: {"correct": 1, "total": 2} for key in public_results.WEIGHTS})
    with closing(sqlite3.connect(store)) as connection, connection:
        connection.execute("CREATE TABLE published_results (id TEXT PRIMARY KEY, source TEXT NOT NULL, body TEXT NOT NULL)")
        connection.execute("INSERT INTO published_results VALUES (?,?,?)",
                           ("r1", "manual", json.dumps(record, ensure_ascii=False, sort_keys=True)))
    original = store.read_bytes()
    assert public_results.read_results(store)[0]["published_at"] is None
    assert store.read_bytes() == original
    second = dict(record, id="r2", team="Beta")
    public_results.publish([record, second], "manual", store)
    rows = {r["id"]: r for r in public_results.read_results(store)}
    assert rows["r1"]["published_at"] is None
    timestamp = rows["r2"]["published_at"]
    assert timestamp and timestamp != rows["r2"]["completed_at"]
    public_results.publish([second], "manual", store)
    assert next(r for r in public_results.read_results(store) if r["id"] == "r2")["published_at"] == timestamp
    public_results.publish([dict(record, version="v2")], "manual", store)
    assert all(r["published_at"] for r in public_results.read_results(store))
