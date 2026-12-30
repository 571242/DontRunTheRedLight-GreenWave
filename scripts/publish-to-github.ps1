param(
  [string]$RepoName = "DontRunTheRedLight-GreenWave",
  [string]$Owner = "571242",
  [string]$Proxy = "http://127.0.0.1:7897"
)

$ErrorActionPreference = "Stop"
$env:HTTP_PROXY = $Proxy
$env:HTTPS_PROXY = $Proxy
$env:NODE_USE_ENV_PROXY = "1"

Write-Host "Checking GitHub CLI auth..."
gh auth status

Write-Host "Creating public repo $Owner/$RepoName and pushing main..."
gh repo create "$Owner/$RepoName" --public --source . --remote origin --push --description "Standalone Green-Wave Tactical Routing & Racing Web Game for DontRunTheRedLight"

Write-Host "Enabling GitHub Pages (workflow mode)..."
try {
  gh api -X POST "repos/$Owner/$RepoName/pages" -f build_type="workflow" | Out-Null
} catch {
  Write-Warning "Pages API notice: $_"
}

Write-Host "Configuring GitHub Actions write & auto-PR permissions..."
gh api -X PUT "repos/$Owner/$RepoName/actions/permissions/workflow" -f default_workflow_permissions="write" -F can_approve_pull_request_reviews=true | Out-Null

$issues = @(
  @{ title = "[Master] 持续打磨绿波竞速单机体验：新关卡、新路况、视听手感与策略深度"; body = "长期主线：在不降低数学平衡门禁（test:balance）的前提下，持续新增高质量渐进关卡（Lv.5+）、丰富城市路况与赛璐璐雨夜视听细节，让每一关都真正考验起停节奏与绕路决策。" },
  @{ title = "[Lv.5] 设计「相位绿波大道」关卡：连穿 4 路口全绿波 vs 错拍崩盘"; body = "在 src/levels/ 新增 Lv.5 关卡：主干道 4 个连续信号灯精确错开绿波相位，保持巡航或轻滑控速可一路连绿甩开无人车；一旦刹停就会连续吃红灯，同时提供中段逃逸支路。必须通过 npm run test:balance。" },
  @{ title = "[Lv.6] 设计「潮汐动态拥堵」关卡：周期性堵车波峰与实时变道"; body = "利用 RoadEdge.dynamicJam 设计 Lv.6 关卡（局部视野 ~170m）：多条主路按周期轮流进入重度拥堵，迫使玩家在行进中读懂波峰趋势提前切入空闲通道。" },
  @{ title = "[Lv.7] 设计「单行老城迷宫」关卡：不可掉头窄巷与高架出口博弈"; body = "引入 bidirectional: false 单行道设计 Lv.7 高难迷雾关（视野 ~140m）：误入长红灯单行窄巷代价惨重，奖励果断读图与提前预选转向。" },
  @{ title = "[Lv.8] 设计「暴雨极限盲驾」终极急单：120m 近光探测 + 多重路况"; body = "设计 14+ 节点大型雨夜网格地图，视野收窄至 120m，融合施工、窄巷、高架、周期拥堵与长红灯，通过 test:balance 验证高策略收益。" },
  @{ title = "[UX] 结算弹窗增加「路线对比复盘小图」：玩家路线 vs 无人车 vs 理论最优线"; body = "在结算弹窗中绘制精简路网复盘图，用不同颜色高亮玩家实际路径、无人车路径与理论最优路径，并标出每次红灯刹停点，让玩家复盘秒懂为何快或慢。" },
  @{ title = "[UX] 预选转向时的「到达灯态预测提示」与绿波滑行辅助视觉"; body = "鼠标悬停或键盘预选下一个路口时，在视野内显示预计到达该路口时的绿/红灯状态与建议滑行提示，让 [Space] 控速卡绿波的手感更爽更直观。" },
  @{ title = "[Visual] 赛璐璐雨夜氛围升级：雨丝粒子、尾灯拖尾、湿地信号反光与速度线"; body = "强化《别闯红灯》冷峻科幻雨夜美学：在 Canvas 渲染中加入轻量化雨丝、出租车霓虹尾迹、红绿灯倒影光晕以及绿波连击时的动感反馈（保持 60 FPS 无卡顿）。" },
  @{ title = "[Meta] 本地生涯存档、星级评价与「零刹停全绿波」金牌挑战"; body = "使用 localStorage 保存每关最佳通关时间、胜负记录与「零红灯刹停」金牌徽章，并在关卡选择器中直观展示进度。" },
  @{ title = "[Mode] 新增「每日随机夜班」或「无尽连单」模式实验"; body = "基于现有物理引擎与平衡求解器，探索程序化生成并通过 evaluateLevelBalance() 实时过滤的高质量随机城市关卡模式！" }
)

Write-Host "Seeding 10 starter Issues..."
foreach ($item in $issues) {
  gh issue create --repo "$Owner/$RepoName" --title $item.title --body $item.body | Out-Null
}

Write-Host "Done publishing $Owner/$RepoName!"
