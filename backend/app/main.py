import logging
import os
from contextlib import asynccontextmanager

import certifi
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from redis.asyncio import Redis

from app.api.router import api_router
from app.core.config import get_settings
from app.core.rate_limit_middleware import IPRateLimitMiddleware
from app.db.session import create_database


def _configure_logging() -> None:
    level_name = os.getenv("LOG_LEVEL", "INFO").strip().upper()
    level = getattr(logging, level_name, logging.INFO)
    logging.basicConfig(
        level=level,
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )
    logging.getLogger().setLevel(level)


_configure_logging()


@asynccontextmanager
async def lifespan(app: FastAPI):
    settings = get_settings()
    redis_kwargs = {"decode_responses": True}
    if settings.redis_url.startswith("rediss://"):
        redis_kwargs["ssl_ca_certs"] = certifi.where()

    redis = Redis.from_url(settings.redis_url, **redis_kwargs)
    app.state.redis = redis
    await create_database()
    yield
    await redis.close()


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(
        title=settings.app_name,
        version="0.1.0",
        description="Safety-focused traveler and guardian coordination API.",
        lifespan=lifespan,
    )

    app.add_middleware(IPRateLimitMiddleware)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    app.include_router(api_router, prefix=settings.api_v1_prefix)
    return app


app = create_app()
