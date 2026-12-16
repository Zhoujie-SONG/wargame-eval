from xml.etree import ElementTree

from fastapi.testclient import TestClient

from app import main


def test_unified_portal_routes_and_tracks():
    with TestClient(main.app) as client:
        home = client.get("/")
        assert home.status_code == 200
        for slug in ("situation", "opponent", "strategy"):
            assert f"/tracks/{slug}" in home.text
            page = client.get(f"/tracks/{slug}")
            assert page.status_code == 200
        situation = client.get("/tracks/situation")
        assert "多模态兵棋态势感知测评" in situation.text
        assert "开发者选项" not in situation.text
        assert "← 返回门户" in situation.text
        assert "/api/public/sample-questions.zip" in situation.text
        assert "mailto:" in situation.text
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
