import logging
import threading
import time
from collections.abc import Generator
from typing import Tuple

from fastapi import Request
from sqlalchemy import create_engine, event, text
from sqlalchemy.exc import DisconnectionError
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from app.core.config import settings


class Base(DeclarativeBase):
    pass


database_url = settings.sqlalchemy_database_url
is_sqlite = database_url.startswith("sqlite")
connect_args = (
    {}
    if is_sqlite
    else {
        "connect_timeout": 10,
        "keepalives": 1,
        "keepalives_idle": 30,
        "keepalives_interval": 10,
        "keepalives_count": 3,
    }
)

# The database can be far away, so every trip to it counts. Opening a connection takes
# several trips: keep them open. Supabase's session pooler allows 15 connections by default.
engine = create_engine(
    database_url,
    pool_recycle=1800,
    pool_size=10,
    max_overflow=2,
    connect_args=connect_args,
    **({} if is_sqlite else {"use_native_hstore": False}),  # saves a lookup per connection
)

PING_AFTER_IDLE_SEC = 30


@event.listens_for(engine, "checkin")
def _remember_checkin(_connection, record) -> None:
    record.info["idle_since"] = time.monotonic()


@event.listens_for(engine, "checkout")
def _ping_idle_connection(connection, record, _proxy) -> None:
    """Like pool_pre_ping, but only for connections that were not used recently."""
    idle_since = record.info.get("idle_since")
    if idle_since is None or time.monotonic() - idle_since < PING_AFTER_IDLE_SEC:
        return
    try:
        engine.dialect.do_ping(connection)
    except engine.dialect.dbapi.Error as exc:
        raise DisconnectionError() from exc  # the pool opens a new connection


# Without a transaction a request saves two trips: BEGIN and ROLLBACK.
read_engine = engine.execution_options(isolation_level="AUTOCOMMIT")

SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)


def warm_up_connections(count: int = 4) -> None:
    """Open connections in the background, so the first pages do not wait for them."""

    def connect() -> None:
        try:
            with engine.connect():
                time.sleep(3)  # hold it, so each thread opens its own connection
        except Exception as exc:
            logging.getLogger(__name__).warning(f"Could not connect to the database yet: {exc}")

    for _ in range(count):
        threading.Thread(target=connect, daemon=True).start()


def get_db(request: Request) -> Generator[Session, None, None]:
    """A GET request only reads, so it runs without a transaction."""
    db = SessionLocal(bind=read_engine if request.method == "GET" else engine)
    try:
        yield db
    finally:
        db.close()


def check_db_connection() -> Tuple[bool, str | None]:
    """Verify PostgreSQL connectivity and that public.users is accessible."""
    try:
        with engine.connect() as conn:
            conn.execute(text("SELECT 1"))
            conn.execute(text("SELECT 1 FROM public.users LIMIT 1"))
        return True, None
    except Exception as exc:
        return False, str(exc)
