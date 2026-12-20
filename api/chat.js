import { checkResponse } from "./_chat-errors.js";
// ============================================================
// chat.js
// 華語娘 AI Chat
//
// LINE → chat.js → Dify → LINE
// ============================================================

export async function handleChat(event, message) {

  const userId = event.source.userId;

  // ==========================================================
  // 呼叫 Dify Chat API
  // ==========================================================

  const response = await fetch(
    "https://api.dify.ai/v1/chat-messages",
    {
      method: "POST",

      headers: {
        "Content-Type": "application/json",
        "Authorization":
          `Bearer ${process.env.DIFY_API_KEY}`
      },

      body: JSON.stringify({
        inputs: {},
        query: message,
        response_mode: "blocking",
        user: userId
      })
    }
  );


  // ==========================================================
  // Dify API 錯誤
  // ==========================================================

  checkResponse(response, "DIFY");


  // ==========================================================
  // 取得 Dify 回覆
  // ==========================================================

  const data =
    await response.json();


  // ==========================================================
  // 回傳華語娘文字
  // ==========================================================

  return data.answer;
}
