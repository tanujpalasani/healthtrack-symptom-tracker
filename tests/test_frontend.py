"""The web UI is served by the same app as the API."""

from fastapi.testclient import TestClient


def test_index_served(client: TestClient) -> None:
    response = client.get("/")

    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/html")
    assert 'id="symptom-form"' in response.text
    assert 'id="summary-card"' in response.text


def test_static_assets_served(client: TestClient) -> None:
    for path, content_type in [
        ("/static/app.js", "javascript"),
        ("/static/styles.css", "text/css"),
    ]:
        response = client.get(path)
        assert response.status_code == 200, path
        assert content_type in response.headers["content-type"], path
