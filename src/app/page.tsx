import { SubmissionForm } from "@/components/submission-form";
import { readUploadLimits } from "@/lib/limits";

export default function HomePage() {
  return <SubmissionForm uploadConcurrency={readUploadLimits().uploadBatchSize} />;
}
