"""Zugriffstokens für die MCP-Schnittstelle."""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0014_api_tokens"
down_revision: Union[str, None] = "0013_beleg_kontoart"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "api_tokens",
        sa.Column("token_id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column(
            "benutzer_id",
            sa.Integer(),
            sa.ForeignKey("benutzer.benutzer_id", ondelete="CASCADE"),
            nullable=False,
            index=True,
        ),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("token_hash", sa.String(length=64), nullable=False, unique=True, index=True),
        sa.Column("kennung", sa.String(length=16), nullable=False),
        sa.Column("schreiben", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("erstellt", sa.DateTime(), nullable=False),
        sa.Column("zuletzt_benutzt", sa.DateTime(), nullable=True),
    )


def downgrade() -> None:
    op.drop_table("api_tokens")
