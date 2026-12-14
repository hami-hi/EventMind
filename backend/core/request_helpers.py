"""平台和现场业务共用的 HTTP 请求处理。"""
import re
import time

from pydantic import BaseModel, ConfigDict
from pydantic.alias_generators import to_camel

from .db import Replay, Token, User, digest
from .services import Problem


class Body(BaseModel):
    model_config = ConfigDict(extra="forbid", alias_generator=to_camel)


def wire(value):
    if isinstance(value, dict):
        return {to_camel(k): wire(v) for k, v in value.items()}
    if isinstance(value, list):
        return [wire(v) for v in value]
    return value


def authenticate(tx, request):
    scheme, _, token = request.headers.get("authorization", "").partition(" ")
    session = tx.get(Token, digest(token)) if scheme.lower() == "bearer" and token else None
    if not session or session.expires <= time.time():
        raise Problem(401, "UNAUTHENTICATED", "请重新登录")
    user = tx.get(User, session.user_id, with_for_update=tx.info["write"])
    if not user:
        raise Problem(401, "UNAUTHENTICATED", "账号不存在")
    return user, session


def once(tx, request, actor, operation, resource, body, perform):
    key = request.headers.get("idempotency-key", "")
    prefix = f"{actor.role}:{operation}:{resource}:"
    if len(key) > 256 or not re.fullmatch(re.escape(prefix) + "[0-7][0-9A-HJKMNP-TV-Z]{25}", key):
        raise Problem(400, "INVALID_REQUEST", "幂等键格式或作用域无效")
    scope = digest([actor.id, request.url.path, key])
    previous = tx.get(Replay, scope, with_for_update=True)
    if previous:
        if previous.body != body:
            raise Problem(409, "IDEMPOTENCY_CONFLICT", "同一请求键的内容已变化")
        return previous.result
    result = perform()
    tx.add(Replay(key=scope, body=body, result=result))
    return result
