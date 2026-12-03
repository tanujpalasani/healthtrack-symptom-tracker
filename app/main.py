"""Application entry point: builds the FastAPI app and wires up the database."""

import os
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from sqlalchemy.orm import sessionmaker

from app.database import Base, create_db_engine

DEFAULT_DATABASE_URL = "sqlite:///./healthtrack.db"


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

    @app.get("/api/health")
    def health() -> dict[str, str]:
        return {"status": "ok"}

    return app


app = create_app()
