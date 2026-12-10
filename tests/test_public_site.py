from xml.etree import ElementTree

from fastapi.testclient import TestClient

from app import main


def test_public_routes_and_private_boundaries():
    with TestClient(main.app) as client:
        home = client.get("/")
        assert home.status_code == 200
        for slug in ("situation", "opponent", "strategy"):
            assert f"/tracks/{slug}" in home.text
            page = client.get(f"/tracks/{slug}")
            assert page.status_code == 200
            if slug != "strategy":
                assert 'type="file"' not in page.text
        status = client.get("/api/participant/check/status")
        assert status.status_code == 200
        assert status.json()["available"] is True
        assert client.get("/tracks/unknown").status_code == 404
        for path in ("/api/dataset/import-upload", "/api/agent-packages", "/api/runs",
                     "/api/questions", "/api/settings", "/static/index.html", "/openapi.json"):
            assert client.get(path).status_code == 404
            assert client.post(path).status_code == 404
        assert client.post("/api/public/results").status_code == 405


def test_opponent_track_is_agent_preview():
    with TestClient(main.app) as client:
        page = client.get("/tracks/opponent")
        assert page.status_code == 200
        assert "任务驱动的智能体测试" in page.text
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
