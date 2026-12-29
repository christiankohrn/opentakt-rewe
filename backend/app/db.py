from collections.abc import Iterator

from sqlalchemy import create_engine, event, text
from sqlalchemy.engine import Engine
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from app.config import get_settings

engine: Engine | None = None
SessionLocal: sessionmaker[Session] | None = None


class Base(DeclarativeBase):
    pass


def init_engine(url: str | None = None) -> Engine:
    global engine, SessionLocal
    engine = create_engine(url or get_settings().database_url, future=True, pool_pre_ping=True)

    @event.listens_for(engine, "connect")
    def _sqlite_foreign_keys(dbapi_connection, _connection_record) -> None:
        if engine is not None and engine.dialect.name == "sqlite":
            cursor = dbapi_connection.cursor()
            cursor.execute("PRAGMA foreign_keys=ON")
            cursor.close()

    SessionLocal = sessionmaker(bind=engine, expire_on_commit=False, future=True)
    return engine


def get_engine() -> Engine:
    if engine is None:
        return init_engine()
    return engine


def get_session() -> Session:
    if SessionLocal is None:
        init_engine()
    assert SessionLocal is not None
    return SessionLocal()


def sequenz_nachziehen(session: Session, table: str, column: str) -> None:
    """Stellt die Sequenz hinter die höchste ID, nachdem Zeilen mit fester ID angelegt wurden (nur PostgreSQL)."""
    bind = session.get_bind()
    if bind is None or bind.dialect.name != "postgresql":
        return
    max_id = session.scalar(text(f"SELECT MAX({column}) FROM {table}"))
    sequence = session.scalar(text("SELECT pg_get_serial_sequence(:table, :column)"), {"table": table, "column": column})
    if not sequence:
        return
    if max_id is None:
        session.execute(text("SELECT setval(:sequence, 1, false)"), {"sequence": sequence})
    else:
        session.execute(text("SELECT setval(:sequence, :max_id, true)"), {"sequence": sequence, "max_id": int(max_id)})


def get_db() -> Iterator[Session]:
    db = get_session()
    try:
        yield db
        db.commit()
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()
