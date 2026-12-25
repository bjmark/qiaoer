# 巧儿 · 小红书图卡笔记

后续同款图卡：[一起听](一起听/README.md)、[AI 搭子](AI搭子/README.md)。

## 成品

- `cards/01-cover.png` — 封面：如果相遇，可以更巧
- `cards/02-origin.png` — 初心：不是更准，是更巧
- `cards/03-idea.png` — 创意：一个词，就够了
- `cards/04-design.png` — 设计：把界面收成一张纸
- `cards/05-ui-entry-wait.png` — 界面：落笔与等待
- `cards/06-ui-reason.png` — 界面：先给相遇一个理由
- `cards/07-ui-ending.png` — 界面：允许它安静结束
- `cards/08-closing.png` — 收尾：先不急着有答案

全部为 1242 × 1656 PNG（3:4），按编号上传即可。标题、正文、话题和备选标题在 `文案.md`。

`00-preview.png` 是八张图的总览；`deck.html` 和 `assets/` 是可编辑的渲染源文件。

## 重新导出

在项目根目录起一个本地静态服务（如 `python3 -m http.server 8767`），打开
`http://127.0.0.1:8767/xiaohongshu/deck.html?slide=1`，把视口设为 1242 × 1656，
依次切换 8 页截图即可。源文件只使用本机宋体与已有界面截图，不依赖外部资源。
