"""Zugeordnete Belege aus Eingang, Scan oder Datei übernehmen die Kontoart ihres Umsatzes."""

from typing import Sequence, Union

from alembic import op

revision: str = "0013_beleg_kontoart"
down_revision: Union[str, None] = "0012_anhang_ignore"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute(
        """
        UPDATE belege
        SET quelle = (
            SELECT bewegungen.quelle FROM bewegungen
            WHERE bewegungen.beleg_id = belege.beleg_id
        )
        WHERE quelle IN ('eingang', 'scan', 'datei')
          AND EXISTS (SELECT 1 FROM bewegungen WHERE bewegungen.beleg_id = belege.beleg_id)
        """
    )
    op.execute(
        """
        UPDATE belege
        SET quelle = (
            SELECT MIN(bewegungen.quelle) FROM bewegung_belege
            JOIN bewegungen ON bewegungen.bewegung_id = bewegung_belege.bewegung_id
            WHERE bewegung_belege.beleg_id = belege.beleg_id
        )
        WHERE quelle IN ('eingang', 'scan', 'datei')
          AND EXISTS (SELECT 1 FROM bewegung_belege WHERE bewegung_belege.beleg_id = belege.beleg_id)
        """
    )


def downgrade() -> None:
    # Die frühere Ablage ist nicht gespeichert; die Kontoart bleibt.
    pass
