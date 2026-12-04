# Zeus

METIS、ARES、URANIA、大衍、Mercury、Coeus 的统一收纳入口，当前版本 0.2.0。

启用后，左侧显示 Zeus，打开后通过六个应用图标进入各插件原来的面板。六个原入口使用宿主的隐藏入口机制收起。未启用或加载未完成的插件会显示灰色图标。停用 Zeus 会恢复启用前的侧栏状态。

0.2.0 按刘总确认的“全息桌面”方向重做视觉：悬浮玻璃应用面板、立体图标、蓝紫冷光背景与轻微悬浮动效。右上角就绪数量来自实际面板注册；装饰没有模拟监控数据。支持 Tab / Enter 操作，并遵循系统的减少动态效果设置。Zeus 使用独立的沉浸式配色，宿主明暗主题和其他插件界面保持原样。

Zeus 本身不发起网络请求、不调用模型、不读写业务数据。六个工具仍需分别安装和启用，各自拥有原有功能、配置和数据。

|显示名称|实际插件包|原生面板 ID|
|---|---|---|
|METIS|metis-academic-preset|metis-academic|
|ARES|ares|ares-workbench|
|URANIA|designcraft|designcraft|
|大衍|dayan|dayan|
|Mercury|mercury|mercury|
|Coeus|hongdu-menxue|hongdu-menxue|

## 安装

通过 DSH 插件管理安装本目录并启用，或在 profile 的 package.json 中将 `zeus` 加入本地依赖和 `dsh.profile.bundles`，并将 profile/node_modules/zeus 链接到本目录。宿主读取新配置后生效。

## 宿主兼容性

以本机 DSH 0.2.2-rc.1 的实际客户端为验证目标。收纳适配器通过 sidebar 注册的注入结果使用原生 `setPinned` / `hooks.entryPins`；这不是稳定的跨版本独立公共服务，升级宿主后需重新验证。如果接口缺失，保留原入口并在 Zeus 页面提示。不会修改宿主源码或移除其他插件的面板注册。

## 验证

- `npm test`：针对收纳、恢复、加载顺序与异常回退的逻辑测试，服务使用明确的测试替身。
- `npm run test:host`：本机真实 DSH SDK、React、侧栏和布局服务 + 无头 Chromium。需要本机 DSH，以及可解析 Playwright 的 `ZEUS_PLAYWRIGHT_PACKAGE`（默认使用同工作区 ARES 的开发依赖）。可用 `DSH_TEST_PACKAGE` 指定 SDK package.json，用 `ZEUS_TEST_ROOT` 指定隔离结果目录。
- UI 验证覆盖明暗宿主下的可读性、窄屏、键盘焦点与减少动效；收纳、六入口跳转、迟加载和卸载恢复检查保留。
- 宿主测试中的六个目标是明确标注“测试入口”的导航夹具，用于验证原生跳转和插件生命周期；测试不代表六个业务系统或 AI 功能已经端到端验收。
- `tests/` 不在交付包的 files 清单中，生产插件不包含测试入口或测试控制接口。
