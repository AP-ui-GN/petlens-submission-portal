import { z } from "zod";

export const researcherSchema = z.object({
  fullName: z.string().trim().min(1, "Enter a full name."),
  email: z.string().trim().email("Enter a valid institutional or personal email."),
  organizationName: z.string().trim().min(1, "Enter an organization name."),
  fieldOfResearch: z.string().trim().min(1, "Enter a field of research."),
  researchDetails: z.string().trim().max(8000),
});

export type Researcher = z.infer<typeof researcherSchema>;
