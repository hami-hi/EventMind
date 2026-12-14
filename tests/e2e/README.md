# 端到端验收

四人各自补充本人负责模块的验收场景与证据，BE-1 汇总并主持跨模块演练。首轮演练主会场故障换场、人员替补和重复扫码，后续按需求报告执行 TC-C01 至 TC-C12。

每项 W 验收有一名唯一责任人，其他人只提交证据，名单见 `docs/backlog-and-acceptance.md`。

## FE-2 参与者门户联调

使用已安装 `backend/requirements-test.txt` 的 Python 3.11，先在 `frontend/` 执行 `npm ci`。回到仓库根目录执行：

```sh
python -m pytest tests/e2e/test_fe2_portal.py -q -s
```

脚本在回环地址的随机端口启动 FastAPI，使用 pytest 临时 SQLite 库、合成账号与固定签到时钟。先上报事件并生成候选，检查 AG-IMPACT 在编排器中留下的影响活动，再调用 `frontend/portal/real.test.tsx`。React 在 JSDOM 中通过共享客户端向真实服务发送 HTTP 请求，不启用 MSW。验证审批前为主会场、批准后刷新显示备用场地 B、通知关联 V2、首签和重扫回执相同，最后核对该参与者仅一条签到记录。

单独运行 `npm test` 时会跳过这一项，避免在未隔离的后端执行审批和签到。此场景补充 W-01、W-02、W-05 的自动化证据。真机扫码、人工评审及实际部署环境结果另填 [FE-2 验收记录](../../docs/fe2-acceptance-and-device-test.md)。
