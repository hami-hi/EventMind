"""审批和发布保留决定时的快照，门户仍从 Activity.published 读取。"""
from sqlalchemy import JSON, Column, Integer, String, UniqueConstraint

from backend.core.db import Base


class Approval(Base):
    __tablename__ = "approvals"
    id = Column(String(128), primary_key=True)
    activity_id = Column(String(128), nullable=False)
    candidate_id = Column(String(128), nullable=False, unique=True)
    actor_id = Column(String(128), nullable=False)
    decision = Column(String(16), nullable=False)
    comment = Column(String(500))
    decided_at = Column(String(32), nullable=False)


class Publication(Base):
    __tablename__ = "publications"
    __table_args__ = (UniqueConstraint("activity_id", "version"),)
    id = Column(String(128), primary_key=True)
    activity_id = Column(String(128), nullable=False)
    approval_id = Column(String(128), nullable=False, unique=True)
    version = Column(Integer, nullable=False)
    previous = Column(JSON, nullable=False)
    published = Column(JSON, nullable=False)
    recipients = Column(JSON, nullable=False)


class Task(Base):
    __tablename__ = "tasks"
    id = Column(String(128), primary_key=True)
    publication_id = Column(String(128), nullable=False, unique=True)
    activity_id = Column(String(128), nullable=False)
    staff_id = Column(String(128), nullable=False, index=True)
    plan_version_id = Column(String(128), nullable=False)
    venue_id = Column(String(128), nullable=False)
    title = Column(String(200), nullable=False)
    status = Column(String(16), nullable=False)
    version = Column(Integer, nullable=False)
    note = Column(String(500))

    def view(self):
        return dict(task_id=self.id, activity_id=self.activity_id, plan_version_id=self.plan_version_id,
                    venue_id=self.venue_id, title=self.title, status=self.status, version=self.version)


class CheckIn(Base):
    __tablename__ = "check_ins"
    activity_id = Column(String(128), primary_key=True)
    participant_id = Column(String(128), primary_key=True)
    id = Column(String(128), nullable=False, unique=True)
    checked_in_at = Column(String(32), nullable=False)
