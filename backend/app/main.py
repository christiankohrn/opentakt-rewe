from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.responses import JSONResponse
from starlette.middleware.sessions import SessionMiddleware
from starlette.routing import Route

from app.api_tokens import router as token_router
from app.branding import PRODUCT_NAME
from app.config import get_settings
from app.db import get_engine
from app.aktualisierung import router as update_router
from app.belege_routes import router as belege_router
from app.import_api import router as import_router
from app.mcp_server import PFAD as MCP_PFAD
from app.mcp_server import McpEndpunkt
from app.routes import router

settings = get_settings()
mcp_endpunkt = McpEndpunkt()


def _startup() -> None:
    from app.migration import migrationen_anwenden

    get_engine()
    migrationen_anwenden()
    from app.db import get_session
    from app.seed import seed_if_empty

    with get_session() as session:
        try:
            if seed_if_empty(session) is not None:
                session.commit()
        except ValueError as exc:
            session.rollback()
            print(f"Seed übersprungen: {exc}")


@asynccontextmanager
async def _lebenszyklus(_app: FastAPI):
    _startup()
    async with mcp_endpunkt.laufen():
        yield


app = FastAPI(title=PRODUCT_NAME, lifespan=_lebenszyklus)
app.add_middleware(
    SessionMiddleware,
    secret_key=settings.session_secret,
    session_cookie="buchhaltung",
    max_age=60 * 60 * 24 * 30,
    same_site="lax",
    https_only=settings.cookie_secure,
)
app.include_router(router)
app.include_router(belege_router)
app.include_router(import_router)
app.include_router(update_router)
app.include_router(token_router)
app.router.routes.append(Route(MCP_PFAD, endpoint=mcp_endpunkt, include_in_schema=False))


@app.exception_handler(ValueError)
def _value_error(_request, exc: ValueError) -> JSONResponse:
    return JSONResponse(status_code=400, content={"detail": str(exc)})
