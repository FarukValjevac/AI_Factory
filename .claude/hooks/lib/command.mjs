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

/** The mark of a quoted text, right after its opening quote, or of a here-document, after its name. */
export const QUOTE = /\uE000(\d+)\uE000/g;
const texts = (s) => (/\s/.test(s) ? "text" : s);

/** Words after which the next word is a command again. */
const LEADING = /^(?:then|do|else|elif|if|while|until|time|!|\{|\}|fi|done|esac)$/;
const WORD = /[^\s;&|()<>"'`$\\#]+/y;
/** `${name` with an operator that takes a pattern: also between double quotes, its quotes are quotes. */
const PATTERN = /\$\{[#!]?(?:\w+|[@*?$!-])(?:\[[^\]]{0,99}\])?[#%/^,]/y;
const PAIR = /'[^'}]*'/y;
/** A here-document's start: `<<E`, `<<-E`, `<<'E'`, `<<\\E`. */
const HEREDOC = /<<(-?)[ \t]*((?:\\.|'[^'\n]*'|"[^"\n]*"|[^\s;&|()<>'"\\])+)/y;
const PLAIN = /^[\w-]+$/;
/** What the sticky `regex` finds at this place: the whole match and its groups. */
const matchAt = (regex, text, at) => {
  regex.lastIndex = at;
  return regex.exec(text) ?? [];
};

/**
 * The command as a shell reads it, for guards that look for commands in it: comments are gone, a quoted text with
 * spaces is `text`, and what runs inside `$(…)`, `<(…)` or backticks stays visible, also between quotes. Words keep
 * their quotes, except plain ones (`git "push"`). Here-documents are gone too, but what runs inside them stays.
 * Never throws; a command that ends inside a quote is returned as far as it was read. `kind`: what `source` is, a
 * command or (`double`) a text in which `$(…)` runs. `quotes`, when given, collects the quoted texts with spaces and
 * the here-documents, for a guard that knows which of them a shell runs: each is marked (QUOTE) with its place in that
 * list.
 */
export function readCommand(source, kind = "command", quotes = undefined) {
  const out = [];
  // What the reader is inside of: a command (`cases`: how many `case` are open, `test`: in `[[ … ]]`), a double-quoted
  // text, or `${…}`.
  const stack = [{ kind, close: "", cases: 0 }];
  let heredocs = []; // started on this line; their texts follow it
  const endless = new Set(); // here-documents without an end, looked for once
  let text = ""; // the literal text read so far between double quotes
  let wordStart = true; // a word (or a comment) can start here
  let first = true; // that word is the name of a command
  let lastWord = "";
  const flush = () => {
    if (text) out.push(texts(text));
    text = "";
  };
  /** The mark for a quoted text; none when nobody asked, or for a single word. */
  const mark = (quote) => (quotes && /\s/.test(quote) ? `\uE000${quotes.push(quote) - 1}\uE000` : "");
  const open = (frame, written) => {
    flush();
    out.push(written);
    stack.push({ cases: 0, ...frame });
    wordStart = first = frame.kind === "command";
  };
  const inWord = () => {
    wordStart = first = false;
  };
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    const inside = stack[stack.length - 1];
    const quoted = inside.kind === "double";
    const word = wordStart && inside.kind === "command" ? matchAt(WORD, source, i)[0] : undefined;
    if (word) {
      if (first && word === "[[") inside.test = true;
      else if (word === "]]") inside.test = false;
      // `)` ends a pattern, not the `$(…)`, between `case` and `esac`.
      if (first && word === "case" && !inside.list) inside.cases++;
      else if (word === "esac" && inside.cases && (first || lastWord === "in")) inside.cases--;
      out.push(word);
      i += word.length - 1;
      lastWord = word;
      wordStart = false;
      first &&= LEADING.test(word);
    } else if (c === "\\") {
      const next = source[++i] ?? "";
      if (next === "\n") continue; // the line goes on
      if (quoted) text += next;
      else out.push(/\w/.test(next) ? next : c + next);
      inWord();
    } else if (c === inside.close && !(c === ")" && inside.cases)) {
      if (c === '"' && PLAIN.test(text) && out[out.length - 1] === c) {
        out[out.length - 1] = text;
        text = "";
      } else {
        flush();
        if (c === '"')
          out[inside.start.out] += mark(source.slice(inside.start.source, i).replace(/\\([$`"\\])/g, "$1"));
        out.push(c);
      }
      stack.pop();
      inWord();
      wordStart = first = c === ")" && !inside.partOfWord;
    } else if (c === "`") {
      // The shell looks for the closing backtick first, whatever is in between, and then reads that as a command.
      let end = i + 1;
      while (end < source.length && source[end] !== "`") end += source[end] === "\\" ? 2 : 1;
      const command = source.slice(i + 1, end).replace(quoted ? /\\([$`\\"])/g : /\\([$`\\])/g, "$1");
      flush();
      out.push("$(", readCommand(command, "command", quotes), ")"); // written as `$(…)`, which the guards know
      i = end;
      inWord();
    } else if (c === "$" && source[i + 1] === "$") {
      i++; // the process id; `$$'a'` holds no `$'…'`
      if (quoted) text += "$$";
      else out.push("$$");
      inWord();
    } else if (c === "$" && source[i + 1] === "(") {
      i++;
      open({ kind: "command", close: ")", partOfWord: true }, "$(");
    } else if (c === "$" && source[i + 1] === "{") {
      open(
        { kind: "braces", close: "}", plain: (quoted || inside.plain) && !matchAt(PATTERN, source, i)[0] },
        "${",
      );
      i++;
    } else if (quoted) text += c;
    else if (c === '"') {
      flush();
      open({ kind: "double", close: '"', start: { source: i + 1, out: out.length } }, c);
    } else if (inside.plain) {
      // `"${x:-it's}"` holds a lone apostrophe. In `"${x:-'"'}"` they are a pair, but `$(…)` between them still runs.
      if (c === "'" && matchAt(PAIR, source, i)[0]) open({ kind: "double", close: "'" }, c);
      else text += c;
    } else if (c === "'") {
      const escapes = out[out.length - 1] === "$"; // $'…'; an escaped dollar was written with its backslash
      let end = i + 1;
      while (end < source.length && source[end] !== "'") end += escapes && source[end] === "\\" ? 2 : 1;
      const quote = source.slice(i + 1, end);
      out.push(!escapes && PLAIN.test(quote) ? quote : `'${mark(quote)}${texts(quote)}'`);
      i = end;
      inWord();
    } else if (
      c === "#" &&
      wordStart &&
      inside.kind === "command" &&
      inside.test !== "group" &&
      !(inside.test && source[i - 1] === "|")
    ) {
      while (i + 1 < source.length && source[i + 1] !== "\n") i++;
    } else if (c === "(" && inside.kind === "command") {
      const before = source[i - 1] ?? "";
      open(
        {
          kind: "command",
          close: ")",
          // `[[ x =~ (#|y) ]]` and `((16#ff))` hold no comment.
          test: (inside.test || before === "(") && "group",
          list: before === "=", // `x=(case a)`: no commands
          // `<(…)`, `>(…)` and `x=(…)` are parts of a word: no comment starts right after them.
          partOfWord: /[<>=]/.test(before),
        },
        c,
      );
    } else if (c === "<" && inside.kind === "command" && inside.test !== "group" && source[i + 1] === "<") {
      const [written = "<<", tabs, name] = source[i + 2] === "<" ? ["<<<"] : matchAt(HEREDOC, source, i);
      if (name)
        heredocs.push({
          out: out.length,
          tabs,
          name: name.replace(/\\(.)|['"]/g, "$1"),
          quoted: /['"\\]/.test(name),
        });
      out.push(written);
      i += written.length - 1;
      wordStart = !name;
      first = false;
    } else if (c === "\n" && inside.kind === "command" && heredocs.length) {
      out.push(c);
      for (const { out: start, tabs, name, quoted } of heredocs) {
        const from = i + 1;
        const key = `${name}\n${tabs}\n${stack.length > 1}`;
        if (endless.has(key)) break;
        let to;
        let line;
        let closes; // `E)` ends it inside `$(…)`
        do {
          to = i + 1; // where this line starts
          i = source.indexOf("\n", to);
          if (i < 0) i = source.length;
          line = source.slice(to, i);
          if (tabs) line = line.replace(/^\t+/, "");
          closes = stack.length > 1 && line.startsWith(`${name})`);
        } while (line !== name && !closes && i < source.length);
        if (closes)
          i -= line.length - name.length + 1; // before the bracket
        else if (line !== name) {
          endless.add(key);
          i = from - 1; // no end: perhaps no here-document at all, so its lines stay
          break;
        }
        out[start] += mark(source.slice(from, to));
        if (!quoted) out.push(readCommand(source.slice(from, to), "double", quotes), "\n");
      }
      heredocs = [];
      wordStart = first = true;
    } else {
      out.push(c);
      wordStart = /[ \t\n;&|()<>]/.test(c);
      first = /[\n;&|()]/.test(c) || (first && wordStart && !/[<>]/.test(c));
    }
  }
  flush();
  return out.join("");
}
