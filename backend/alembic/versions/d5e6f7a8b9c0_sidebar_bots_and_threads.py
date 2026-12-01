"""add sidebar organization columns to agent and thread

Revision ID: d5e6f7a8b9c0
Revises: c4d5e6f7a8b9
Create Date: 2026-12-01 15:00:00.000000

"""
from typing import Sequence, Union

from alembic import context, op
import sqlalchemy as sa


revision: str = "d5e6f7a8b9c0"
down_revision: Union[str, Sequence[str], None] = "c4d5e6f7a8b9"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    if context.is_offline_mode():
        op.add_column("agent", sa.Column("section", sa.String(length=80), nullable=True))
        op.add_column("agent", sa.Column("sidebar_order", sa.Integer(), nullable=False, server_default="0"))
        op.add_column("agent", sa.Column("main_thread_id", sa.BigInteger(), nullable=True))
        op.add_column("agent", sa.Column("folders", sa.JSON(), nullable=False, server_default=sa.text("'[]'")))

        op.add_column("thread", sa.Column("pinned", sa.Boolean(), nullable=False, server_default=sa.false()))
        op.add_column("thread", sa.Column("folder_id", sa.String(length=64), nullable=True))
        op.add_column("thread", sa.Column("closed_at", sa.DateTime(timezone=True), nullable=True))
        op.add_column("thread", sa.Column("snoozed_until", sa.DateTime(timezone=True), nullable=True))
        op.create_index("ix_thread_agent_listing", "thread", ["agent_id", "archived_at", "updated_at"])
        return

    inspector = sa.inspect(op.get_bind())
    agent_cols = {col["name"] for col in inspector.get_columns("agent")}
    if "section" not in agent_cols:
        op.add_column("agent", sa.Column("section", sa.String(length=80), nullable=True))
    if "sidebar_order" not in agent_cols:
        op.add_column("agent", sa.Column("sidebar_order", sa.Integer(), nullable=False, server_default="0"))
    if "main_thread_id" not in agent_cols:
        op.add_column("agent", sa.Column("main_thread_id", sa.BigInteger(), nullable=True))
    if "folders" not in agent_cols:
        op.add_column("agent", sa.Column("folders", sa.JSON(), nullable=False, server_default=sa.text("'[]'")))

    thread_cols = {col["name"] for col in inspector.get_columns("thread")}
    if "pinned" not in thread_cols:
        op.add_column("thread", sa.Column("pinned", sa.Boolean(), nullable=False, server_default=sa.false()))
    if "folder_id" not in thread_cols:
        op.add_column("thread", sa.Column("folder_id", sa.String(length=64), nullable=True))
    if "closed_at" not in thread_cols:
        op.add_column("thread", sa.Column("closed_at", sa.DateTime(timezone=True), nullable=True))
    if "snoozed_until" not in thread_cols:
        op.add_column("thread", sa.Column("snoozed_until", sa.DateTime(timezone=True), nullable=True))

    thread_indexes = {idx["name"] for idx in inspector.get_indexes("thread")}
    if "ix_thread_agent_listing" not in thread_indexes:
        op.create_index("ix_thread_agent_listing", "thread", ["agent_id", "archived_at", "updated_at"])


def downgrade() -> None:
    if context.is_offline_mode():
        op.drop_index("ix_thread_agent_listing", table_name="thread")
        with op.batch_alter_table("thread") as batch_op:
            batch_op.drop_column("snoozed_until")
            batch_op.drop_column("closed_at")
            batch_op.drop_column("folder_id")
            batch_op.drop_column("pinned")
        with op.batch_alter_table("agent") as batch_op:
            batch_op.drop_column("folders")
            batch_op.drop_column("main_thread_id")
            batch_op.drop_column("sidebar_order")
            batch_op.drop_column("section")
        return

    inspector = sa.inspect(op.get_bind())
    thread_indexes = {idx["name"] for idx in inspector.get_indexes("thread")}
    if "ix_thread_agent_listing" in thread_indexes:
        op.drop_index("ix_thread_agent_listing", table_name="thread")

    thread_cols = {col["name"] for col in inspector.get_columns("thread")}
    thread_drops = [c for c in ("snoozed_until", "closed_at", "folder_id", "pinned") if c in thread_cols]
    if thread_drops:
        with op.batch_alter_table("thread") as batch_op:
            for col in thread_drops:
                batch_op.drop_column(col)

    agent_cols = {col["name"] for col in inspector.get_columns("agent")}
    agent_drops = [c for c in ("folders", "main_thread_id", "sidebar_order", "section") if c in agent_cols]
    if agent_drops:
        with op.batch_alter_table("agent") as batch_op:
            for col in agent_drops:
                batch_op.drop_column(col)
