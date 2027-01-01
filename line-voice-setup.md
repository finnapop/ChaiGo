# LINE AI Chat 語音回覆

## 目前的回覆方式

LINE 語音先經 STT 辨識，再由 Dify 產生答覆。伺服器用 [Realtime WebSocket](https://developers.openai.com/api/docs/guides/voice-websockets?voice-api=realtime) 呼叫 `gpt-realtime-2.1-mini`，使用 `coral` 朗讀 Dify 全文，保留台灣華語提示。每則語音使用獨立連線。模型會依照指示朗讀，實際語氣與發音可能和舊版有差異。

新版沿用 Vercel 的 `OPENAI_API_KEY`，請確認該專案有權使用新模型。根據 [OpenAI 棄用公告](https://developers.openai.com/api/docs/deprecations)，原本的 `gpt-4o-mini-tts` 將於 2027 年 1 月 6 日停止服務。新版程式已移除對舊 Speech 端點的依賴。

[Realtime 事件](https://developers.openai.com/api/docs/guides/realtime-conversations) 傳回 24 kHz、單聲道、16-bit PCM。程式依序接收 `response.output_audio.delta`，確認音訊及整個回覆成功完成後，使用 `@breezystack/lamejs` 在伺服器編碼成 128 kbps MP3。每次最多等待 Realtime 30 秒。若連線失敗、逾時或回覆不完整，會捨棄片段，改用 Dify 已產生的文字回覆。

`RVC_ENABLED` 未設定或為 `false` 時，LINE 直接使用 OpenAI TTS。只有小寫的 `true` 才會嘗試轉換。保留原本的 LINE、STT、OpenAI、Dify 與公開 [Vercel Blob](https://vercel.com/docs/vercel-blob/using-blob-sdk) 設定即可。

| 來源 | Blob 副檔名 | Content-Type | LINE 時長 |
| --- | --- | --- | --- |
| OpenAI TTS 或 RVC 失敗 | `.mp3` | `audio/mpeg` | 依解碼取樣數及取樣率計算 |
| ichigo RVC | `.m4a` | `audio/mp4` | 依 FFmpeg 產生的 M4A 播放時長計算 |

程式保留成功轉換的 AAC 原檔，使用公開 HTTPS 網址和毫秒時長送出一則 [LINE Audio Message](https://developers.line.biz/en/reference/messaging-api/#audio-message)。請勿公開分享音檔網址。

## 在 Mac 啟動 ichigo API

API 位於 Mac 上的 RVC WebUI 專案，與 Vercel 的 LINE Bot 分開執行。此機已建立 `~/.config/chaigo/rvc-api-key`，權限為 `600`。若另有設定 `RVC_API_KEY`，程式會優先使用該環境變數。請勿將金鑰放進有 Git 追蹤的 RVC `.env`、網址、前端或聊天訊息。

```sh
cd ~/Desktop/RVC-WebUI-MacOS
.venv/bin/python api_chai.py
```

等候出現 `Uvicorn running on http://127.0.0.1:8000`。使用單一 worker，勿開啟 reload 或多個 workers。啟動日誌應顯示 `ichigo.pth`、`ichigo.index` 和向量數。成功轉換時會記錄 `index_used`、`pitch=+5`、`f0=rmvpe` 和處理秒數。

ichigo 設定使用 `assets/weights/ichigo.pth`、`assets/indices/ichigo.index`，Pitch +5、RMVPE、Index rate 1.0、RMS mix 1.0、Filter radius 3、Resample 0、Protect 0.33。先設定 OMP、OpenBLAS 及 Accelerate 各使用一條執行緒，再載入推論函式庫。FFmpeg 輸出 AAC，目標位元率 128 kbps。

## 本機驗證

另開終端機。未帶金鑰的 POST 應回傳 401。健康檢查只提供服務狀態。

```sh
curl -fsS http://127.0.0.1:8000/
curl -sS -o /dev/null -w 'HTTP %{http_code}\n' -X POST http://127.0.0.1:8000/convert
```

下列指令以專案內的短 MP3 測試。也可以將 `input` 改成自己的原始 TTS MP3。透過標準輸入傳遞金鑰，避免把值寫入 curl 的命令列參數。

```sh
input="$HOME/Documents/GitHub/ChaiGo/ToneGame/audio/lv1/ma_01.mp3"
output="$(mktemp -d)/strawberry.m4a"
printf 'X-API-Key: %s\n' "$(cat "$HOME/.config/chaigo/rvc-api-key")" |
  curl -fsS -D - -H @- -F "audio=@${input};type=audio/mpeg" \
    http://127.0.0.1:8000/convert -o "$output" &&
  ffprobe -v error -show_entries stream=codec_name,sample_rate,bit_rate,duration "$output" &&
  afplay "$output"
```

預期為 HTTP 200、`Content-Type: audio/mp4`、AAC。FFmpeg 實際平均位元率會隨內容略有變動。首次轉換會載入 HuBERT 和 RMVPE，建議先做一次本機測試再用 LINE 試聽。金鑰錯誤為 401，無效音檔為 400，檔案超過 8 MiB 或音訊超過 120 秒為 413，忙碌為 503。每次只處理一件轉換。

## 使用固定的 Cloudflare Tunnel

[Quick Tunnel](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/) 每次建立都會更換主機名。長期使用 Mac 上的 RVC，建議建立固定主機名並保留 API Key 驗證。只使用 OpenAI 語音時，Vercel 會直接連線 OpenAI，無需 Cloudflare Tunnel。

1. 使用已加入 Cloudflare 的網域，在 [Cloudflare 建立具名 Tunnel](https://developers.cloudflare.com/tunnel/get-started/)，依儀表板指示在 Mac 連接 `cloudflared`。
2. 建立 Published application route，將自己的固定主機名，例如 `rvc.example.com`，指向 `http://127.0.0.1:8000`。僅公開 API，勿將 WebUI 一併公開。確認 HTTPS 網址的 `/convert` 未帶金鑰時回傳 401，帶正確金鑰時可取得 M4A。測試前請確認網域是自己管理的固定網址。
3. 要在重啟後自動恢復，需安排 `cloudflared` 與 RVC API 各自啟動。可依 Tunnel 管理方式設定 [macOS 的 cloudflared 服務](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/do-more-with-tunnels/local-management/as-a-service/macos/)，並用登入使用者的 LaunchAgent 啟動 RVC。記得讓服務的 PATH 包含 `/opt/homebrew/bin`，才能找到 FFmpeg。Mac 睡眠、關機或斷線時，LINE 會使用原始 TTS。
4. 可另外在 Cloudflare 對 `/convert` 設定速率限制。若加上 [Cloudflare Access 服務權杖](https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/)，需另外在 LINE 伺服器加入對應的 Access 請求標頭。目前程式使用自訂的 `X-API-Key`。

## 部署至 Vercel

LINE Bot 會在伺服器端讀取 `process.env.RVC_API_URL`。本機 RVC 的設定不會自動同步到 Vercel。請在 ChaiGo 專案的 **Settings → Environment Variables → Production** 設定下列變數。若使用 Preview，請另外確認該環境的設定。

| 變數 | 值 |
| --- | --- |
| `RVC_ENABLED` | 設為 `true` 才開啟。未設定時直接用 TTS |
| `RVC_API_URL` | 自己管理的 HTTPS 服務根網址，例如 `https://rvc.example.com`。程式會自動加上 `/convert`，也接受已含該路徑的網址 |
| `RVC_API_KEY` | 與 Mac 相同的金鑰。使用敏感變數，僅透過請求標頭 `X-API-Key` 傳送 |
| `RVC_TIMEOUT_MS` | 選填，預設 20000，最高 30000 毫秒 |

1. 請一併部署 `api/chat_tts.js`、`api/webhook.js`、`api/package.json` 和 `api/package-lock.json`，確認已安裝 `ws` 和 `@breezystack/lamejs`。沿用原本的 `/api/webhook`。首次驗收可先設 `RVC_ENABLED=false`，在 LINE 測試短語音並確認 `source=tts`。若只收到 Dify 文字，請檢查日誌中的 `REALTIME_*` 錯誤代碼和 OpenAI 專案權限。
2. 在 Mac 執行 `pbcopy < ~/.config/chaigo/rvc-api-key`，直接貼入 Vercel 的 `RVC_API_KEY`。若 Mac 是使用自訂環境變數啟動，請改用該值。確認貼上後可執行 `pbcopy < /dev/null` 清空剪貼簿。
3. 確認網址正確，設定 `RVC_ENABLED=true`，再[重新部署以套用環境變數](https://vercel.com/docs/environment-variables/managing-environment-variables)。在 LINE 點「AI聊天」或輸入 `チャット START！`，傳一段短語音，並在 Vercel Logs 搜尋 `[Voice Chat] Audio uploaded`。
4. 要停用 RVC 時，將 `RVC_ENABLED` 改回 `false` 並重新部署。收到 webhook 後，RVC 最多使用前 50 秒內剩餘的時間，保留時間給 Blob 和 [LINE 回覆](https://developers.line.biz/en/reference/messaging-api/#send-reply-message)。

## 辨識實際上傳的音檔

日誌會記錄來源 `source`、格式 `format` 和毫秒數 `duration`，不記錄金鑰、音檔網址、對話或上游錯誤原文。每次只產生一次 TTS，最終只送出一則 LINE 回覆。

| source | 上傳內容 | 判讀 |
| --- | --- | --- |
| `rvc` | M4A | ichigo API 成功，保留 AAC 原檔 |
| `fallback` | 原始 MP3 | 已啟用 RVC，因錯誤或時間不足而改用 TTS |
| `tts` | 原始 MP3 | 未啟用 RVC，不發送轉換請求 |

若為 `fallback`，另看 `reason`。例如 `ENOTFOUND` 表示無法解析網域，`RVC_HTTP_401` 代表金鑰驗證失敗，`RVC_HTTP_503` 可能是服務忙碌，`RVC_TIMEOUT` 代表請求逾時，`RVC_TIME_BUDGET` 表示前面處理已耗盡可用的轉換時間。錯誤頁、空檔、舊版 WAV 或無效 M4A 都會使用原始 MP3。若在合成後發現 MP3 無效或 Blob 上傳失敗，則沿用文字錯誤回覆。

## LINE Bot 自動測試

在 ChaiGo 專案根目錄執行。測試使用記憶體中的 WebSocket 模擬 Realtime 事件，會實際編碼及解碼 MP3。測試不會呼叫付費 API 或傳送 LINE 訊息。

```sh
npm ci --prefix api
node --test tests/realtime-tts.test.cjs tests/line-voice.test.cjs
node --test tests/*.test.cjs
```
