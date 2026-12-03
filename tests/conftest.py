"""Shared test fixtures: every test gets its own fresh SQLite database."""

from collections.abc import Iterator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.main import create_app


@pytest.fixture
def client(tmp_path: Path) -> Iterator[TestClient]:
    app = create_app(f"sqlite:///{tmp_path / 'test.db'}")
    # Using the client as a context manager runs the app's startup (table creation).
    with TestClient(app) as test_client:
        yield test_client
