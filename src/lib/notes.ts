import { z } from "zod";

export const notesSchema = z
  .string()
  .trim()
  .min(1, "Describe the dog's issue, what the files cover, and what the videos show.")
  .max(8000, "Keep additional notes under 8000 characters.");
