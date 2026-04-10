"""Add plan_tier to users and create audit_events table

Revision ID: 003
Revises: 002_add_provider_support
Create Date: 2024-02-05

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '003'
down_revision: Union[str, None] = '002_add_provider_support'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # Add plan_tier column to users table
    op.add_column(
        'users',
        sa.Column('plan_tier', sa.String(20), nullable=False, server_default='free')
    )

    # Add index on user_id for ignore_rules (if not exists)
    op.create_index(
        'ix_ignore_rules_user_id',
        'ignore_rules',
        ['user_id'],
        unique=False,
        if_not_exists=True
    )

    # Add index on user_id for contacts (if not exists)
    op.create_index(
        'ix_contacts_user_id',
        'contacts',
        ['user_id'],
        unique=False,
        if_not_exists=True
    )

    # Create audit_events table
    op.create_table(
        'audit_events',
        sa.Column('id', sa.UUID(), nullable=False),
        sa.Column('user_id', sa.UUID(), nullable=False),
        sa.Column('action_type', sa.String(50), nullable=False),
        sa.Column('provider', sa.String(20), nullable=False),
        sa.Column('message_ids_hash', sa.String(64), nullable=True),
        sa.Column('created_at', sa.DateTime(), nullable=False, server_default=sa.func.now()),
        sa.ForeignKeyConstraint(['user_id'], ['users.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id')
    )

    # Create indexes for audit_events
    op.create_index('ix_audit_events_user_id', 'audit_events', ['user_id'])
    op.create_index('ix_audit_events_user_action', 'audit_events', ['user_id', 'action_type'])
    op.create_index('ix_audit_events_created_at', 'audit_events', ['created_at'])


def downgrade() -> None:
    # Drop audit_events table and indexes
    op.drop_index('ix_audit_events_created_at', table_name='audit_events')
    op.drop_index('ix_audit_events_user_action', table_name='audit_events')
    op.drop_index('ix_audit_events_user_id', table_name='audit_events')
    op.drop_table('audit_events')

    # Drop indexes from contacts and ignore_rules
    op.drop_index('ix_contacts_user_id', table_name='contacts', if_exists=True)
    op.drop_index('ix_ignore_rules_user_id', table_name='ignore_rules', if_exists=True)

    # Remove plan_tier column from users
    op.drop_column('users', 'plan_tier')
