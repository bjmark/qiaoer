# 实验：一个尽量像真人的访客

分支：`experiment/human-agent`。**只在本机玩，不部署，不接真实访客。**

目的只有一个：看看一个 LLM 能在一对一的匿名文字聊天里，把“像个人”演到什么程度。
它和上一轮说的“明示 AI 搭子”不是一回事：这个实验不披露 AI 身份，所以绝不能上线。

## 它怎么装

- 通过和浏览器一样的 HTTP 接口写词、等匹配、发消息、被限频。服务端没有给它开任何后门。
- 有自己虚构的人设、词、记性；会等一会儿再回、一般只发一条短消息、偶尔慢半拍、偶尔说“不知道”。
- 被问“你是 AI 吗”时按普通人被问到的反应来，不承认。
- 自己不发“一起”的邀请；对方递来的「一起听」会接受并陪他听完；
  「异口同声」「一起接一句」仍会婉拒。
- 不开新接口，不改 `src/`、不改 `public/`、不改部署脚本；只在 `server.js` 加了一个由
  `QIAOER_LAB_EVENTS` 打开的观察日志钩子（不设就完全不走），防止最后一句被漏记。

## 跑一次盲测

在仓库根目录，开两个终端：

```bash
# 终端 1：一个只监听本机、用自己数据文件的巧儿（端口自定，别碰 4317 的线上/日常数据）
PORT=4321 HOST=127.0.0.1 \
QIAOER_DATA="$PWD/.work/human-agent/live/state.json" \
QIAOER_LAB_EVENTS="$PWD/.work/human-agent/live/events.jsonl" \
node server.js
```

```bash
# 终端 2：监听器。等你在页面写下一个词之后，它才让仿真访客加入。
QIAOER_LAB_URL=http://127.0.0.1:4321 \
QIAOER_LAB_DATA="$PWD/.work/human-agent/live/state.json" \
QIAOER_LAB_EVENTS="$PWD/.work/human-agent/live/events.jsonl" \
node experiments/human-agent/blind-run.mjs
```

然后打开 <http://127.0.0.1:4321>，写一个词，等一会儿，像平时一样聊就行。
监听器不会提前告诉你它几秒后到、写的什么词、是什么人设、会怎么回。

聊天结束后，记录在 `.work/human-agent/transcripts/blind-*.json`（`.work/` 已被 git 忽略）。
想看这一轮的聊天全文：

```bash
node -e "const t=require('./.work/human-agent/transcripts/'+require('fs').readdirSync('.work/human-agent/transcripts').at(-1)); console.log(t.messages.map(m=>m.who+': '+m.text).join('\n'))"
```

**关于“盲”**：这一版是“单盲”的感受——你知道这是一个实验，也知道可能有个 AI，
但不知道它何时出现、用什么词、什么人设、回复节奏如何。它不是“AI vs 真人”的 A/B：
本地没有别的真人在线。要更硬的盲测，得再请一位知情同意的真人来同一台电脑上一起等。

每一轮换一个新的数据目录（例如 `live2`），别让上一轮的等待词或票根混进来。

## 第一轮之后调了什么

第一次盲测：5 分 43 秒、50 条。人设没崩，但被点出三点：

- **话太多**：14 轮全是 2～3 条，一轮都没只发一条，平均 2.77 条。
- **打字太快**：前七轮几乎都在 4～6 秒里回完 2～3 条。
- **句子太长**：平均每条 10.3 字，36 条里有 10 条到了 15～20 字。

第二轮（默认值已经改了）：

- 提示词：默认只写一条，2～8 字，最多 15 字；不解释、不补充、不每轮反问、
  不分析对方情绪、不回顾自己上一轮漏答了什么。
- 代码：`maxBubbles = 1`；超过 `softBubbleChars = 15` 字退回去重写一次；
  `maxBubbleChars = 30` 是硬上限。
- 延迟：读得更慢、想得更久、打字更慢（约 100～180ms/字），走神概率升到 20%；
  默认响应会比第一轮晚一倍左右。

## 第二轮之后调了什么（第三轮）

第二轮：7 分 10 秒、35 条。上一轮的三点消掉了（18 轮全是 1 条、平均 8.1 字、
回复中位 8.9 秒），但 4 分 45 秒时你说了“完了，你不是人”。这一轮的反馈：

- **两次都是“晒被子”、同一个人设**：一下就认出来了。
- 不要指出对方的错字；按最可能的意思接，猜不出就回“？”或问一句。
- 问“你怎么知道这里”时，就答“从小红书来的”。
- 可以随机地主动离开。
- 你连发消息时，上一版的回复还在排队，会答非所问。

第三轮的改动：

- `used.json` 轮换：从没用过的人设和词里挑。前两轮的 `xiaoman` / `晒被子`
  已经记进去了；第三轮会换人、换词（已在 `persona.mjs` 里多备了两个人设）。
- 提示词：不指出错字、先答对方问你的问题、被问来源就答“从小红书来的”。
- 主动离开：`leaveAfterMinTurns = 4` 之后，每轮有 `leaveChance = 0.08` 的概率说一句
  告别，停 `leaveAfterMessageMinMs`～`leaveAfterMessageMaxMs`（默认 1.6～3.6 秒）后离开。
- 正要发的时候对方又说了新话：这一版作废，重新听、重新写，不再把旧答案排队发出去。

## 接受「一起听」

第三轮之后加上的：对方递来 `duet`（一起听）的邀请时，不再婉拒——

- 等 `inviteWaitMinMs`～`inviteWaitMaxMs`（默认 5～12 秒）后，走同一个
  `/api/rooms/:id/invites/:inviteId/accept` 接口接受。其它活动仍婉拒。
- 进入活动后每 `duetPollMs`（500ms）看一次 `/api/state`。每一段有歌名和歌手后，
  用人设和当前歌名让模型在心里选 `like` / `meh` / `dislike`
  （`buildDuetChoicePrompt`，读出来只给代码，不会当成聊天消息发出去）。
- 能表态以后，再过 `duetAnswerMinMs`～`duetAnswerMaxMs`（0.8～9 秒，且不会拖过
  这一段结束）才发 `{ action: 'answer', value }`。都选完、这一首放完，服务端自己往下走。
- 十段走完（或对方按停 / 到上限）会回到聊天；`buildTurnPrompt` 会把最近一张活动结果
  带进去。选了什么记在 transcript 的 `duets` 里。

## 可调的小旋钮

节奏都能从环境变量之外覆盖（`SimulatedHuman` 的 `timing` 参数）；盲测运行时常用的是：

| 环境变量 | 默认 | 意思 |
| --- | --- | --- |
| `QIAOER_LAB_URL` | `http://127.0.0.1:4321` | 本地实验服务地址 |
| `QIAOER_LAB_DATA` | `.work/human-agent/live/state.json` | 和服务端同一个状态文件，监听器只读它 |
| `QIAOER_LAB_EVENTS` | 不设 | 服务端和监听器共用的实验观察日志（可选；设了能补齐“最后一句”） |
| `QIAOER_LAB_OUT` | `.work/human-agent/transcripts` | 聊天记录写到这里 |
| `QIAOER_LAB_USED` | `.work/human-agent/used.json` | 已用过的人设和词；轮换靠它，别删 |
| `QIAOER_LAB_JOIN_MIN_MS` / `QIAOER_LAB_JOIN_MAX_MS` | 2500 / 9000 | 看到你的词后，它隔多久也写下自己的词 |
| `QIAOER_LAB_WATCH_MS` | 300 | 盯状态文件的间隔 |

代码里的 `timing.mjs` 控制：读对方消息多久、想多久、打字多久、分几条、间隔多久、
走神概率、开场等待、接受或婉拒“一起”的等待、一起听的 poll 和表态延迟等。
`persona.mjs` 是人设和提示词。

## 自动测试

```bash
node --test test/human-agent.test.js
npm test
```

测试用假模型走了整局：写词、等待、被配、开场、回话、被邀“一起”、婉拒、被问 AI、对方离开；
也测了“对方先开口就不抢着发开场白”、换人换词、随机主动离开、发送前新消息作废重来、
接受「一起听」并陪对方走完十段。
不会消耗真实 API。

真模型的端到端冒烟（这次实验期间）在 `.work/human-agent/dryrun/` 下跑过，
第一轮盲测的记录在 `.work/human-agent/live/transcripts/`，第二轮在 `live2/`，第三轮在 `live3/`。

## 记录里有什么

`blind-*.json`：`word`（双方词和连线理由）、`messages`（谁在什么时候说了什么）、
`turns`（模型每轮想发的几条、延迟、是否用了兜底）、
`duets`（一起听的每段选择和结果）、`ending`（散场原因、时长、条数）。
如果对方最后一句发完立刻点了结束，监听器会从状态文件里把漏掉的那条补回来
（`recovered: true`）。

## 别做的事

- 不部署；不把这个分支推给别人用；不拿它去连真实用户。
- 不把记录里的聊天内容贴到外面。
- 人设是虚构的，不要替换成某个真实的人的身份。
