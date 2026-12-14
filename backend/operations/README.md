# 现场执行

BE-2 负责计划版本与生效事务、审批与发布衔接、现场派单和反馈、通知视图、已发布计划读取与二维码签到。

审批记录、新有效版本与发布记录在同一事务提交；通知在提交成功后才可读；签到按活动与参与者唯一写入，合法重扫返回原回执。

## 本机课堂演示

在仓库根目录使用已安装 backend/requirements-test.txt 的 Python 运行以下命令。

```powershell
python -m uvicorn backend.operations.demo:app --host 127.0.0.1 --port 8000
```

仅供本地合成数据演示。此入口使用独立 SQLite 文件 `build/course-demo.db`，初始演示密码为 `course-demo`，重启保留进度。只有签到时钟固定在种子活动期间（2026-01-10 11:30 UTC），登录会话仍按实际时间过期。正常 MySQL 入口使用真实时间，种子活动已经结束时会返回 CHECK_IN_CLOSED。

所有路径以 `/api/v1` 开头。用 POST /auth/login 发送 username、password，后续请求带 `Authorization: Bearer <accessToken>`。审批和反馈按[接口约定](../../contracts/README.md)带 Idempotency-Key。可直接查看 [test_flow.py](test_flow.py) 中的完整请求。

1. demo-venue-manager 上报 act-demo-01 的主会场故障。demo-commander 发起规划并取得 candidateId，核对 A 已占用、B 可用。
2. demo-commander 调用 POST /activities/act-demo-01/approvals，发送 candidateId、expectedPlanVersionId（初始 plan-v1）及 decision（APPROVE 或 REJECT）。驳回须带 comment。批准后从 GET /activities 读取新版本，版本 ID 以实际返回值为准。
3. demo-staff 通过 GET /me/tasks 取本人任务，POST /activities/act-demo-01/tasks/{taskId}/feedback 提交 `{"status":"ARRIVED","expectedVersion":1}`。
4. demo-participant 查询 GET /me/notifications，再向 POST /activities/act-demo-01/check-ins 连续提交两次 `{"qrToken":"demo-qr-act-demo-01"}`。首签 201，重扫 200，回执相同。扫码页面由前端提供。

## DeepSeek 换场解释

在仓库根目录执行以下命令，等终端显示 DeepSeek API Key 后粘贴密钥并回车。输入不回显，密钥仅供当前进程使用。此入口使用课堂演示库，实际调用按供应商计费。

```powershell
python -m uvicorn backend.operations.demo:with_deepseek --factory --host 127.0.0.1 --port 8000
```

常规 MySQL 和 SQLite 入口在启动时读取可选的 `DEEPSEEK_API_KEY` 环境变量。没有密钥时使用本地模拟输出。请勿将密钥写入仓库、聊天或前端代码。

发起一次新的规划并查看候选的 reason。仅找到可用场地后，AG-PLAN 才通过 [DeepSeek 对话接口](https://api-docs.deepseek.com/zh-cn/api/create-chat-completion) 调用 deepseek-flash，不重算已有候选。请求包含所选场地名、容量、预计人数、被排除的场地名及原因码。选择和时段由规则固定，解释仅供审批参考。超时、请求失败或无效输出会使用本地模板。

可在对应数据库查看新任务的记录，确认实际使用的模型。provider 为 deepseek 且 status 为 OK 表示收到并采用了有效响应。stub 表示使用本地替身，DEGRADED 表示已降级。

```sql
SELECT job_id, status, payload->>'$.model_run.provider' AS provider,
       payload->>'$.model_run.model' AS model_name,
       payload->>'$.model_run.error_code' AS error_code
FROM planning_stage_runs
WHERE stage = 'DYNAMIC_PLANNING'
ORDER BY started_at DESC LIMIT 5;
```

## MySQL 联调与回归

已有 001 的开发库需要由数据库负责人核对并应用 [002_operations.sql](../migrations/002_operations.sql)。新库按[初始化说明](../migrations/README.md)顺序执行两份脚本。启动命令仍为 `./deploy/start.ps1`。当前引导员固定为 demo-staff，通知接收人为该引导员及活动范围内的参与者。

在仓库根目录执行 `python -m pytest backend -q`。测试使用隔离 SQLite，按 OpenAPI 校验响应，覆盖审批回滚、版本冲突、驳回、到岗、重启、跨版本重复签到和模型超时。模型默认使用本地替身，可通过 create_app(provider=...) 注入接收 stage、payload 的函数。阶段运行记录保存在 planning_stage_runs.payload 的 model_run 中。
