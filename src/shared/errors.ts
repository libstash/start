/**
 * What to do after an error, printed under it as after a report: a 👉 line with its commands, then other ways,
 * each with its icon at the left edge.
 */
export interface NextSteps {
  text: string;
  /** Each on a line of its own: its arguments (quoted where needed), or a string printed as it is. */
  commands?: (string[] | string)[];
  /** The other ways: icon, dim label, and the value on the line under it. */
  others?: [icon: string, label: string, value: string][];
}

/** An expected failure: printed as a message, without a stack trace, with what to do next if given. */
export class StartError extends Error {
  readonly next: NextSteps | undefined;

  constructor(message: string, next?: NextSteps) {
    super(message);
    this.next = next;
  }
}
