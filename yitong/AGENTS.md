# AGENTS.md — 燚桐项目 Agent 行为约束

> 本文件是燚桐项目（仓库根 `G:\副业\仿校园小程序开发\project`，项目位于 `yitong/` 子目录）所有 agent（主代理 + 子代理）的**强制行为约束**。
> 进入项目第一件事：读本文件 → 运行 `/yitong-dev` skill 建立上下文。
> 主代理派发子代理时，**必须在 prompt 里要求子代理先读本文件**。

---

## 0. 项目速览

- **燚桐**：家教平台委托的校园生活小程序，三端（用户 / 商家 / 管理）+ 表白墙 / 树洞 / 兼职。
- **技术栈**：pnpm monorepo + NestJS + Prisma + PostgreSQL + Redis + 腾讯云 IM；用户端原生小程序；管理端 Vue3。
- **仓库**：https://github.com/Alenchenxi/yitong.git
- **规格文档**：飞书 Wiki「家教平台小程序」节点（只读沉淀，不写本地）。
- **过程文档**：本地 `docs/开发记录/`（改动记录 / 后台环境配置 / 分支开发计划 / 初始化记录）。

---

## 1. 工作流入口（强制）

- 任何开发任务先运行 `/yitong-dev` skill：读本地 `docs/` + 飞书全部子文档 + 确认 git 基线。
- 不读文档就动手 = 违规。
- 后续功能实现必须以 `docs/功能规划.md` 为当前产品功能基线；如果用户没有明确变更范围，不得继续按旧 MVP 范围补功能，也不得加入该文档明确不做的 AI、礼物/打赏、视频、实时语音房等能力。
- 后续 UI / 前端页面实现必须以 `docs/UI设计规范.md` 为设计基线：统一平台视觉，主色 `#F9C801`，不得给表白墙、树洞、兼职做独立频道配色。
- 后续开发排期和验收必须同步维护 `docs/任务规划.md`：每个任务只能标「已完成」或「待实现」；完成任务时必须同步更新任务状态，并在改动记录中写明对应任务 ID。

---

## 2. 基础设施保护（🔴 红线，违反即事故）

- **禁止 `docker compose down`**。需要停服务只用 `docker compose stop`（停容器、不删、数据保留）。
- **禁止 `docker compose down -v` / `docker volume rm` / `docker system prune`**——会删 postgres/redis 数据卷。
- **禁止改 `apps/server/.env`**（gitignored，含本地凭证）。新增环境变量改 `.env.example` 并告知用户去填 `.env`。
- **禁止改写已推送的 git 历史**（`git push --force`、rebase 已 push 的提交）。
- **禁止 `rm -rf` / 批量删除**项目文件，除非主代理明确授权且已确认范围。
- **测试子代理特别约束**：测完只 `kill` 自己起的 server 进程，**绝不操作 docker / git**。

> 起因：2026-07-06 测试子代理测完自作主张 `docker compose down` 删了 postgres 容器（所幸 named volume 保住数据）。此类操作永久禁止子代理执行。

---

## 3. 代码改动 → 改动记录（强制）

- **任何**代码 / 项目文件改动，同步在 `docs/开发记录/改动记录.md` **顶部**追加一条。
- 字段顺序固定（与现有条目一致）：发生时间 → 状态 → commit → 改动概要 → 新增/修改文件 → 完成的工作 → 潜在隐患 → 后续待做工作/方向。
- 状态先标 **「待检查」**，**绝不**直接写「已完成 / 已审查」。
- 格式必须与现有条目一致（用户多次强调）。

---

## 4. 测试门槛（不得自证）

- 功能完成（至少 typecheck 通过）后，用 **Agent 工具开空上下文子代理**独立测试：
  - 后端：`tsc --noEmit` + 端到端 smoke（mock 模式）+ 关键单测
  - 前端：`tsc --noEmit`（小程序 tsconfig）+ 微信开发者工具人工验证
- 主代理**不得自行声明「测试通过」**，以子代理报告为准。
- 失败 → 修复 → 重新开空上下文测试（循环，不得跳过）。

### 4.1 前端验收红线（强制）

- 任何用户端 / 管理端前端改动，在验收前必须先清理对应构建产物（以仓库实际输出为准，通常是 `apps/**/` 下生成的 `.js` / `.js.map`），再重新编译。
- `tsc --noEmit` 只代表类型检查通过，不能替代“删除旧产物 → 重新编译 → 复检产物”这一步。
- 源码脚本文件（例如 `scripts/*.js`）属于源码，不是构建产物，不能混同删除。
- 若项目存在多个前端输出目录，必须逐个目录按同样流程验收，不得只验收源码未覆盖的目录。

### 4.2 后端 Prisma 红线（强制）

- 任何后端 `prisma schema` / model / migration 变更，在验收前必须先重新生成 Prisma Client（例如 `npx prisma generate` 或仓库等价脚本），并确认生成结果与当前 schema 一致。
- `npx prisma migrate ...`、`nest build`、`tsc --noEmit` 都不等于重新生成 Prisma Client，不能拿来代替 `prisma generate`。
- 如果本次改动依赖生成后的 Prisma Client，必须在改动记录里写明已重新生成并复检；不能用旧 client 继续验收。

### 4.3 功能完成后的 main 合并与最终重编译红线（强制）

- 用户未明确要求“暂不合并 / 仅保留功能分支”时，功能完成且独立验收通过后，主代理必须直接按第 5 节流程 squash 合并并提交到 `main`，不得停在功能分支等待二次确认。
- 合并到 `main` 后，必须在主工作区再次清理本次前端对应的旧 `.js` / `.js.map` 构建产物，再从 `main` 重新编译并复检；功能 worktree 中的编译结果不能替代 `main` 的最终重编译。
- 若前端 `tsconfig` 默认配置了 `noEmit: true`，最终重编译必须显式覆盖为可输出模式（例如 `tsc -p <tsconfig> --noEmit false`）或使用仓库等价构建命令；仅执行 `tsc` / `tsc --noEmit` 不得记为已重新构建。
- 只有 `main` 上的清理重编译、产物完整性检查和必要 smoke 均通过，才可报告功能交付完成；随后再按授权执行推送，并按第 5.1 节清理 worktree。

### 4.4 后端部署 bundle 上传红线（强制）

- 如果本次功能修改需要重新部署后端，必须先按第 4.3 节和第 5 节完成独立验收、squash 合并及 `main` 提交，并在主工作区完成最终验收；不得从功能 worktree 或未合并分支生成部署包。

- 合并后的 `main` 必须重新生成完整历史 bundle，禁止复用旧 `yitong-main.bundle`。**bundle 固定生成在仓库子目录内 `yitong/yitong-main.bundle`**（`yitong/.gitignore` 已忽略 `*.bundle`，不得生成到仓库外如 `project/` 根；每次生成覆盖同一文件，不遗留多版本）——在 `yitong/` 目录内执行：

  ```bash
  git bundle create yitong-main.bundle main
  git bundle verify yitong-main.bundle
  git bundle list-heads yitong-main.bundle
  ```

- `git bundle verify` 必须通过，且 `git bundle list-heads yitong-main.bundle` 中的 `refs/heads/main` 必须与当前 `git rev-parse main` 完全一致。

- 校验通过后，必须执行以下命令将 bundle 上传到服务器（部署根 `/home/yitongxiaoyuanyun/yitong/`，2026-10-08 起随 9-30 仓库目录迁移切换；官方脚本 `PROJECT_DIR` 默认值已同步）：

  ```bash
  scp yitong-main.bundle root@121.40.26.41:/home/yitongxiaoyuanyun/yitong/
  ```

- 只有 `scp` 退出码为 0 才可报告后端部署包交付完成。上传失败时必须保留本地 bundle、报告失败原因并重试或等待用户处理，不得把“已生成”写成“已上传”。

- 服务器布局与部署细节见 `docs/开发记录/部署.md`「生产服务器布局」一节。

- 不需要重新部署后端的纯前端或文档修改不触发本条。

---

## 5. 提交与合并（trunk-based）

- **每个开发任务必须在独立 git worktree 中进行，禁止只在主工作区 `git checkout -b` 切分支**：多个分支 / 多 agent 会同时开发，共用一个工作目录会互相覆盖、漏提交。开 worktree：`git worktree add <路径> -b feat/<scope>`（scope 取模块名）；Claude Code agent 用 `EnterWorktree` 工具（在 `.claude/worktrees/` 下建隔离副本）。
- 合并前：改动记录状态 = **已审查**，typecheck + smoke + 单测全过。
- 合并：主工作区 `git checkout main && git merge --squash feat/<x> && git commit`（squash 并入后该 worktree 分支可 `git worktree remove` 清理）。
- Conventional Commits：`feat(<scope>): 中文 subject`；**提交信息（subject + body）以中文为主，不得全英文**（技术术语如 tabBar/shell/Prisma 可保留英文，但整体须中文可读），结尾 `Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>`。
- `git push origin main` 本机常超时（errno 10054 / Timed out），多重试 3-5 次；仍失败告知用户手动 `! git push origin main`。
- 若 main 已前进，合并前先在 worktree 内 `git rebase main`。

### 5.1 worktree 清理清单（强制，缺一步视为未完成）

squash merge 到 main 并 push 成功后，必须依次执行以下步骤，**不得跳过任何一步**：

1. **杀掉 worktree 内启动的后台进程**（node / nest / tsc / pnpm dev / smoke server 等）：`pkill -f "<worktree路径>"` 或 `taskkill //F //PID <pid>`；确认端口已释放（`netstat -ano | grep <port>`）。
2. **`git worktree remove <路径>`**（优先）—— 同时清理 git 元数据和工作目录。如果报 `Invalid argument`（Windows 常见，工作目录有未提交改动），改用 `git worktree remove --force <路径>`。
3. **`git branch -D <分支名>`**：remove 通常自动删分支；若残留（如 `--force` 跳过），手动删。
4. **删除 .env 副本**：如果在 worktree 内复制了 `.env` 用于本地测试（worktree 根的 `.env` 或 `apps/server/.env`），**必须删除该副本**，避免残留凭证或过期配置。注意：worktree remove 会自动清空已跟踪文件，但 `.env` 在 `.gitignore` 中，remove 不会删它；删整个 worktree 目录前确认 `.env` 已清理。
5. **验证清理**：`git worktree list` 不再出现该 worktree；`.claude/worktrees/<name>` 物理目录不存在。

> 起因：2026-08-11 用户发现 `.claude/worktrees/square-hybrid-impl` 残留目录（含完整 node_modules/ 和 .env 副本），worktree 已从 git 移除但目录未清理——原因是 `git worktree remove --force` 删了 git 元数据但留下 node_modules（文件被残留 server 进程锁住），且 .env 副本未被清理。此后本条作为 §5 子条款强制执行。

---

## 6. 文档落点

- **规划 / 规格类**（产品概述 / 技术栈 / 项目结构 / 开发规范 / API设计规范 / 数据模型 / 路线图 / 功能模块设计）→ 只落飞书，不写本地。
- **开发过程类**（改动记录 / 后台环境配置 / 分支开发计划 / 初始化记录 / 本文件）→ 本地。
- 飞书建长文档：Write 临时 .md → `lark-cli drive +import` → `wiki +move` → 删临时文件。

---

## 7. 技术红线（不可破）

- **树洞匿名**：anonToken 不得含真实 uid；树洞表（`AnonymousPost` 等）0 处真实 uid（仅 `AnonymousProfile` 后台可追溯）。
- **支付金额**：服务端按 `PricingConfig` 算，**不信前端传入金额**。
- **内容安全**：发帖 / 评论内联 `checkText` / `checkImage`，命中抛 `90002`。

---

## 8. 常见坑速查

- **mock 策略**：缺 WX / COS / TIM / 支付凭证时 dev 走 mock、prod 抛 `90003`（沿用 auth/common）。
- **mock 登录 code 前 8 字符即 openid**：dev mock code2session 取 code 前 8 位当 openid（`mock_${code.slice(0, 8)}`，auth.service.ts）——多用户 smoke 的不同用户 code 必须在前 8 字符内可区分（如 `r4a-user-aaaa` / `r4b-user-bbbb`），`smoketest-r4a/r4b` 这类前缀相同的会撞成同一用户；凭证齐全或 production 不走 mock（prod 缺凭证抛 10004 fail-closed）。
- **Prisma enum**：值必须每行一个；schema 改动跑 `npx prisma migrate dev --name <x>`，必要时 `npx prisma db seed`。
- **Prisma schema / client**：只要 `schema.prisma`、model、migration、enum 有变更，验收前必须先重新生成 Prisma Client（例如 `npx prisma generate`），再继续 typecheck / smoke / 构建复检；不能把旧 client 当作新结果。
- **pnpm**：从项目根 `pnpm -C "G:/副业/仿校园小程序开发/project/yitong" --filter @yitong/server ...`（filter 从错误 cwd 会报 No projects matched）。
- **server tsconfig**：`types:["node"]` + `noUncheckedIndexedAccess` → 用 `import type { File } from 'multer'` 而非全局 `Express.Multer.File`；数组/对象下标防 undefined。
- **小程序 tsconfig**：`types:["miniprogram-api-typings"]`，`Page`/`Component` 用 catchtap 阻止冒泡。
- **前端构建产物**：前端验收必须检查构建输出中的 `.js` / `.js.map` 是否已按改动重新生成；只跑 `tsc --noEmit` 不算完成。
- **响应/异常**：路由前缀 `/api/v1`；成功 `ok(data)`；业务异常 `BizException(code,msg,status)`；错误码段见飞书《API设计规范》§3。
- **内容安全 v2 必传 openid**：msgSecCheck v2 要求真实用户 openid，传空/缺失会被微信以业务 errcode 拒绝 → 生产 fail-closed 抛 90003「内容安全服务不可用」（2026-11-11 活动发布踩坑，dev mock 跳过审核导致仅在生产暴露）。**任何 `moderation.checkText/checkImage` 调用必须先取 `user.openid` 再传入**（参考 confession/treehole/chat/activity 各调用点的 `findUnique({select:{openid:true}})` 模式）；新增内容发布类接口时自查此项。
- **WXML 表达式限制**：WXML 模板不支持方法调用（`.indexOf()`/`.map()` 等）与数组/对象字面量（`|| []`），且 **tsc 查不出模板语法错误**——数组判断走内联 WXS 助手（参考 `pages/activity/enroll/index.wxml` 的 `arr.has`/`arr.len` 模式）；新页面/组件交付前必须微信开发者工具实际编译一次，不能只看 tsc。
- **原生 input 层级穿透 fixed 底栏**：`input`/`textarea` 是原生组件（开发者工具/Windows 无同层渲染），**占位文字与已输入内容**滚动经过底栏后方都会穿透显示在底栏上方。历史三轮踩坑（2026-11-11/12/19 活动发布页）：`cover-view` 底栏在工具模拟器中压不过原生输入控件、自绘 placeholder 只消除空框占位（已输入内容仍穿透）、fixed + padding-bottom 避让只挡静态遮挡——**三者均不能根治**。**含底部固定操作栏的页面，强制用几何隔离骨架**：`.page` 纵向 flex + `height:100vh`，内容区收进 `<scroll-view scroll-y class="page-body">`（flex:1）内滚，底栏普通布局（**不用 fixed**）常驻底部——内容与底栏几何上永不重叠，任何原生层级行为都无法穿透（参考 `pages/activity/publish/index.{wxml,wxss}`）。次级注意：①此布局下 `onPageScroll`/`wx.pageScrollTo` 失效，需滚动控制时用 scroll-view 的 `bindscroll`/`scroll-top`；②自绘 placeholder（input 去 placeholder 属性 + absolute view 占位，注意 `pointer-events:none`）可作真机老基础库的补充；③键盘弹起行为需真机回归。
- **GitHub 推送**：本机常超时，多重试；不要因为 push 失败就改历史。

---

## 9. 分支与多 agent 协同

- **多 agent / 多分支并行 = 各自独立 worktree**：每个 agent / 任务一个 worktree，互不共用工作目录；绝不在同一 worktree 里同时切两个分支改代码（这是第 5 节硬性要求的直接原因）。
- 分支划分、合并波次、跨分支契约见 `docs/开发记录/分支开发计划.md`。
- 多 agent 并行：各管各的模块；`schema.prisma` 各加自己的 model；`app.module.ts` / `改动记录.md` 合并取并集；冲突按分支计划协议处理。
- worktree 并发注意：各 worktree 共享同一 `.git`，`prisma migrate` / `pnpm install` 等会持锁或改 lockfile 的操作不要多个 worktree 同时跑；`改动记录.md` 合并取并集、不互相覆盖。

---

## 10. 子代理特别约束（主代理派发时须写入 prompt）

1. 先读本 `AGENTS.md`。
2. 默认**只读 + 跑测试**，不得 `git commit` / `git push` / `docker compose down` / 改 `.env`，除非主代理明确授权。
3. 只报告事实（通过 / 失败 + 命令输出证据），**不做合并 / 提交决策**。
4. 测试起 server 用 `npx nest start`，测完 `kill` 进程；**不碰 docker、不碰 git**。
5. 不确定就停下问主代理，不要自作主张。
6. **测试数据清理（强制）**：测试过程中**子代理插入的所有测试数据**（prisma.create / SQL INSERT / API POST 创建的记录），**测试完毕必须清理**（deleteMany / DELETE SQL / API DELETE / seed 重置），不留任何残留。覆盖范围至少包括：
   - 业务流水：User / Post / Comment / AnonymousProfile / AnonymousPost / ChatMatch / ChatMessage / JobPost / JobApplication / PaymentOrder / Notification 等
   - 配置类：AnonTag / HotSearch / SearchHistory / PricingConfig / AdminUser 等（即使 seed 也会重建，测试中手工插入的脏词也必须清）
   - 副作用类：触发的搜索行为写入 `search_histories`、点赞 / 评论 / 关注等计数（库内 likeCount / followerCount 等需在删除主记录前先归零或级联删除）
   - 文件类：测试中上传到 COS / 本地的图片 / 文件，删记录的同时删文件
7. **清理后必须自验证**：用 prisma client / SQL 复查目标表，确认测试数据已不存在；自验证通过后再报告「清理完成」。
8. **清理失败必须上报**：若因 FK 约束、级联失败等导致部分记录未清，**不得静默跳过**——列出失败项 + 原因，请求主代理决策（人工 SQL 清理 / 改 schema 级联 / 接受残留）。
9. **报告格式**：测试报告必须包含独立的「清理清单」一节，逐项列出 `表名 / 操作 / 涉及行数 / 验证结果`；缺这一节视为测试未完成。

> 起因：2026-07-28 用户发现树洞心情 chips 有 `ok / 优e25ozm / 优trrsra / t07w3nzc3t7` 4 条非 seed 脏数据 + `pricing_config.D30` 被改 120 + `hot_searches` 有 `kw_xxxxxxxx` 测试残留，排查溯源为此前某轮测试子代理未清理数据库。本次明确写入强制约束并要求清理报告入测试产出。

## 开发任务规划流程

接到开发需求时，主 agent 按三段执行，禁止跳过第一段：

### 第一段：调研（派 mp-planner-scan）

- 明确功能目标
- 划定调研范围（具体目录，不许写"整个项目"）
- 拿到调研报告

### 第二段：决策（固定使用 glm-5.3 模型执行，不受当前会话模型影响）

- 第二段决策**必须使用 `glm-5.3` 模型**完成，与主会话当前模型无关（当前会话即使是 deepseek 等其他模型也不得改变）：主会话若是 glm-5.3 则由主 agent 自己执行；若不是，先切换/派 glm-5.3 模型执行第二段（主会话 `/model` 切到 glm-5.3，或派 `model: glm-5.3` 的子代理），不得用当前会话模型替代
- 第二段可结合调研报告做取舍与拍板，不派开发子 agent 写代码

基于调研报告，输出开发计划，格式如下：

## 阶段划分

每个阶段包含：目标 / 涉及文件 / 接口约定 / 验收标准

## 并行策略

- 可并行的阶段（改不同目录）
- 必须串行的阶段（有依赖或改同一文件）

## 风险点

列出可能踩坑的地方，特别是分包边界、页面栈、setData 性能

### 第三段：派工（派开发子 agent）

每个阶段派一个开发子 agent，prompt 中只传该阶段的计划，不传调研报告全文

## 规划阶段的硬约束

- 主 agent 在规划阶段禁止直接 Read 业务代码文件，调研工作全部交给 mp-planner-scan
- 调研报告只保留摘要，不进入主 agent 上下文的长期历史
- 阶段计划写入 .claude/scratch/plan-<日期>.md，派工时引用文件路径而非内联
- 输出计划时禁止复述调研报告内容，直接引用结论
- 计划文件写入 .claude/scratch/，主会话只保留文件路径

## 开发派工流程

### 派工前

1. 主 agent 先确认阶段计划已写入 .claude/scratch/plan-<日期>.md
2. 检查该阶段涉及的文件是否与其他进行中的任务重叠
3. 有重叠则串行，无重叠才并行

### 派工 prompt 模板

@mp-page-dev 执行 .claude/scratch/plan-<日期>.md 的阶段<N>。
授权目录：<具体目录路径>
接口约定见计划文件的「接口约定」章节。
完成后返回修改清单和需要主 agent 处理的事项。
报告只写结论和文件路径，禁止粘贴代码片段。

> 派工 prompt 只说「读取 .claude/scratch/plan-xxx.md 后执行第 N 阶段」，**禁止把计划内容直接塞进 prompt**（所有 agent 读同一计划文件，共享同一个缓存前缀）；prompt 末尾必须原样带上「报告只写结论和文件路径，禁止粘贴代码片段。」这句硬约束。

### 并行规则

- 同一批最多并行 3 个开发 agent
- 每个 agent 的授权目录必须完全不重叠
- 涉及公共文件（app.json / app.wxss / utils/*）的阶段必须串行，由主 agent 自己改
- 禁止并行派两个 agent 改同一个目录

### 收工后

1. 主 agent 汇总所有 agent 的「需要主 agent 处理」清单
2. 统一修改公共文件
3. 跑一次完整构建
4. 派 mp-reviewer-scan 审查本次改动
5. 把审查结果 + 独立测试结果一并交 mp-reviewer-judge 介入分级（必须修 P0 / 建议修 P1 / 暂不处理 P2）；**返工项（返工后的代码）同样必须过 mp-reviewer-judge 分级**，重点复核每条返工项是否真正到位、是否存在 P0 级交互问题
6. 有必须修项（尤其 P0 级交互问题）→ 退回原实现子代理修复 → 修完**再跑一轮 smoke**（静态 smoke + 小程序全量重编 + 必要的端到端复测），复检结果再报 mp-reviewer-judge 确认
7. **合并门槛**：独立测试通过 + mp-reviewer-judge 确认无遗留 P0/P1（或已修复且复检通过）之后，才可进入第 5 节 squash 合并 main / 推送流程；未过 judge 分级前禁止合并、禁止推送
