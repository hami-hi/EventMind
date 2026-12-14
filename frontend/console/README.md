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
- 规划失败、无解、失效基线、已审批、权限和业务规则错误分别显示处理入口或提示。复验时记录页面所显示的任务号、发布号或错误请求号。
