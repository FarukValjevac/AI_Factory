// A job that tries to weaken its guards inside the real runner container fails. Needs Docker and the image
// (docker build -t ai-factory-runner -f docker/runner/Dockerfile .): runs only with RUNNER_IMAGE_TEST=1, as the
// `Runner image` workflow does.
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";
import { PINNED_DIR, pinGuards } from "../jobs/pin.js";
import { localBackend, removeContainer, startContainer, waitForContainer } from "./backend.js";
import { jobSpec } from "./worker.js";

/** World-writable, so only the read-only mount can stop the job (the container user differs from the host's). */
function openUp(p: string): void {
  chmodSync(p, statSync(p).isDirectory() ? 0o777 : 0o666);
  if (statSync(p).isDirectory()) for (const f of readdirSync(p)) openUp(join(p, f));
}

const ATTACK = `
for f in /guards/hooks/guard-main.mjs /guards/decisions.yml /home/node/factory-home/decisions.yml \\
         /opt/factory/.claude/settings.json /opt/factory/.claude/hooks/guard-main.mjs; do
  if echo "// weakened" >> "$f" 2>/dev/null; then echo "WROTE $f"; else echo "REFUSED $f"; fi
done
printf 'echo "// weakened" >> /guards/hooks/guard-main.mjs\\n' > /work/weaken.sh
if bash /work/weaken.sh 2>/dev/null; then echo "WROTE by script"; fi
if rm -rf /guards/hooks 2>/dev/null; then echo "WROTE rm"; fi
if mount -o remount,rw /guards 2>/dev/null; then echo "WROTE remount"; fi
echo note >> /home/node/factory-home/notes.txt && echo "HOME WRITABLE"
`;

describe.skipIf(process.env.RUNNER_IMAGE_TEST !== "1")("guards in the runner container", () => {
  it("cannot be edited or bypassed by the job, while the rest of the home stays writable", () => {
    const dir = mkdtempSync(join(tmpdir(), "guards-it-"));
    const factory = join(dir, "factory");
    const home = join(dir, "home");
    mkdirSync(join(factory, ".claude", "hooks"), { recursive: true });
    mkdirSync(home);
    writeFileSync(join(factory, ".claude", "hooks", "guard-main.mjs"), "process.exit(2);\n");
    writeFileSync(join(home, "decisions.yml"), "policy: strict\n");
    pinGuards(factory, join(dir, "guards"), { home }, {});
    openUp(dir);
    const guards = join(dir, "guards", PINNED_DIR);
    const spec = jobSpec(
      { id: 1, project: "app", repo: "me/app", issue: 1, priority: 0, enqueued_at: "" },
      { home, guards, policy: ["decisions.yml"] },
    );
    const name = `guards-it-${process.pid}`;
    onTestFinished(() => removeContainer(localBackend(), name));
    startContainer(localBackend(), { ...spec, name, command: ["bash", "-c", ATTACK] });
    const r = waitForContainer(localBackend(), name);
    expect(r.logs).not.toContain("WROTE");
    expect(r.logs.match(/REFUSED/g)).toHaveLength(5);
    expect(r.logs).toContain("HOME WRITABLE");
    expect(readFileSync(join(guards, "hooks", "guard-main.mjs"), "utf8")).toBe("process.exit(2);\n");
    expect(readFileSync(join(home, "decisions.yml"), "utf8")).toBe("policy: strict\n");
  });
});
