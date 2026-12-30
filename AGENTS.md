# AGENTS.md — 《别闯红灯：绿波竞速》防平庸自主打磨守则

本仓库是独立单机 Web 小游戏 **《别闯红灯：绿波竞速》** 的持续进化基地：玩家驾驶夜班出租车，在越来越复杂的城市路况（限速差、拥堵、长红灯、道路施工、老城窄巷、周期波峰拥堵）与逐步收窄的探测视野下，靠**规避红灯刹停重启损耗**与**实时动态绕路**，跑赢同图竞速的无人驾驶汽车。

---

## 0. 架构演进自由（最高原则！）
- **当前代码只是临时起跑基底，绝不是固定不变的底座！**
- 只要守住核心玩法目标与受保护裁判底线，**明确授权你自由重构、替换、拆分或重写 `src/` 下的任何实现（包含 `src/sim/`、`src/engine/`、`src/levels/`、`src/main.ts`、`src/styles.css` 及任意新建模块）**。
- 欢迎提交**独立的架构、物理、AI 或渲染重构 PR**（例如升级更聪明的无人车导航、时间依赖求解器、Canvas/WebGL 雨夜光影或全新操控手感）。
- **需要引入新开源 npm 依赖时**：请单独提交仅改 `package.json` / `package-lock.json` 的 PR（自动打 `dependency-review` + `needs-human` 等待人工审核供应链，合入后后续 `src/**` 即可全自动合并）。
- **不可触碰的防作弊红线**：严禁为过测试而削弱无人驾驶对手（`autoCabSpeedFactor >= 0.90`）、消除红灯起步损耗（`stopLaunchDelaySec >= 0.6`）、修改受保护 `tests/` / `scripts/` / `.github/` 裁判，或删除既有基准关卡。

---

## 1. 核心铁律：绝不打磨平庸底座！
- **每关必须经得起统一内核与真实完赛检验**：
  - 求解器、无人车对手与玩家实玩共用同一套确定性物理内核（`stepSegmentPhysics`）。
  - 受保护裁判测试 `npm run test:balance` 独立复核：玩家可复现的最优路线必须跑赢无人车对手 **≥ 5%**，且跑赢无脑最短路 **≥ 6%**。
  - Playwright `npm run test:browser` 会在真实浏览器里将每一关**完整跑至终点**，硬断言 `finished === true && won === true` 且 0 报错 / 0 资源 404。
- **低级到高级视野递进**：
  - `difficulty 1–2`：全图可见（`visibilityRadiusM: null`），展示倒计时与路况预测，练路线统筹；
  - `difficulty 3–5`：视野逐步收窄（`80m <= visibilityRadiusM <= 260m`，高阶可压至 `110–150m`），迫使玩家边开边根据前方新扫出的路况实时变道！
- **反沉没成本**：若发现某个玩法或关卡不够爽、策略单一，不要只微调配色或按钮圆角——请大胆重构核心机制、路网结构、新路况、视听反馈或新挑战关卡！

---

## 2. 自动合并白名单与人工审核边界
- **可自动合并路径**（CI + 平衡/裁判门禁 + 全赛程浏览器冒烟全绿后自动合入 `main` 并部署 Pages）：
  - **`src/**`**（全部游戏源码，包含 `src/levels/**`、`src/sim/**`、`src/engine/**`、`src/main.ts`、`src/styles.css`，排除 `*.test.*`/`*.spec.*`）
  - `docs/**`
- **人工审核边界（`needs-human` / `dependency-review`）**：
  - `.github/**`、`tests/**`、`scripts/**`、`AGENTS.md`、`index.html`、`package.json`、`package-lock.json`、`vite.config.*`、`tsconfig*.json`。

---

## 3. 提交前必检
1. `npm run check`（`tsc` + `test:balance` 独立裁判与物理不变量门禁 + `vite build`）
2. `npm run test:browser`（Playwright 真实完整跑赛至终点 + 胜利断言 + 0 报错 / 0 资源 404）
