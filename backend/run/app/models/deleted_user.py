import uuid
from datetime import datetime

from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base


class DeletedUser(Base):
    """A user whose account was deleted (user.deleted, user.asyncapi.yaml): their runs
    are purged, and late run events about them are discarded. A bare UUID that no
    longer designates anyone."""

    __tablename__ = "deleted_users"

    user_id: Mapped[uuid.UUID] = mapped_column(primary_key=True)
    deleted_at: Mapped[datetime]
