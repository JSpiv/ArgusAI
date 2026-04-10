"""Add user_usage table for per-user monthly token tracking

Revision ID: 004
Revises: 003
Create Date: 2026-04-09

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '004'
down_revision: Union[str, None] = '003'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'user_usage',
        sa.Column('id', sa.UUID(), nullable=False),
        sa.Column('user_id', sa.UUID(), nullable=False),
        sa.Column('year_month', sa.String(7), nullable=False),  # "YYYY-MM"
        sa.Column('tokens_used', sa.Integer(), nullable=False, server_default='0'),
        sa.Column('requests_made', sa.Integer(), nullable=False, server_default='0'),
        sa.Column('updated_at', sa.DateTime(), nullable=False, server_default=sa.func.now()),
        sa.ForeignKeyConstraint(['user_id'], ['users.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id'),
    )
    op.create_index(
        'ix_user_usage_user_month',
        'user_usage',
        ['user_id', 'year_month'],
        unique=True,
    )


def downgrade() -> None:
    op.drop_index('ix_user_usage_user_month', table_name='user_usage')
    op.drop_table('user_usage')
