# 长对话卡顿修复 · 聊天区增量刷新（2026-12-01）

## 症状

对话变长、模型持续输出时，滚动与打字明显掉帧；消息越多越卡。

## 测量（真机 DSH Desktop 0.2.2-rc.5，插件 v0.16.0）

用调试桥在运行中的渲染器里直接计时：

| 元素总数 | `document.querySelectorAll(LIQUID_SELECTOR)` |
|---|---|
| 7,057 | 2.28 ms |
| 37,058 | 16.05 ms |

`LIQUID_SELECTOR` 带 `:has()`（引用预览、变更预览、会话悬停卡），成本随 DOM 线性增长。

旧逻辑：外部 MutationObserver 每收到一批"非纯文本"DOM 变动就同步调用
`liquid.refresh()` → `collectTargets()` → 上面这条全量扫描。流式输出会不停插入
段落 / 代码块 / 表格元素节点，于是长对话里每秒多次 16ms 级扫描，主线程被卡住。

## 根因

聊天区内部的 DOM 变动**不可能**产生新的玻璃目标：

- 消息气泡由 `IntersectionObserver` 按可见性增量接管（不走 collectTargets）；
- 输入框、菜单、浮层、设置窗都在 `[data-phase='active'] [data-chat-flow]` 之外。

## 修复

`34-engine-observers.js`

- `refresh(records)`：当且仅当每一条变更记录的目标都在聊天区内、且新增子树/新增属性
  不会让任何元素命中 `LIQUID_SELECTOR`（含 `:has()` 祖先回溯 4 层）时，走增量快路径：
  只对新增子树里的 `[data-message-bubble]` 做 `observe()`，再清理已断开实例。
- `discoverBubbles(roots)`：新增 roots 参数，只扫描新增子树，不再 `document.querySelectorAll` 全量对账。
- 其余情况（浮层开合、设置窗、主题切换、宿主重建输入框）仍走原来的全量路径，保证"打开即玻璃"。

`90-dev-harness.js`（插件生命周期段）：`liquid.refresh(records)` 传入变更记录。

## 真机验证

在运行中的渲染器里拦截 `Document.prototype.querySelectorAll`，随后向聊天区插入 200 个隐藏元素：

- 聊天区内结构变动：全量扫描 **0 次**（修复前每次变动 1 次）；
- 对照组（向 body 插入）：全量扫描 2 次，说明全量路径仍然生效。

## 回归测试

`scripts/test-glass-chat-fast-path.cjs`（新增 6 条）：

- 聊天区结构插入 / 属性变化走快路径，不调用 collectTargets；
- 聊天区出现 `[role='menu']` 等候选面时回退全量；
- 非聊天区变动保持全量；
- 无 records 的旧调用等价于全量；
- 增量气泡对账不调用 `document.querySelectorAll`，全量路径仍可用。

夹具修正：`test-liquid-lifecycle.cjs` 补 `CHAT_SELECTOR`（此前缺失导致依赖它的
用例在创建引擎时就抛 ReferenceError）；`test-glass-incremental-mount.cjs` 适配
`refresh(records)` 签名。

## 已知未清

仓库里仍有历史遗留的失败用例（改动前后都失败，与本次无关）：见 `git log` 中
a00a1db 之后测试与实现漂移的部分（map cache / cache boundaries / quote CSS 等）。
