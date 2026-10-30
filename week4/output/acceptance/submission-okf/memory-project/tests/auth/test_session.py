"""Session boundary tests; run from login_demo as documented in docs/testing.md."""

from datetime import datetime, timedelta, timezone

import pytest

from app.config import SESSION_TTL_SECONDS
from app.session import create_session, is_session_valid, logout


START = datetime(2026, 1, 1, 12, 0, tzinfo=timezone.utc)


def test_session_duration_is_thirty_minutes():
    session = create_session("example-user", now=START)
    assert SESSION_TTL_SECONDS == 30 * 60
    assert session.expires_at == START + timedelta(minutes=30)


@pytest.mark.parametrize(
    ("offset", "expected"),
    [(-1, False), (0, True), (30 * 60 - 1, True), (30 * 60, False), (30 * 60 + 1, False)],
)
def test_expiration_boundary(offset, expected):
    session = create_session("example-user", now=START)
    assert is_session_valid(session, now=START + timedelta(seconds=offset)) is expected


def test_reads_do_not_refresh_expiration():
    session = create_session("example-user", now=START)
    assert is_session_valid(session, now=START + timedelta(minutes=29))
    assert session.expires_at == START + timedelta(minutes=30)
    assert not is_session_valid(session, now=START + timedelta(minutes=30))


def test_logout_invalidates_session_immediately():
    session = create_session("example-user", now=START)
    logout_at = START + timedelta(minutes=5)
    session = logout(session, now=logout_at)
    assert session.revoked_at == logout_at
    assert not is_session_valid(session, now=logout_at)
    assert not is_session_valid(session, now=logout_at + timedelta(seconds=1))


def test_logout_is_idempotent():
    session = logout(create_session("example-user", now=START), now=START)
    assert logout(session, now=START + timedelta(minutes=1)) is session


def test_logout_after_expiration_keeps_session_invalid():
    session = create_session("example-user", now=START)
    expired_at = START + timedelta(minutes=31)
    session = logout(session, now=expired_at)
    assert not is_session_valid(session, now=expired_at)


def test_logout_before_creation_is_rejected():
    session = create_session("example-user", now=START)
    with pytest.raises(ValueError, match="precede"):
        logout(session, now=START - timedelta(seconds=1))


@pytest.mark.parametrize("user_id", ["", "   "])
def test_empty_user_id_is_rejected(user_id):
    with pytest.raises(ValueError, match="user_id"):
        create_session(user_id, now=START)


def test_naive_timestamps_are_rejected():
    naive = datetime(2026, 1, 1)
    with pytest.raises(ValueError, match="timezone"):
        create_session("example-user", now=naive)


def test_equivalent_timezones_have_same_expiration_boundary():
    session = create_session("example-user", now=START)
    local_expiration = datetime(2026, 1, 1, 20, 30, tzinfo=timezone(timedelta(hours=8)))
    assert not is_session_valid(session, now=local_expiration)
