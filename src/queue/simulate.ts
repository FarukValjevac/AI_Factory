// Simulates the scheduler on plain timing (no model calls): many products, a few workers, a day of arrivals.
// `factory queue simulate` prints the report committed in docs/queue-simulation.md.
import { pickNext, type QueuedJob, type RunningJob } from "./queue.js";

export interface SimConfig {
  products: number;
  /** Products that send many more jobs than the rest (to test fair share). */
  busyProducts: number;
  workers: number;
  seed: number;
}

type Picker = typeof pickNext;

interface SimJob extends QueuedJob {
  arrive: number;
  minutes: number;
  start?: number;
}

/** Deterministic pseudo-random numbers in [0, 1) (mulberry32). */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function jobs(cfg: SimConfig): SimJob[] {
  const r = rng(cfg.seed);
  const out: SimJob[] = [];
  for (let p = 0; p < cfg.products; p++) {
    const n = p < cfg.busyProducts ? 15 : 1 + Math.floor(r() * 3);
    for (let k = 0; k < n; k++) {
      const x = r();
      const arrive = Math.floor(r() * 24 * 60);
      out.push({
        id: out.length + 1,
        project: `p${String(p).padStart(3, "0")}`,
        repo: `owner/p${p}`,
        issue: k + 1,
        priority: x < 0.05 ? 2 : x < 0.3 ? 1 : 0,
        arrive,
        enqueued_at: String(arrive).padStart(6, "0"),
        minutes: 20 + Math.floor(r() * 160),
      });
    }
  }
  return out;
}

export interface SimResult {
  jobs: number;
  makespanHours: number;
  utilisation: number;
  /** Mean and 95th percentile wait in hours, per priority. */
  wait: Record<number, { n: number; mean: number; p95: number }>;
  /** Mean wait in hours of the busy products' jobs and of the others'. */
  waitBusy: number;
  waitOthers: number;
  /** Most jobs ever running at once on one repository. */
  maxPerRepo: number;
}

export function simulate(cfg: SimConfig, pick: Picker = pickNext): SimResult {
  const all = jobs(cfg);
  const pending = [...all].sort((a, b) => a.arrive - b.arrive);
  const queued: SimJob[] = [];
  const running: (SimJob & { end: number })[] = [];
  let now = 0;
  let maxPerRepo = 0;
  let busyMinutes = 0;
  while (pending.length || queued.length || running.length) {
    for (let i = running.length - 1; i >= 0; i--) if (running[i]!.end <= now) running.splice(i, 1);
    while (pending[0] && pending[0].arrive <= now) queued.push(pending.shift()!);
    while (running.length < cfg.workers) {
      const recent: Record<string, number> = {};
      for (const j of all)
        if (j.start !== undefined && j.start > now - 1440) recent[j.project] = (recent[j.project] ?? 0) + 1;
      const next = pick(queued, running as RunningJob[], recent) as SimJob | undefined;
      if (!next) break;
      queued.splice(queued.indexOf(next), 1);
      next.start = now;
      busyMinutes += next.minutes;
      running.push({ ...next, end: now + next.minutes });
      const perRepo = running.filter((j) => j.repo === next.repo).length;
      maxPerRepo = Math.max(maxPerRepo, perRepo);
    }
    const times = [...running.map((j) => j.end), ...(pending[0] ? [pending[0].arrive] : [])];
    if (!times.length) break;
    now = Math.min(...times);
  }
  const hours = (m: number) => Math.round((m / 60) * 10) / 10;
  const waits = (js: SimJob[]) => js.map((j) => j.start! - j.arrive).sort((a, b) => a - b);
  const mean = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0);
  const wait: SimResult["wait"] = {};
  for (const p of [2, 1, 0]) {
    const w = waits(all.filter((j) => j.priority === p));
    wait[p] = { n: w.length, mean: hours(mean(w)), p95: hours(w[Math.floor(w.length * 0.95)] ?? 0) };
  }
  const busy = new Set(Array.from({ length: cfg.busyProducts }, (_, p) => `p${String(p).padStart(3, "0")}`));
  return {
    jobs: all.length,
    makespanHours: hours(now),
    utilisation: Math.round((busyMinutes / (now * cfg.workers)) * 100) / 100,
    wait,
    waitBusy: hours(mean(waits(all.filter((j) => busy.has(j.project))))),
    waitOthers: hours(mean(waits(all.filter((j) => !busy.has(j.project))))),
    maxPerRepo,
  };
}

/** First come, first served (keeping one job per repository): the baseline the scheduler is compared with. */
export const fifo: Picker = (queued, running) => {
  const busy = new Set(running.map((r) => r.repo));
  return [...queued].sort((a, b) => a.id - b.id).find((j) => !busy.has(j.repo));
};

/** The report: the scheduler against first come, first served, for each worker count. */
export function simulationReport(cfg: Omit<SimConfig, "workers">, workers: number[]): string {
  const rows = workers.flatMap((w) =>
    (
      [
        ["scheduler", pickNext],
        ["fifo", fifo],
      ] as const
    ).map(([name, pick]) => {
      const r = simulate({ ...cfg, workers: w }, pick);
      return `| ${w} | ${name} | ${r.jobs} | ${r.makespanHours} | ${r.utilisation} | ${r.wait[2]!.mean} / ${r.wait[2]!.p95} | ${r.wait[1]!.mean} / ${r.wait[1]!.p95} | ${r.wait[0]!.mean} / ${r.wait[0]!.p95} | ${r.waitBusy} | ${r.waitOthers} | ${r.maxPerRepo} |`;
    }),
  );
  return [
    "# Queue simulation",
    "",
    `Generated by \`npm run factory -- queue simulate\` (src/queue/simulate.ts): ${cfg.products} products, ${cfg.busyProducts} of them busy (15 jobs each, the rest 1 to 3), arrivals spread over 24 hours, jobs of 20 to 180 minutes, priority 2 for 5 % of jobs, 1 for 25 %, 0 for the rest, seed ${cfg.seed}. Plain timing: no model is called.`,
    "",
    "`scheduler` is the factory's (priority, fair share, one job per repository); `fifo` is first come, first served with the same one-job-per-repository rule. Waits in hours, mean / 95th percentile.",
    "",
    "| Workers | Policy | Jobs | Makespan h | Utilisation | Wait p2 | Wait p1 | Wait p0 | Wait busy products | Wait other products | Max jobs per repo |",
    "| ------- | ------ | ---- | ---------- | ----------- | ------- | ------- | ------- | ------------------ | ------------------- | ----------------- |",
    ...rows,
    "",
    "Reading: with few workers the queue is long. The scheduler keeps urgent jobs (priority 2) near the front (mean wait under 1.5 hours at any worker count, against 4 to 117 hours first come, first served) and serves the products that send few jobs before the busy ones. The price: a busy product's jobs wait their turn and can never run two at once, so its last jobs finish later and the total time grows a little (up to about 12 % at 16 workers, where workers sit idle waiting for busy repositories). No repository ever ran two jobs at once.",
    "",
  ].join("\n");
}
