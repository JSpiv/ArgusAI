from datetime import datetime
from typing import Optional
from uuid import uuid4, UUID
from sqlalchemy import String, ForeignKey, Enum as SQLEnum, TypeDecorator, Index
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship
import enum


class Base(DeclarativeBase):
    """Base class for all database models."""
    pass


class IgnoreRuleType(str, enum.Enum):
    """Type of ignore rule."""
    EMAIL = "email"
    DOMAIN = "domain"


class EmailProvider(str, enum.Enum):
    """Email provider type."""
    GMAIL = "gmail"
    OUTLOOK = "outlook"


class PlanTier(str, enum.Enum):
    """User plan tier."""
    FREE = "free"
    PRO = "pro"
    ENTERPRISE = "enterprise"


class EmailProviderType(TypeDecorator):
    """Custom type that stores enum values (lowercase strings) in the database."""
    impl = String
    cache_ok = True

    def __init__(self):
        super().__init__(20)
        self.enum = EmailProvider

    def process_bind_param(self, value, dialect):
        """Convert enum to database value (lowercase string)."""
        if value is None:
            return None
        if isinstance(value, EmailProvider):
            return value.value  # Use enum value, not name
        if isinstance(value, str):
            # If it's already a string, validate it matches an enum value
            try:
                return EmailProvider(value).value
            except ValueError:
                # Try uppercase if lowercase fails (for migration compatibility)
                try:
                    return EmailProvider[value.upper()].value
                except KeyError:
                    raise ValueError(f"Invalid provider value: {value}")
        return value

    def process_result_value(self, value, dialect):
        """Convert database value (lowercase string) to enum."""
        if value is None:
            return None
        if isinstance(value, EmailProvider):
            return value
        # Database stores lowercase strings, convert to enum
        try:
            return EmailProvider(value)  # Match by value
        except ValueError:
            # Try uppercase if lowercase fails (for migration compatibility)
            try:
                return EmailProvider[value.upper()]
            except KeyError:
                raise ValueError(f"Invalid provider value in database: {value}")


class User(Base):
    """User model - stores minimal user info."""
    __tablename__ = "users"

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    email_address: Mapped[str] = mapped_column(String(255), unique=True, nullable=False)
    provider: Mapped[EmailProvider] = mapped_column(
        EmailProviderType(),
        nullable=False,
        default=EmailProvider.GMAIL
    )
    plan_tier: Mapped[str] = mapped_column(String(20), nullable=False, default="free")
    created_at: Mapped[datetime] = mapped_column(default=datetime.utcnow)

    # Relationships
    ignore_rules: Mapped[list["IgnoreRule"]] = relationship(back_populates="user", cascade="all, delete-orphan")
    contacts: Mapped[list["Contact"]] = relationship(back_populates="user", cascade="all, delete-orphan")
    audit_events: Mapped[list["AuditEvent"]] = relationship(back_populates="user", cascade="all, delete-orphan")
    usage: Mapped[list["UserUsage"]] = relationship(back_populates="user", cascade="all, delete-orphan")


class IgnoreRule(Base):
    """Ignore rule model - stores email/domain patterns to ignore."""
    __tablename__ = "ignore_rules"

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"), nullable=False, index=True)
    type: Mapped[str] = mapped_column(String(20), nullable=False)  # "email" or "domain"
    value: Mapped[str] = mapped_column(String(255), nullable=False)
    created_at: Mapped[datetime] = mapped_column(default=datetime.utcnow)

    # Relationships
    user: Mapped["User"] = relationship(back_populates="ignore_rules")


class Contact(Base):
    """Contact model - stores name to email mappings."""
    __tablename__ = "contacts"

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    email: Mapped[str] = mapped_column(String(255), nullable=False)
    created_at: Mapped[datetime] = mapped_column(default=datetime.utcnow)

    # Relationships
    user: Mapped["User"] = relationship(back_populates="contacts")


class AuditEvent(Base):
    """
    Audit event model - stores metadata about user actions.

    PRIVACY NOTE: This model stores ONLY metadata, never email content.
    - action_type: The type of action performed (e.g., "mark_as_read", "create_draft")
    - provider: The email provider used ("gmail" or "outlook")
    - message_ids_hash: Optional SHA256 hash of message IDs (not the content)

    NO fields for: subject, body, snippet, from_address, or any email content.
    """
    __tablename__ = "audit_events"

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"), nullable=False, index=True)
    action_type: Mapped[str] = mapped_column(String(50), nullable=False)  # e.g., "mark_as_read", "create_draft"
    provider: Mapped[str] = mapped_column(String(20), nullable=False)  # "gmail" or "outlook"
    message_ids_hash: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)  # SHA256 hash of message IDs
    created_at: Mapped[datetime] = mapped_column(default=datetime.utcnow, index=True)

    # Relationships
    user: Mapped["User"] = relationship(back_populates="audit_events")

    # Indexes for common queries
    __table_args__ = (
        Index("ix_audit_events_user_action", "user_id", "action_type"),
        Index("ix_audit_events_created_at_desc", "created_at"),
    )


class UserUsage(Base):
    """Tracks monthly token and request usage per user for rate limiting."""
    __tablename__ = "user_usage"

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    year_month: Mapped[str] = mapped_column(String(7), nullable=False)  # "YYYY-MM"
    tokens_used: Mapped[int] = mapped_column(default=0, nullable=False)
    requests_made: Mapped[int] = mapped_column(default=0, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(default=datetime.utcnow)

    user: Mapped["User"] = relationship(back_populates="usage")

    __table_args__ = (
        Index("ix_user_usage_user_month", "user_id", "year_month", unique=True),
    )
