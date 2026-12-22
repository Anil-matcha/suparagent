"""Add calendar scheduling and durable recap status to meeting sessions."""

import sqlalchemy as sa
from alembic import op

revision = "d727e062212a"
down_revision = "c1a2b3d4e5f6"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("meeting", sa.Column("join_at", sa.DateTime(timezone=True)))
    op.add_column("meeting", sa.Column("reply_name", sa.String(80)))
    op.add_column("meeting", sa.Column("recap_status", sa.String(16)))
    op.add_column("meeting", sa.Column("recap_turn_id", sa.BigInteger()))
    # SQLite does not enforce VARCHAR lengths, so there is no need to rebuild
    # the table there. Keeping these operations direct also makes offline SQL
    # generation work without requiring Alembic to reflect the table.
    if op.get_bind().dialect.name != "sqlite":
        op.alter_column("meeting", "failure", existing_type=sa.String(32), type_=sa.String(500))
    op.drop_column("meeting", "transcription_token_hash")
    op.drop_column("meeting", "bot_id")
    op.create_index("ix_meeting_owner_state_join_at", "meeting", ["owner_id", "state", "join_at"])


def downgrade() -> None:
    op.drop_index("ix_meeting_owner_state_join_at", table_name="meeting")
    op.add_column("meeting", sa.Column("transcription_token_hash", sa.String(64), nullable=False, server_default=""))
    op.add_column("meeting", sa.Column("bot_id", sa.String(64)))
    op.execute("UPDATE meeting SET failure = substr(failure, 1, 32) WHERE length(failure) > 32")
    if op.get_bind().dialect.name != "sqlite":
        # Keep downgrade valid on PostgreSQL for errors longer than the old limit.
        op.alter_column("meeting", "failure", existing_type=sa.String(500), type_=sa.String(32))
    op.drop_column("meeting", "recap_turn_id")
    op.drop_column("meeting", "recap_status")
    op.drop_column("meeting", "reply_name")
    op.drop_column("meeting", "join_at")
