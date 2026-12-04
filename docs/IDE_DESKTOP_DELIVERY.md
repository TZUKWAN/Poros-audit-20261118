# Poros IDE 桌面交付

日期：2026-11-30。范围是 Poros IDE 本体的 Windows Electron 封装及本机启动修复；独立 Agent 软件继续使用既有运行端。最终远端检查以 [PR 当前提交](https://github.com/TZUKWAN/Poros-audit-20261118/pull/1/checks) 为准。

## 使用方式

安装 `Poros-IDE-Setup-1.0.0.exe` 后，从桌面或开始菜单的 **Poros** 打开。窗口沿用左侧开发对话、右侧 PC/手机实时预览和一个设置入口；大模型 API、Kdocs、IMA、TinyFish、Skill 和 MCP 的设置继续使用原实现。

源码入口是 `npm start` 或 `Start-Poros.cmd`。启动器自动选择项目支持的 Node 24，再启动锁定的 Electron。安装版包含 Electron 45.5.0、内置 Node 24.22.3、API/UI、Prisma 客户端与迁移引擎，不需要宿主 Node/npm。

仍需要 Docker CLI 和 Linux Engine；安装了 Docker Desktop 时可按需后台启动。首次准备真实 DSH/编译镜像需要网络。没有把数据库、编译或执行改成模拟实现，也没有自动安装或重置 WSL。

## 配置和生命周期

- 配置、登录信息、工程和发行密钥使用 `%LOCALAPPDATA%\Poros\ide`，数据库与 S3 使用专属 Compose 项目和持久卷。原仓库 `.env`、其他部署与宿主 DSH 不覆盖。
- 首次创建本机管理员，凭证只保存在受当前用户/SYSTEM ACL 保护的 `owner-login.txt`。原生主进程创建会话，通过仅限受信顶层页面的一次性 IPC 登录；密码改变时保留常规登录页，不重置账号。
- 新 API 直接运行于 Electron 主进程，仅监听环回地址；退出时停止本进程的 worker/API 和数据库连接。已运行的受管后台 API 会被复用，关窗不停止它。数据库/S3 持久容器保留。
- 原生实例使用单实例锁。渲染端启用 sandbox/contextIsolation，关闭 nodeIntegration，限制导航和新窗口；Agent iframe 无法取得原生 IPC 或 IDE token。
- 安装包从明确文件清单构建，排除用户配置、凭证、工程和审计数据。打包后逐项检查真实 API、Prisma Windows 引擎、编译入口与 Agent 构建器。

## 实现与复现

| 单元                | 文件                                                              | 验证方法                                                            |
| ------------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------- |
| 原生窗口与安全登录  | `desktop/ide/main.cjs`、`preload.cjs`、`loading.html`             | 运行实际安装 EXE，检查窗口、内置版本、自动登录及隔离参数            |
| 默认入口与依赖准备  | `scripts/start-ide.mjs`、`prepare-desktop.mjs`、`start-local.mjs` | 默认 Node 25 环境下再次执行真实 `npm start`，复用单一原生窗口       |
| 本机服务准备        | `deploy/start-mobile.ps1`                                         | 独立配置、真实数据库/S3、迁移、管理员和镜像，重复后台启动不变更密钥 |
| IDE 安装器          | `scripts/build-ide-desktop.mjs`                                   | NSIS 实际安装、资源完整性检查、SHA-256 与 Authenticode 状态         |
| 独立 Agent 构建兼容 | `scripts/build-desktop.mjs`、`src/server/ide/delivery.ts`         | 使用 Electron 内置 Node 调用既有构建器，实际安装文件与下载摘要      |
| 原生验收            | `tests/e2e/ide-desktop.mjs`                                       | 隐藏原生窗口中的真实隔离编译、7×3 计算、PC/手机预览和退出           |

```powershell
npm run ide:build
$env:POROS_IDE_EXECUTABLE = "$env:LOCALAPPDATA\Programs\PorosIDE\Poros.exe"
$env:POROS_IDE_DESKTOP_EVIDENCE = '.audit/evidence/ide-packaged-20261130'
$env:POROS_IDE_PACKAGE_ACCEPTANCE = '1'
npm run smoke:desktop
npm run smoke:startup
```

原生验收使用随机命名的私有测试配置及三个独立端口，创建真实数据库/S3；结束时按项目标签和挂载归属清理这些测试对象，保留原有 8787 服务。不操作可见桌面。测试中的乘法源码是明确的工程验收输入，不是模型生成或真实供应商的业务验收。

## 验收记录

实际静默安装后，在已安装目录修复构建器资源，再运行完整原生验收通过。最终安装器包含同一份修复；最终打包资源、实测安装目录和源码已逐项字节核对一致。记录见 [完整原生验收](evidence/ide-desktop-20261130/native.json)、[预览尺寸验收](evidence/ide-desktop-20261130/layout.json)、[源码一致性](evidence/ide-desktop-20261130/sources-match.json) 和 [后台启动验收](evidence/ide-desktop-20261130/startup.json)。

最终 IDE 安装器为 `Poros-IDE-Setup-1.0.0.exe`，252094937 bytes；SHA-256 为 `8f1fdc0d000a059a9d70a906ff2b473d8652509083fcd5f7d822405bc3112338`。本机构建记录见 [build.json](evidence/ide-desktop-20261130/build.json)，可通过 `npm run ide:build` 在 Windows 生成安装器。

| 对应检查             | 实际结果                                                                                                                                        |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Electron/Node 与窗口 | 安装版 EXE，45.5.0 / 24.22.3；单个隐藏原生窗口，sandbox/contextIsolation 开启，渲染端没有 Node                                                  |
| 默认启动与登录       | 系统 Node 25 经真实 `npm start` 复用已有窗口；受保护 owner 会话自动登录                                                                         |
| 设置                 | 大模型 API、Kdocs、IMA、TinyFish 四个表单实际渲染；本轮没有调用这些供应商                                                                       |
| 编译/运行/预览       | 真实隔离编译与运行，输入 7 返回 21；同一 iframe 在 PC/手机间保持输入和结果，实际宽度 729 / 388                                                  |
| 独立 Agent 安装器    | 在安装版的内置 Node 中真实生成 NSIS；406196524 bytes，完整下载并核对 SHA-256 `eab2633e0c74cca6b8e2a82e9141b79cf68c9b960ce58146eff9c36957b74876` |
| 退出与隔离           | 原生拥有的 API 随退出关闭；已有 8787 服务保持健康。测试所建安装器、私有配置、数据库/S3 与卷按归属清理                                           |
| 对应检查             | 两个实际 OS 进程用例通过；服务端/UI 类型与构建、lint 通过；根项目与桌面依赖审计均 0 漏洞                                                        |

截图来自隐藏原生窗口的实际 capturePage，已主模型复核：[PC](evidence/ide-desktop-20261130/native-ide.png)、[手机](evidence/ide-desktop-20261130/native-mobile-preview.png)、[设置](evidence/ide-desktop-20261130/native-settings.png)。无头测试使用实际 DOM 按钮事件，避免隐藏窗口暂停合成器导致坐标点击未触发；没有控制可见桌面，也没有改写请求或响应。

修复过的问题：默认入口连接不到实际本机数据库；PowerShell 调用 GUI 类型 Electron 时未等待输出；打包器过滤根 `node_modules`；内置 Node 的 CLI 参数被 yargs 当作应用参数；构建子进程的 ASAR 虚拟文件系统阻止写入新归档。最后一项使用 Electron 官方 [process.noAsar](https://www.electronjs.org/docs/latest/api/process#processnoasar) 仅调整构建子进程的文件系统行为，GUI 的隔离与归档设置保留。初次缺依赖的安装包未作为交付结果。

## 边界

当前安装器没有 Windows 代码签名；没有据此宣称 SmartScreen 信誉已建立。现有 Windows/Docker 环境的实测不能代替无 Linux Engine 的干净 Windows 验收。真实模型、Kdocs/IMA/TinyFish 业务服务、实体手机和稳定中继账号部署的既有验收边界保持原报告口径，本轮未将它们算作通过。
