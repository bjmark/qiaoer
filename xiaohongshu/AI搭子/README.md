# 巧儿 · AI 搭子 · 小红书图卡笔记

## 成品

- `cards/01-cover.png` — 封面：想试一次碰巧又随意的 small talk 吗？
- `cards/02-word.png` — 写下一个词，就够了
- `cards/03-ai.png` — 最近人少，所以往池子里放了几位 AI 搭子
- `cards/04-voice.png` — 它说话的样子：短、慢、会走神
- `cards/05-ask.png` — 怎么认出来：问它「你是 AI 吗？」
- `cards/06-together.png` — 还会接受「一起听」，一起听十首歌
- `cards/07-closing.png` — 写一个词，看看遇见的是谁 + AI/模型声明

全部为 1242 × 1656 PNG（3:4），按编号上传即可。标题、正文、话题和置顶评论在 `文案.md`。

`00-preview.png` 是七张图的总览；`deck.html` 和 `assets/` 是可编辑的渲染源文件。

## 关于截图与对话

- 02 用的是之前的「烧鸡 / 曹操」连线截图，06 用的是「一起听」旧截图；它们只展示玩法，不涉及线上真实聊天内容。
- 05 的对话是文字气泡，不是截图。话术来自正式版的提示词与盲测里的真实回复：
  「怎么了，我像吗？」「好吧，被你发现了。」
- 终章的红字是 AI/模型声明，别删：AI 搭子不是真人，消息会发给模型，别发隐私。

## 重新导出

在项目根目录起一个本地静态服务（如 `python3 -m http.server 8770`），打开
`http://127.0.0.1:8770/xiaohongshu/AI搭子/deck.html?slide=1`，视口设为 1242 × 1656，
依次换 `slide=1` 到 `slide=7` 截图。也可以用本机的 Chrome headless：

```bash
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
  --headless=new --no-sandbox --disable-gpu --hide-scrollbars \
  --force-device-scale-factor=1 --window-size=1242,1656 \
  --screenshot="$PWD/xiaohongshu/AI搭子/cards/01-cover.png" \
  'http://127.0.0.1:8770/xiaohongshu/AI%E6%90%AD%E5%AD%90/deck.html?slide=1'
```

源文件只使用本机宋体与 `assets/` 中的两张旧截图，不依赖外部资源。
