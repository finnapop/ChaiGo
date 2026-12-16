// ============================================================
// webhook.js
// 華語娘 LINE Bot
//
// LINE 唯一 Webhook 入口
//
// 模式：
// "tone"   → 聲調遊戲
// "pinyin" → 拼音遊戲
// "chat"   → AI 聊天
//
// Chat 模式支援：
// 📝 文字 → Dify → 文字
// 🎤 語音 → STT → Dify → TTS → RVC → LINE Audio
// ============================================================

import { handleToneGame } from "./tonegame.js";
import { handlePinyinGame } from "./pinyingame.js";
import { handleChat } from "./chat.js";
import { handleSTT } from "./chat_stt.js";
import { handleTTS } from "./chat_tts.js";
import { handleRVC } from "./chat_rvc.js";
import { uploadTTS } from "./chat_tts_blob.js";
import { getAudioDuration } from "./chat_audio.js";
import { readLineWebhook } from "./_line-webhook.js";
import { selectedLineMode, syncLineGameEvent } from "./_line-learning.js";

const userModes = new Map();

export default async function handler(req, res) {

  if (req.method !== "POST") {
    return res
      .status(200)
      .send("ChaiGo LINE Bot is running!");
  }

  try {

    const secret = process.env.LINE_CHANNEL_SECRET;
    const webhook = await readLineWebhook(req, secret);
    if (webhook.status) return res.status(webhook.status).end();
    const learningEnabled = Boolean(secret && process.env.DATABASE_URL);

    for (const event of webhook.events) {

      if (
        event.type !== "message" ||
        !event.message ||
        event.mode === "standby"
      ) {
        continue;
      }

      const userId =
        event.source.userId;

      const messageType =
        event.message.type;

      // ======================================================
      // 🎤 語音訊息
      //
      // Chat 模式：
      // LINE Audio
      // ↓
      // STT
      // ↓
      // Dify
      // ↓
      // TTS
      // ↓
      // RVC
      // ↓
      // Blob
      // ↓
      // LINE Audio
      // ======================================================

      if (
        messageType === "audio"
      ) {

        const mode =
          userModes.get(userId);

        if (mode !== "chat") {

          await replyToLine(
            event.replyToken,
            [
              {
                type: "text",
                text:
                  "💗 先點選「AI聊天」開始聊天喔～"
              }
            ]
          );

          continue;
        }

        try {

          // --------------------------------------------------
          // 🎤 LINE Audio → STT
          // --------------------------------------------------

          const text =
            await handleSTT(event);

          console.log(
            "STT text:",
            text
          );

          const MAX_INPUT_LENGTH = 100;

          if (text.length > MAX_INPUT_LENGTH) {

            await replyToLine(
              event.replyToken,
              [
                {
                  type: "text",
                  text:
                    "ちょっと長かったみたい💦\n" +
                    "もう少し短く話してみてね～！"
                }
              ]
            );

            continue;
          }

          // --------------------------------------------------
          // 🤖 STT → Dify
          // --------------------------------------------------

          const reply =
            await handleChat(
              event,
              text
            );

          console.log(
            "Dify reply:",
            reply
          );

          // --------------------------------------------------
          // 🔊 Dify → OpenAI TTS
          // --------------------------------------------------

          const audioBuffer =
            await handleTTS(reply);

          console.log(
            "[Voice Chat] TTS generated:",
            audioBuffer.length,
            "bytes"
          );

          // ==================================================
          // 🔊 OpenAI TTS → ChaiGo RVC
          // ==================================================

          const rvcBuffer =
            await handleRVC(
              audioBuffer
            );

          console.log(
            "[Voice Chat] RVC generated:",
            rvcBuffer.length,
            "bytes"
          );

          // ==================================================
          // ☁️ RVC WAV → Vercel Blob
          // ==================================================

          const audioUrl =
            await uploadTTS(
              rvcBuffer
            );

          // --------------------------------------------------
          // ⏱ 取得 RVC 音檔長度
          // --------------------------------------------------

          const duration =
            await getAudioDuration(
              rvcBuffer
            );

          // --------------------------------------------------
          // 🔊 LINE Audio Reply
          // --------------------------------------------------

          await replyToLine(
            event.replyToken,
            [
              {
                type: "audio",
                originalContentUrl:
                  audioUrl,
                duration:
                  duration
              }
            ]
          );

        } catch (error) {

          console.error(
            "Voice Chat Error:",
            error
          );

          // --------------------------------------------------
          // 發生錯誤時，至少回傳文字
          // --------------------------------------------------

          await replyToLine(
            event.replyToken,
            [
              {
                type: "text",
                text:
                  "ごめんね💦 音声の返信をうまく作れなかったみたい…"
              }
            ]
          );
        }

        continue;
      }

      // ======================================================
      // 不是文字訊息
      // ======================================================

      if (
        messageType !== "text"
      ) {
        continue;
      }

      const message =
        event.message.text.trim();

      const normalizedMessage =
        message.toLowerCase();

      const selectedMode = selectedLineMode(message);
      let syncedGame;
      if (learningEnabled) {
        try {
          syncedGame = await syncLineGameEvent(event, message);
        } catch {
          // Keep the chat entry available during a learning database outage.
          if (selectedMode !== "chat" && (selectedMode || userModes.get(userId) !== "chat")) {
            return res.status(503).json({ error: "Learning records temporarily unavailable" });
          }
        }
      }
      if (syncedGame?.mode) userModes.set(userId, syncedGame.mode);
      if (syncedGame?.handled) {
        if (syncedGame.messages) await replyToLine(event.replyToken, syncedGame.messages);
        continue;
      }

      // ======================================================
      // 🎧 聲調遊戲入口
      // ======================================================

      if (
        message === "声調チャレンジ開始" ||
        normalizedMessage === "start"
      ) {

        userModes.set(
          userId,
          "tone"
        );

        await handleToneGame(
          event,
          message
        );

        continue;
      }

      // ======================================================
      // 🔤 拼音遊戲入口
      // ======================================================

      if (
        message === "ピンインチャレンジ開始"
      ) {

        userModes.set(
          userId,
          "pinyin"
        );

        await handlePinyinGame(
          event,
          message
        );

        continue;
      }

      // ======================================================
      // 💗 AI 聊天入口
      //
      // 「チャット START！」
      // ======================================================

      if (
        message === "チャット START！"
      ) {

        userModes.set(
          userId,
          "chat"
        );

        await replyToLine(
          event.replyToken,
          [
            {
              type: "text",
              text:
                "💗 好呀～來跟華語娘聊天吧！\n\n" +
                "今天想聊什麼？"
            }
          ]
        );

        continue;
      }

      const mode =
        userModes.get(userId);

      // ======================================================
      // 🎧 使用者正在玩聲調遊戲
      // ======================================================

      if (
        mode === "tone" && syncedGame?.mode !== "tone"
      ) {

        const handled =
          await handleToneGame(
            event,
            message
          );

        if (handled) {
          continue;
        }
      }

      // ======================================================
      // 🔤 使用者正在玩拼音遊戲
      // ======================================================

      if (
        mode === "pinyin" && syncedGame?.mode !== "pinyin"
      ) {

        const handled =
          await handlePinyinGame(
            event,
            message
          );

        if (handled) {
          continue;
        }
      }

      // ======================================================
      // 💗 使用者正在 AI 聊天模式
      //
      // 📝 文字 → Dify → 文字
      // ======================================================

      if (
        mode === "chat"
      ) {

        try {

          const reply =
            await handleChat(
              event,
              message
            );

          await replyToLine(
            event.replyToken,
            [
              {
                type: "text",
                text: reply
              }
            ]
          );

        } catch (error) {

          console.error(
            "Chat Error:",
            error
          );

          await replyToLine(
            event.replyToken,
            [
              {
                type: "text",
                text:
                  "ごめんね💦 ちょっと調子が悪いみたい…"
              }
            ]
          );
        }

        continue;
      }

      // ======================================================
      // 💗 沒有模式
      // ======================================================

      await replyToLine(
        event.replyToken,
        [
          {
            type: "text",
            text:
              "💗 歡迎來到華語娘！\n\n" +
              "請從 Rich Menu 選擇功能喔～"
          }
        ]
      );
    }

    return res
      .status(200)
      .json({
        ok: true
      });

  } catch (error) {

    console.error(
      "Webhook error:",
      error
    );

    return res
      .status(500)
      .json({
        error:
          "Internal Server Error"
      });
  }
}


// ============================================================
// LINE Reply API
// ============================================================

async function replyToLine(
  replyToken,
  messages
) {

  const response =
    await fetch(
      "https://api.line.me/v2/bot/message/reply",
      {
        method: "POST",

        headers: {
          "Content-Type":
            "application/json",

          "Authorization":
            `Bearer ${process.env.LINE_CHANNEL_ACCESS_TOKEN}`
        },

        body: JSON.stringify({
          replyToken,
          messages
        })
      }
    );

  if (!response.ok) {

    const errorText =
      await response.text();

    console.error(
      "LINE Reply API Error:",
      response.status,
      errorText
    );

    throw new Error(
      `LINE Reply API failed: ${response.status}`
    );
  }

  return response.json();
}
