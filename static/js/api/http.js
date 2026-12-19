/* JSON transport with CSRF header and uniform errors. */

export class ApiError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
  }
}

const CSRF_HEADER = "X-OLM-CSRF";

export async function http(path, { method = "GET", body, signal } = {}) {
  const headers = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (method !== "GET" && method !== "HEAD") headers[CSRF_HEADER] = "1";

  let response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      headers,
      credentials: "same-origin",
      cache: "no-store",
      signal,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (error) {
    if (error?.name === "AbortError") throw error;
    throw new ApiError("network", "Сервер недоступен. Проверьте соединение.", 0);
  }

  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }

  if (!response.ok) {
    throw new ApiError(
      data?.error || "http_error",
      data?.message || `Ошибка сервера (${response.status}).`,
      response.status,
    );
  }

  if (data === null) {
    throw new ApiError("bad_response", "Некорректный ответ сервера.", response.status);
  }

  return data;
}
