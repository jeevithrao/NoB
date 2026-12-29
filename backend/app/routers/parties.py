"""Private, code-based parties. A code never grants access to a paid walk."""
import secrets
from datetime import datetime, timedelta, timezone
from uuid import UUID

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.rate_limit import throttle
from app.database import get_db
from app.dependencies import get_current_user, get_login_device
from app.models import QuestProgress, SessionEvent, TourSession, User, WalkParty, WalkPartyMember
from app.routers.quests import _error, _owned_session

router = APIRouter(prefix="/sessions", tags=["walk parties"])
MAX_MEMBERS = 8


class JoinParty(BaseModel):
    code: str = Field(min_length=12, max_length=12, pattern=r"^[0-9a-fA-F]{12}$")


class PartyWalker(BaseModel):
    slot: int
    you: bool
    stops_visited: int
    completed: bool


class PartyView(BaseModel):
    code: str
    host: bool
    members: list[PartyWalker]


async def _view(db, party, member):
    rows = (await db.execute(
        select(WalkPartyMember, TourSession).join(TourSession, TourSession.id == WalkPartyMember.session_id)
        .where(WalkPartyMember.party_id == party.id).order_by(WalkPartyMember.slot)
    )).all()
    return PartyView(code=party.code, host=member.slot == 0, members=[
        PartyWalker(slot=m.slot, you=m.session_id == member.session_id,
                    stops_visited=s.stops_visited, completed=s.completed) for m, s in rows
    ])


async def _eligible(db, session):
    if session.completed or not session.is_resumable or session.content_version is None:
        raise _error(409, "PARTY_UNAVAILABLE", "Start a current, unfinished walk to join a party.")
    # Allocation must be established before listening or earning any solo quests.
    event = await db.scalar(select(SessionEvent.id).where(SessionEvent.session_id == session.id,
                            SessionEvent.event_type.in_(("audio_started", "audio_finished"))).limit(1))
    progress = await db.scalar(select(QuestProgress.quest_id).where(QuestProgress.session_id == session.id).limit(1))
    if event or progress:
        raise _error(409, "PARTY_ALREADY_STARTED", "Create or join a party before starting the audio.")


@router.get("/{session_id}/party", response_model=PartyView | None)
async def get_party(session_id: UUID, db: AsyncSession = Depends(get_db),
                    user: User = Depends(get_current_user), device: str = Depends(get_login_device)):
    session = await _owned_session(db, session_id, user, device, write=False)
    member = await db.get(WalkPartyMember, session.id)
    if member is None:
        return None
    return await _view(db, await db.get(WalkParty, member.party_id), member)


@router.post("/{session_id}/party", response_model=PartyView)
async def create_party(session_id: UUID, db: AsyncSession = Depends(get_db),
                       user: User = Depends(get_current_user), device: str = Depends(get_login_device)):
    await throttle(f"party-create:{user.id}", 10)
    session = await _owned_session(db, session_id, user, device, write=True)
    member = await db.get(WalkPartyMember, session.id)
    if member is not None:
        return await _view(db, await db.get(WalkParty, member.party_id), member)
    await _eligible(db, session)
    party = WalkParty(code=secrets.token_hex(6), tour_id=session.tour_id, content_version=session.content_version)
    db.add(party)
    await db.flush()
    member = WalkPartyMember(session_id=session.id, party_id=party.id, slot=0)
    db.add(member)
    await db.flush()
    result = await _view(db, party, member)
    await db.commit()
    return result


@router.post("/{session_id}/party/join", response_model=PartyView)
async def join_party(session_id: UUID, body: JoinParty, db: AsyncSession = Depends(get_db),
                     user: User = Depends(get_current_user), device: str = Depends(get_login_device)):
    await throttle(f"party-join:{user.id}", 20)
    session = await _owned_session(db, session_id, user, device, write=True)
    existing = await db.get(WalkPartyMember, session.id)
    if existing is not None:
        party = await db.get(WalkParty, existing.party_id)
        if party.code == body.code.lower():
            return await _view(db, party, existing)
        raise _error(409, "PARTY_ALREADY_JOINED", "This walk already belongs to a party.")
    await _eligible(db, session)
    party = (await db.execute(select(WalkParty).where(WalkParty.code == body.code.lower())
                              .with_for_update())).scalar_one_or_none()
    if (party is None or party.created_at < datetime.now(timezone.utc) - timedelta(hours=24)
            or party.tour_id != session.tour_id or party.content_version != session.content_version):
        raise _error(404, "PARTY_NOT_FOUND", "No active party for this walk version and code.")
    # Serialize joins on the party row. Monotonic slots are never reused.
    last = await db.scalar(select(func.max(WalkPartyMember.slot)).where(WalkPartyMember.party_id == party.id))
    if last is None or last + 1 >= MAX_MEMBERS:
        raise _error(409, "PARTY_FULL", "This party is full or closed.")
    host = await db.scalar(select(TourSession.completed).join(WalkPartyMember, WalkPartyMember.session_id == TourSession.id)
                           .where(WalkPartyMember.party_id == party.id, WalkPartyMember.slot == 0))
    if host is not False:
        raise _error(409, "PARTY_CLOSED", "The host has finished this walk.")
    member = WalkPartyMember(session_id=session.id, party_id=party.id, slot=last + 1)
    db.add(member)
    await db.flush()
    result = await _view(db, party, member)
    await db.commit()
    return result
