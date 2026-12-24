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

const texts = (s) => (/\s/.test(s) ? "text" : s);

/**
 * The command as a shell reads it, for guards that look for commands in it: comments are gone, a quoted text with
 * spaces is `text`, and what runs inside `$(…)`, `<(…)` or backticks stays visible, also between quotes. Words keep
 * their quotes. Never throws; a command that ends inside a quote is returned as far as it was read.
 */
export function readCommand(source) {
  const out = [];
  // What the reader is inside of: a command (closed by `)` or a backtick), a double-quoted text, or `${…}`.
  const stack = [{ kind: "command", close: "" }];
  let text = ""; // the literal text read so far between double quotes
  let wordStart = true;
  const flush = () => {
    if (text) out.push(texts(text));
    text = "";
  };
  const open = (kind, written, close) => {
    flush();
    out.push(written);
    // Between double quotes, `${x:-it's}` holds no single-quoted text.
    stack.push({ kind, close, plain: kind === "braces" && stack[stack.length - 1].kind === "double" });
    wordStart = kind === "command";
  };
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    const inside = stack[stack.length - 1];
    const quoted = inside.kind === "double";
    if (c === "\\") {
      const next = source[++i] ?? "";
      if (next === "\n") continue; // the line goes on
      if (quoted) text += next;
      else out.push(c + next);
      wordStart = false;
    } else if (c === inside.close) {
      flush();
      out.push(c === "`" ? ")" : c);
      stack.pop();
      wordStart = false;
    } else if (c === "`")
      open("command", "$(", "`"); // written as `$(…)`, which the guards know
    else if (c === "$" && source[i + 1] === "(") {
      i++;
      open("command", "$(", ")");
    } else if (c === "$" && source[i + 1] === "{") {
      i++;
      open("braces", "${", "}");
    } else if (quoted) text += c;
    else if (c === '"') open("double", c, '"');
    else if (c === "'" && !inside.plain) {
      const escapes = out[out.length - 1] === "$"; // $'…'; an escaped dollar was written with its backslash
      let end = i + 1;
      while (end < source.length && source[end] !== "'") end += escapes && source[end] === "\\" ? 2 : 1;
      out.push(`'${texts(source.slice(i + 1, end))}'`);
      i = end;
      wordStart = false;
    } else if (c === "#" && wordStart && inside.kind === "command") {
      while (i + 1 < source.length && source[i + 1] !== "\n") i++;
    } else if (c === "(" && inside.kind === "command") open("command", c, ")");
    else {
      out.push(c);
      wordStart = /[\s;&|()<>]/.test(c);
    }
  }
  flush();
  return out.join("");
}
