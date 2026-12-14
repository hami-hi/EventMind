"""本机课堂演示专用，使用独立的合成数据和种子活动的签到时间。"""
import json
from getpass import getpass
from pathlib import Path

from backend.core.api import create_app
from backend.planning.model.deepseek import DeepSeek


def event_time():
    return "2026-01-10T11:30:00Z"


def create_demo(provider):
    demo = create_app(Path("build/course-demo.db"), clock=event_time, demo_password="course-demo",
                      provider=provider)
    # 课堂 Swagger 复用团队契约，包含鉴权、幂等键及请求样例。
    contract = Path(__file__).resolve().parents[2] / "contracts/openapi.json"
    schema = json.loads(contract.read_text(encoding="utf8"))
    schema["info"]["description"] = (
        "先登录，再点 Authorize 粘贴 accessToken（不含 Bearer）。切换账号时先 Logout 再授权。"
        "演示活动 act-demo-01，密码 course-demo。上报用 demo-venue-manager，规划用 demo-commander。"
        "新操作请更换 Idempotency-Key 的末尾编号，重试同一请求时保持原键。"
    )
    login = schema["paths"]["/auth/login"]["post"]["requestBody"]["content"]["application/json"]
    login["examples"] = {name: {"value": {"username": "demo-" + name, "password": "course-demo"}}
                         for name in ("venue-manager", "commander", "participant", "staff")}
    demo.openapi_schema = schema
    return demo


def with_deepseek():
    """通过 Uvicorn --factory 在终端隐式输入密钥，仅本次运行有效。"""
    key = getpass("DeepSeek API Key: ").strip()
    if not key:
        raise ValueError("未输入 DeepSeek API Key，请使用普通演示入口运行离线模式")
    return create_demo(DeepSeek(key))


app = create_demo(DeepSeek.from_env())
