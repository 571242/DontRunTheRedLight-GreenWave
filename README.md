# 别闯红灯 · 绿波竞速 (DontRunTheRedLight · GreenWave)

> 面向独立游戏《别闯红灯》核心驾驶博弈机制的**纯单机 Web 策略竞速小游戏**。  
> 核心乐趣：**红灯刹停再起步的数秒加速损耗** × **复杂路况差异（高架/常规/窄巷/施工/拥堵/长红灯）** × **随关卡等级收窄的动态迷雾视野** × **同图竞速的无人驾驶 AI 对手**。

## 本地运行与数学平衡自检

```bash
npm install
npm run dev          # 本地试玩 (http://localhost:5174)
npm run check        # TypeScript + 自动化数学平衡门禁 (test:balance) + 生产构建
npm run test:browser # Playwright 无头浏览器渲染 + 自动最优线跑图冒烟
```

## 防平庸机制

每一张放入 `src/levels/l*.ts` 的关卡都会被 [solver.ts](src/sim/solver.ts) 和 [level-balance.test.ts](tests/level-balance.test.ts) 自动验证：
- 理论最优路线必须跑赢无人驾驶对手至少 **5%**；
- 战术绕路 / 绿波控速必须跑赢无脑最短路至少 **6%**；
- 等级 3 及以上必须启用局部迷雾视野（`visibilityRadiusM <= 260m`）。
