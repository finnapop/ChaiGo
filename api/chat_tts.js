import { checkResponse } from "./_chat-errors.js";

// Keep OpenAI's MP3 intact so optional voice conversion never requires a second TTS.
export async function handleTTS(text) {
  const response = await fetch("https://api.openai.com/v1/audio/speech", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
    },
    body: JSON.stringify({
      model: "gpt-4o-mini-tts",
      voice: "coral",
      instructions: "請使用自然、親切、活潑的年輕女性聲音，以台灣華語（繁體中文）發音。語氣像一位可愛但自然的朋友，不要使用日語口音。",
      input: text,
      response_format: "mp3",
    }),
  });
  checkResponse(response, "TTS");
  return response.arrayBuffer();
}
