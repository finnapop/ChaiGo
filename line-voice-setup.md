# LINE AI Chat 語音回覆部署

## 先恢復 OpenAI 語音

1. 在 Vercel 開啟 ChaiGo 專案的 **Settings → Environment Variables**。選擇 **Production**，將 `RVC_ENABLED` 設成 `false`。未設定時也是關閉。即使 `RVC_API_URL` 留有舊的 Tunnel 網址，程式也會完全略過 RVC。若使用 Preview，請另外確認該環境的值。
2. 保留既有的 `LINE_CHANNEL_SECRET`、`LINE_CHANNEL_ACCESS_TOKEN`、`OPENAI_API_KEY`、`DIFY_API_KEY`。確認已連接可公開讀取的 [Vercel Blob](https://vercel.com/docs/vercel-blob/using-blob-sdk)，且函式能取得 `BLOB_READ_WRITE_TOKEN`。LINE 必須能直接下載音檔，請勿公開分享音檔網址或將金鑰提交到 Git。
3. 將本次更新的 `api/webhook.js`、`api/chat_audio.js`、`api/chat_rvc.js`、`api/chat_tts_blob.js`、`api/package.json` 和 `api/package-lock.json` 一起部署到正式環境。若已連接 Git，將新版合併至正式部署分支，確認 Vercel 的 Production 部署對應該版本。若新版已上線才修改環境變數，請重新部署新版。[Vercel 環境變數只套用到新的部署](https://vercel.com/docs/environment-variables/managing-environment-variables)。
4. 沿用原本的 `/api/webhook`。不需要重開 Cloudflare Tunnel、調整 Dify、修改本機 RVC 或安裝 FFmpeg。

## 上線驗收

- 在 LINE 點「AI聊天」或輸入 `チャット START！`，傳一則文字確認能收到文字回覆，再傳一段短語音。確認只收到一則語音，能播放到結尾，顯示時長與內容相符。
- 在 Vercel Logs 搜尋 `[Voice Chat]`。關閉 RVC 時應看到 `Using OpenAI TTS MP3` 與毫秒數，不應看到 RVC 連線錯誤。若仍有舊 Tunnel 的 DNS 錯誤，請檢查正式網域所指向的部署版本及 Production 的變數。
- 音檔使用公開 HTTPS、`.mp3` 與 `audio/mpeg`。程式解碼最終 MP3，按取樣數和取樣率計算 `duration` 毫秒。詳見 [LINE Audio Message 規格](https://developers.line.biz/en/reference/messaging-api/#audio-message)。

## 日後啟用 RVC

將 `RVC_API_URL` 設為有效的 RVC 服務根網址，省略 `/convert`。將 `RVC_ENABLED` 設為小寫的 `true` 並重新部署。程式會向 `/convert` 傳送原始 MP3，收到支援的 WAV 後轉成 MP3，也可接收 MP3。成功時會記錄 `Using RVC MP3`。

若網址缺漏、DNS 或連線出錯、HTTP 失敗、音訊無效，或下載與轉檔超過 5 秒，程式會記錄 `RVC failed, using original TTS`，並沿用同一份 OpenAI 音檔。要停用時，把 `RVC_ENABLED` 改回 `false` 並重新部署即可。

## 本機測試

在專案根目錄執行以下指令。測試會模擬 LINE、OpenAI、Dify、RVC 和 Blob 的網路請求，不會傳送真實訊息。

```sh
npm ci --prefix api
node --test tests/line-voice.test.cjs
node --test tests/*.test.cjs
```
