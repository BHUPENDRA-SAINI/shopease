import pytest
from app import create_app


@pytest.fixture
def app(tmp_path):
    db_file = tmp_path / "test_shopease.db"
    test_app = create_app({"TESTING": True, "DB_PATH": str(db_file), "DATABASE_URL": ""})
    yield test_app


@pytest.fixture
def client(app):
    return app.test_client()
