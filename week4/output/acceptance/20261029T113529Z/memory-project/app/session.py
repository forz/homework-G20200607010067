"""Small, deterministic session lifecycle used by the retrieval exercises.

This module is not connected to the TypeScript HTTP application. It models
expiration and logout without issuing tokens or persisting user credentials.
"""

from dataclasses import dataclass, replace
from datetime import datetime, timedelta, timezone
from typing import Optional

from app.config import SESSION_TTL_SECONDS


@dataclass(frozen=True)
class Session:
    user_id: str
    created_at: datetime
    expires_at: datetime
    revoked_at: Optional[datetime] = None


def _time(now: Optional[datetime]) -> datetime:
    value = now if now is not None else datetime.now(timezone.utc)
    if value.tzinfo is None or value.utcoffset() is None:
        raise ValueError("Session timestamps must include a timezone")
    return value


def create_session(user_id: str, *, now: Optional[datetime] = None) -> Session:
    """Create a session with a fixed expiration; reads never extend its TTL."""
    if not user_id or not user_id.strip():
        raise ValueError("user_id must not be empty")
    created_at = _time(now)
    return Session(
        user_id=user_id,
        created_at=created_at,
        expires_at=created_at + timedelta(seconds=SESSION_TTL_SECONDS),
    )


def is_session_valid(session: Session, *, now: Optional[datetime] = None) -> bool:
    """Validity uses the half-open interval [created_at, expires_at)."""
    checked_at = _time(now)
    return (
        session.revoked_at is None
        and session.created_at <= checked_at < session.expires_at
    )


def logout(session: Session, *, now: Optional[datetime] = None) -> Session:
    """Return a revoked copy. The caller must retain this returned session."""
    revoked_at = _time(now)
    if revoked_at < session.created_at:
        raise ValueError("Logout cannot precede session creation")
    if session.revoked_at is not None:
        return session
    return replace(session, revoked_at=revoked_at)
