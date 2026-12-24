# 巧儿 · 一起听 小红书图卡笔记

## 成品

- `cards/01-cover.png` — 封面：没的聊的时候，可以一起听听音乐
- `cards/02-entry.png` — 「一起」里第一件事：一起听
- `cards/03-invite.png` — 邀请：对方点头，才开始
- `cards/04-listen.png` — 流程：先听，第十秒再表态
- `cards/05-answer.png` — 回答：你选了，对方马上看见
- `cards/06-result.png` — 听完：不评匹配度，只留一起喜欢的歌
- `cards/07-closing.png` — 收尾：是让它慢慢继续，慢慢探索，在其中感觉到一点人气儿

全部为 1242 × 1656 PNG（3:4），按编号上传即可。标题、正文、话题和备选标题在 `文案.md`。

`00-preview.png` 是七张图的总览；`deck.html` 和 `assets/` 是可编辑的渲染源文件。打包好的版本是上一级目录里的 `巧儿_一起听_小红书图卡.zip`。

## 关于截图

截图是在本机走通的真实界面流程，用两个测试页面和一个固定的示范曲库截取，没有使用线上用户的内容。曲目是：月亮之上、小城故事、One Summer's Day、Here Comes the Sun、旅行的意義、Clocks、平凡之路、The Scientist、如愿、甜蜜蜜。整个流程中的「晚风 / 月亮」也是测试词。

## 重新导出

在项目根目录起一个本地静态服务（如 `python3 -m http.server 8767`），打开
`http://127.0.0.1:8767/xiaohongshu/一起听/deck.html?slide=1`，把视口设为 1242 × 1656，
依次打开 `slide=1` 到 `slide=7` 截图即可。源文件只使用本机宋体和 `assets/` 中的截图，不依赖外部资源。
