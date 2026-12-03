# 部署与启动

Windows 的 ZEUS 桌面应用基于 Electron，登录后进入工作台。源码入口为 `npm start` 或根目录 `Start-Poros.cmd`，使用新安装器的桌面或开始菜单快捷方式名称为 ZEUS。启动器使用 `%LOCALAPPDATA%\Poros\ide` 中受保护的持久配置，自动准备实际应用构建、当前 DSH/编译器镜像、PostgreSQL/S3 和迁移。首次创建真实管理员并在本机窗口中自动登录，登录信息只写入该目录的 `owner-login.txt`。API 仅监听环回 8787，本机数据库和 S3 的端口分别为 55502 和 59070。重复打开聚焦同一桌面实例，保留账号、配置和工程。

安装包通过 `npm run ide:build` 生成，内含锁定的 Electron 45.5.0/Node 24.22.3、预构建 API/UI、Prisma 客户端/迁移引擎和真实运行/编译镜像构建源。安装版不依赖宿主 Node/npm，仍需要可用的 Docker CLI/Linux Engine；已安装 Docker Desktop 时可自动后台启动，不自动更改 WSL 或 Docker 容器模式。首次准备镜像需要网络。当前安装器未作 Windows 代码签名，完整验证范围见 [桌面交付](IDE_DESKTOP_DELIVERY.md)。

桌面新建的 API 在原生主进程中运行，关窗时关闭 API 和数据库连接；专属数据库/S3 容器与持久卷保留。若此前用 `npm run start:backend` 启动了后台服务，桌面复用它，关窗不停止后台服务。`start:backend` 可用于诊断或独立后台运行，不会打开浏览器。源码构建和运行镜像按内容摘要缓存；已有 `.env` 与其他部署数据不覆盖。以下为自行管理配置与服务的部署方式，使用 `npm run start:server` 或 `npm run start:prod`。

Node 24.22.3（`.node-version` / CI / Dockerfile），DSH 0.2.2-rc.1，PostgreSQL 17，SeaweedFS 3.85。API `127.0.0.1:8787`、数据库 55432、S3 59000，默认仅环回。

```sh
cp .env.example .env
# 填写本部署自己的配置，不复制宿主 DSH 凭证
npm ci
npm run db:up
npx prisma migrate deploy
npm run runtime:build
npm run compiler:build
npm run build
npm run db:seed  # 仅开发
npm run start:server
```

Compose 显式读取 `.env`；CI 用环境变量。SeaweedFS 使用 `-s3.config` 身份，无匿名账户；3.85 仅设置 AWS 环境变量经实测不足以拒绝匿名。S3 密钥使用随机字母/数字/下划线/连字符，避免 JSON 插值歧义。认证升级保留具名数据卷，真实部署禁止 `down -v`。

`Dockerfile.dsh` 支持从零构建。若 Docker Hub 不可达且已有已验证的 `poros/dsh:0.2.2-rc.1`，可用 `docker build -f deploy/Dockerfile.runtime -t poros/dsh:0.2.2-rc.1-audit .` 叠加本机测试修复层；离线层现在强制验证 Node 24.22.3、DSH 0.2.2-rc.1 和桥协议 3；版本不符会拒绝构建。完整 CI 从固定 Dockerfile 构建。Compose dsh 是隔离测试模板，实际任务不使用其共享卷。

## 真实模型与生产

PC 版本包含增量数据库迁移和运行桥协议。升级时使用本部署自己的数据库配置执行 `npx prisma migrate deploy`，并用 `npm run runtime:build` 重建当前运行镜像。API 代码和 DSH 镜像需一起升级。每次任务使用 `--network none`，提供给 DSH 的模型地址仅在容器自身环回可达，数据通过受限的 Docker stdin/stdout 通道中转到 ZEUS 服务。模型代理在 API 宿主环回监听。

安装后管理员可为组织配置账号和项目，成员在设置中验证个人模型和连接器。开启个人连接配置时，生产部署需配置独立的 `POROS_SETTINGS_KEY`。真实模型生成失败会保留供应商错误和验证状态。

设置 `POROS_RUNTIME=dsh`、`MODEL_GATEWAY=deepseek`、`POROS_DSH_MODEL_STUB=0` 和明确授权的 `POROS_DEEPSEEK_API_KEY`。供应商密钥只留在 API 进程；容器经短期令牌访问同一准入模型。真实 DSH 的 Judge 不因 Builder 仍为 mock 而失配。

使用个人模型的部署可设置 `POROS_PERSONAL_MODEL_ONLY=1` 和独立的 `POROS_SETTINGS_KEY`，保留真实 DSH，运行时以完成连接测试的成员凭证为准。现有部署也可设置加密主密钥启用个人集成。精确的模型及远程访问合同见 [手机与个人集成](MOBILE_AND_CONNECTIONS.md)。

JWT 至少 32 字符；数据库/S3 替换开发默认，数据库不得含 `.test` 开发成员。执行 `npm run build` 后使用 `npm run start:prod`。外部入口由受控 TLS 反向代理接入环回端口。API 服务账户需要 Docker 权限；禁止将该账户凭证/socket 交给 Agent。

默认配额：全局 4、组织 2 并发；组织队列/运行最多 100；任务 500ms–300s，最多 3 次显式尝试；容器 1 CPU / 768MiB / 128 PID；执行模型最多 64 次调用，语义 Judge 另至多1次且不重试，每次至多 4096 输出 Token。缺失用量为null，实际生成/Judge分项记录，未知金额为null。事件、输出和诊断均有限额。副作用不自动重放，取消/超时/关闭/崩溃由截止时间及归属标签清理处理。

开发前端用 `npm run ui:dev`，生产由 Fastify 提供构建 UI，同源部署。

## 迁移与验证

迁移只增加字段/表/枚举/保护触发器，不删除业务数据。保留旧版本记录，但拒绝按当前草稿补猜历史授权；需重新发布审批。回滚只指向已审批版本。旧 Pi/宿主 DSH 不自动访问。

运行 build、lint、test:api、test:isolation、e2e、audit。API/E2E 创建 UUID 独立测试库并清理自建对象。ISO-03 唯一 project、finally 清理。Linux UI 测试前执行 `node node_modules/playwright-core/cli.js install --with-deps chromium`；Windows 使用独立无头 Edge，不控制可见桌面。

## Agent AI IDE 与独立软件

构建者和管理员可从工作台的「更多 → Agent 开发」进入 IDE，也可以直接打开已有的 `#/ide/…` 工程地址。应用所有增量迁移，包括 20261125100000_agent_ide 与 20261126010000_ide_bindings。后者保留原四种连接，增加严格的 IDE 私有连接命名空间。IDE 模型只接受用户已验证的连接。

生产还需构建 poros/compiler:1；npm run compiler:build 会准备受信编译入口并构建固定依赖镜像。API 宿主只转发源码数据，生成程序的 TypeScript 检查和打包在无网络、非 root 的独立构建容器里运行。Linux Engine 需支持 API 1.47；远程 TLS/SSH Docker context 继续使用 CLI 适配。

配置持久的 POROS_WORKSPACE_ROOT 和 POROS_RELEASE_ROOT。源码修订也有数据库归档，但发布者私钥、安装产物与本地缓存有独立文件；备份必须一起保存数据库、S3、工程目录、发行目录及设置加密主密钥，不可仅备份 Git。升级不要覆盖已存在的发布者密钥。

回滚时先停止新 worker，再切回已验证的代码、DSH 镜像与静态产物；保留增量表和原业务数据，不使用破坏性 down migration。恢复同一份发布者密钥和目录；已运行或结果不确定的任务不自动重放。旧服务不应加载与后台 API 不匹配的新 UI 资产。

独立安装端、Windows 构建器与免费远控见 [AGENT_APP_DELIVERY](AGENT_APP_DELIVERY.md)。Windows 安装器需要 npm --prefix desktop ci；Linux 服务仍可导出签名工程包，界面会如实显示当前没有 Windows 构建器。
