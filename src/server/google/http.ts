import { SubmissionNotSaved } from "@/server/google/errors";

export async function googleJson<T>(
  fetchImpl: typeof fetch,
  url: string,
  token: string,
  body?: unknown,
  method?: "POST" | "PUT" | "PATCH" | "DELETE",
  attempt = 0,
  retry = true,
): Promise<T> {
  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: method ?? (body === undefined ? "GET" : "POST"),
      headers: {
        authorization: `Bearer ${token}`,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
  } catch (error) {
    if (retry && attempt < 2) {
      await new Promise((resolve) => setTimeout(resolve, 200 * (attempt + 1)));
      return googleJson(fetchImpl, url, token, body, method, attempt + 1, retry);
    }
    const message = url.includes("sheets.googleapis.com")
      ? "Google Sheets did not record the submission. Nothing was confirmed."
      : "Google Drive did not accept the request. Nothing was saved.";
    throw new SubmissionNotSaved(error instanceof Error ? message : message);
  }
  if (method === "DELETE") {
    if (!response.ok) throw new SubmissionNotSaved("Drive did not remove the file.");
    return undefined as T;
  }
  const payload = (await response.json().catch(() => null)) as T | null;
  if (retry && !response.ok && response.status === 429 && attempt < 4) {
    await new Promise((resolve) => setTimeout(resolve, 15_000 * (attempt + 1)));
    return googleJson(fetchImpl, url, token, body, method, attempt + 1, retry);
  }
  if (retry && !response.ok && response.status >= 500 && attempt < 2) {
    await new Promise((resolve) => setTimeout(resolve, 200 * (attempt + 1)));
    return googleJson(fetchImpl, url, token, body, method, attempt + 1, retry);
  }
  if (!response.ok || payload === null) {
    const message = url.includes("sheets.googleapis.com")
      ? "Google Sheets did not record the submission. Nothing was confirmed."
      : "Google Drive did not accept the request. Nothing was saved.";
    throw new SubmissionNotSaved(message);
  }
  return payload;
}
