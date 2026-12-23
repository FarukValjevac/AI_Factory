/**
 * The command with its own variables filled in: `S=/tmp/x; gh … --body-file $S/b.md` names /tmp/x/b.md. Only a
 * variable that is set to the same plain value everywhere in the command counts, each time in a statement of its own;
 * the others stay as written, and the guards treat them as unknown.
 */
export function expandVariables(command) {
  const values = new Map();
  const unknown = new Set();
  const assignment =
    /(?<=^|[\s;&|(])(?:([A-Za-z_]\w*)(\+?)=|(?:for|read(?:\s+-\w+)*)\s+([A-Za-z_]\w*))((?:"[^"$`\\]*"|'[^']*'|[^\s;&|()$`"'\\])*)(?=(\s*(?:[;&|\n)]|$|[A-Za-z_]\w*=))?)/g;
  for (const [, name, append, loop, value, ends] of command.matchAll(assignment)) {
    const plain = value?.replace(/["']/g, "");
    if (loop || append || ends === undefined || (values.has(name) && values.get(name) !== plain))
      unknown.add(loop ?? name);
    else values.set(name, plain);
  }
  return command.replace(/\$(?:(\w+)|\{(\w+)\})/g, (written, a, b) => {
    const name = a ?? b;
    return values.has(name) && !unknown.has(name) ? values.get(name) : written;
  });
}
