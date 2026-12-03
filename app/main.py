"""Application entry point: builds the FastAPI app and wires up the database."""

import os
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy.orm import sessionmaker

from app.database import Base, create_db_engine
from app.routes import router

DEFAULT_DATABASE_URL = "sqlite:///./healthtrack.db"
STATIC_DIR = Path(__file__).resolve().parent.parent / "static"


def create_app(database_url: str | None = None) -> FastAPI:
    """Build the app. Tests pass their own database URL; otherwise the
    HEALTHTRACK_DATABASE_URL environment variable or a local SQLite file is used."""
    url = database_url or os.getenv("HEALTHTRACK_DATABASE_URL", DEFAULT_DATABASE_URL)
    engine = create_db_engine(url)

    @asynccontextmanager
    async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
        Base.metadata.create_all(engine)
        yield
        engine.dispose()

    app = FastAPI(title="HealthTrack API", version="0.1.0", lifespan=lifespan)
    app.state.session_factory = sessionmaker(bind=engine, expire_on_commit=False)
    app.include_router(router)

    # The web UI: index.html at "/", plus its CSS/JS under "/static".
    @app.get("/", include_in_schema=False)
    def index() -> FileResponse:
        return FileResponse(STATIC_DIR / "index.html")

    app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")
    return app


app = create_app()
