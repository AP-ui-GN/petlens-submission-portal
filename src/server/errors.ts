export class SubmissionNotSaved extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SubmissionNotSaved";
  }
}

export class StorageQuotaExceeded extends Error {
  constructor(message = "Storage capacity has been reached. Existing files remain available for download.") {
    super(message);
    this.name = "StorageQuotaExceeded";
  }
}
