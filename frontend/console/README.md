# FE-1 现场指挥台

从仓库根目录运行。开发服务器默认监听 `http://127.0.0.1:5173/`。

```powershell
npm --prefix frontend/console ci
npm --prefix frontend/console run dev
```

| 入口 | 用途 |
| --- | --- |
| `/` | 使用真实的 `/api/v1`。Vite 把请求转发到 `127.0.0.1:8000`。静态部署时由同源网关提供该 API 路径。 |
| `/?mock=success` | 模拟上报、规划、批准和发布。 |
| `/?mock=no-solution` | 模拟两个备用场地都无法使用，显示逐项排除理由。 |
| `/?mock=reject` | 审批默认选中驳回，填写意见后 V1 保持生效。 |
| `/?mock=forbidden` | 模拟服务端判定审批越权，页面显示错误并禁用该候选的审批。 |

模拟场景的数据来自 [OpenAPI 示例](../../contracts/openapi.json)。切换模拟角色会保留当前页面内的演示进度，切换场景或刷新页面会重置模拟数据。真实接口可搭配[课堂演示后端](../../backend/operations/README.md#本机课堂演示)运行，使用隔离 SQLite 和仓库中的合成账号。

```powershell
python -m uvicorn backend.operations.demo:app --host 127.0.0.1 --port 8000
npm --prefix frontend/console run build
```

## 对接入口

- `src/api.ts` 是指挥台独立联调时的客户端接入点，按 `contracts/openapi.json` 生成类型。FE-2 的共享客户端与会话入口就绪后，可在这一层接入。`src/main.tsx` 的登录用于这套独立联调入口。
- 场地管理员上报后切到指挥负责人，选择异常发起规划。核对排除理由、候选场地、计划基线和资源快照，批准后活动概览应更新至新版本。驳回须填意见，活动维持原版本。
- 批准后在模拟模式切到工作人员，或在真实模式用 `demo-staff` 登录。打开「我的任务」，核对派单关联的发布版本，确认到岗并刷新任务卡。任务卡按契约显示待到岗和已到岗两种状态。
- `AG-EVENT` 由后端编排器自动加载，默认从事件与生效计划提取风险标签。`EventInput` 提供场地 ID、活动时段和人数，未提供场地名称或场次 ID。事实摘要使用场地 ID，场次列表保留为空。验收时可用 [Agent fixture](../../backend/planning/agents/event/fixture.json) 核对正常和降级两类输出。
- 规划失败、无解、失效基线、已审批、权限和业务规则错误分别显示处理入口或提示。复验时记录页面所显示的任务号、发布号或错误请求号。

## FE-1 验证记录

| 验收关联 | 当次环境与步骤 | 实际结果 |
| --- | --- | --- |
| W-01、W-02 | 浏览器接本机真实 HTTP + SQLite，按场地管理员、指挥负责人、工作人员的顺序操作 | 上报后出现事件分析标签，备用 A 被排除，B 成为候选；审批发布 V2，工作人员确认到岗，刷新后仍为已到岗。 |
| W-03、W-04 | 浏览器运行驳回、越权、无解三套 mock | 驳回和越权时保留 V1，无解时显示排除原因且没有审批按钮。 |
| HTTP 回归 | `python -m pytest backend -q`，隔离 SQLite | 26 项通过，含审批失效基线、候选重复决定、规则复核和任务版本冲突。 |
| 静态检查 | `npm --prefix frontend/console run build` | 从 OpenAPI 重生成类型并通过 TypeScript 检查及生产构建。 |
