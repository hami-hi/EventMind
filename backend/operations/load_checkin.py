"""单独运行 python -m pytest backend/operations/load_checkin.py -q -s。只使用临时 SQLite。"""
from concurrent.futures import ThreadPoolExecutor
from secrets import token_hex
from time import perf_counter, sleep, time

from fastapi.testclient import TestClient

from backend.core.api import create_app
from backend.core.db import Token, User, digest, transaction
from backend.core.test_platform import ACT, ROOT, call, login


def test_thousand_participants(tmp_path):
    app = create_app(tmp_path / "attendance.db", clock=lambda: "2026-01-10T11:30:00Z",
                     demo_password="test-only")
    with TestClient(app) as client:
        tokens = [token_hex(16) for _ in range(1000)]
        with transaction(app.state.engine, True) as tx:
            password = tx.get(User, "demo-participant").password_hash
            for index, value in enumerate(tokens):
                who = f"participant-{index}"
                tx.add(User(id=who, password_hash=password, role="PARTICIPANT",
                            activities=["act-demo-01"], venues=[]))
                tx.add(Token(digest=digest(value), user_id=who, expires=int(time()) + 1800))

        def submit(index):
            t = perf_counter()
            response = client.post(ROOT + ACT + "/check-ins", json={"qrToken": "demo-qr-act-demo-01"},
                                   headers={"Authorization": "Bearer " + tokens[index]})
            return response.status_code, response.json().get("checkInId"), perf_counter() - t

        start = perf_counter()
        with ThreadPoolExecutor(12) as pool:
            pending = []
            for i in range(1000):
                # 前 60 秒每秒 10 人，其余 400 人每秒 20 人。
                due = i / 10 if i < 600 else 60 + (i - 600) / 20
                sleep(max(0, start + due - perf_counter()))
                pending.append(pool.submit(submit, i))
            results = [future.result() for future in pending]
            repeats = list(pool.map(submit, range(50)))
        elapsed = perf_counter() - start
        summary = call(client, "GET", ACT + "/check-ins", 200, login(client, "commander"))
        p95 = sorted(r[2] for r in results)[949]
        successes = sum(r[0] == 201 for r in results)
        print(f"SQLite TestClient: {successes}/1000, P95={p95:.4f}s, elapsed={elapsed:.2f}s, "
              f"duplicates={sum(r[0] == 200 for r in repeats)}, count={summary['count']}")
        assert elapsed < 600 and p95 <= 2 and successes == 1000
        assert len({r[1] for r in results}) == summary["count"] == 1000
        assert all(code == 200 and key == results[i][1] for i, (code, key, _) in enumerate(repeats))
