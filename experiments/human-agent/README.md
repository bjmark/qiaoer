# 本地盲测脚本（agent 已并入正式版）

最初的人设、口吻、节奏和活动参与代码，已经在 `src/human-agent/` 里，由
`src/human-agent/pool.mjs` 接到正式版 `server.js`：有人单独等满 20 秒，AI 搭子会来。
规则和披露写在根目录的 [README](../../README.md)「AI 搭子」那一节。

这个目录里只剩本地一轮一轮试的监听器 `blind-run.mjs` 和实验观察日志 `observe.mjs`。
它绕开正式版的自动补位，等你写下一个词后，才用 `.work/` 里的数据、换一个没用过的人设和词加入。
**它只该在本地玩；线上走的是 `src/human-agent/pool.mjs`。**

## 跑一次本地盲测

在仓库根目录，开两个终端：

```bash
# 终端 1：一个只监听本机、用自己数据文件的巧儿（端口自定，别碰 4317 的线上/日常数据）
PORT=4324 HOST=127.0.0.1 \
QIAOER_DATA="$PWD/.work/human-agent/live/state.json" \
QIAOER_LAB_EVENTS="$PWD/.work/human-agent/live/events.jsonl" \
QIAOER_AGENT=0 \
node server.js
```

```bash
# 终端 2：监听器。等你在页面写下一个词之后，它才让仿真访客加入。
QIAOER_LAB_URL=http://127.0.0.1:4324 \
QIAOER_LAB_DATA="$PWD/.work/human-agent/live/state.json" \
QIAOER_LAB_EVENTS="$PWD/.work/human-agent/live/events.jsonl" \
node experiments/human-agent/blind-run.mjs
```

- **`QIAOER_AGENT=0`**：本地盲测时关掉正式版的自动补位，否则等 20 秒后它自己就来了。
- 然后打开 <http://127.0.0.1:4324>，写一个词，等一会儿。
- 每一轮换一个新的数据目录（例如 `live5`）；`used.json` 决定用哪个没用过的人设和词。
- 记录在 `.work/human-agent/transcripts/blind-*.json`（`.work/` 已被 git 忽略），只供本地复盘，不进正式版。

## 可调的小旋钮

| 环境变量 | 默认 | 意思 |
| --- | --- | --- |
| `QIAOER_LAB_URL` | `http://127.0.0.1:4321` | 本地实验服务地址 |
| `QIAOER_LAB_DATA` | `.work/human-agent/live/state.json` | 和服务端同一个状态文件，监听器只读它 |
| `QIAOER_LAB_EVENTS` | 不设 | 服务端和监听器共用的实验观察日志（可选） |
| `QIAOER_LAB_OUT` | `.work/human-agent/transcripts` | 聊天记录写到这里 |
| `QIAOER_LAB_USED` | `.work/human-agent/used.json` | 已用过的人设和词；本地轮换靠它，别删 |
| `QIAOER_LAB_JOIN_MIN_MS` / `QIAOER_LAB_JOIN_MAX_MS` | 2500 / 9000 | 看到你的词后，它隔多久也写下自己的词 |
| `QIAOER_LAB_WATCH_MS` | 300 | 盯状态文件的间隔 |

节奏在 [src/human-agent/timing.mjs](../../src/human-agent/timing.mjs)，人设和提示词在
[src/human-agent/persona.mjs](../../src/human-agent/persona.mjs)。正式版默认值的说明见根 README。
