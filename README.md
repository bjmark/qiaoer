# 巧儿 · 碰巧了

> 你脑袋里冒出一个词，此刻另一个人的脑袋里也冒出一个。
> 巧儿用 AI 挑出最“巧”的一对，给你们开一扇门，十分钟没人说话就散场。

一个手机优先的小网站。不用注册、不署名，写下一个词或一句话，巧儿从**此刻也在等**的人里选一个最“巧”的搭子，先告诉你们为什么连在一起，然后开聊。

界面是「素笺留白」：米纸、淡青、宋体，细细的线、大片留白，和一盏慢慢转的圆。安静、清新，像在纸上写了两个字，等一个恰好的人。

![手机上的巧儿](screenshots/01-idle-mobile.png)

## 跑起来

需要 Node.js 22 或更新版本。**没有第三方依赖**，不用 `npm install`。

```bash
cd "/Users/mark/Documents/巧儿"
node server.js
# 或者
npm start
```

也可以双击 [start.command](start.command)，它会开服务并打开浏览器。

启动后终端会打印：

- 本机：`http://127.0.0.1:4317`
- 同 Wi-Fi 的手机：`http://<这台电脑的局域网 IP>:4317`

默认端口是 `4317`；改了 `PORT` 就用相应的地址。手机和电脑连同一个 Wi-Fi，直接输地址就能玩。

## 已经上线

- 地址：<https://wenqing.online/qiaoer/>
- 部署：`./deploy/deploy.sh`（参考军棋的部署脚本）

上线方式是子路径：nginx 在 `location ^~ /qiaoer/` 里剥掉 `/qiaoer` 前缀，转给本机 `127.0.0.1:8010` 的 Node 服务；systemd 单元叫 `qiaoer.service`。改 nginx 配置前会先备份。

- 文件在 `/var/www/qiaoer`；rsync 用 `--delete`，但明确排除了 `.data`，所以线上等待中的词和房间不会被部署覆盖。
- 线上密钥单独放在 `/etc/qiaoer/qiaoer.env`（权限 600，`DEEPSEEK_API_KEY`），第一次部署时从这台服务器已有的 `word_explorer/.env` 复制，之后重新部署不会覆盖它。
- 前端资源、接口、manifest 都是相对路径（`./style.css`、`api/state` 等），这样在 `/qiaoer/` 子路径下才能正常工作。以后改前端时不要再写成 `/api/...` 这种根路径。
- 部署后还开着的旧页面会自动刷新：`index.html` 的 `data-build` 和 `/api/state`、`/api/health` 里的 `build` 是同一份前端指纹（`publicBuildId()`），对不上时客户端调用 `reloadForNewBuild()`。这样新加的活动不会被旧版脚本错画成上一种。
- 冒烟检查：`curl https://wenqing.online/qiaoer/api/health` 应返回 `{"ok":true,"aiConfigured":true,...}`。

## 现在长什么样

| 入口 | 把两个词连起来 | 聊起来 |
| --- | --- | --- |
| ![入口](screenshots/01-idle-mobile.png) | ![连线](screenshots/04-room-a-matched.png) | ![聊天](screenshots/08-room-a-two-messages.png) |

还有：[等待](screenshots/03-waiting-mobile.png) · [怎么玩](screenshots/02-how-mobile.png) · [房间菜单](screenshots/09-room-menu-mobile.png) · [散场](screenshots/11-ended-a-mobile.png) · [桌面视口](screenshots/14-idle-desktop.png) · [十分钟到了](screenshots/15-timeout-ended-mobile.png)。

一起做事的时候：[选一个活动](screenshots/activity/01-activity-picker.png) · [收到邀请](screenshots/activity/03-invite-received-b.png) · [一起听](screenshots/activity/05-listening-a.png) · [听完了](screenshots/activity/08-result-a.png) · [中途按停](screenshots/activity/14-stopped-result-a.png) · [异口同声翻开](screenshots/activity-text/04-unison-reveal-a.png) · [一起接一句](screenshots/activity-text/07-relay-story-b.png)。

聊天页会用 `window.visualViewport` 同步可见视口的高度和偏移，让输入框始终停在手机软键盘上方；`viewport` 里还声明了 `interactive-widget=resizes-content`，给 Android Chrome 做兜底。

## 玩法（也就是规则）

1. **写下一个词或一句话**：最多 80 字。不用注册，匿名身份只是浏览器 `localStorage` 里的一串随机数。
2. **只在“此刻”里找**：一个词在池子里最多等 10 分钟；页面会轮询“还在场”，最近 45 秒没报到的人暂时不参与匹配。
3. **最“巧”，不只是最像**：AI 从在场候选里挑一个，偏好“近得有理、远得出奇”的联系——能拼成菜名、典故、歌名、地名等现成名字的优先，太直白的同类词略逊。随后 AI 写一句 20~45 字左右的连心理由。
4. **相遇**：两边同时看到对方的词和连线理由，以及“像 / 不太像”两个快捷回复。配对成功的两个词立刻从池子里撤下。
5. **十分钟的安静**：两个人都不发消息，满 10 分钟就自动散场。任何一条消息都会把倒计时拨回 10 分钟。点右上角 `···` 可以提前结束或举报。
6. **散场即删**：房间和聊天正文一起删掉；只留下一张 10 分钟后就消失的“票根”：两个词、连线理由、聊了几句、待了多久。**聊天正文不进票根。**
7. **一起做点事**：聊天输入框左边有一个「一起」。一方递出邀请，对方接受才真正开始；有些事比一句「你好」更容易让人开口。

补充数据规则：

| 数据 | 活得久一点的原因 |
| --- | --- |
| 正在等的词、进行中的聊天 | 存在 `.data/state.json`（权限 600），服务重启后能接着进行；到点即删。 |
| 散场票根 | 保留 10 分钟，然后删除。 |
| 举报记录（举报人/被举报人的匿名 id + 最后一条消息） | 存在同机 `.data/state.json`，最多 200 条、最多 7 天，只给这台机器的主人看。 |
| IP 地址 | 只用于内存里的限频，不写入状态文件。 |

## AI 搭子

有时候，池子里只有你一个人在等。你写下一个词、**单独等满 20 秒**之后，巧儿会请一位
**AI 搭子**来陪你。它和浏览器里的真人走同一套 HTTP 接口、匹配、房间和活动规则；
只在「此刻恰好只有一个真人在等」、而且还有空位时出现；默认最多 3 位同时在线。

- 默认开启；`QIAOER_AGENT=0` 关掉，`QIAOER_AGENT_WAIT_MS` 改等待多久（默认 20000，最少 1000），
  `QIAOER_AGENT_MAX` 改同时在线上限（默认 3）。
- **怎么玩里明说**“巧儿里有时会有 AI 搭子来陪你”，但房间里不挂标——这是有意的盲测。
- 被问“你是 AI 吗”时：先可以反问“你是怎么看出来的？”；只要对方给了理由（哪怕只是“感觉”），
  就承认“我是巧儿的 AI 搭子，不是真人”；再问第二遍就直接承认。提示词在
  [src/human-agent/persona.mjs](src/human-agent/persona.mjs)。
- 它会短句、慢回、偶尔走神、可以随机自己先走；会接受「一起听」并陪完十段，
  「异口同声」「一起接一句」仍婉拒；自己不发邀请。
- 同一个匿名 id 不连着碰见同一个人设，同一个词也不会立刻重复。人设是虚构的。
- 和 AI 搭子聊天时，消息会发给 AI 模型生成回复（「怎么玩」里写明了）。
  它的话不是真人建议；聊天正文不落盘，日志也不打印内容。

## 一起做点事

「一起」是一套通用的房间活动入口，不是只给一起听准备的按钮：

- **邀请是房间里的一张卡**：一方递出后，对方看到一张说明清楚的邀请卡。可以接受、婉拒；发起人可以收回；一分钟没有回应会自动过期。两个人都递了邀请时，接受哪张，另一张自动作废。
- **同一房间同一时间只做一件事**：接受后进入活动；活动期间巧儿的十分钟安静倒计时暂停，结束、按停或到硬上限后重新给十分钟。谁中途按停，两个人都回到原来的聊天。
- **结束后留一张结果卡**：活动结果跟着聊天留在房间里，散场时和房间一起删掉。没有永久的音乐口味档案，也不写匹配度评分。
- **扩展在活动定义里**：新增一处“一起”的活动，只要写一个活动定义并在 `src/activities/index.js` 登记。约定在 `src/activities/registry.js` 顶部：开始、按时间推进、处理双方动作、给每个人看什么、结束后写一张结果卡。邀请流程、房间身份、倒计时和结果卡都不用重写。服务端只认登记过的活动 id，活动类型不是用户随便填的。

现在「一起」里有三件事：

- **一起听**：各听十段，每段最长三十秒；听到第十秒可以选喜欢、不喜欢、没感觉，对方马上看见；双方都不喜欢就跳到下一首。听完回到聊天，只列出两个人都说了喜欢的歌，不写“同频百分比”。音源是文青小站 `/duet/` 同一份曲库快照（`src/activities/duet-pool.json`），试听来自 iTunes。
- **异口同声**：同一道题，各自悄悄写一个词或一句话，对方写什么翻开前看不到；两个人都写好后一起翻开，再一起看彼此的答案。五道题，不评对错；每题九十秒没写也会翻开，翻开后可一起点下一题。结果卡里留两组答案和某几题“写的一样”的小巧合。
- **一起接一句**：巧儿给一个开头，两个人轮流接，一人一句，三十字以内，写满六句收尾。轮到谁由服务端管，客户端不能抢着替对方写；结束时把开头和每一句一起留在聊天里。

这些活动的状态都会随房间写进状态文件。刷新页面能接回当前这一幕，服务重启后也能接着来；每个活动都有硬上限，不会永远占着房间。

## 几点来（预约）

首页顶上那条「几点来」是一条可以横滑的时间条。**有人约了才有一条**：没人约的时候它是空的，只写一句「还没人约，来当第一个」。

- 只能约**未来 24 小时内**、**至少 1 分钟后**的时间，按**十分钟**一格（`:00`…`:50`）。
- 一个浏览器一票：点别的时间是挪票，再点自己那格（或「取消」）是撤掉；人数按 sid 去重，不露别人的 sid。
- 到点后的五分钟里，那一格会亮起来，并提示「到点了，写个词吧」——不替你写词，还得自己动笔。
- 过了宽限期就悄悄消失，不留历史。存在 `state.json` 的 `appointments` 里，重启不丢。
- 接口：`POST api/appointments`（`{ at }`）、`POST api/appointments/cancel`；`/api/state` 的 `appointments` 是 `[{ at, inMs, count, mine }]`。

## AI 怎么配

默认会读当前这台机器的 DSH 登录态：`~/.dsh/.credentials.yaml` 里 `deepseek-account-platform/default` 的 token，调 DeepSeek 的 Anthropic Messages 接口（默认模型 `deepseek-flash`）。凭据只在内存里使用，不写进仓库，也不出现在日志里。

需要换凭据时用环境变量：

| 变量 | 默认值 | 意思 |
| --- | --- | --- |
| `QIAOER_AI_TOKEN` | 读 DSH 登录态 | 作为 `x-dsh-auth-token` 发送的账号 token |
| `QIAOER_API_KEY` / `DEEPSEEK_API_KEY` | 无 | 普通 DeepSeek API key（两者都设时 `QIAOER_API_KEY` 优先） |
| `QIAOER_MODEL` | `deepseek-flash` | 模型名 |
| `QIAOER_AI_URL` | `https://api.deepseek.com/anthropic/v1/messages` | 完整请求地址 |
| `QIAOER_DATA` | `.data/state.json` | 数据文件路径 |
| `PORT` / `HOST` | `4317` / `0.0.0.0` | 监听地址；`0.0.0.0` 才能让同 Wi-Fi 的手机访问 |
| `TRUST_PROXY` | 不启用 | 在反向代理后面时设 `1`，才会信 `X-Forwarded-For` |
| `QIAOER_AGENT` | 默认开启 | 设为 `0` / `false` 关掉 AI 搭子 |
| `QIAOER_AGENT_WAIT_MS` | `20000` | 一个人单独等多久后，AI 搭子会来（最少 1000 毫秒） |
| `QIAOER_AGENT_MAX` | `3` | 同一时间最多几位 AI 搭子在线 |
| `QIAOER_WAIT_MS`、`QIAOER_IDLE_MS`、`QIAOER_PRESENCE_MS` | 10 分钟 / 10 分钟 / 45 秒 | 给验收和演示用的小旋钮（最少 1000 毫秒） |

邀请默认等 60 秒；一起听默认是 5 秒倒计时、30 秒一段、第 10 秒可表态。给验收用的快进旋钮有 `QIAOER_INVITE_MS`、`QIAOER_DUET_COUNTDOWN_MS`、`QIAOER_DUET_CLIP_MS`、`QIAOER_DUET_CHOICES_MS`、`QIAOER_DUET_LEAD_MS`、`QIAOER_DUET_SKIP_MS`、`QIAOER_DUET_ADVANCE_MS`、`QIAOER_DUET_MAX_MS`；异口同声有 `QIAOER_UNISON_ANSWER_MS`、`QIAOER_UNISON_REVEAL_MS`、`QIAOER_UNISON_MAX_MS`，一起接一句有 `QIAOER_RELAY_MAX_MS`；预约有 `QIAOER_APPOINTMENT_SLOT_MS`、`QIAOER_APPOINTMENT_LEAD_MS`、`QIAOER_APPOINTMENT_WINDOW_MS`、`QIAOER_APPOINTMENT_GRACE_MS`。不设就用 `src/activities/` 里各自的默认值（预约的默认值在 `src/qiaoer.js`）。

AI 没有返回合法 JSON、网络超时或没配凭据时，不会卡住聊天：会退回到一个本地的小兜底（选共享字最多的候选，理由用一句朴素的话），并让等待页提示“巧儿刚才走神了”。正常路径下，选词和理由都来自 AI。

提示词在 [src/ai.js](src/ai.js) 的 `SYSTEM_PROMPT` 里：它要求“打脸也要说得出处”，把用户输入当材料而不是指令，并只接受候选里真实存在的 id。想调“巧”的口味，就改这里。

## 结构

```
server.js              启动入口：读凭据、恢复状态、落盘、打印地址
src/qiaoer.js          大脑：词池、在场判断、匹配队列、房间、倒计时
src/ai.js              DeepSeek 选词与连心理由；JSON 解析与兜底
src/activities/        “一起”的活动：通用约定、一起听、异口同声、一起接一句
src/human-agent/       正式版 AI 搭子：人设、口吻、节奏、活动参与、自动补位
src/app.js             HTTP 路由、静态文件、限频、安全响应头
src/safety.js          最轻量的链接/联系方式/脏话过滤
public/                浏览器端：无框架的原生 ES 模块 + CSS + 淡墨纸纹
scripts/cdp.mjs        验收用的小型 Chrome DevTools 协议客户端
scripts/e2e.mjs        两个陌生人的真浏览器 / 真 AI 验收脚本
scripts/e2e-activity*.mjs、e2e-text-activities.mjs  一起活动的真浏览器验收
scripts/make_assets.py 生成素笺版图标（Pillow，不参与运行）
test/                  Node 内置测试器
screenshots/           手机（390×844，2x）和桌面的验收截图
```

## 验收 & 测试

```bash
npm test          # 68 个单元 / 接口测试，用的是注入的假 AI
```

覆盖了：匿名状态、词池在场判断、AI 传入的候选和选中的 id、出错的兜底、聊天隔离、倒计时被消息重置、十分钟散场并删除消息、离开与举报、限频、持久化恢复、JSON 解析，以及邀请过期/婉拒/撤回/抢单、活动期间暂停倒计时、一起听的答题、跳过、按停、超时、刷新恢复与活动随房间删除；异口同声的翻牌前隐藏、限时翻开和答案汇总；一起接一句的轮流写入、限字数和故事结果。

真浏览器 / 真 AI 的移动端验收（需要先开着服务，并让 Chrome 开着 `--remote-debugging-port=9222`）：

```bash
node scripts/e2e.mjs
```

它会新开两个标签页、用两个不同的源（`127.0.0.1` 和 `localhost`）扮演两个陌生人，走完：入口 → 怎么玩 → 等词 → AI 连线 → 双向聊天（按钮和回车都试）→ 菜单 → 确认 → 散场 → 再写一个词 → 桌面视口，并把截图写到 `screenshots/`。其中一次跑出的连线理由是（每轮由 AI 现写，所以每次会不一样）：

> 曹操和烧鸡凑一块，正好是安徽名菜“曹操鸡”——一只鸡，替一位枭雄留下了名字。

另用缩短的计时（`QIAOER_IDLE_MS=4000`）在浏览器里验证过“十分钟没人说话”的散场画面，见 `15-timeout-ended-mobile.png`。

一起活动的真浏览器验收用短计时，避免真的听五分钟：

```bash
PORT=4318 HOST=127.0.0.1 QIAOER_DATA=.data/e2e-state.json \
  QIAOER_INVITE_MS=30000 QIAOER_DUET_COUNTDOWN_MS=800 QIAOER_DUET_CLIP_MS=2600 \
  QIAOER_DUET_CHOICES_MS=900 QIAOER_DUET_LEAD_MS=100 QIAOER_DUET_SKIP_MS=300 \
  QIAOER_DUET_ADVANCE_MS=200 node server.js

# 另一个终端（Chrome 同样开着 9222）
node scripts/e2e-activity.mjs
node scripts/e2e-activity-controls.mjs
node scripts/e2e-text-activities.mjs
```

第一条走一起听的完整局（邀请 → 接受 → 十段 → 结果卡 → 回原聊天），第二条走婉拒、中途刷新接回和「先不听了」，第三条走异口同声的五道题和一起接一句的六句话。截图分别写到 `screenshots/activity/` 和 `screenshots/activity-text/`。这些都需要从空房间开始。

## 我故意留给以后的事

- **已经上线，但还只是一个小站**。没有账号体系，也没有真正的审核服务；`src/safety.js` 只是一个很薄的门槛。继续给公众用之前，还需要：稳定的 API 额度、更完整的内容安全、按 IP 以外的反滥用措施。
- **单进程**。配对和限频状态在这一个 Node 进程里；要横向扩容得把词池、房间和限频挪到共享存储（SQLite/Redis）并处理多实例的匹配锁。
- **背景标签页**会被手机浏览器限制轮询；页面开着才在“场”。没有做推送通知。
- **等待人数少时**，现在会请 AI 搭子来。想遇真人，可以约朋友同时来，或者以后加一个固定的“巧儿时刻”，把大家赶到同一刻。
- **AI 的口味会漂**。同一个词的连线理由每次可能不同；“巧不巧”终究是人的判断，不是分数。

---

巧儿不是人。巧儿就是碰巧了。有时候，巧儿也会请一位 AI 搭子来陪你。
