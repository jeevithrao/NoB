"""Query-count regressions against the actual PostgreSQL app."""
from sqlalchemy import event

from app.config import settings
from tests.factories import make_tour
from tests.helpers import auth, buy, signup


async def test_catalog_query_count_does_not_grow_with_tours(client, db_engine):
    user = await signup(client)
    headers = auth(user["access_token"])
    await make_tour(client)
    statements = []
    def record(conn, cursor, statement, parameters, context, executemany):
        if statement.lstrip().upper().startswith("SELECT"):
            statements.append(statement)
    event.listen(db_engine.sync_engine, "before_cursor_execute", record)
    try:
        first = await client.get("/tours", headers=headers)
        assert first.status_code == 200 and len(first.json()) == 1
        baseline = len(statements)
        for _ in range(6):
            await make_tour(client)
        statements.clear()
        many = await client.get("/tours", headers=headers)
        assert many.status_code == 200 and len(many.json()) == 7
        assert len(statements) == baseline
        assert any("DISTINCT ON" in sql.upper() and "TOUR_SESSIONS" in sql.upper() for sql in statements)
    finally:
        event.remove(db_engine.sync_engine, "before_cursor_execute", record)


async def test_export_does_not_scan_unrelated_tour_names(client, db_engine):
    target = await make_tour(client, name="Owned walk")
    await make_tour(client, name="Unrelated walk")
    user = await signup(client)
    headers = auth(user["access_token"])
    statements = []
    def record(conn, cursor, statement, parameters, context, executemany):
        if "SELECT tours.id, tours.name" in statement:
            statements.append(statement)
    event.listen(db_engine.sync_engine, "before_cursor_execute", record)
    try:
        response = await client.get("/me/export", headers=headers)
        assert response.status_code == 200 and response.json()["purchases"] == []
        assert statements == []
        await buy(client, user["access_token"], target["id"])
        statements.clear()
        response = await client.get("/me/export", headers=headers)
        assert response.status_code == 200
        assert response.json()["purchases"][0]["tour"] == "Owned walk"
        assert len(statements) == 1 and "WHERE" in statements[0] and " IN (" in statements[0]
    finally:
        event.remove(db_engine.sync_engine, "before_cursor_execute", record)


async def test_rehearsal_batches_stops_for_duplicate_names(client, db_engine, monkeypatch):
    await make_tour(client, name="Rehearsal", published=False, stops=2)
    await make_tour(client, name="Rehearsal", published=False, stops=3)
    monkeypatch.setattr(settings, "DEV_WALK_PREVIEW", "Rehearsal")
    statements = []
    def record(conn, cursor, statement, parameters, context, executemany):
        if "FROM stops" in statement:
            statements.append(statement)
    event.listen(db_engine.sync_engine, "before_cursor_execute", record)
    try:
        response = await client.get("/tours/local-rehearsal")
        assert response.status_code == 200
        assert sorted(len(item["stops"]) for item in response.json()) == [2, 3]
        assert len(statements) == 1
    finally:
        event.remove(db_engine.sync_engine, "before_cursor_execute", record)
