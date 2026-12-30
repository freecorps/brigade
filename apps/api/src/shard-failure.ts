// Whether a failed call to a workspace's shard may be sent again (a 503) or not (a 500). The Worker calls the shards'
// stubs itself (src/ember-workspace.ts, src/ember-rest.ts), past the Ember runtime's own Worker, so it tells them apart
// by the rule the runtime uses (RFC 0016 "Ember gaps", 0.13.5).

/**
 * Failures the platform does not mark as retryable though the call may be sent again: its own error, thrown as if the
 * object's code had (seen in the first seconds after a deploy), and a commit Ember's transaction guard had refused,
 * of which nothing was saved.
 */
const UNMARKED = [
  /^internal error; reference = \w+$/,
  /constraints? (?:were|was) violated: FOREIGN KEY constraint failed/i,
];

/** What a Durable Object's stub threw: `retryable` and `overloaded` are the platform's marks, or `UNMARKED`. */
export function shardFailure(error: unknown): { retryable: boolean; overloaded: boolean } {
  const marked = (name: "retryable" | "overloaded") =>
    typeof error === "object" && error !== null && Reflect.get(error, name) === true;
  const message = error instanceof Error ? error.message : String(error);
  return {
    retryable: marked("retryable") || UNMARKED.some((pattern) => pattern.test(message)),
    overloaded: marked("overloaded"),
  };
}
