// Only log application-defined codes. Upstream messages and error objects may
// contain credentials, a request URL, or the user's speech.
export class ChatError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

export function checkResponse(response, service) {
  if (response.ok) return;
  response.body?.cancel().catch(() => {});
  const status = Number.isInteger(response.status) ? response.status : "ERROR";
  throw new ChatError(`${service}_HTTP_${status}`);
}

const networkCodes = new Set([
  "ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "ECONNRESET", "ETIMEDOUT",
  "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_SOCKET",
]);

export function safeErrorCode(error) {
  if (error instanceof ChatError) return error.code;
  if (error?.name === "TimeoutError" || error?.name === "AbortError") return "TIMEOUT";
  const code = error?.cause?.code ?? error?.code;
  return networkCodes.has(code) ? code : "REQUEST_FAILED";
}
