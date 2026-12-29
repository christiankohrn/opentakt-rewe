"""Sequenz von `optionen` nach dem Seed auf leerer PostgreSQL-Datenbank.

Der Test gegen einen echten Server braucht TEST_POSTGRES_URL mit einer leeren
Wegwerf-Datenbank. Ohne die Variable prüft der erste Test die abgesetzten Befehle.
"""

import os
from types import SimpleNamespace

import pytest
from sqlalchemy import create_engine, inspect, select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.db import Base, sequenz_nachziehen
from app.models import Option
from app.seed import seed_if_empty
from app.seller import stammdaten_lesen


@pytest.fixture()
def admin_pw(monkeypatch):
    monkeypatch.setattr(get_settings(), "admin_benutzer", "admin")
    monkeypatch.setattr(get_settings(), "admin_passwort", "anfang123")


class _PostgresAttrappe:
    def __init__(self, max_id):
        self.max_id = max_id
        self.befehle = []

    def get_bind(self):
        return SimpleNamespace(dialect=SimpleNamespace(name="postgresql"))

    def scalar(self, stmt, _werte=None):
        return self.max_id if "MAX(" in str(stmt) else "public.optionen_optionen_id_seq"

    def execute(self, stmt, werte):
        self.befehle.append((str(stmt), werte))


@pytest.mark.parametrize(
    "max_id, sql, werte",
    [
        (1, "SELECT setval(:sequence, :max_id, true)", {"max_id": 1}),
        (None, "SELECT setval(:sequence, 1, false)", {}),
    ],
)
def test_sequenz_steht_hinter_hoechster_id(max_id, sql, werte):
    attrappe = _PostgresAttrappe(max_id)
    sequenz_nachziehen(attrappe, "optionen", "optionen_id")
    assert attrappe.befehle == [(sql, {"sequence": "public.optionen_optionen_id_seq", **werte})]


def test_seed_zieht_sequenz_nur_beim_anlegen_nach(monkeypatch, admin_pw):
    aufrufe = []

    def merken(session, table, column):
        # Die Zeile muss schon geschrieben sein, sonst liest MAX() zu früh.
        aufrufe.append((table, column, session.scalar(select(Option.optionen_id))))

    monkeypatch.setattr("app.seed.sequenz_nachziehen", merken)
    engine = create_engine("sqlite://", future=True)
    Base.metadata.create_all(engine)
    with Session(engine) as session:
        assert seed_if_empty(session) is not None
        assert seed_if_empty(session) is None
    assert aufrufe == [("optionen", "optionen_id", 1)]

    vorhanden = create_engine("sqlite://", future=True)
    Base.metadata.create_all(vorhanden)
    with Session(vorhanden) as session:
        session.add(Option(optionen_id=1, einstellung="Rechnungsnummer", e_int=42))
        session.flush()
        assert seed_if_empty(session) is not None
        assert session.get(Option, 1).e_int == 42
    assert len(aufrufe) == 1


@pytest.mark.skipif(not os.environ.get("TEST_POSTGRES_URL"), reason="TEST_POSTGRES_URL nicht gesetzt")
def test_stammdaten_auf_leerer_postgres_datenbank(admin_pw):
    engine = create_engine(os.environ["TEST_POSTGRES_URL"], future=True)
    if inspect(engine).get_table_names():
        pytest.fail("TEST_POSTGRES_URL muss auf eine leere Datenbank zeigen.")
    try:
        Base.metadata.create_all(engine)
        with Session(engine) as session:
            seed_if_empty(session)
            session.commit()
            stammdaten_lesen(session)
            session.commit()
            ids = session.scalars(select(Option.optionen_id).order_by(Option.optionen_id)).all()
            assert ids == list(range(1, len(ids) + 1))
            assert len(ids) > 1
    finally:
        Base.metadata.drop_all(engine)
        engine.dispose()
