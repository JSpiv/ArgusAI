"""Add provider support for Outlook

Revision ID: 002_add_provider_support
Revises: 001_initial_schema
Create Date: 2026-01-09

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '002_add_provider_support'
down_revision: Union[str, None] = '001_initial_schema'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # Rename gmail_address to email_address
    op.alter_column('users', 'gmail_address', new_column_name='email_address')

    # Add provider column with default 'gmail' for existing users
    op.add_column(
        'users',
        sa.Column(
            'provider',
            sa.String(20),
            nullable=False,
            server_default='gmail'
        )
    )

    # Create index on provider for faster queries
    op.create_index('ix_users_provider', 'users', ['provider'])

    # Update unique constraint name (optional but cleaner)
    # First drop the old constraint, then add the new one
    op.drop_constraint('users_gmail_address_key', 'users', type_='unique')
    op.create_unique_constraint('users_email_address_key', 'users', ['email_address'])


def downgrade() -> None:
    # Remove the new unique constraint
    op.drop_constraint('users_email_address_key', 'users', type_='unique')

    # Re-add the old unique constraint
    op.create_unique_constraint('users_gmail_address_key', 'users', ['gmail_address'])

    # Drop provider index and column
    op.drop_index('ix_users_provider', table_name='users')
    op.drop_column('users', 'provider')

    # Rename email_address back to gmail_address
    op.alter_column('users', 'email_address', new_column_name='gmail_address')
