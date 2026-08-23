export class DataProviderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DataProviderError";
  }
}

export class ValidationError extends DataProviderError {
  constructor(message: string) {
    super(message);
    this.name = "ValidationError";
  }
}

export class GoalLimitError extends ValidationError {
  readonly limit: number;

  constructor(limit: number) {
    super(`تم الوصول إلى الحد الأعلى وهو ${limit} هدفًا لهذا القسم والفترة`);
    this.name = "GoalLimitError";
    this.limit = limit;
  }
}
