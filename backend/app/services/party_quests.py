"""Stable quest allocation: one authored variant per stop per party member.

Slots are assigned once, so later joins never change an existing member's
quest. With fewer authored quests than members, variants repeat cyclically.
Solo walkers retain every authored quest.
"""
from collections import defaultdict

from sqlalchemy import select
from app.models.walk_party import WalkPartyMember


def assigned_quests(quests, slot):
    if slot is None:
        return quests
    by_stop = defaultdict(list)
    for q in quests:
        by_stop[q.stop_id].append(q)
    chosen = {variants[slot % len(variants)].id for variants in by_stop.values()}
    return [q for q in quests if q.id in chosen]


async def slots_by_session(db, session_ids):
    if not session_ids:
        return {}
    rows = await db.execute(select(WalkPartyMember.session_id, WalkPartyMember.slot)
                            .where(WalkPartyMember.session_id.in_(session_ids)))
    return dict(rows.all())
