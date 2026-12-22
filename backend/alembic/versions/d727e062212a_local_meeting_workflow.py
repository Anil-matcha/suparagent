"""Add calendar scheduling and durable recap status to meeting sessions."""

import sqlalchemy as sa
from alembic import op

revision = "d727e062212a"
down_revision = "c1a2b3d4e5f6"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("meeting") as batch:
        batch.add_column(sa.Column("join_at", sa.DateTime(timezone=True)))
        batch.add_column(sa.Column("reply_name", sa.String(80)))
        batch.add_column(sa.Column("recap_status", sa.String(16)))
        batch.add_column(sa.Column("recap_turn_id", sa.BigInteger()))
        batch.alter_column("failure", existing_type=sa.String(32), type_=sa.String(500))
        batch.drop_column("transcription_token_hash")
        batch.drop_column("bot_id")
    op.create_index("ix_meeting_owner_state_join_at", "meeting", ["owner_id", "state", "join_at"])


def downgrade() -> None:
    op.drop_index("ix_meeting_owner_state_join_at", table_name="meeting")
    with op.batch_alter_table("meeting") as batch:
        batch.add_column(sa.Column("transcription_token_hash", sa.String(64), nullable=False, server_default=""))
        batch.add_column(sa.Column("bot_id", sa.String(64)))
        # Keep downgrade valid on PostgreSQL for errors longer than the old limit.
    op.execute("UPDATE meeting SET failure = substr(failure, 1, 32) WHERE length(failure) > 32")
    with op.batch_alter_table("meeting") as batch:
        batch.alter_column("failure", existing_type=sa.String(500), type_=sa.String(32))
        batch.drop_column("recap_turn_id")
        batch.drop_column("recap_status")
        batch.drop_column("reply_name")
        batch.drop_column("join_at")
