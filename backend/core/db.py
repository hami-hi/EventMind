import hashlib
import json
import os
import secrets
from contextlib import contextmanager
from datetime import UTC, datetime
from pathlib import Path
from uuid import uuid4

from sqlalchemy import JSON, Boolean, Column, Integer, String, create_engine, event, select
from sqlalchemy.orm import Session, declarative_base

Base = declarative_base()


class User(Base):
    __tablename__ = "users"
    id = Column(String, primary_key=True)
    role = Column(String, nullable=False)
    activities = Column(JSON, nullable=False)
    venues = Column(JSON, nullable=False)
    password_hash = Column(String, nullable=False)


class Token(Base):
    __tablename__ = "sessions"
    digest = Column(String, primary_key=True)
    user_id = Column(String, nullable=False)
    expires = Column(Integer, nullable=False)


class Activity(Base):
    __tablename__ = "activities"
    id = Column(String, primary_key=True)
    info = Column(JSON, nullable=False)
    published = Column(JSON, nullable=False)
    rules = Column(String, nullable=False)


class Venue(Base):
    __tablename__ = "venues"
    id = Column(String, primary_key=True)
    name = Column(String, nullable=False)
    capacity = Column(Integer, nullable=False)
    available = Column(Boolean, nullable=False, default=True)
    version = Column(Integer, nullable=False, default=1)


class Reservation(Base):
    __tablename__ = "reservations"
    activity_id = Column(String, primary_key=True)
    venue_id = Column(String, primary_key=True)
    start_at = Column(String, primary_key=True)
    end_at = Column(String, nullable=False)


class Record(Base):
    """Immutable JSON projections, replaced as a whole on state transitions."""
    __tablename__ = "planning_records"
    id = Column(String, primary_key=True)
    activity_id = Column(String, nullable=False, index=True)
    kind = Column(String, nullable=False, index=True)
    data = Column(JSON, nullable=False)
    snapshot = Column(JSON)


class Replay(Base):
    __tablename__ = "replays"
    key = Column(String, primary_key=True)
    body = Column(JSON, nullable=False)
    result = Column(JSON, nullable=False)


def now():
    return datetime.now(UTC).isoformat().replace("+00:00", "Z")


def uid(prefix):
    return f"{prefix}-{uuid4().hex}"


def password_digest(password, salt):
    return hashlib.scrypt(password.encode(), salt=salt.encode(), n=16384, r=8, p=1).hex()


def database(path):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    engine = create_engine("sqlite:///" + str(path.resolve()), connect_args={"timeout": 10})

    @event.listens_for(engine, "connect")
    def set_mode(connection, _):
        connection.isolation_level = None

    @event.listens_for(engine, "begin")
    def begin(connection):
        # Acquire the writer lock before checking versions or replay keys.
        mode = "BEGIN IMMEDIATE" if connection.get_execution_options().get("write") else "BEGIN"
        connection.exec_driver_sql(mode)

    return engine


@contextmanager
def transaction(engine, write=False):
    with Session(engine.execution_options(write=write), expire_on_commit=False) as tx:
        with tx.begin():
            yield tx


def initialize(engine):
    Base.metadata.create_all(engine)
    with transaction(engine, True) as tx:
        if tx.scalar(select(User.id).limit(1)):
            return
        password = os.environ.get("EVENTMIND_DEMO_PASSWORD")
        if not password:
            raise RuntimeError("First launch requires EVENTMIND_DEMO_PASSWORD")
        aid = "act-demo-01"
        for role in ("VENUE_MANAGER", "COMMANDER", "STAFF", "PARTICIPANT", "OUTSIDER"):
            salt = secrets.token_hex(16)
            tx.add(User(id="demo-" + role.lower().replace("_", "-"),
                        role="COMMANDER" if role == "OUTSIDER" else role,
                        activities=[] if role == "OUTSIDER" else [aid],
                        venues=["venue-main"] if role == "VENUE_MANAGER" else [],
                        password_hash=salt + ":" + password_digest(password, salt)))
        start, end = "2026-01-10T11:00:00Z", "2026-01-10T13:00:00Z"
        info = dict(activity_id=aid, name="校园晚会（演示）", time_zone="Asia/Shanghai",
                    start_at=start, end_at=end, expected_attendees=800)
        published = dict(plan_version_id="plan-v1", version=1, published_at="2026-01-09T08:00:00Z",
                         venue=dict(venue_id="venue-main", name="主会场"), announcement="原定主会场")
        tx.add(Activity(id=aid, info=info, published=published, rules="rules-v1"))
        for key, name in [("main", "主会场"), ("a", "备用场地 A"), ("b", "备用场地 B")]:
            tx.add(Venue(id="venue-" + key, name=name, capacity=1000))
        for activity, venue in [(aid, "venue-main"), ("act-lecture", "venue-a")]:
            tx.add(Reservation(activity_id=activity, venue_id=venue, start_at=start, end_at=end))


def digest(data):
    return hashlib.sha256(json.dumps(data, sort_keys=True).encode()).hexdigest()
