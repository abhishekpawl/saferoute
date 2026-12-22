from collections.abc import AsyncGenerator

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.core.config import get_settings
from app.models.entities import Base


settings = get_settings()
engine = create_async_engine(settings.database_url, echo=settings.is_development, future=True)
AsyncSessionLocal = async_sessionmaker(engine, expire_on_commit=False, class_=AsyncSession)


async def get_db_session() -> AsyncGenerator[AsyncSession, None]:
    async with AsyncSessionLocal() as session:
        yield session


async def create_database() -> None:
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
        if connection.dialect.name == "postgresql":
            # create_all does not add columns to tables created by older releases.
            await connection.execute(
                text("ALTER TABLE planner_chats ADD COLUMN IF NOT EXISTS ip_address VARCHAR(45)")
            )
            await connection.execute(
                text("ALTER TABLE planner_messages ADD COLUMN IF NOT EXISTS ip_address VARCHAR(45)")
            )
            await connection.execute(
                text("CREATE INDEX IF NOT EXISTS ix_planner_chats_ip_address ON planner_chats (ip_address)")
            )
            await connection.execute(
                text("ALTER TABLE users ADD COLUMN IF NOT EXISTS ip_address VARCHAR(45)")
            )
            await connection.execute(
                text("ALTER TABLE users ALTER COLUMN phone DROP NOT NULL")
            )
            await connection.execute(
                text("ALTER TABLE users ADD COLUMN IF NOT EXISTS email VARCHAR(255)")
            )
            await connection.execute(
                text("CREATE UNIQUE INDEX IF NOT EXISTS ix_users_email ON users (email)")
            )
            await connection.execute(
                text("CREATE INDEX IF NOT EXISTS ix_users_ip_address ON users (ip_address)")
            )
            # Legacy accounts created before users stored an IP can often be
            # backfilled from the planner history already tied to their account.
            await connection.execute(
                text(
                    """
                    UPDATE users AS u
                    SET ip_address = latest.ip_address
                    FROM (
                        SELECT DISTINCT ON (user_id) user_id, ip_address
                        FROM planner_chats
                        WHERE ip_address IS NOT NULL
                        ORDER BY user_id, updated_at DESC
                    ) AS latest
                    WHERE u.id = latest.user_id AND u.ip_address IS NULL
                    """
                )
            )

