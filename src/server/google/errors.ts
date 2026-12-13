export class SubmissionNotSaved extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SubmissionNotSaved";
  }
}
