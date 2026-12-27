export type SubmissionDraft = {
  step: 1 | 2;
  researcher: {
    fullName: string;
    email: string;
    organizationName: string;
    fieldOfResearch: string;
    researchDetails: string;
  };
  notes: string;
  dogs: unknown[];
  contributors: Array<{ fullName: string; email: string; role: string }>;
  fileDogs: Record<string, string>;
  videoMeta: Record<string, unknown>;
  documentMeta: Record<string, unknown>;
};

const DRAFT_KEY = "petlens-draft";

export function readSubmissionDraft(raw: string | null): SubmissionDraft | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as SubmissionDraft;
    if (!parsed || (parsed.step !== 1 && parsed.step !== 2) || !parsed.researcher) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveSubmissionDraft(draft: SubmissionDraft) {
  sessionStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
}

export function clearSubmissionDraft() {
  sessionStorage.removeItem(DRAFT_KEY);
}

export function submissionDraftKey() {
  return DRAFT_KEY;
}
