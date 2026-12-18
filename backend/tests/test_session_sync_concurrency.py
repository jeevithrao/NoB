import asyncio
import uuid
from datetime import datetime, timezone
from tests.factories import make_tour
from tests.helpers import signup, auth, start_walk

async def test_concurrent_replay_same_session_is_idempotent(client):
    t=await make_tour(client,is_free=True)
    u=await signup(client)
    h=auth(u["access_token"])
    s=await start_walk(client,u["access_token"],t["id"])
    path=f"/sessions/{s['id']}/events/batch"
    event={"client_event_id":str(uuid.uuid4()),"stop_id":str(t["stop_ids"][0]),"event_type":"arrived","occurred_at":datetime.now(timezone.utc).isoformat()}
    a,b=await asyncio.gather(*[client.post(path,headers=h,json={"events":[event]}) for _ in range(2)])
    assert a.status_code==b.status_code==200,(a.text,b.text)
    assert sorted([a.json()["accepted"],b.json()["accepted"]])==[0,1]
    assert all(r.json()["session"]["stops_visited"]==1 for r in (a,b))
    a,b=await asyncio.gather(*[client.post(f"/sessions/{s['id']}/complete",headers=h) for _ in range(2)])
    assert a.status_code==b.status_code==200,(a.text,b.text)
    assert a.json()["completed_at"]==b.json()["completed_at"]
