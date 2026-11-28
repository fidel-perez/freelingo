"""Picture talk feedback presses, one row per plan, scene, action and study line.

Revision ID: 0066_picture_talk_feedback
Revises: 0065_picture_talk
"""

import sqlalchemy as sa

from alembic import op

revision = "0066_picture_talk_feedback"
down_revision = "0065_picture_talk"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "picture_talk_feedback",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column(
            "study_plan_id",
            sa.Integer(),
            sa.ForeignKey("study_plans.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("action", sa.String(20), nullable=False),
        sa.Column("line_key", sa.String(300), nullable=False),
        sa.Column("scene_id", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.UniqueConstraint(
            "study_plan_id", "scene_id", "action", "line_key", name="uq_picture_feedback"
        ),
    )
    op.create_index(
        "ix_picture_talk_feedback_study_plan_id", "picture_talk_feedback", ["study_plan_id"]
    )


def downgrade() -> None:
    op.drop_index("ix_picture_talk_feedback_study_plan_id", table_name="picture_talk_feedback")
    op.drop_table("picture_talk_feedback")
