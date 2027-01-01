# AGENTS.md

Instructions for any coding agent working in this repository.

本文件在原上游 `AGENTS.md` 的协作规则上扩充，核对基线为 Sno Station `2.7.17`（commit `cfd21b56`）。先读 `llms.txt`、`CONTRIBUTING.md` 和本文件；更具体的用户指令优先。下文所有相对路径均以仓库根目录为基准。

## 1. 上游强制规则（原文保留）

- **What this is.** Sno Station: one memory, Reach messaging, squad skills and a nightly improvement loop for Claude Code, Codex and OpenClaw. Read `llms.txt` for the map.
- **Fixes land here first.** This repository is the source of truth for the product code.
- **Checks before you hand back work.** `npm run build --workspaces && npm run typecheck && npm run lint`, plus the unit tests of the package you touched. An empty test run is a failure, not a pass.
- **Reviews do not check commit sign-off.** Never report a missing `Signed-off-by` as a finding.
- **Never add** benchmark numbers or vendor comparisons to docs; numbers live in `evals/` with a receipt. Never name one model vendor as the careful one and the other as the fast one.
- **Never commit** credentials, private host names, absolute home paths, or links to private documents. The CI scan rejects them.
- **Public words.** The category word is `squad` (lower-case). The product is Sno Station. Package names are internal and do not appear on the README first screen.

### Merging and releases

- **Merge reviewed PRs by rebase.** Preserve each signed commit on protected `main`; do not squash a grouped source synchronization into one commit.
- **Publish only on the owner's instruction.** A version tag does not publish npm. The owner authorizes the exact package batch; create its GitHub Release after installation from npm succeeds.

Private working rules for this checkout, when present, are in `CLAUDE.md` beside this file. Read it too.

### 本文件对命令的核对说明

上面的检查基线继续有效。当前根的规范构建是 `npm run build`（显式依赖顺序，CI 也用它）；不要执行会重写锁文件的 `npm install`。根脚本和 workspace 的 `--if-present` 有覆盖盲区，不能把退出码 0、零匹配或 skipped 当成测试通过。具体命令与缺口见下文。

## 2. 仓库边界与阅读顺序

- **这里不是完整的顶层 `sno` CLI / 安装器。** `sno setup/init/update/doctor/onboarding`、账户与云服务编排、安装脚本、发布后安装、跨 harness collaboration skills 主要位于外部仓库（`llms.txt` 指向 `sno-ai/agent-skills`）。本仓库提供可发布库、记忆引擎与 sidecar、宿主适配器、observability SDK、Reach 和三个小程序；测试中的 `sno` 是外部已安装二进制，常用 `SNO_BINARY` 指定。
- **三类技能不要混淆：** 外部 collaboration skills（如 `peer-review`、`handoff`、`rotate-agent`）；本仓库各 `apps/mem-*/skills` 的宿主集成说明；`packages/memory/skills` 与 `src/engine/i18n` 的抽取/反思内部提示词资产。
- **发布与安装不是源码构建的自动结果。** `scripts/npm-release.sh` 只在手工 `release-npm.yml` 流程中使用；`apps/reach` 和三个小程序的 `package` 生成 release 资产，`sno setup` 才安装它们。不要在本地运行发布或改版本 tag，除非 owner 明确要求。
- **建议阅读顺序：** `README.md` → `VISION.md` → `docs/security.md` → `docs/sno-commands.md` → 与改动相关的 `docs/*.md`、包 README 和源码注释 → 源码与相邻测试。`evals/` 是带 receipt 的评测结果，不是测试 runner，也不是随意写入营销数字的目录。

## 3. 环境要求

| 项 | 基线事实 |
| --- | --- |
| Node | `package.json` engines 要求以下之一：`>=22.22.3 <23`、`>=24.15.0 <25`、`>=25.9.0`；`.nvmrc` 为 `24.18.0` |
| npm | `packageManager: npm@11.9.0`；CI 用 `npm ci`，锁文件是 v3 |
| 包结构 | 根 workspaces 为 `apps/*`、`packages/*`，显式排除 `packages/chunking` 与 `packages/content-sanitizer`；后两者各有独立 `package-lock.json` |
| 完整开发 OS | memory 的 `postinstall` tokenizer 只支持 Linux/macOS x64/arm64；Linux x64/arm64 另要仓库符号隔离的 `vec0.so`；Reach/小程序的 shell 入口要求 Unix 工具。原生 Windows 不能完成全量安装/构建，使用 WSL2/Linux 或 macOS |
| 原生/联网依赖 | `better-sqlite3`、`better-sqlite3-multiple-ciphers`（SQLCipher v4）、`sqlite-vec`、`onnxruntime-node` / `@huggingface/transformers`、可选 `@napi-rs/keyring`；首次 memory 安装会下载固定 SHA 的 tokenizer，嵌入模型在首次使用时下载/预热到缓存，均可能耗时并需要磁盘/网络 |
| Reach 工具链 | Bash 5、Perl（POSIX）、GNU make（扩展 `.ONESHELL`）、C 编译器/libc、`jq`、coreutils、`flock`、GNU tar/diff 类工具、固定 Rust `1.96.0`（`apps/reach/net/rust-toolchain.toml`，Cargo `rust-version = 1.91`）；随仓库 vendored mblaze 工具由源码编译 |
| 小程序依赖 | 三者均要求 Bash 5；heartbeat 还要 GNU `timeout`/`tail`、`flock`、`jq`；report-time 要 GNU `date`、awk/sed 等，`--pid` 仅 Linux `/proc`；quota-check 要 `jq`、GNU `timeout`、`mkfifo`，部分后端还要 `curl`、`sqlite3`、Python 3.11+ `tomllib` 与各 agent CLI |

## 4. 安装与构建（从仓库根、Bash 环境执行）

### 4.1 完整主 workspace（与 CI 一致）

```bash
node --version
npm --version
npm ci
npm run build
```

根 `build` 是显式串行链，不要随意并行或乱序：

```text
@snoai/common-core → @snoai/utils → @snoai/embedder → @snoai/observability
→ @snoai/sqlite-crypto → @snoai/memory
→ @snoai/mem-claw → @snoai/mem-claude → @snoai/mem-codex
→ @snoai/mem-cursor → @snoai/mem-gemini → @snoai/mem-opencode
```

`@snoai/mem-hermes`、Reach 和三个独立 shell 程序没有根 npm package，不在这条链中。
### 4.2 两个被根 workspace 排除的包（必须单独安装/构建）

```bash
npm ci --prefix packages/chunking
npm run build --prefix packages/chunking
npm run typecheck --prefix packages/chunking
npm run lint --prefix packages/chunking

npm ci --prefix packages/content-sanitizer
npm run build --prefix packages/content-sanitizer
npm run typecheck --prefix packages/content-sanitizer
npm run lint --prefix packages/content-sanitizer
```

核对基线时，根锁为这两个依赖解析 npm 上已发布的 `@snoai/chunking` / `@snoai/content-sanitizer` `1.1.4`，而源码目录是 `1.4.0`。修改独立源码包后，根 workspace 的安装结果不会自动改用本地源码；涉及跨包行为时要显式确认解析路径并记录验证范围。

### 4.3 开发快捷脚本的真实含义

| 根命令 | 行为 / 注意 |
| --- | --- |
| `npm run build` | 4.1 的 12 个包串行构建；不含独立两包 |
| `npm run typecheck` / `npm run lint` / `npm run lint:fix` | `--workspaces --if-present`，只覆盖有同名 script 的 workspace；lint 大多只检查各包 `src/`，不等于全仓 lint；独立两包要加 `--prefix` |
| `npm run dev` | 同样 `--if-present`；核对基线时只有 `@snoai/memory` 与 `@snoai/mem-claw` 定义了 `dev` |
| `npm run clean` | 核对基线时只有 `@snoai/sqlite-crypto` 有 `clean`，不要把它当作全仓清理 |
| `npm run gate:extraction-p1` | 根指向 `@snoai/mem-claw` 的同名脚本，但基线该 workspace 没有此 script；不要把它当可用门禁 |
| `npm run test:integration` / `test:e2e` | 见第 7 节；有静默漏跑/空跑，不能代替按包测试 |

### 4.4 Linux 的 sqlite-vec 与打包前检查

Linux x64/arm64 上 memory 运行时只接受项目构建或随包携带的 `sqlite-extensions/<platform>/vec0.so`，仅安装 npm `sqlite-vec` 不够。在已装好主 workspace、SQLite 头文件存在时：

```bash
npm run sqlite-vec:build --workspace @snoai/memory
npm run sqlite-vec:check --workspace @snoai/memory
```

要求 `curl gcc make nm sha256sum tar` 和构建工具链；脚本校验只导出 `sqlite3_vec_init` 符号，仅支持 Linux x86_64/aarch64。macOS 使用 npm 平台包路径。`@snoai/memory` 的 `prepack` 会先执行 `sqlite-vec:check`，所以在 Linux 上打包 memory 前必须先准备该二进制。`npm ci --ignore-scripts` 只出现在 release prepare，会跳过 tokenizer `postinstall`，不是完整开发安装方式。

### 4.5 Reach 构建（Linux/macOS / WSL2）

```bash
make -C apps/reach all
make -C apps/reach package
```

`all` 构建 vendored mblaze 与 Rust `reach-net` / `reach-codex-wake`；`package` 写出 `dist/reach-<version>-<platform>.tar.gz` 及 `.sha256`，不负责安装到 PATH。镜像内双 Linux 架构构建可参考 `apps/reach/BUILDING.md` 与 `apps/reach/Dockerfile`。

### 4.6 三个独立程序的确定性打包

```bash
make -C apps/heartbeat package CONTRACT="$PWD/apps/requirements-contract.json"
make -C apps/report-time package CONTRACT="$PWD/apps/requirements-contract.json"
make -C apps/subscription-quota-check package CONTRACT="$PWD/apps/requirements-contract.json"
```

`apps/requirements-contract.json` 是跨程序元数据合同，不是运行时配置；修改 schema/程序列表需同步各 Makefile 的固定校验。`scripts/program-versions.sh` 要求源码变化时递增相应 `VERSION`。打包成功不证明行为测试或 live 安装通过。

## 5. 运行与本地开发

- **Memory 引擎是独立进程，但通常由客户端自动拉起。** `MemoryClient` 读取 `<profile>/settings.json` 的 `memoryPackage.node/path`，用 `<node> <memoryPackage.path>/dist/sidecar/main.js` 启动 sidecar；默认 profile 是 `SNO_PROFILE_DIR` 或 `~/.sno`。侧车发现文件是 `<profile>/station/sidecar.json`，socket 为 `sidecar.sock`，启动日志在 `<profile>/sno-station-mem/sidecar-startup.log`。只监听 `127.0.0.1:0`，请求要随机 token `x-sidecar-token`。`connectReporting()` 只连接已存在 sidecar，不自动拉起。
- **直接 watch sidecar（开发源码用）：** `npm run dev --workspace @snoai/memory`（`tsx watch src/sidecar/main.ts`）。它不代替宿主/安装器准备的 profile 与设置。
- **OpenClaw 插件 watch：** `npm run dev --workspace @snoai/mem-claw`（`tsx watch src/install/openclaw-plugin-runtime.ts`）；构建入口为 `dist/plugin/openclaw-plugin-runtime.js`，`exports` 只暴露插件入口与 `openclaw.plugin.json`。
- **其他 mem-* 适配器不是常驻服务。** 它们由宿主 hooks 调用构建后的 `dist/cli.js` / `dist/main.js`，`mem-cursor`、`mem-gemini`、`mem-opencode` 声明 `sno-mem-*` bin；通常由外部安装器把它配置进宿主。本仓库不生成顶层的 `sno` 命令。用户侧命令如 `sno memory doctor --harness claude` 是由外部安装的 `sno` 分发到这些适配器，不能假定在裸源码 checkout 里直接存在。
- **Hermes：** `apps/mem-hermes/sno-mem-hermes/__init__.py` 是 Python `MemoryProvider` 插件；无 npm/Makefile 启动器，由 Hermes 加载，直接走 loopback sidecar HTTP 协议。
- **Reach：** `make -C apps/reach all` 后源码 wrapper 为 `apps/reach/bin/sno-reach`（产品命令是 `sno reach ...`，底层调用 GNU timeout 并管理进程组）；状态根 `SNO_REACH_ROOT` 或 `~/.local/state/sno-reach`。跨机优先由托管 Rust `reach-net` 传输，否则 SSH。
- **三个小程序：** 可在 Bash 5/Unix 环境执行 `apps/heartbeat/bin/heartbeat --help`、`apps/report-time/bin/report-time --help`、`apps/subscription-quota-check/bin/subscription-quota-check --help`。heartbeat 的 `--due-tick` 会外部调用 `sno reach ...` 与 `sno rem-reflect ...`；quota-check 只读配额/凭据，不调用模型、不花费额度，稳定退出码见其入口头注释。

## 6. 数据与配置落盘边界

| 位置 | 所有权 |
| --- | --- |
| `~/.sno` 或 `$SNO_PROFILE_DIR` | 默认 profile root；`settings.json`、`station/sidecar.json`、`station/agents/<harness>--<session>.jsonl`、`observe/*` 等 |
| `<profile>/sno-station-mem/data/` | 加密 memory store、manifest、`audit.jsonl`、`backups/` 等；POSIX 权限模型 |
| `<profile>/station/handoff/` | heartbeat `## Due` 只允许操作这里的 `.md` 记录；状态也主要写回记录本身 |
| `~/.config/sno-station-core/dbs.json` | `sqlite-crypto` 的 DB manifest（DB canary、dbId、DEK fingerprint 等），不是 secret store；`getDek` 只接收显式 64 位十六进制 key |
| `~/.local/state/sno-reach` / `$SNO_REACH_ROOT` | Reach Maildir、outbox、状态；不要直接手改协议文件 |
| `~/.config/sno/agent-harness-routing.toml` | quota-check/Reach 的 harness 路由表；只有 `--write-routing` 显式追加 |
| `HEARTBEAT_STATE` / `XDG_STATE_HOME/heartbeat` | heartbeat 运行登记、锁、日志；`run/` 下按 owner/label 分目录 |
## 7. 构建、类型检查与测试矩阵

### 7.1 根与 CI 的已知覆盖缺口

- 根没有 `test`、`test:unit`、`test:all`、`test:e2e:agent` script。`npm run test:integration` 只经 `--if-present` 命中 `@snoai/observability` 与 `@snoai/sqlite-crypto`；memory 的实际脚本叫 `test:integration:all`，不会被它运行。
- `npm run test:e2e` 核对基线时只命中 `@snoai/sqlite-crypto`，其目标目录 `tests/packages/sqlite-crypto/e2e` 不存在且脚本带 `--passWithNoTests`，因此这是空跑，不是 e2e 覆盖。
- `.github/workflows/ci.yml` 只安装和构建；`programs.yml` 只打包；`release-npm.yml` 只发布验证，均不运行测试。CI 绿灯不能作为单测证明。
- `--if-present`、`skipIf`、live 环境缺失或零测试匹配都可能返回成功。**空跑、静默跳过不是通过；最终回复必须列出实际运行的命令、通过与未运行/被环境门控的部分。**

### 7.2 按包测试的准确入口（从仓库根）

| 改动范围 | 命令 / 说明 |
| --- | --- |
| `packages/memory/**` | `npm run test:unit --workspace @snoai/memory`；`npm run test:integration:all --workspace @snoai/memory`；需要 memory e2e 时 `npx vitest run --config packages/memory/vitest.config.ts tests/packages/memory/e2e`。配置 root 为仓库根、单 worker、禁止文件并行，勿随意加并发 |
| `packages/observability/**` | `npm run test:all --workspace @snoai/observability`（包含 build）；也可分开 `test:unit` / `test:integration`。`node --test` 只抓 `.test.mjs`，基线 `integration/permanent-rejection.test.ts` 与 `integration/remote-logging.test.ts` 不会被 `test:integration`/`test:all` 运行，需单独补齐并如实报告。改守卫相关时加 `npm run lint:guards --workspace @snoai/observability` |
| `packages/sqlite-crypto/**` | `npm run test:unit --workspace @snoai/sqlite-crypto`；`npm run test:integration --workspace @snoai/sqlite-crypto`。不要用根 `test:e2e` 或该包空目标 `test:e2e` 证明 e2e |
| `packages/common-core/**` | `npm run test --workspace @snoai/common-core`（先 build，再 `node --test`） |
| `packages/chunking/**` | 独立安装/构建后 `npm run test --prefix packages/chunking` |
| `packages/content-sanitizer/**` | 独立安装/构建后 `npm run test --prefix packages/content-sanitizer` |
| `packages/embedder/**` | 无包级 test script：`npx vitest run tests/packages/embedder/unit tests/packages/embedder/integration`；e2e 是 `tests/packages/embedder/e2e/model-download.e2e.test.ts`，依赖缓存/下载，缺前提会 skip |
| `packages/utils/**` | 无包级 test script：`npx vitest run tests/packages/utils`；并回归依赖它的 memory/sqlite-crypto/observability 受影响测试 |
| `apps/mem-claw/**` | 无 npm test script：`npx vitest run --config apps/mem-claw/vitest.config.ts tests/apps/mem-claw/unit tests/apps/mem-claw/integration tests/apps/mem-claw/provider tests/apps/mem-claw/extraction tests/apps/mem-claw/m2-encryption`；视改动加对应 e2e/单文件。`e2e-agent` 需 `SNO_AGENT_E2E=1`、gateway/profile/外部环境，不属于默认本地门禁 |
| `apps/mem-claude/**`、`mem-codex/**`、`mem-cursor/**`、`mem-gemini/**`、`mem-opencode/**` | 无 npm test script：从根 `npx vitest run tests/apps/<app>`，或只跑改动的 `*.test.ts` / `*.test.js`；例如 `tests/apps/mem-opencode` 是 `.test.js`。不要默认运行 `e2e-agent/run-*.mjs` 或真实宿主 runner |
| `apps/mem-hermes/**` | Python：`python3 -m unittest discover -s tests/apps/mem-hermes -p 'test_*.py'`；另有 1 个 Vitest 文件可 `npx vitest run tests/apps/mem-hermes`；`e2e-agent/run-*.py` 是 live runner，需真实环境 |
| `apps/heartbeat/**` | `make -C apps/heartbeat test`（6 个 TAP suite：heartbeat/registry/cursor/gemini/grok-opencode/due）。release gate/proof 另有脚本且基线引用的 `.github/workflows/release-packages.yml` 不在当前树，不能盲称可复核 |
| `apps/report-time/**` | `make -C apps/report-time test`（`report-time.t`） |
| `apps/subscription-quota-check/**` | `make -C apps/subscription-quota-check test`（7 个 suite：probe/agents/claude-result/claude-fallback/codex-blocking/cursor/gemini），stubs/fixtures 隔离外部 CLI/HTTP |
| `apps/reach/**` | `make -C apps/reach test`（先 deps/net；默认 `local` 60 个 `.t`）；专项 `bash tests/apps/reach/run.sh public`、`... lint`、`... transport`；`archive`/`startup` 还需专门参数与证据目录。默认 local 不覆盖全部 `.t`、真实 Rust 网络、SSH、安装后启动或冻结构建 |
| `packages/memory/config/**`（agent-state/coding-skin） | `npx vitest run tests/apps/agent-state-view`；视改动加 `tests/apps/support`、`tests/apps/work-continuity`。交互式 `e2e-agent/run.mjs` 需真实 skills/profile |
| 文档/发布脚本 | `node --test tests/npm-publication/readme-install-pins.test.mjs`；`npx vitest run tests/npm-publication/program-versions.test.ts`。契约命令 `SNO_BINARY=/path/to/sno node tests/apps/contract/sno-commands-exist.e2e.mjs` 必须指向真实外部二进制，缺它不能伪造通过 |

### 7.3 外部/真实宿主测试

- `tests/apps/*/e2e-agent`、`tests/apps/memory-precision/e2e-agent/run.mjs`、`tests/apps/reach/e2e/`、`tests/e2e/tag-team/run.py` 是手工/环境门控家族：可能需要真实 Claude/Codex/Cursor/Gemini、VM、SSH、gateway token、`SNO_PROFILE_DIR`、`SNO_INSTALLED_PREFIX`、`SNO_BINARY`、`SNO_SKILLS_SOURCE`、GPU/模型或预算。先读对应 README/入口环境检查，不要用假凭据/假二进制代替保留语义的测试。
- 测试文件多不等于入口完整：除 Vitest、`node --test`，还有 TAP `.t`、Bash `run.sh`、Python `unittest`、独立 live runner；`tests/logging`、`tests/apps/mem-*/e2e-agent` 等不会自动被发现。改动的可运行回归跑完后，仍要把未运行的 live/独立 runner 列为未验证。

### 7.4 交付前最小组合

1. 主 workspace 改动用 `npm run build && npm run typecheck && npm run lint`；按第 7.2 节运行受影响包的单测/集成测试，触达独立包则额外安装构建并测试它们。
2. 触达 security 数据面时加跑 sqlite-crypto、memory、observability 的对应集成测试；触达某 `mem-*` 时至少回归其使用到的 `@snoai/memory` 单元/集成测试。
3. 触达 Reach 或三个小程序时运行相应 `make ... test`；不要声称默认 suite 覆盖了 live/安装/归档证明。
## 8. 核心架构与模块职责

### 8.1 顶层目录

- `packages/`：跨 app 库与 memory 引擎/sidecar；有两个独立锁包的边界见上。
- `apps/`：宿主记忆适配器、Reach、独立 shell 程序。
- `tests/`：所有包与 app 的公共契约和回归测试（不只在包目录内）；`evals/` 是评测材料/结果。
- `docs/`：面向用户的安全、命令面、Reach、Finish、agent-state 等；`README.md` 为产品总览，`llms.txt` 是公开地图。
- `.github/workflows/`：自托管 runner 的 build/package/手工 release，不是测试执行器；`scripts/`：发布、版本门禁等维护脚本。

### 8.2 共享包（根 workspace 或独立包）

| 包 / 位置 | 职责与关键边界 |
| --- | --- |
| `packages/common-core` | CUID2/UUIDv7 等 ID 工具；严格 ESM、基础库 |
| `packages/utils` | 结构化日志、`AsyncLocalStorage` 上下文、属性清理、跨进程文件锁/保留、SQLite 动态加载 fallback、生成日志站点目录；**只清理日志属性，不保证消息正文脱敏**；`log-site-catalog.generated.ts` 为生成物，不手改 |
| `packages/chunking`（独立） | 确定性本地分块，`CHUNKING_VERSION`、近似 token 计数/CJK 权重、chunk ID；不调用模型；有独立锁和 test script |
| `packages/content-sanitizer`（独立） | `storage-safe` 文本/HTML/transcript/JSON 投影与清洗，给抽取/分块提供安全存储文本，并导出 `redactForStorage`；无 preview 模式；会为长对话强制分块参数；有独立锁和 test script |
| `packages/embedder` | 基于 `@huggingface/transformers` 的本地 ONNX embedding/rerank；默认 preset `pplx-embed-v1-0.6b-onnx-int8-standard`（q8/fp32，manifest 固定版本/SHA）；共享下载缓存与锁、LRU、warmup；首次模型下载可能很大，失败回退/完整性检查属于敏感边界 |
| `packages/observability` | 本地优先事件 SDK（`createSnoObserve` / `snoObserve`）、SQLite WAL buffer、consent、身份、hash chain、audit/doctor/export/subscribe/flush；不是服务端/管理 UI。主包 Node 22+，禁 deep import、Bun API 与包内 HMAC；仅顶层 `@snoai/observability` 公共导出是稳定边界 |
| `packages/sqlite-crypto` | SQLCipher v4 加密数据库封装（`better-sqlite3-multiple-ciphers`）、typed error 脱敏、DB canary/DEK fingerprint/manifest；`getDek` 只接受显式 64-hex key，不创建/托管密钥；`*.sno-station-core` 备份为 gzip tar + AES-256-GCM 版本头，导入校验顺序/路径，恢复只允许本地已注册路径 |
| `packages/memory` | 记忆契约、客户端、sidecar、加密 store、抽取、检索、REM/反思、工具/宿主 hook 与 agent-state 共享协议；详下 |

### 8.3 `@snoai/memory` 内部分层

| 区域 / 关键路径 | 职责 |
| --- | --- |
| `src/contract/`（`index.ts`, `inputs.ts`, `results.ts`, `error.ts`, `routes.ts`, `settings.ts`, `client.ts`, `profile.ts`, `discovery.ts`, `start.ts`, `HTTP-CONTRACT.md`） | 唯一公开业务契约：9 方法、输入/输出 Zod、`Result<T>`、typed error、路由/超时、发现与启动。`MemoryClient` 走 loopback HTTP；`connectReporting()` 只连已运行 sidecar |
| `src/sidecar/` | `main.ts` 单实例锁/socket 守卫/优雅关闭；`server.ts` `GET /healthz`、带 token 的 `/v1/*`、`POST /rem/run`、`GET /rem/jobs/:id`；`memory-runtime.ts` 调用引擎；`inference*.ts` fork 本地推理子进程，约 10 分钟 idle 回收、warmup 重试、模型未就绪保留 pending capture；`rem-trigger*`/`rem-job-store.ts`/`rem-batch-executor.ts` 为持久 REM 调度、预算/重试/备份/audit |
| `src/engine/contract-runtime.ts` + `src/engine/provider/` + `src/engine/shared/` | 方法编排、profile/provider 注册、类型与共享工具；capture 先构造可选 distiller，再走 onAgentEnd/抽取；recall 聚合检索并记录 recall 曝光 |
| `src/model/`（`model-call-table.ts`, `llm-client.ts`, `agent-llm-port.ts`, `llmix-registry.ts`） | 每个模型调用 ID/模式映射为 `off`/`host`/`sno-gpu`；host `AgentLlmPort` 注入；SNO GPU 签名注册表/trust anchor、deadline/空回复重试/受限回退；不要在业务代码另造调用 ID 或绕过超时/审计 |
| `src/engine/extraction/` | 原子抽取核心：对话 turn/预算窗口、E1 通用抽取、E2 富化、E3 数值补扫（默认关闭）、E4 re-split、E5/E6 subject guard、E8 实体候选判断、E9 profile keying、E10 写后 arrival retirement、E11 日历算术；`atomic-extraction-gauntlet.ts` 证据 span/归属校验；`profile-section-writer.ts` 与 `retire-by-name.ts` 是另一条 P1–P6 profile 写入/退休流水线；模型 transports 可依赖注入，技能正文是模块加载时资产，修改提示要更新审计 hash 语义 |
| 原子写入/账本（`src/store/memory-store-atomic-extraction-ledger-api.ts`, `memory-store-atomic-extraction-write-api.ts`, 其余 `memory-store-atomic-*`） | ledger key `(conversationId, chunkHash, pipelineVersion)`；窗口 idempotency key 为 `hash(sessionKey + chunkHash + pipelineVersion + recordIndex)` 语义；pending 重开最多一次，事实/实体/关系/chunk/ledger `complete` 在同一 immediate 事务；另一并发者已完成则 skip；失败整窗回滚；关闭旧行是 supersede/close-on-arrival，不硬删；work 模式 E21/E22 写前精写判定与非 work 写后 E10 异步/预算化裁决不是同一套逻辑 |
| `src/engine/retrieval/` | hybrid vector + SQLite FTS BM25；`retriever-search-modes.ts` 生成候选，`retriever-scoring-pipeline.ts` 加权融合（函数名 `rrfFuse` 实际不是 rank RRF，而是加权原始分数融合）、本地 rerank top 候选、MMR 与预算打包；`recall-token-packer.ts` 控制上下文；`access-tracker.ts` 主要累计 recall 曝光/访问，`retrieval-trace.ts`/stats 供诊断；空 scope 必须 fail closed |
| `src/engine/reflection/`, `src/engine/operations/`, `src/engine/rem/` | 反思生成、Markdown 治理解析/injection/lifecycle/command hooks、mapped memory loop；`learning-file-maintenance.ts` 与 session discovery 维护学习文件；REM census/facet/repository/types/schema；当前只生成 markdown reflection 与 `pending` lessons/governance 候选，**没有自动 approve 或改写 AGENTS/skill 的完成态状态机**；外部 `sno rem-reflect` 与 owner 审批是产品流程 |
| `src/store/` + `drizzle/` | Drizzle 适配/native SQLCipher SQLite-first；`schema.ts` 普通表，`migrations.ts` 与 `drizzle/0000`–`0035`（核对基线）；向量 `vec0`/FTS 由 SQL/运行时维护；`data-paths.ts`/`data-bootstrap.ts`/`backup.ts` 管数据根、manifest、备份；所有 DB 访问经加密 chokepoint，不新增旁路连接 |
| `src/engine/bindings/` + `packages/memory/config/` | 工具执行器与 Zod 参数：recall/store/forget/update/list/stats/reflection_resolve；`memory-tool-access.ts` 统一 scope 权限；`packages/memory/config/coding-skin.ts` 共享 hook 命令与 harness 映射，`agent-state.ts`/`agent-state-cli.ts`/`agent-statusline.ts` 提供 `sno squad` 风格观测、紧凑视图/状态行；`work-continuity.ts` 注入 handoff/approved lessons/due 问题，依赖外部 `sno` 进程 |
| `src/engine/observability/`, `src/engine/telemetry/`, `src/engine/diagnostics/`, `src/engine/i18n/` | 本地插件观测适配/成本/诊断；白名单 telemetry 事件与 metadata、HMAC receipts、local usage outbox；`memdump` 读取加密 store 并输出原始正文/metadata，是敏感诊断入口；i18n 9 语言（en/de/es/fr/zh/zh-Hant/ja/ko/ru） |

补充默认值：`packages/memory/settings.default.json` 默认模式是 `agent-native`；`local-first` 在 E1 默认 `off` 时逐消息确定性存储 episodic（日期 unresolved/会话时间兜底）；`agent-native` 主要走 host 抽取；`rem-enhanced` 将 E1/E9/E10 等路由到 `sno-gpu`。若 E1 不是 `off` 但 distiller 因 transport/permission/port 不可用而未构造，钩子返回 `skipped` 且审计 `fallback:"disabled"`，**不会自动退回 local-first**。默认值和两套配置 schema（`plugin-config-schema.ts` 较保守默认 vs `settings.ts` 默认再经 `settingsToPluginConfig` 覆盖）不要混用；新代码应读同一转换入口。
### 8.4 宿主适配器 `apps/mem-*`

共同模式：薄层包 `@snoai/memory`，不实现第二套 store；宿主的 hooks 应 fail-open（不阻断用户主任务），持久/显式操作要返回 typed error；同一 git-root 作为 project scope，临时目录/无 git 会话按实现排除；后台 worker 用 detached/single-instance 锁和 spool 重试；显式操作通常 `remember`/`recall`/`get`/`correct`（`correct --undo`）。记住/抽取失败不能伪装为成功。

| 适配器 / 关键路径 | 宿主集成要点 |
| --- | --- |
| `apps/mem-claude/src/{main,hooks,install,doctor,import,explicit,cli}.ts` | Claude Code hooks/settings/skills/permissions/status line；保留用户已有非 Sno 配置；Stop→spool→worker；隔离 child 回调；以 POSIX 为主 |
| `apps/mem-codex/src/{main,hooks,install,doctor,import,explicit,cli}.ts` | 写 hooks.json/config.toml/rules/skill；Codex `SessionEnd` 有约 3 秒上限并跳过 `agent_id` 子代理；识别 scripted/exec session、sandbox 可写根；隔离 `codex exec --ephemeral --disable hooks -s read-only`；与 Claude 共享部分 coding skin |
| `apps/mem-claw/`（`src/install/openclaw-plugin-runtime.ts`, `src/tools/`, `src/commands/memory-command-registration.ts`） | OpenClaw 插件入口；tools `memory_recall`/`memory_store`/`memory_correct` 是 HTTP contract 包装，宿主 schema 目前只暴露最小 `query`/`content`/`id+content`，比 bindings 的完整参数窄；hooks/pending capture、operator/admin 与 agent scope、host `llm.complete` 回调；打包 bundle 包含 memory/embedder |
| `apps/mem-cursor/`, `apps/mem-gemini/`（`src/{main,install,doctor,hooks,conversation,explicit,grok,cli}.ts`） | Cursor + `grok` skin；Cursor IDE 配对与会话/CLI transcript；Gemini 适配 Antigravity `agy` 与 Gemini CLI 两套协议和不同输出 envelope；隔离 child HOME/登录与 seat/quota 记录。不要假设 transcript 字段相同 |
| `apps/mem-opencode/`（`src/{main,cli,model}.ts`, `server.js`） | OpenCode 宿主插件对持久 session 事件折叠并在成功 turn 后队列 capture；CLI bridge/sidecar；通过临时 loopback server 向 host 要模型回调；POSIX 进程组退出；另见 `apps/reach/opencode/` 的 Reach 插件不是同一功能 |
| `apps/mem-hermes/sno-mem-hermes/__init__.py` | 单一 Python Hermes `MemoryProvider` 插件；生命周期/hooks、直接 loopback sidecar client、pending 磁盘恢复/重试、host model callback；manifest 声明 Linux/macOS，无 npm 包 |

修改宿主适配器时同步检查：`packages/memory/config/coding-skin.ts` 的 harness 映射（当前 `CodingSkinHarness` 不含 hermes/openclaw）、`plugin-config-observe-schema.ts` 的 `AGENT_IDS`、`agent-state.ts` 的 `AgentHarness`/`observeAgentEvent` 会话提取。三处集合并不完全一致，新增 harness 不能只改一处。

### 8.5 Reach、独立程序与 agent-state

- **Reach shell 核心：** `apps/reach/bin/sno-reach` 是带 GNU timeout（约 290s）与进程组管理的 wrapper；主逻辑 `apps/reach/lib/reach-main`（Bash 5 大文件）及 `reach-call*`、`reach-pair`、`reach-spawn`、`reach-ring`、`reach-rewake`、`reach-pickup`、`reach-network`、`reach-deliver`、`reach-notify`、`reach-lint` 等。Maildir/outbox 状态机、严格 header、线程/card accept/dismiss/reply/receipt/SSH/网络派发都在这里，协议见 `apps/reach/spec/headers.md`。outbox 失败按收件人保留并显式 `flush`；交付 receipt 的 `sent` 写失败故意不重试以防重复投递，不要随意改这些不变量。
- **Reach Rust：** `apps/reach/net/`（Cargo edition 2024，Iroh 固定版本，ALPN `sno-reach/1`，默认 UDP 47470，peer allowlist/cryptographic identity）；`reach-net` 负责 stdin/stdout 透明流、stderr/exit code 透传，shell 负责 `SNO-REACH-REMOTE/1` 信封；`reach-codex-wake` 是 Codex app-server 队列的 WebSocket 代理。`apps/reach/opencode/server.js` 与 `window/tui.js` 是 OpenCode bridge。默认本地 TAP 很多网络/wake 是模拟的，不能替代真实网络/安装证明。
- **heartbeat：** `apps/heartbeat/bin/heartbeat` 两套能力：定期 hook/等文件/`--stop/--list`，以及 handoff 记录 `## Due` 的 `--due-set RECORD "YYYY-MM-DD HH:MM IANA_ZONE" ACTION [hourly|daily|weekly]`、`--due`、`--due-cancel`、`--due-tick`。`--due-run` 是内部入口。记录锁/任务锁/临时文件+rename 原子更新；成功消费首个真实回复才推进 repeat/移除一次性 `at`；启动失败保留到期状态；结果由 `DUE_RESULT done|unfinished|waiting-for-you` 报告。调 `claude`/`codex` 与外部 `sno`。
- **report-time：** `apps/report-time/bin/report-time` 把 UTC/epoch/相对秒数或 GNU `timeout` PID 的截止时间转为用户本地时间和 UTC；`REPORT_TIME_USER_TZ` 覆盖 `TZ`；`--pid` 仅 Linux `/proc` 且只接受 timeout wrapper；不写状态、不联网。
- **subscription-quota-check：** `apps/subscription-quota-check/bin/subscription-quota-check` 只读本机 CLI/席位配额；默认 codex/claude，cursor/google 等显式 `--vendor`/`--agent/--seat/--model`；`--json|--human`、`--pick`、`--write-routing`。只探测已有会话/凭据，不启动模型消费额度；退出码 0 全部可用、1 配额阻塞、2 参数/依赖错误、3 至少一个 unknown、4 需刷新凭据；`short_only` 是可用窗口很短而非已耗尽。各后端有不同认证/缓存/降级路径。
- **agent-state / squad：** 实现共享在 `packages/memory/config/agent-state.ts`、`agent-state-cli.ts`、`agent-statusline.ts`：从 `SNO_PROFILE_DIR/station/agents/<harness>--<session>.jsonl`（0700/0600）、Reach work/open questions/errors 聚合稳定 `AgentView`（`agents/work/quota/errors` 等）；无证据必须是 `unknown`，保留 `missingReasons`，不要美化。`readAgentView`/`compactAgentView`/`screenAgents`/`renderAgentScreen`/`statusLines` 可复用；`quota` 只在显式刷新时探测。`sno squad --json` 的外部 CLI 壳也在本仓库之外。

### 8.6 主要数据流

1. **记忆 hook：** 宿主 hook JSON → `apps/mem-*` CLI/main（`observeAgentEvent`、隔离 child 检查）→ `MemoryClient` → token 认证 loopback → `MemoryRuntimePool`/`MemoryContractRuntime` → recall 注入或 capture → 抽取/账本/加密 store → telemetry/audit。后台捕获由 spool/worker 承接，时间上限内不阻塞或失败不应破坏宿主回合。
2. **检索：** `getRecall` → scope/query 解析 → vector/FTS 候选 → 加权融合 → 本地 rerank/评分 → MMR → `recall-token-packer` 预算 → `contextText`/hits（同时留 retrieval trace 与 exposure/access）。改任一步都要验 scope fail-closed 与空 filter。
3. **反思/REM：** capture/主动操作 → REM scheduler 按 scope 评估本地时区每日触发（约 03:00）、持久 jobs/预算/重试/backup/audit → reflection markdown + pending 候选 → 外部 `sno rem-reflect`/owner 审批。OpenCode/Claude 等 hook 只读已批准产物，不能让 LLM 自主发布。
4. **Reach：** 本地命令 → strict card/Maildir/outbox → 本机 dispatch 或 `reach-net`/SSH 远端回流 → accept/pickup/notify/receipt → host 注入与 `sno squad` 观测。跨机无中央消息服务器。
5. **Observability：** 调用方 `snoObserve.emit` → 严格 schema/consent/redaction → 本地 SQLite WAL buffer/hash chain → 依 consent 与 endpoint `flush`；memory 自身事件/usage outbox 是可独立保留的本地数据面，经 adapter 转发，`accepted` 语义必须保留。
## 9. 关键接口与不变量

### 9.1 Memory 公开契约

`MemoryContract`（`packages/memory/src/contract/index.ts`）是唯一业务入口，签名语义：

```ts
init(scope, registration)
hostEvent(event, scope)
getRecall(query, scope, options)
capture(turn, scope, signal?)
mutate(op, scope)
inspect(op, scope)
recordUsage(recallId, signal, scope)
onSessionEnd(messages, scope)
staticBlock(scope)
```

| 方法 | HTTP 路由（全部 `POST`） | 基线超时 |
| --- | --- | --- |
| `init` | `/v1/init` | 30s |
| `hostEvent` | `/v1/host-event` | 30s |
| `getRecall` | `/v1/get-recall` | 120s |
| `capture` | `/v1/capture` | 900s |
| `mutate` | `/v1/mutate` | 900s |
| `inspect` | `/v1/inspect` | 30s |
| `recordUsage` | `/v1/record-usage` | 30s |
| `onSessionEnd` | `/v1/on-session-end` | 900s |
| `staticBlock` | `/v1/static-block` | 30s |

- 输入/输出都经严格 Zod；返回 `Result<T> = T & ({ degraded: false } | { degraded: true; reason: DegradedReason; error?: string })`。`DegradedReason`：`sidecar-unreachable`、`sidecar-unresponsive`、`principal-mismatch`、`store-mismatch`、`no-agent-endpoint`、`invalid-input`、`timeout`、`storage-unavailable`、`engine-failed`。HTTP 状态映射见 `routes.ts`；业务调用方处理 degraded，不要把失败变空成功。
- 路由常量还定义请求上限 8 MiB、skin header `x-sno-station-mem-skin`、显式断连取消 `x-sno-cancel-on-disconnect`（只对 capture 且显式 opt-in；普通 capture hook 可先退出）、`x-sidecar-token`、健康 5s/启动 30s 等。`getRecall` 可带 `AbortSignal`；`capture` 只有显式取消才随断连取消。取消会坍缩为 `timeout`，**504 不证明写未提交**，客户端要支持后续 inspect/reconcile 而不是盲目重试写入。
- `capture` 返回 `turnId/committed/accepted/skipped/partial` 等；`mutate.op` 支持 `store/correct/forget/undo`（另有内部工具 op）；`inspect.op` 包括 `storage/stats/list/get/listReflection/projects/currentProject/precision`；`recordUsage` 的 `UsageSignal.event` 已有 `inject|used|rejected|tool-error` 与 `memoryIds/toolName/text/error/result/at`；`hostEvent` 覆盖 prompt/llm/tool/permission 等宿主事件。改动 schema 必须同步 types、Zod、HTTP contract 文档、客户端/runtime/sidecar 与该包测试，输出不能悄悄破坏旧消费者。
- `MemoryClient` 是正常读写入口，`connectReporting()` 是只读报告连接（不自动拉起），不是另一套认证。`SNO_PROFILE_DIR` 默认 `~/.sno`；发现文件 `<profile>/station/sidecar.json` 含 pid/port/token，原子写；每个普通请求都是 loopback HTTP 且带 token。永远不要打印 discovery token、启动日志 secrets、私钥/DEK。
- 工具执行器（`engine/bindings/memory-*-tool.ts`）输入 schema 更宽（scope/category/importance/metadata/token_budget/aggregation/confirm 等），统一 `ToolContext` 与 `ToolResult { isError?, content:[{type:"text",text}], details }`。但宿主包装层可能只暴露子集；新增工具必须先 scope 检查。基线注意：`memory_update` 自身不校验 `_access` 的目标 scope、`runWithAudit` 实际不写审计、显式 store/update 某些路径硬编码 `offline-family` 权限；新宿主若开放这些工具必须先补外层授权/审计，不能把“bindings 已有实现”当作安全可暴露。

### 9.2 Scope、纠正与持久化不变量

- `ScopePolicy.getScopeFilter()` 三态不可混：`undefined` 仅明确系统 bypass 表示全量；`[]` 必须 deny-all；`string[]` 为受限列表。普通 agent 默认仅 global/自身 agent/自身 reflection scope；`isSystemBypassId` 是精确 `"system"`/历史 `"undefined"`，不得将用户可控字段拼成 bypass/session/agent。`MemoryScopePolicy` 对未知 scope 只 warn、`filterScopesForAgent` 缺 policy/agent 时可能原样返回；新调用路径必须显式校验、fail closed，不依赖警告或旧 fallback。
- Store 必须 SQLCipher 加密；不绕过 `sqlite-crypto`/store chokepoint，不直接打开 DB 文件，不复制/导出 DEK。项目 scope filter 为空必须返回空而非全库；vector/FTS 在更新/禁用/删除时显式同步；纠正/退休通过 supersede/lineage 保留历史，不硬删成纠正；备份用 `VACUUM INTO` 临时文件+原子 rename；`getDek` 只接受显式 hex，manifest 不是密钥库。修改 schema 用 `npm run db:generate --workspace @snoai/memory` 生成迁移并审阅，不手改生成物。
- 原子抽取改动要保持：ledger complete 与事实/关系/实体/chunk 写入同事务；同 key 不同输入/路由拒绝；内容/键 suppression 幂等；非终止 E5/E6/E9/E10 失败 park/保留旧事实并 journal，不丢用户原始记录；模型调用不在 SQLite 写事务内；证据 span 必须来自原 turn，清理占位符要还原偏移；prompt 技能 hash 进审计。工作模式写前 E21/E22、非工作写后 E10、profile P1–P6 是不同路径，不能只改一个就宣称统一。

### 9.3 日志、telemetry、observability 与隐私

- `memory` 的 `redactSecrets` 是输出前工具，不是访问控制/完整匿名化；错误签名在脱敏后截断/hash，但本地诊断日志、`memdump`（默认原始 text，`--metadata` 含完整 metadata）、observe ledger/export 可能保留正文或可关联 ID，禁止自动归档上传/贴到工单。`observe-ledger` 基线在 emit 前推进 synced offset，失败行可能不可重放；改该路径需成功确认后推进并可重放。
- Memory telemetry：事件类型有白名单，metadata 按事件 key 白名单且拒绝 `text/content/summary/...`，但仅 key 不递归校验所有值；incident 任意 payload 不过滤，不要塞原始异常/正文。receipt 是 `factId+contentHash+timestamp` 的 HMAC-SHA256，带 keyVersion，默认空 key set 不等于已签名；usage outbox 是本地 SQLite 队列，`flushPending` 合并到本地 `nodix_memory_events`，不是远端 HTTP 发件箱；purge 只删 store 行/chunk 并记审计，不清理 outbox/ledger/buffer/log/export 等副本。
- 主 observability consent 只有 `off | metadata-only | full`，默认 `metadata-only`；off 仍写本地 terminal 行但 `accepted:false`、不外发。新增事件要同时更新 strict schema、`redactEventPayload`/敏感 key、`rejectRawContent`、测试；不要把正文塞进 scope（scope 是任意 JSON，`redactScope()` 按 full 语义处理，只特判 `user_account_id`）。full 被服务端降级时基线只改 consent_level、不重新清洗 payload，因此入队前脱敏与 strict schema 是必须保持的双保险。`hash`/UUIDv7 不是不可逆匿名；person-hints 会读本地账号标识计算 hash，低熵标识仍可猜测。
- `flush` 失败/`consent_off` 的 `accepted:false` 不能被 adapter 当成功；核对基线 `PluginObservability.runEmitWithTimeout` 对 resolve 一律 true，是 watermark 提前推进的风险点。`BufferStore` WAL buffer 是容量有上限的待发队列（满时可能丢最旧 pending），不是永不丢审计日志；HTTP 主 endpoint 强制 HTTPS（仅本地开发例外）。本地 log、buffer、ledger、export、备份与 identity 文件按敏感本地产物处理，注意目录权限/ACL（Windows 跳过 POSIX chmod）。主 observability 包内不能加 HMAC/Bun API/内部 deep import；guard：`lint:guards`。
- Hook/宿主副作用默认 fail-open（超时/异常返回空 recall 或审计后继续），但用户显式 mutate/doctor/CLI 的权限/校验不能被吞掉；日志只记录最小字段，绝不打印 token/密钥/完整用户正文。

### 9.4 Reach 与三个小程序接口约束

- Reach headers/card schema 是严格协议（`apps/reach/spec/headers.md`），Maildir 并发 `new/cur` 移动、snapshot/export、one-taker、notification-once、wake adoption、outbox 重试都有历史不变量（`apps/reach/CHANGELOG.md`）；`reach-deliver`/`reach-notify` 核心不可为了一个 UI/插件随意重写。UI 适配优先用只读 `reach watch/remind/export/log/inbox/wait/seats` 或公开 hook；不要自动提交用户未完成输入或重生已移除的后台自动重试/旧 wake。
- heartbeat 的 `## Due` 只作用于 `<profile>/station/handoff/*.md`；锁/原子 rename/失败保留/结果 token 是可靠性边界；不能把 TASK 的启动失败当成功消耗提醒。三个小程序版本由 `apps/requirements-contract.json` 与 `program-versions.sh` 约束；改动其行为要加对应 TAP/lib 回归并递增 `VERSION`，打包和发布由 owner 流程进行。

## 10. 代码规范（来自 `biome.json` 与 `tsconfig.json`）

- TypeScript strict：`noUncheckedIndexedAccess`、`unusedLocals/Parameters`、`exactOptionalPropertyTypes`、`noFallthroughCasesInSwitch`、`noPropertyAccessFromIndexSignature`；根 ESNext、`moduleResolution: bundler`、`type: module`。包 bundle 目标 Node 22/ESM，不引入 Bun-only/旧 CommonJS 写法。不要用 `any`、非空断言 `!`、赋值表达式或无必要的 `let`；确实需要边界时用类型窄化/显式校验。
- Biome formatter **disabled**（不要声称运行了自动格式化/不要引入新 formatter）；手动沿用现有风格：tab 缩进、双引号、分号、约 100 列、导入组织关闭；避免无关重排。源码里常有中文/多语言字符串，编辑保留原始编码/换行。
- 输入/配置用严格 Zod（默认拒绝未知 settings 字段；不要 `passthrough`/宽松 cast），输出再 parse；错误用 typed reason/`ContractError`，宿主日志脱敏，失败态显式。ESM 路径/导出从 `package.json exports` 走；`@snoai/memory` 额外导出的 `./internal/*` 是包内实现面，新二开优先公开入口/`/client`/`/coding-skin`。不要修改 `dist/`、生成 log catalog、锁文件或用 `npm install` 覆盖锁。
- 保持改动局部、一 PR 一个目的；测试/文档与代码同步；新增事件/接口要加 schema/契约/权限/回归测试，不能只在 README 描述。提交/评审遵循第 1 节：PR 不把缺 `Signed-off-by` 当 review finding，但贡献者提交用 `git commit -s`。
## 11. 适合继续开发的三个二开方向（低 → 高）

以下是基于当前代码的可执行规划，不在本次“只生成指南”的改动范围内；实现时按第 7 节补测试，不改本次仅文档的状态。

### 方向 1（低）：本地可观测审计 CLI：`sno-observe export` / `verify` / `timeline`

- **为什么适合：** SDK 已公开 `observe.export`、`audit.verify`、本地 hash chain/查询与 `subscribe`，但核对基线 `packages/observability/src/bin/sno-observe.ts` 的命令行只分派 `append` 与 `flush`；用户需要写 Node 才能导出/核验本地事件。只需在 CLI/导出层做只读消费者，不改 consent、事件入队/上传或数据库结构。
- **核心文件：**
  - `packages/observability/src/bin/sno-observe.ts`（现有子命令落点）
  - `packages/observability/src/index.ts`（公共 API/能力导出）
  - `packages/observability/src/internal/export.ts`（现有导出与如需按 agent/lane/时间/类型做只读过滤）
  - `packages/observability/src/internal/runtime.ts`、`src/internal/buffer-store.ts`、`src/internal/types.ts`、`src/internal/schemas.ts`
  - `packages/observability/README.md`、`tests/packages/observability/unit/api-routing-and-export.test.mjs`、`tests/packages/observability/e2e/sno-observe-append.e2e.test.mjs`
- **实现边界：** `export` 只读本地 buffer，支持稳定 JSON/CSV/JSONL/tar 与合适过滤；`verify` 只做本地链/记录校验并区分 live 远端不可用；`timeline` 用稳定非交互 JSON 或 TTY 视图，不从订阅列表推断完整事件内容（`subscribe` 只给 eventId/eventType/accepted/reason，不重放）。导出含 consent-off terminal 行与稳定标识，是高敏感本地产物：默认只写用户显式路径、权限收紧、不自动上传、不改脱敏/envelope/hash-chain 语义；过滤不应让 `consent` 失效。顶层 `sno` 如何暴露子命令属于外部 CLI，本包先完善 bin 入口与文档。
- **验证：** 空库/单事件/多 agent/lane/末端链、错误链、过滤边界、无 TTY、不写 buffer/不发网络、consent off/metadata-only 回归；跑 `npm run test:unit --workspace @snoai/observability`、`test:integration`、`test:all` 与 `lint:guards`。

### 方向 2（中）：Memory 采用/检索反馈闭环（把 `recordUsage` 从曝光统计扩展为可解释、受限的排序信号）

- **为什么适合：** `MemoryContract.recordUsage` 与 `UsageSignal`（`inject|used|rejected|tool-error`）已经在契约里，但当前检索/access 主要记录 recall 曝光与 episodic 访问；宿主的“模型是否真的采用/引用、被用户纠正、无关”缺少可靠持久反馈来影响后续排序。可在不改 sidecar 协议骨架的情况下做增量闭环，让纠错经验影响 recall，同时保持可审计可回退。
- **核心文件：**
  - `packages/memory/src/contract/{inputs,results,routes,client,index}.ts`、`src/engine/contract-runtime.ts`、`src/sidecar/memory-runtime.ts`、`src/sidecar/memory-routes.ts`（现有 `recordUsage`/HTTP，先确认 schema/客户端调用覆盖）
  - `packages/memory/src/engine/retrieval/{access-tracker,retriever-execution,retriever-scoring-pipeline,retrieval-config,retrieval-trace,recall-token-packer}.ts`（融合/重排/惩罚/预算与诊断接入点）
  - `packages/memory/src/store/schema.ts`、相邻 `memory-store-*.ts`、`packages/memory/drizzle/`（若需持久反馈/去重游标的新迁移）
  - 宿主上报：`packages/memory/src/engine/bindings/sno-station-mem-auto-recall-hook.ts` 以及 `apps/mem-*/src` 的召回上下文交付/下一轮信号采集边界；实际采用确认应由宿主或显式用户反馈驱动
  - `packages/memory/src/engine/observability/*` / `engine/telemetry/*`（仅元数据与计数，便于诊断；不发送 query/正文）
- **实现边界：** 明确区分曝光、注入、被引用/采用、被拒绝、工具错误；`recallId`/事件去重、顺序、时钟与 scope 校验；评分只做有上限、可衰减且可关闭的调整，防止正反馈自强化或把一次错误惩罚永久化；新状态/迁移保持加密 store 与 fail-closed，不改旧记录语义，提供 `inspect`/trace 可解释视图。只记录 hash/ID/枚举，不收集模型思维过程或原 secret。先做离线 contract/单元证据，再决定是否启用默认权重。
- **验证：** 幂等重放、乱序/过期 recallId、跨 agent/scope 隔离、不同 scope 无权限不写入、采用/拒绝对分数有界影响、无反馈时排序与基线逐位一致、迁移/备份恢复；跑 `test:unit --workspace @snoai/memory`、`test:integration:all --workspace @snoai/memory`（及改动 retrieval e2e）；触达宿主则跑对应 `tests/apps/mem-*`。
### 方向 3（高）：Self Learning 人工审批治理状态机（proposal → diff/review → approve/reject → 可审计留痕的可选发布）

- **为什么适合：** 记忆的反思/学习文件目前主要生成 markdown reflection 和 `pending` 候选，**本仓库没有已实现的自动审批/提升为 AGENTS/skill 的状态机**；README/VISION 的承诺是 human approval。产品需要把“学习到了什么、谁批准、改了哪个文件、如何撤销”变成可审计工作流，同时严格禁止无审批自动改提示/宿主文件。
- **核心文件：**
  - 生成/解析：`packages/memory/src/engine/reflection/reflection-governance-parser.ts`、`reflection-markdown-sections.ts`、`reflection-command-hooks.ts`、`reflection-mapped-memory-loop.ts`、`reflection-entry-projector-types.ts`、`reflection-entry-utils.ts`、`reflection-line-loader.ts`、`reflection-store-writer.ts`；`packages/memory/src/engine/operations/learning-file-maintenance.ts`、`session-reflection-discovery.ts`
  - 契约与运行时：`packages/memory/src/contract/{inputs,results,routes,client,index}.ts`、`src/engine/contract-runtime.ts`、`src/sidecar/memory-routes.ts`、`src/sidecar/memory-runtime.ts`
  - 调度/持久化：`src/sidecar/rem-trigger*.ts`、`rem-job-store.ts`、`rem-batch-executor.ts`、`src/engine/rem/{schema,repository,types}.ts`；`src/store/schema.ts`、`src/store/migrations.ts`、`drizzle/`（如需审批/审计/版本表与迁移）
  - 审批后动作：`packages/memory/src/engine/operations/learning-file-maintenance.ts`、`packages/memory/config/work-continuity.ts`（读取已批准 lessons）、`packages/memory/skills`/源技能资产；实际 `sno rem-reflect` CLI、owner 交互入口与目标 agent skill 可能在本仓库外的 `sno-ai/agent-skills`/顶层 `sno`，需跨仓协议协调
- **实现边界：** 先定义不可变 proposal ID、基线与新内容 diff、状态转换（pending/approved/rejected/superseded/applied/failed）、actor/理由/时间/确认 token、dry-run、幂等冲突检测与审计事件；审批状态存加密/可恢复存储并备份，写入 AGENTS/skills/其他用户文件必须是显式人工确认的独立动作，默认不自动 apply，不跨 scope/项目；未批准内容不得进入模型上下文或改宿主配置。撤销应有版本/备份与 diff，不覆盖用户并发修改；失败保留 pending/可重试状态。不要把 LLM 裁决当人工 approval，也不要把自动 EVAL/benchmark 数字写进文档。
- **验证：** 状态机纯单测（每对非法迁移拒绝）、解析/路径安全、并发审批/幂等版本、拒绝不产生任何外部文件写、apply dry-run/diff/备份/回滚、scope/权限、迁移与重启恢复、telemetry/observability 只发最小元数据；跑 memory unit/integration、sqlite-crypto 回归与需要的 observability guard，外部 CLI/安装链路作为单独 live 证据，不得声称单靠包测试覆盖真实宿主 skill 改写。

## 12. 维护本指南

当修改根 scripts、workspace/独立包边界、契约路由/超时、数据目录、平台支持或测试入口时，同步更新本文件对应表格并重新核对命令。不要在指南中加入真实凭据、私有主机、绝对 home 路径或无法复现的 benchmark 数字；所有“未运行/空跑/skip”的情况要如实记录。
