"""Database setup: the SQLAlchemy engine and the declarative base for ORM models."""

from sqlalchemy import Engine, create_engine
from sqlalchemy.orm import DeclarativeBase


class Base(DeclarativeBase):
    """Base class that all ORM models inherit from."""


def create_db_engine(url: str) -> Engine:
    """Create an engine for the given database URL.

    SQLite connections are tied to the thread that opened them by default; FastAPI
    serves requests from a thread pool, so that check is turned off for SQLite.
    """
    connect_args = {"check_same_thread": False} if url.startswith("sqlite") else {}
    return create_engine(url, connect_args=connect_args)
