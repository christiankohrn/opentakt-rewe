"""Anhänge nach Dateiname je Geschäftspartner ausschließen."""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0012_anhang_ignore"
down_revision: Union[str, None] = "0011_mail_ocr"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "geschaeftspartner",
        sa.Column("anhang_ignore", sa.Text(), nullable=False, server_default=""),
    )


def downgrade() -> None:
    op.drop_column("geschaeftspartner", "anhang_ignore")
