<!--
最後更新：2026-12-13 17:15（台北時間）
誰幫忙的：Claude Code（Claude Opus 5.5）
修改摘要：補上筆記工具（列出、查看、新增筆記）的用法與金鑰範圍說明（外掛 1.2.0、API 版本 2）。
-->
# 看我笑話 Claude 外掛

讓 Claude 在任何資料夾替你操作看我笑話平台「開發」頁的票：開票、列出與查看票、認領、取消認領、交付、驗收、退回、標不做。規則跟網頁一樣，票記在你本人名下。開票前 Claude 會先把草稿列給你確認。

也可以操作「筆記」頁：依分類或場次列出筆記、看一則筆記的全文、新增筆記（作者是你本人，新增前一樣先列給你確認）。編輯、換場次、封存筆記請到網頁上做。

## 安裝（每台電腦一次，用 Claude 桌面版）

打開 Claude 桌面版的 **Code 分頁**，把下面這段話貼給 Claude：

> 請幫我安裝看我笑話外掛：先備份 ~/.claude/settings.json，然後在 extraKnownMarketplaces 加上 "jokesonme"（source 是 github，repo 是 jokesonme-studio/jokesonme-plugins），在 enabledPlugins 加上 "jokesonme@jokesonme": true，其他設定都不要動。

Claude 改好後開一個新對話，問「我連好看我笑話了嗎？」，看到連結說明就是裝好了。外掛的工具在 Code 分頁可以用，一般的 Chat 分頁不行。

## 連結你的帳號

1. 登入看我笑話平台，到「我的」→「連結 Claude」，按「產生連結碼」。
2. 把頁面上那句「連結看我笑話，代碼 jk_link_…」貼給 Claude。

連結碼 10 分鐘內有效、只能用一次。連好後金鑰存在這台電腦的 `~/.config/jokesonme/claude.json`（Windows：`%APPDATA%\Jokesonme\claude.json`），只有你自己讀得到。

不想用了，或電腦遺失：到平台「我的」→「連結 Claude」按「撤銷」，那台電腦的連結立刻失效。

## 用法

- 「幫我開一張票：行事曆週末的日期太淡」
- 「現在有哪些票？」「我認領了哪些？」
- 「J-3 現在怎樣？」
- 「J-3 我來做」「J-3 做好了，交付」「J-3 驗收通過」
- 「第 2 季 11 月號有哪些筆記？」「專場的筆記有哪些？」「還沒分演出的筆記」
- 「把剛剛那則筆記的全文給我看」
- 「幫我記一則筆記：開場改快問快答，放到第 2 季 11 月號」

筆記的「分類」是筆記所屬演出的類別（看我笑話／現代問題維修中心／專場），沒有放到任何一場的是「未分演出」。

看我笑話的票號是 `J-` 開頭（2026-11-22 以前叫 `T-`，號碼沒變）。`T-` 開頭的是公司 Jebby Dashboard 的任務懸賞，跟這裡無關；你只說「T-20」時 Claude 會先問你是哪一邊。

金鑰只能操作「開發」頁與「筆記」頁，碰不到財務等其他資料。

外掛 1.2.0 需要平台 API 版本 2。平台比外掛新時，問「我連好了嗎」會提示你更新外掛；外掛比平台新（平台還沒部署筆記功能）時，筆記工具會說平台還沒更新。

## 開發

外掛裡的 `plugins/jokesonme/mcp/jokesonme.mjs` 不 import 任何套件（外掛資料夾沒有 node_modules），只用 node 內建模組。

```
npm test
```

本機對開發用平台測試：設環境變數 `JOKESONME_URL=http://localhost:3000`。平台端的 API 與規格在 `jokesonme-studio/jokesonme` 的 `openspec/specs/claude-ticket-tools/`。
