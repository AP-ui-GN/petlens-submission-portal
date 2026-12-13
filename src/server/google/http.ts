import { SubmissionNotSaved } from "@/server/google/errors";

export async function googleJson<T>(
  fetchImpl: typeof fetch,
  url: string,
  token: string,
  body?: unknown,
  method?: "POST" | "PUT" | "PATCH" | "DELETE",
): Promise<T> {
  const response = await fetchImpl(url, {
    method: method ?? (body === undefined ? "GET" : "POST"),
    headers: {
      authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (method === "DELETE") {
    if (!response.ok) throw new SubmissionNotSaved("Drive did not remove the file.");
    return undefined as T;
  }
  const payload = (await response.json().catch(() => null)) as T | null;
  if (!response.ok || payload === null) {
    const message = url.includes("sheets.googleapis.com")
      ? "Google Sheets did not record the submission. Nothing was confirmed."
      : "Google Drive did not accept the request. Nothing was saved.";
    throw new SubmissionNotSaved(message);
  }
  return payload;
}
