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
// 🎤 語音 → STT → Dify → Realtime 朗讀 → MP3 → 選用 RVC → LINE Audio
// ============================================================

import { handleToneGame } from "./tonegame.js";
import { handlePinyinGame } from "./pinyingame.js";
import { handleChat } from "./chat.js";
import { handleSTT } from "./chat_stt.js";
import { handleTTS } from "./chat_tts.js";
import { uploadTTS } from "./chat_tts_blob.js";
import { prepareLineAudio } from "./chat_audio.js";
import { safeErrorCode } from "./_chat-errors.js";
import { readLineWebhook, replyToLine } from "./_line-webhook.js";
import { selectedLineMode, syncLineGameEvent } from "./_line-learning.js";

const userModes = new Map();

async function createVoiceReply(event, audioDeadline) {
  const text = await handleSTT(event);
  const MAX_INPUT_LENGTH = 100;
  if (text.length > MAX_INPUT_LENGTH) {
    return {
      type: "text",
      text: "ちょっと長かったみたい💦\nもう少し短く話してみてね～！"
    };
  }

  const reply = await handleChat(event, text);
  let ttsAudio;
  try {
    ttsAudio = await handleTTS(reply, { userId: event.source.userId, deadline: audioDeadline });
  } catch (error) {
    // Dify already answered. Don't send partial audio or repeat the chat request.
    if (typeof reply !== "string" || !reply.trim() || reply.length > 5000) throw error;
    console.warn("[Voice Chat] Realtime unavailable, using Dify text", safeErrorCode(error));
    return { type: "text", text: reply };
  }
  const audio = await prepareLineAudio(ttsAudio, audioDeadline);
  const originalContentUrl = await uploadTTS(audio);
  const { source, format, duration, reason } = audio;
  console.info("[Voice Chat] Audio uploaded", { source, format, duration, ...(reason && { reason }) });
  return { type: "audio", originalContentUrl, duration };
}

export default async function handler(req, res) {

  if (req.method !== "POST") {
    return res
      .status(200)
      .send("ChaiGo LINE Bot is running!");
  }

  try {

    // All events share the webhook receipt time. Leave room for Blob and LINE.
    const audioDeadline = performance.now() + 50000;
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
      // Realtime PCM → MP3
      // ↓
      // RVC（選用，失敗時保留原始 TTS）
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

        let voiceReply;
        try {
          voiceReply = await createVoiceReply(event, audioDeadline);
        } catch (error) {
          console.error("[Voice Chat] Reply preparation failed", safeErrorCode(error));
          voiceReply = {
            type: "text",
            text: "ごめんね💦 音声の返信をうまく作れなかったみたい…"
          };
        }

        // LINE reply tokens are single-use. Finish all fallbacks before sending.
        await replyToLine(event.replyToken, [voiceReply]);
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
      if (selectedMode === "tone" || selectedMode === "pinyin") {
        const reason = !secret ? "LINE_CHANNEL_SECRET missing"
          : !process.env.DATABASE_URL ? "DATABASE_URL missing" : "missing or invalid LINE event metadata";
        console.warn("[LINE learning] Practice mode:", reason);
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
                "今天想聊什麼？\n\n※ 音声返信はAIが生成します。"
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

          console.error("[Chat] Reply failed", safeErrorCode(error));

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

    console.error("[Webhook] Request failed", safeErrorCode(error));

    return res
      .status(500)
      .json({
        error:
          "Internal Server Error"
      });
  }
}
