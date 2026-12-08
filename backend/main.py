from __future__ import annotations

import json
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import Depends, FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from jose import JWTError, jwt
from passlib.context import CryptContext
from pydantic import BaseModel, EmailStr
from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy import Boolean, DateTime, ForeignKey, Integer, String, Text, func, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship, selectinload


class Settings(BaseSettings):
    database_url: str = "postgresql+asyncpg://trackline:trackline@localhost:5432/trackline"
    secret_key: str = "change-this-secret-before-deploying"
    organizer_email: str = "poisk@gmail.com"
    organizer_password: str = ""
    frontend_origin: str = "http://localhost:5173"
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")


settings = Settings()
engine = create_async_engine(settings.database_url, pool_pre_ping=True)
Session = async_sessionmaker(engine, expire_on_commit=False)
pwd = CryptContext(schemes=["bcrypt"], deprecated="auto")


class Base(DeclarativeBase):
    pass


class User(Base):
    __tablename__ = "users"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    email: Mapped[str] = mapped_column(String(255), unique=True, index=True)
    password_hash: Mapped[str] = mapped_column(String(255))
    display_name: Mapped[str] = mapped_column(String(100), default="Участник")
    is_organizer: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class SearchGroup(Base):
    __tablename__ = "search_groups"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(160))
    area: Mapped[str] = mapped_column(String(200))
    description: Mapped[str] = mapped_column(Text, default="")
    status: Mapped[str] = mapped_column(String(24), default="pending")
    capacity: Mapped[int] = mapped_column(Integer, default=12)
    host_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    host: Mapped[User] = relationship()
    memberships: Mapped[list[Membership]] = relationship(back_populates="group", cascade="all, delete-orphan")
    markers: Mapped[list[MapMarker]] = relationship(back_populates="group", cascade="all, delete-orphan")
    messages: Mapped[list[ChatMessage]] = relationship(back_populates="group", cascade="all, delete-orphan")


class Membership(Base):
    __tablename__ = "memberships"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    group_id: Mapped[int] = mapped_column(ForeignKey("search_groups.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    status: Mapped[str] = mapped_column(String(24), default="pending")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    group: Mapped[SearchGroup] = relationship(back_populates="memberships")
    user: Mapped[User] = relationship()


class MapMarker(Base):
    __tablename__ = "map_markers"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    group_id: Mapped[int] = mapped_column(ForeignKey("search_groups.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    kind: Mapped[str] = mapped_column(String(20), default="pin")
    label: Mapped[str] = mapped_column(String(160), default="")
    lat: Mapped[float] = mapped_column()
    lon: Mapped[float] = mapped_column()
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    group: Mapped[SearchGroup] = relationship(back_populates="markers")


class ChatMessage(Base):
    __tablename__ = "chat_messages"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    group_id: Mapped[int] = mapped_column(ForeignKey("search_groups.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    text: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    group: Mapped[SearchGroup] = relationship(back_populates="messages")
    user: Mapped[User] = relationship()


class RegisterIn(BaseModel):
    email: EmailStr
    password: str
    display_name: str = "Участник"


class LoginIn(BaseModel):
    email: EmailStr
    password: str


class GroupIn(BaseModel):
    name: str
    area: str
    description: str = ""
    capacity: int = 12


class MessageIn(BaseModel):
    text: str


class MarkerIn(BaseModel):
    kind: str = "pin"
    label: str = ""
    lat: float
    lon: float


def token_for(user: User) -> str:
    return jwt.encode({"sub": str(user.id), "exp": datetime.now(timezone.utc) + timedelta(days=7)}, settings.secret_key, algorithm="HS256")


async def get_session():
    async with Session() as session:
        yield session


async def current_user(token: str, db: AsyncSession) -> User:
    try:
        payload = jwt.decode(token, settings.secret_key, algorithms=["HS256"])
        user_id = int(payload["sub"])
    except (JWTError, KeyError, ValueError):
        raise HTTPException(401, "Нужен вход в аккаунт")
    user = await db.get(User, user_id)
    if not user:
        raise HTTPException(401, "Аккаунт не найден")
    return user


async def group_payload(db: AsyncSession, group: SearchGroup) -> dict[str, Any]:
    members = (await db.execute(select(Membership).options(selectinload(Membership.user)).where(Membership.group_id == group.id, Membership.status == "active"))).scalars().all()
    host = await db.get(User, group.host_id)
    return {"id": group.id, "name": group.name, "area": group.area, "description": group.description,
            "status": group.status, "capacity": group.capacity, "host": host.display_name if host else "Организатор",
            "host_id": group.host_id, "members_count": len(members),
            "members": [{"id": m.user.id, "name": m.user.display_name} for m in members],
            "created_at": group.created_at.isoformat() if group.created_at else None}


class Hub:
    def __init__(self):
        self.rooms: dict[int, set[WebSocket]] = {}

    async def connect(self, group_id: int, ws: WebSocket):
        await ws.accept()
        self.rooms.setdefault(group_id, set()).add(ws)

    def disconnect(self, group_id: int, ws: WebSocket):
        self.rooms.get(group_id, set()).discard(ws)

    async def publish(self, group_id: int, event: dict[str, Any]):
        for ws in list(self.rooms.get(group_id, set())):
            try:
                await ws.send_json(event)
            except Exception:
                self.disconnect(group_id, ws)


hub = Hub()


@asynccontextmanager
async def lifespan(app: FastAPI):
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    if settings.organizer_password:
        async with Session() as db:
            result = await db.execute(select(User).where(User.email == settings.organizer_email.lower()))
            if not result.scalar_one_or_none():
                db.add(User(email=settings.organizer_email.lower(), password_hash=pwd.hash(settings.organizer_password), display_name="Поисковик", is_organizer=True))
                await db.commit()
    yield
    await engine.dispose()


app = FastAPI(title="Trackline API", version="1.0.0", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=[settings.frontend_origin], allow_credentials=True, allow_methods=["*"], allow_headers=["*"])


@app.get("/api/health")
async def health():
    return {"status": "ok"}


@app.post("/api/auth/register")
async def register(data: RegisterIn, db: AsyncSession = Depends(get_session)):
    email = data.email.lower()
    if len(data.password) < 8:
        raise HTTPException(400, "Пароль должен содержать не менее 8 символов")
    if (await db.execute(select(User).where(User.email == email))).scalar_one_or_none():
        raise HTTPException(409, "Этот адрес уже зарегистрирован")
    user = User(email=email, password_hash=pwd.hash(data.password), display_name=data.display_name.strip()[:100])
    db.add(user)
    await db.commit()
    await db.refresh(user)
    return {"token": token_for(user), "user": {"id": user.id, "email": user.email, "display_name": user.display_name, "is_organizer": user.is_organizer}}


@app.post("/api/auth/login")
async def login(data: LoginIn, db: AsyncSession = Depends(get_session)):
    user = (await db.execute(select(User).where(User.email == data.email.lower()))).scalar_one_or_none()
    if not user or not pwd.verify(data.password, user.password_hash):
        raise HTTPException(401, "Неправильная почта или пароль")
    return {"token": token_for(user), "user": {"id": user.id, "email": user.email, "display_name": user.display_name, "is_organizer": user.is_organizer}}


@app.get("/api/searches")
async def list_searches(db: AsyncSession = Depends(get_session)):
    groups = (await db.execute(select(SearchGroup).where(SearchGroup.status == "active").order_by(SearchGroup.created_at.desc()))).scalars().all()
    return [await group_payload(db, group) for group in groups]


@app.get("/api/admin/searches/pending")
async def pending_searches(token: str, db: AsyncSession = Depends(get_session)):
    user = await current_user(token, db)
    if not user.is_organizer:
        raise HTTPException(403, "Доступ только для организатора")
    groups = (await db.execute(select(SearchGroup).where(SearchGroup.status == "pending").order_by(SearchGroup.created_at))).scalars().all()
    return [await group_payload(db, group) for group in groups]


@app.post("/api/searches")
async def create_search(data: GroupIn, token: str, db: AsyncSession = Depends(get_session)):
    user = await current_user(token, db)
    if not 2 <= data.capacity <= 100:
        raise HTTPException(400, "Вместимость должна быть от 2 до 100")
    group = SearchGroup(name=data.name.strip()[:160], area=data.area.strip()[:200], description=data.description.strip(), capacity=data.capacity, host_id=user.id, status="pending")
    db.add(group)
    await db.flush()
    db.add(Membership(group_id=group.id, user_id=user.id, status="active"))
    await db.commit()
    await db.refresh(group)
    if user.is_organizer:
        group.status = "active"
        await db.commit()
    await hub.publish(group.id, {"type": "search.created", "search": await group_payload(db, group)})
    return await group_payload(db, group)


@app.post("/api/searches/{group_id}/approve")
async def approve_search(group_id: int, token: str, db: AsyncSession = Depends(get_session)):
    user = await current_user(token, db)
    if not user.is_organizer:
        raise HTTPException(403, "Подтвердить поиск может только организатор")
    group = await db.get(SearchGroup, group_id)
    if not group:
        raise HTTPException(404, "Поиск не найден")
    group.status = "active"
    await db.commit()
    payload = await group_payload(db, group)
    await hub.publish(group.id, {"type": "search.approved", "search": payload})
    return payload


@app.get("/api/searches/{group_id}")
async def get_search(group_id: int, db: AsyncSession = Depends(get_session)):
    group = await db.get(SearchGroup, group_id)
    if not group or group.status != "active":
        raise HTTPException(404, "Поиск не найден")
    payload = await group_payload(db, group)
    markers = (await db.execute(select(MapMarker).where(MapMarker.group_id == group_id).order_by(MapMarker.created_at))).scalars().all()
    payload["markers"] = [{"id": m.id, "user_id": m.user_id, "kind": m.kind, "label": m.label, "lat": m.lat, "lon": m.lon} for m in markers]
    messages = (await db.execute(select(ChatMessage).options(selectinload(ChatMessage.user)).where(ChatMessage.group_id == group_id).order_by(ChatMessage.created_at).limit(100))).scalars().all()
    payload["messages"] = [{"id": m.id, "user_id": m.user_id, "name": m.user.display_name, "text": m.text, "created_at": m.created_at.isoformat()} for m in messages]
    return payload


@app.post("/api/searches/{group_id}/join")
async def join_search(group_id: int, token: str, db: AsyncSession = Depends(get_session)):
    user = await current_user(token, db)
    group = await db.get(SearchGroup, group_id)
    if not group or group.status != "active":
        raise HTTPException(404, "Поиск не найден")
    existing = (await db.execute(select(Membership).where(Membership.group_id == group_id, Membership.user_id == user.id))).scalar_one_or_none()
    if existing:
        return {"status": existing.status}
    active = (await db.execute(select(func.count(Membership.id)).where(Membership.group_id == group_id, Membership.status == "active"))).scalar_one()
    if active >= group.capacity:
        raise HTTPException(409, "В группе закончились свободные места")
    membership = Membership(group_id=group_id, user_id=user.id, status="pending")
    db.add(membership)
    await db.commit()
    await hub.publish(group_id, {"type": "membership.requested", "user": {"id": user.id, "name": user.display_name}})
    return {"status": "pending", "message": "Заявка отправлена организатору"}


@app.post("/api/searches/{group_id}/members/{user_id}/approve")
async def approve_member(group_id: int, user_id: int, token: str, db: AsyncSession = Depends(get_session)):
    actor = await current_user(token, db)
    group = await db.get(SearchGroup, group_id)
    if not group or (actor.id != group.host_id and not actor.is_organizer):
        raise HTTPException(403, "Подтвердить участника может организатор поиска")
    membership = (await db.execute(select(Membership).where(Membership.group_id == group_id, Membership.user_id == user_id))).scalar_one_or_none()
    if not membership:
        raise HTTPException(404, "Заявка не найдена")
    count = (await db.execute(select(func.count(Membership.id)).where(Membership.group_id == group_id, Membership.status == "active"))).scalar_one()
    if count >= group.capacity:
        raise HTTPException(409, "В группе закончились свободные места")
    membership.status = "active"
    await db.commit()
    await hub.publish(group_id, {"type": "membership.approved", "user_id": user_id})
    return {"status": "active"}


@app.post("/api/searches/{group_id}/markers")
async def add_marker(group_id: int, data: MarkerIn, token: str, db: AsyncSession = Depends(get_session)):
    user = await current_user(token, db)
    member = (await db.execute(select(Membership).where(Membership.group_id == group_id, Membership.user_id == user.id, Membership.status == "active"))).scalar_one_or_none()
    if not member:
        raise HTTPException(403, "Нужно быть участником этого поиска")
    marker = MapMarker(group_id=group_id, user_id=user.id, kind=data.kind, label=data.label[:160], lat=data.lat, lon=data.lon)
    db.add(marker)
    await db.commit()
    await db.refresh(marker)
    event = {"type": "marker.created", "marker": {"id": marker.id, "user_id": user.id, "kind": marker.kind, "label": marker.label, "lat": marker.lat, "lon": marker.lon}}
    await hub.publish(group_id, event)
    return event["marker"]


@app.get("/api/searches/{group_id}/messages")
async def get_messages(group_id: int, token: str, db: AsyncSession = Depends(get_session)):
    user = await current_user(token, db)
    member = (await db.execute(select(Membership).where(Membership.group_id == group_id, Membership.user_id == user.id, Membership.status == "active"))).scalar_one_or_none()
    if not member:
        raise HTTPException(403, "Чат доступен участникам поиска")
    messages = (await db.execute(select(ChatMessage).options(selectinload(ChatMessage.user)).where(ChatMessage.group_id == group_id).order_by(ChatMessage.created_at).limit(100))).scalars().all()
    return [{"id": m.id, "user_id": m.user_id, "name": m.user.display_name, "text": m.text, "created_at": m.created_at.isoformat()} for m in messages]


@app.post("/api/searches/{group_id}/messages")
async def send_message(group_id: int, data: MessageIn, token: str, db: AsyncSession = Depends(get_session)):
    user = await current_user(token, db)
    text = data.text.strip()
    if not text or len(text) > 2000:
        raise HTTPException(400, "Сообщение должно содержать от 1 до 2000 символов")
    member = (await db.execute(select(Membership).where(Membership.group_id == group_id, Membership.user_id == user.id, Membership.status == "active"))).scalar_one_or_none()
    if not member:
        raise HTTPException(403, "Чат доступен участникам поиска")
    message = ChatMessage(group_id=group_id, user_id=user.id, text=text)
    db.add(message)
    await db.commit()
    await db.refresh(message)
    event = {"type": "message.created", "message": {"id": message.id, "user_id": user.id, "name": user.display_name, "text": message.text, "created_at": message.created_at.isoformat()}}
    await hub.publish(group_id, event)
    return event["message"]


@app.websocket("/api/ws/searches/{group_id}")
async def search_events(ws: WebSocket, group_id: int, token: str):
    async with Session() as db:
        try:
            user = await current_user(token, db)
            group = await db.get(SearchGroup, group_id)
            member = (await db.execute(select(Membership).where(Membership.group_id == group_id, Membership.user_id == user.id, Membership.status == "active"))).scalar_one_or_none()
            if not group or (not member and not user.is_organizer):
                await ws.close(code=4403)
                return
        except HTTPException:
            await ws.close(code=4401)
            return
    await hub.connect(group_id, ws)
    try:
        while True:
            await ws.receive_text()
    except WebSocketDisconnect:
        hub.disconnect(group_id, ws)
