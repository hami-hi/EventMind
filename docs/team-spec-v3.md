# EventMind 人员分工与接口对齐规范 v3

> 2 人前端 + 2 人后端 + 每人一个 Agent。本文定义任务归属。[OpenAPI](../contracts/openapi.json) 定义 HTTP 字段和路径，[Python 类型](../backend/planning/contracts.py) 定义 Agent 输入和输出。

## 0. 角色代号

| 代号 | 岗位 | 主目录 | 认领的 Agent |
| --- | --- | --- | --- |
| **FE-1** | 前端一 · 指挥台 | `frontend/console/` | `AG-EVENT` 事件分析 |
| **FE-2** | 前端二 · 门户 | `frontend/portal/` | `AG-IMPACT` 影响分析 |
| **BE-1** | 后端一 · 平台与编排 | `backend/core/`、`backend/planning/` | `AG-SCHED` 资源调度 |
| **BE-2** | 后端二 · 生效与模型 | `backend/operations/`、`backend/planning/model/` | `AG-PLAN` 动态规划 |

## 每人第一笔可独立交付的代码

| 组员 | 第一天写什么 | 接入真实依赖前用什么 | 独立验收 |
| --- | --- | --- | --- |
| FE-1 · FE1-01 / FE1-02 | 指挥台骨架和事件 Agent 控制样例 | OpenAPI 的事件、候选、审批样例；复用 FE-2 的客户端签名 | mock 演示上报、候选、无解、驳回和越权；用场地管理员、指挥负责人和工作人员账号切换场景 |
| FE-2 · FE2-01 / FE2-02 | 会话壳、生成类型的共享客户端、影响 Agent 样例 | OpenAPI 的 V1/V2 与签到回执样例 | mock 演示换场公告、新签到、重复签到及错误态 |
| BE-1 · BE1-01 / BE1-02 | 启动入口、认证框架、快照、规则和编排调用端 | 四个 Agent 的 typed stub、BE-2 的发布读接口签名 | 演示数据下能启动、检查健康、筛出合规场地，无解时无候选 |
| BE-2 · BE2-01 / BE2-02 | 审批签名、签到存储接口、stub 模型运行器和动态规划 Agent 样例 | 固定待审候选、BE-1 快照和权限 stub | 用固定候选批准或驳回；对同一签到重试返回同一回执 |

共享前端客户端由 FE-2 维护在 `frontend/shared/`。mock 入口归 FE-2，`frontend/mocks/console/` 归 FE-1，`frontend/mocks/portal/` 归 FE-2。BE-1 管迁移合并顺序，各表的业务变更由所属模块提出。跨岗接口以同一版本为基线，合并前由提供方与消费方各核对一个成功和失败路径。

## 1. 人日账（净额，已含第 8 节削减）

| | 内容 | 人日 |
| --- | --- | --- |
| FE-1 | 指挥台 1.5 / 任务卡 0.75 / mock 0.75 / AG-EVENT 0.75 / e2e 场景 0.5 / 演示脚本 0.25 | **4.5** |
| FE-2 | 登录壳与客户端 1.0 / 门户 0.75 / 签到页 0.5 / 移动端 0.5 / mock 0.75 / AG-IMPACT 0.75 / e2e 场景 0.25 | **4.5** |
| BE-1 | 会话与授权 1.25 / 活动与快照 0.75 / 规则 0.5 / 编排器 1.25 / AG-SCHED 0.75 / 迁移 0.25 / 部署与健康 0.75 | **5.5** |
| BE-2 | 版本与 activatePlan 1.0 / 审批发布 1.25 / 任务反馈 0.5 / 通知视图 0.25 / 签到 1.0 / 模型平台 1.0 / AG-PLAN 0.5 | **5.5** |

合计 20 人日。后端各估 5.5 人日，超出 5 个开发日各 0.5 人日。第五天交付以 stub 模型配四个实际可调用 Agent 为基线，真实供应方联调放在主线验收通过后的缓冲时间。前端承担自己的 mock 和界面验收证据。

## 2. 每人交付清单

### FE-1 · 指挥台

1. 异常列表与上报表单（`POST /activities/{activityId}/incidents`）、风险标签（来自 AG-EVENT）
2. 规划进度（1s 轮询，终态停止，30s 后提示稍后查看）
3. 候选差异视图（`GET /activities/{activityId}/candidates/{candidateId}`）、排除理由、无解状态
4. 审批确认（`POST /activities/{activityId}/approvals`）：批准 / 驳回 + 意见，处理 409 与 422
5. 任务卡（`GET /me/tasks`、`POST /activities/{activityId}/tasks/{taskId}/feedback`）
6. 负责指挥台四套 fixture：成功、无解、驳回、越权

### FE-2 · 门户

1. 登录壳、会话恢复、角色导航、统一 API 客户端（由 `openapi.json` 生成类型）
2. 参与者门户：已发布计划、地点、受影响提示（`GET /activities` 的 `items[].publishedPlan`）
3. 签到页：扫码入口 → 登录 → 提交 token → 结果（新签 / 已签 / 无效 / 窗口关闭）
4. 移动端适配与真机核对
5. 门户与签到错误态，维护前端共享 mock 启动入口及重复签到 fixture

### BE-1 · 平台与编排

1. 登录、注销、`/me`、活动列表；`requireAccess(actorId, role, activityId, venueId?)`
2. `readPlanningSnapshot(tx, activityId)`、`validateVenue(snapshot, proposal)`
3. 幂等中间件（`Idempotency-Key` 去重表）、`X-Request-Id`、统一错误体
4. 编排器、规划任务状态机、候选持久化、`STALE_BASELINE`
5. `AG-SCHED` 资源调度 Agent
6. 迁移顺序、部署配置、健康检查、干净环境复跑

### BE-2 · 生效与模型

1. 计划版本、`activatePlan(tx, ...)`、审批与发布同一事务
2. 任务创建与反馈状态机、通知只读视图、签到与唯一约束
3. 模型平台：适配器、输出结构校验、超时重试、`AgentRun` 记录、四类失败分流、评测 fixture
4. `AG-PLAN` 动态规划 Agent

## 3. Agent 接口

统一类型在 [contracts.py](../backend/planning/contracts.py)。各入口导出 `run(payload, ctx)`，按下表的 Protocol 编写。BE-1 的编排器负责调用与保存阶段结果，BE-2 的模型适配器负责外部调用与结构校验，通过启动入口注入编排器。Agent 只转换输入和可选结构化模型结果。默认 `ctx.model_output=None` 即可开发验证。四个 Agent 均为独立可调用的 Python 单元。

| 组员与代码入口 | 类型与输出 | 出错时由编排器执行 |
| --- | --- | --- |
| FE-1 · `backend/planning/agents/event/run.py` | `EventAgent`。事件严重级、风险标签、事实与 0–1 置信度 | 严重级 UNKNOWN，清空标签，可继续规划 |
| FE-2 · `backend/planning/agents/impact/run.py` | `ImpactAgent`。受影响活动、关系说明和按角色统计的通知建议 | 影响摘要为空，按确定性规则生成受影响接收人 |
| BE-1 · `backend/planning/agents/schedule/run.py` | `ScheduleAgent`。场地列表、排序证据、排除原因和已搜索范围 | 用 `validateVenue` 完成确定性扫描 |
| BE-2 · `backend/planning/agents/plan/run.py` | `PlanAgent`。根据已选场地生成等价方案、理由和假设 | 用系统模板生成理由，实际变更由实体数据计算 |

每人负责在各自目录配一个合成 fixture，至少覆盖一个成功输入和一个退化场景。每阶段由编排器关联 `StageResult.run_id`，模型运行记录由 BE-2 的运行器提供，运行号由编排器归集。影响结果用于解释，接收人和场地由服务端业务规则确定。

### 3.3 确定性护栏（最重要的一条）

契约规定「首个符合条件的备选按 `venueId` 升序取出」。因此：

1. 选哪个场地 **只由** `validateVenue` 决定，Agent 不得改变。
2. `AG-SCHED` 的 `feasible=true` 但 `validateVenue` 不通过 → 记 `RULES_MISMATCH`，按规则结果为准。
3. `AG-SCHED` 的 `feasible=false` 但 `validateVenue` 通过 → 记 `RULES_MISMATCH`，仍按规则结果为准。
4. `AG-PLAN` 返回的 `proposal.toVenueId` 必须等于 `chosenVenueId`，否则 `PROPOSAL_MISMATCH`，丢弃该输出。
5. 验收记录每阶段 runId、状态及是否降级。只有发生规则不一致时，`RULES_MISMATCH` 才记非零。

### 3.4 编排器契约（BE-1）

```
1 建任务 → HTTP 202；Location 在响应头，响应体含 jobId、incidentId、basePlanVersionId、status=QUEUED
2 锁快照（planVersionId + resourceSnapshotId + ruleVersionId）
3 AG-EVENT     → 降级可继续
4 AG-IMPACT    → 降级可继续
5 AG-SCHED     → 可提供证据，失败也继续确定性扫描
6 validateVenue 逐场地复核 → 取 venueId 最小的通过者
7 无通过者 → NO_FEASIBLE_SOLUTION + 每个场地的 exclusionReason
8 AG-PLAN      → 降级可继续
9 写入前检查 STALE_BASELINE（快照已变则整体作废）
10 候选 PENDING_REVIEW，附 baseline、快照、规则版本、runId 链
```

## 4. HTTP 接口归属与消费方

[接口清单](../contracts/README.md#接口清单与提供方)逐项列出完整路径和提供方。所有路径都带 `/api/v1` 前缀。OpenAPI 的 BE-1、BE-2 标签和 `operationId` 可用于生成类型及核对归属。

| 交接 | 实现方与调用方 |
| --- | --- |
| 登录、注销、会话与活动读取 | BE-1 提供，FE-2 写客户端和会话壳，FE-1 复用。活动读取内嵌 BE-2 提供的发布投影 |
| 异常、规划和候选 | BE-1 提供，FE-1 调用 |
| 审批、本人任务、到岗反馈 | BE-2 提供，FE-1 调用 |
| 本人通知与签到 | BE-2 提供，FE-2 调用。通知为已提交发布记录的查询投影 |
| 健康检查 | BE-1 提供，供部署和复跑使用 |

前端由 OpenAPI 生成 HTTP 类型。接口变更在同一个 PR 同步契约、受影响样例和实现。

## 5. 无歧义的六条硬规则

1. **命名**：JSON 用 camelCase，Python 用 snake_case，转换只在一层做（BE-1 的序列化层）。
2. **ID 前缀**：`act-` / `plan-` / `job-` / `cand-` / `appr-` / `pub-` / `tsk-` / `chk-` / `run-`。跨模块只传字符串 ID，演示时按前缀串链路。
3. **时间**：一律 RFC3339 UTC 传输，界面按 `Asia/Shanghai` 展示；区间含起点不含终点。
4. **幂等键格式**：`<role>:<operation>:<resourceId>:<ulid>`；`approvals`、`incidents`、`planning-jobs`、`tasks/feedback` 必填；**签到不用幂等键，靠 `activityId+participantId` 唯一约束**。
5. **错误体固定** `{code,message,requestId,details?}`，`code` 是封闭枚举，新增必须改 OpenAPI。
6. **状态机封闭**：job `QUEUED→RUNNING→{SUCCEEDED,NO_FEASIBLE_SOLUTION,FAILED}`；candidate `PENDING_REVIEW→{APPROVED,REJECTED}`；task `ASSIGNED→ARRIVED`；非法跃迁返回 409 `INVALID_TASK_TRANSITION`。

## 6. 错误码 → 界面行为（FE-1 / FE-2 共同实现）

| code | HTTP | 指挥台 | 门户/签到 |
| --- | --- | --- | --- |
| `PLAN_VERSION_CONFLICT` | 409 | 提示「基线已更新」+ 重新查询候选 | — |
| `CANDIDATE_ALREADY_DECIDED` | 409 | 刷新候选，禁用审批按钮 | — |
| `RULE_VIOLATION` | 422 | 列出 `violations[].reason` | — |
| `IDEMPOTENCY_CONFLICT` | 409 | 提示重复提交，复用原键 | — |
| `TASK_VERSION_CONFLICT` | 409 | 刷新任务卡后重试 | — |
| `INVALID_TASK_TRANSITION` | 409 | 禁用非法按钮 | — |
| `INVALID_QR` | 422 | — | 「二维码无效」 |
| `CHECK_IN_CLOSED` | 422 | — | 「签到已关闭」 |
| `403` | 403 | 隐藏/禁用按钮 + 权限提示 | 回门户首页 |

## 7. 逐日与对齐检查点

| | FE-1 | FE-2 | BE-1 | BE-2 |
| --- | --- | --- | --- | --- |
| **D1** | 指挥台骨架，读 fixture 渲染 | 登录壳 + 客户端 + 门户骨架 | 入口、会话、四签名 stub、迁移 001、幂等骨架 | `AgentRun`/`StageResult` 实现 + stub 模型 + 审批事务骨架 |
| **D2** | 五态 mock 全流程 | 签到页 + 错误态 | 快照 + 规则 + 编排器骨架（Agent 用 stub） | 审批事务接 fixture 候选 + 签到服务 |
| **D3** | 接真接口：异常/任务/候选 | 接真：登录/已发布/签到 | 四个 Agent 接入 + 编排器完成 | 版本与 activatePlan 真事务 + 任务反馈 |
| **D4** | 审批 409/422 分支 + 任务卡 | 通知视图 + 移动端 | 部署、健康、全链路 | 通知视图 + 复跑脚本 |
| **D5** | 交互修复 + 演示脚本 | 真机核对 + 证据 | 干净环境复跑 | 证据汇总 |

**三个不可推迟的检查点**

- **D1 12:00 类型冻结**：`contracts.py` 与 `openapi.json` 当天定稿并打 tag，之后只允许加字段，不允许改名。
- **D2 18:00 首个 mock 端到端**：FE-1 用四套 fixture 验证指挥台流程，FE-2 用重复签到 fixture 验证门户流程。
- **D4 18:00 真链路**：主会场故障 → 换场 → 审批发布 → 派单 → 通知 → 签到，一次跑通。

## 8. 削减（第 1 天就生效）

| 砍掉 | 省 |
| --- | --- |
| 独立通知表 → 已发布视图派生字段 | 0.5 |
| 签到汇总接口 | 0.25 |
| e2e 自动化 → 手工步骤 + 记录 | 0.25 |
| 已发布视图并入活动读取 | 0.25 |
| 活动草稿编辑与资源管理后台 | 1.0 |

**不砍**：审批发布事务、越权拒绝、签到去重、重启复跑。

## 9. 验收一票一人

| 门槛 | 唯一责任人 |
| --- | --- |
| W-01 换场与冲突 | BE-1 |
| W-02 批准发布 | BE-2 |
| W-03 驳回与越权 | BE-1 |
| W-04 无解与过期 | BE-1 |
| W-05 签到去重 | BE-2 |
| W-06 重启复跑 | BE-1 |

其他人只提交证据，不并列署名。

## 10. 三条协作约束

1. **跨目录例外**：FE-1 / FE-2 写的 Agent 必须落在 `backend/planning/agents/<name>/`，单文件 + fixture，且遵守 `contracts.py` 协议，PR 需 BE-1 review。除这一处，前端不改后端目录。
2. **BE-2 的首日交接**。先提供 stub 模型运行器和审批读写签名。BE-1 用 stub 联调，适配真实模型无需阻塞审批、签到或编排器。
3. **谁改契约谁改三处**：OpenAPI、mock fixture、实现，同一 PR；消费方在 PR 里点名确认。
