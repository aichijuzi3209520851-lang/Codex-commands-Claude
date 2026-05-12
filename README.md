# Codex-Claude Supervisor（新手详细版）

这是一个本地自动化工作流工具：  
让 **Claude Code（接 DeepSeek）负责写代码**，再由 **Codex（GPT-5.5）负责评审和把关**，按回合自动改进，直到达到质量门槛。

简单理解：
1. 你给任务
2. Claude 执行代码修改
3. Codex 评审是否通过
4. 不通过就继续下一轮
5. 通过后输出完整报告

---

## 这个工具适合谁

- 想用 DeepSeek 降低成本，但又希望代码质量更稳
- 想让“实现”和“评审”分工自动化
- 希望有可追踪的执行报告（每轮都留痕）

---

## 项目结构说明

```text
Codex-Claude/
├─ bin/
│  ├─ supervisor.mjs         # 主循环：Claude执行 -> Codex评审 -> 质量门禁
│  ├─ smoke.mjs              # 冒烟测试：快速检查工具链是否可用
│  └─ invoke-tool.ps1        # Windows下统一调用CLI并传参
├─ config/
│  └─ supervisor.config.json # 核心配置（模型、门禁、命令、环境变量）
├─ prompts/
│  └─ delegate-template.txt  # 发给Claude的任务模板
├─ plugins/
│  └─ codex-claude-supervisor/
│     ├─ commands/delegate-loop.md
│     ├─ scripts/run-loop.ps1
│     └─ .codex-plugin/plugin.json
├─ reports/                  # 每次执行自动生成的报告（建议不提交）
├─ package.json
└─ README.md
```

---

## 运行原理（先看懂再用）

`bin/supervisor.mjs` 每一轮都会做这些事：
1. 读取 `config/supervisor.config.json`
2. 组装任务提示词并调用 Claude CLI
3. （可选）执行 `commands.test` 和 `commands.lint`
4. 调用 Codex 执行代码评审
5. 根据 `qualityGate` 判断 PASS / FAIL
6. 失败则进入下一轮，直到达到 `maxIterations`
7. 输出 `reports/*-loop.md` 与每轮评审文件

---

## 环境准备（Windows）

请先确认以下命令可用：

```powershell
node -v
claude -v
codex -v
```

如果某条命令报“找不到”，先安装对应 CLI，并重开终端。

---

## 第一步：配置文件（非常重要）

打开：

`config/supervisor.config.json`

已提供 DeepSeek Anthropic 兼容地址，你只需要把 Key 改成自己的值：

```json
"env": {
  "ANTHROPIC_BASE_URL": "https://api.deepseek.com/anthropic",
  "ANTHROPIC_AUTH_TOKEN": "REPLACE_WITH_YOUR_DEEPSEEK_KEY"
}
```

说明：
- `codex.model` 默认是 `gpt-5.5`
- `qualityGate.maxFindingsToPass` 默认是 `0`（零容忍）

---

## 第二步：先跑冒烟测试

```powershell
cd D:\ABBB\Codex-Claude
npm run smoke
```

预期结果：
- 会分别测试 Claude、Codex、supervisor help
- 在 `reports/` 生成一份 `*-smoke.md`

---

## 第三步：执行一次完整监督循环

```powershell
cd D:\ABBB\Codex-Claude
node .\bin\supervisor.mjs --project "D:\你的项目路径" "在src/utils/date.ts实现日期格式化和日期差值函数，并补充单元测试"
```

常用参数：
- `--project` / `-P`：目标代码仓库（必须是 git 仓库）
- `--max-iterations` / `-N`：最多循环轮数（默认 3）

---

## 输出结果怎么看

运行后重点看 `reports/`：

- `*-loop.md`：整次任务的完整日志
- `*-iterX-codex-review.txt`：第 X 轮的 Codex 评审内容
- `*-smoke.md`：冒烟测试记录

终端会打印：
- `Result: PASS` 表示通过质量门禁
- `Result: FAIL` 表示达到最大轮数仍未通过

---

## 三个典型使用场景

1. 修 Bug  
示例任务：修复空指针、补测试、确认回归不破坏原功能。

2. 做小功能  
示例任务：新增一个 API 接口并补两条测试，更新注释。

3. 渐进重构  
示例任务：把某目录 JS 逐步迁移到 TS，每改一个文件就跑构建。

---

## 新手常见问题（排错清单）

1. `Not a git repo`  
原因：`--project` 不是 git 仓库。  
解决：先在目标目录执行 `git init`。

2. `claude: command not found` 或 `codex: command not found`  
原因：CLI 未安装或未进 PATH。  
解决：安装后重开终端再试。

3. Claude 返回不是 JSON（例如 parse error）  
原因：Key 错误、余额不足、服务暂时不可用。  
解决：先单独运行 Claude 命令验证连通性。

4. 冒烟通过但主循环失败  
原因：任务描述过于模糊，或目标项目本身有问题。  
解决：把任务写具体，包含约束、测试要求、验收标准。

5. 一直 FAIL 到最大轮数  
原因：质量门禁过严或任务太大。  
解决：拆小任务，或临时调高 `maxFindingsToPass` 后逐步收紧。

6. PowerShell 脚本执行受限  
原因：系统策略限制。  
解决：按公司安全规范调整执行策略，或使用允许脚本执行的终端环境。

7. 生成了报告但你看不懂  
解决：先看 `*-iterX-codex-review.txt` 的结论，再回看 `*-loop.md` 对应回合日志。

---

## 安全与提交建议

1. **不要提交真实 API Key 到 GitHub**  
建议把本地私密配置加入 `.gitignore`。

2. `reports/` 通常不需要入库  
它是运行产物，建议忽略，避免仓库噪音。

3. 在业务项目上使用前，建议先新建分支  
例如：`git checkout -b ai-experiment`

---

## 快速命令备忘

```powershell
# 冒烟测试
npm run smoke

# 跑监督循环（当前目录作为默认project）
node .\bin\supervisor.mjs "你的任务描述"

# 指定项目与轮次
node .\bin\supervisor.mjs -P "D:\my-project" -N 4 "你的任务描述"
```

---

如果你想继续增强这个工具，建议下一步做三件事：
1. 在 `commands.test` / `commands.lint` 填入真实命令
2. 给不同任务类型准备多套 `delegate-template`
3. 增加“失败自动降级策略”（如切换更细粒度任务）
