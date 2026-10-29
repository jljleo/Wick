# Implementation Plan: 本地 worker-runtime 与 browser-worker

## Overview

依据已批准的 `docs/worker-runtime-spec.md` 和 `docs/browser-use-capability-map.md`，交付本地 browser-worker。现有 Pi 仍是未来的 Agent，Browser Use CLI 只是浏览器执行器；本计划不接 Pi、IPC、UI 或 Docker。最后清理旧 Goal-Driven/Verifier 实现和文档，使项目入口只描述新方向与真实完成状态。

## Architecture Decisions

- 通用层只定义 WorkerId/ExecutionId、创建、串行执行、取消、关闭和统一结果；Browser Use 的 Python、session、截图留在 browser-worker 能力内。
- 每个 worker 一个独立工作目录和浏览器 Profile。一个 worker 同时只跑一个 ExecutionId，后续并行通过多个 worker 实现。
- 本地模式通过 `uv` 使用固定 Python 3.12 与 `browser-use==0.13.14`；实施时核对官方安装接口并生成锁文件，不自动运行安装器。
- 使用受控 launcher 启动独立 Chromium 并提供 CDP endpoint，再调用 Browser Use CLI；不创建 Browser Use Python Agent，不连接真实 Chrome Profile。
- 本地执行以独立进程组运行，默认超时 300 秒、最大 1800 秒；取消与超时终止整个进程组。
- 首版输入上限：代码 50,000 字符、stdout 64,000 字符、stderr 16,000 字符、每次最多 4 张截图。超量输出截断并显式标记。
- 不使用 shell 拼接模型字段，不转发 Pi 凭证，设置 `ANONYMIZED_TELEMETRY=false`。截图和产物只能作为 worker 工作区内的受控引用返回。
- Docker 仅作为未来隔离增强记录，本版不创建适配、镜像、执行方式配置或 fake Docker 测试。

## Task List

### Phase 1: 契约与本地执行

- [x] Task 1: 建立 worker 契约与生命周期
- [x] Task 2: 实现本地受控进程适配
- [x] Task 3: 打通真实本地 Browser Use CLI 与 Chromium

### Checkpoint: 本地闭环

- [x] 聚焦测试、真实合成网页集成、类型检查和构建通过。
- [x] 本地模式完成读取、点击、输入、截图、取消和超时，未访问外部网站。

### Phase 2: 清理旧方向

- [x] Task 4: 删除旧 Goal 契约与暂停的验证器草案
- [x] Task 5: 重写产品、架构与词汇入口
- [x] Task 6: 重置设计、缺陷与验证记录
- [x] Task 7: 删除剩余旧规划与评审文档

### Checkpoint: 完成

- [x] 全量测试、类型检查、构建和 `git diff --check` 通过。
- [x] 项目文档不再把旧 Goal-Driven/Verifier 方向描述为当前产品。
- [x] 验证记录区分 fake、真实本地和未覆盖风险。

## Risks and Mitigations

| Risk | Impact | Mitigation |
|------|--------|------------|
| Browser Use CLI 默认连接真实 Chrome | 用户 Cookie、标签页和账号暴露 | 自有 launcher 和独立 Profile，显式 CDP；集成测试检查未连接真实 Profile |
| 本地完整 Python 权限过高 | 文件、网络和进程可被模型代码访问 | 风险披露、最小环境、独立目录；未来 Docker，不宣称本地沙箱 |
| 超时只杀直接子进程 | daemon/Chromium 遗留并污染后续执行 | 独立进程组、身份记录、整组清理、迟到 ExecutionId 隔离 |
| 本机系统 Python 3.9 不满足要求 | 本地执行无法启动 | 使用已安装的 `uv` 固定 Python 3.12，依赖缺失给出可操作错误 |
| 旧文档批量删除误伤基础设施 | 现有应用无法构建或丢失必要规则 | 按引用清理，保留 Pi/SQLite/认证/缺陷规范，每个清理任务跑完整检查 |

## Open Questions

无阻塞问题。macOS 为本次真实验证环境，Windows 进程行为不据 macOS 结果推断。Docker 与真实网络出口隔离留待后续版本。
