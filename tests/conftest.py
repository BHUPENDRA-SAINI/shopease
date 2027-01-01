import pytest
from app import create_app


@pytest.fixture
def app(tmp_path, monkeypatch):
    monkeypatch.setenv("ADMIN_EMAIL", "")
    monkeypatch.setenv("ADMIN_PASSWORD", "")
    monkeypatch.delenv("PRODUCTION", raising=False)
    monkeypatch.delenv("RENDER", raising=False)
    monkeypatch.delenv("ENABLE_DEMO_ADMIN", raising=False)
    monkeypatch.delenv("ALLOW_DEMO_ADMIN", raising=False)

    db_file = tmp_path / "test_shopease.db"
    test_app = create_app({"TESTING": True, "DB_PATH": str(db_file), "DATABASE_URL": ""})
    yield test_app


@pytest.fixture
def client(app):
    return app.test_client()
