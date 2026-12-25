const DEFAULT_TIMEOUT_MS = 20_000;

export function redactSecrets(
  text: string,
  secrets: Array<string | undefined>,
): string {
  let result = text;
  for (const secret of secrets) {
    if (secret && secret.length > 0) {
      result = result.split(secret).join("***");
    }
  }
  return result;
}

export async function fetchJson(
  url: string,
  init: RequestInit,
  secrets: Array<string | undefined> = [],
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    const text = await response.text();
    let body: unknown = text;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = text;
    }
    if (!response.ok) {
      const detail =
        typeof body === "string"
          ? body.slice(0, 400)
          : JSON.stringify(body).slice(0, 400);
      throw new Error(
        redactSecrets(`HTTP ${response.status}: ${detail}`, secrets),
      );
    }
    return body;
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new Error(`Request timed out after ${timeoutMs}ms`);
    }
    if (error instanceof Error) {
      throw new Error(redactSecrets(error.message, secrets));
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
