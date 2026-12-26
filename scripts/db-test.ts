/**
 * Offline database tests for the migrations, against a throwaway local
 * PostgreSQL cluster (no Supabase, no network). Usage: bun run test:db
 *
 * Needs PostgreSQL server binaries (initdb, pg_ctl). Set PG_BIN to their
 * folder, or install PostgreSQL in the default Windows location. The cluster
 * lives in a temp folder and is deleted afterwards.
 */
import { SQL } from "bun";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

function findPgBin(): string {
  if (process.env.PG_BIN) return process.env.PG_BIN;
  const root = "C:/Program Files/PostgreSQL";
  const versions = existsSync(root)
    ? readdirSync(root)
        .filter((v) => existsSync(`${root}/${v}/bin/initdb.exe`))
        .sort((a, b) => Number(b) - Number(a))
    : [];
  if (versions.length) return `${root}/${versions[0]}/bin`;
  throw new Error("PostgreSQL binaries not found. Set PG_BIN.");
}

const bin = findPgBin();
const exe = (name: string) => join(bin, process.platform === "win32" ? `${name}.exe` : name);
const dir = mkdtempSync(join(tmpdir(), "tagde-db-test-"));
const port = 55432 + Math.floor(Math.random() * 1000);
// Output is not captured: on Windows the server inherits the pipes and would keep them open.
const run = (cmd: string, args: string[]) => {
  const r = spawnSync(exe(cmd), args, { stdio: "ignore" });
  if (r.status !== 0) throw new Error(`${cmd} failed with status ${r.status}`);
};

let failures = 0;
let passes = 0;
async function test(name: string, fn: () => Promise<void>) {
  try {
    await fn();
    passes++;
    console.log(`  ok   ${name}`);
  } catch (e) {
    failures++;
    console.log(`  FAIL ${name}\n       ${e instanceof Error ? e.message : String(e)}`);
  }
}
function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
function equal(actual: unknown, expected: unknown, message: string) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) throw new Error(`${message}: expected ${b}, got ${a}`);
}

run("initdb", ["-D", dir, "-U", "postgres", "-A", "trust", "-E", "UTF8", "--no-instructions"]);
run("pg_ctl", [
  "-D",
  dir,
  "-l",
  join(dir, "log.txt"),
  "-o",
  `-p ${port} -c listen_addresses=localhost`,
  "-w",
  "start",
]);

const url = `postgres://postgres@localhost:${port}/postgres`;
// A stuck lock would otherwise leave the cluster running. Stop it and fail instead.
const watchdog = setTimeout(() => {
  console.log("FAIL timed out after 120 s");
  spawnSync(exe("pg_ctl"), ["-D", dir, "-m", "immediate", "-w", "stop"], { stdio: "ignore" });
  rmSync(dir, { recursive: true, force: true });
  process.exit(1);
}, 120_000);
watchdog.unref();
const sql = new SQL(url);
try {
  // Roles that Supabase provides and the migrations grant to.
  await sql.unsafe(
    "create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;",
  );
  const migrations = readdirSync("supabase/migrations")
    .filter((f) => f.endsWith(".sql"))
    .sort();
  for (const file of migrations)
    await sql.unsafe(readFileSync(`supabase/migrations/${file}`, "utf8"));
  console.log(`Applied ${migrations.length} migrations to PostgreSQL in ${bin}`);

  const P = "11111111-1111-4111-8111-111111111111";
  const Q = "22222222-2222-4222-8222-222222222222";
  const GONE = "33333333-3333-4333-8333-333333333333";

  async function reset(consent = true) {
    await sql`delete from public.profiles`;
    await sql`insert into public.profiles (id, health_consent) values (${P}, ${consent}), (${Q}, true)`;
  }
  async function note(profile: string, content: string, category = "general"): Promise<number> {
    const [row] = await sql`insert into public.memories (profile_id, content, category)
      values (${profile}, ${content}, ${category}) returning id`;
    return Number(row.id);
  }
  const notes = async (profile: string) =>
    (
      await sql`select content, category from public.memories where profile_id = ${profile} order by content`
    ).map((r: { content: string; category: string }) => `${r.category}:${r.content}`);
  const save = (db: SQL, profile: string, ids: number[], facts: object[]) =>
    db`select public.save_memories(${profile}::uuid, ${`{${ids.join(",")}}`}::bigint[], ${facts}::jsonb) as r`;
  // Bun queries run only when awaited; Promise.resolve starts one without waiting for it.
  const start = <T>(query: PromiseLike<T>) => Promise.resolve(query);
  /** Resolves once another session is blocked on a lock: the order is then fixed, no sleeping. */
  async function waitForLockWait() {
    for (let i = 0; i < 200; i++) {
      const [row] = await sql`select count(*)::int as n from pg_locks where not granted`;
      if (row.n > 0) return;
      await Bun.sleep(25);
    }
    throw new Error("The second session never waited on the lock");
  }

  console.log("save_memories");
  await test("replaces and inserts together", async () => {
    await reset();
    const old = await note(P, "Trains at 6 AM");
    await note(P, "Works night shifts");
    equal(
      (await save(sql, P, [old], [{ content: "Trains after 7 PM", category: "general" }]))[0].r,
      "ok",
      "result",
    );
    equal(await notes(P), ["general:Trains after 7 PM", "general:Works night shifts"], "notes");
  });

  await test("a failed insert rolls back the deletion (originals kept)", async () => {
    await reset();
    const old = await note(P, "Trains at 6 AM");
    const tooLong = { content: "x".repeat(201), category: "general" };
    const err = await save(
      sql,
      P,
      [old],
      [{ content: "Trains after 7 PM", category: "general" }, tooLong],
    ).catch((e) => e);
    assert(
      err instanceof Error && /check constraint/.test(err.message),
      `expected the check constraint to fail, got ${err}`,
    );
    equal(await notes(P), ["general:Trains at 6 AM"], "original note survives");
  });

  await test("an invalid category or missing content also rolls back", async () => {
    await reset();
    const old = await note(P, "Trains at 6 AM");
    const err = await save(sql, P, [old], [{ category: "general" }]).catch((e) => e);
    assert(
      err instanceof Error && /null value/.test(err.message),
      `expected the not-null constraint to fail, got ${err}`,
    );
    equal(await notes(P), ["general:Trains at 6 AM"], "original note survives");
  });

  await test("duplicate replacement ids and duplicate facts store one note", async () => {
    await reset();
    const old = await note(P, "Trains at 6 AM");
    await save(
      sql,
      P,
      [old, old],
      [
        { content: "Trains after 7 PM", category: "general" },
        { content: "  trains after 7 pm ", category: "general" },
        { content: "Trains after 7 PM", category: "general" },
      ],
    );
    equal(await notes(P), ["general:Trains after 7 PM"], "one corrected note");
  });

  await test("a fact matching a legacy note (case or spacing) is not duplicated", async () => {
    await reset();
    await note(P, "Likes Deadlifts ");
    await save(sql, P, [], [{ content: "likes deadlifts", category: "general" }]);
    equal(await notes(P), ["general:Likes Deadlifts "], "legacy note kept, no copy");
  });

  await test("replacing a note with the same text keeps exactly one", async () => {
    await reset();
    const old = await note(P, "Trains after 7 PM");
    await save(sql, P, [old], [{ content: "Trains after 7 PM", category: "general" }]);
    equal(await notes(P), ["general:Trains after 7 PM"], "one note");
  });

  await test("a note from another profile is rejected and nothing changes", async () => {
    await reset();
    const mine = await note(P, "Mine");
    const theirs = await note(Q, "Theirs");
    const err = await save(sql, P, [mine, theirs], [{ content: "New", category: "general" }]).catch(
      (e) => e,
    );
    assert(
      err instanceof Error && /another profile/.test(err.message),
      `expected a rejection, got ${err}`,
    );
    equal(await notes(P), ["general:Mine"], "caller unchanged");
    equal(await notes(Q), ["general:Theirs"], "other profile unchanged");
  });

  await test("a deleted profile writes nothing and reports missing", async () => {
    await reset();
    equal(
      (await save(sql, GONE, [], [{ content: "x", category: "general" }]))[0].r,
      "missing",
      "result",
    );
    const [row] =
      await sql`select count(*)::int as n from public.memories where profile_id = ${GONE}`;
    equal(row.n, 0, "no orphan rows");
  });

  await test("too many facts are refused", async () => {
    await reset();
    const facts = Array.from({ length: 11 }, (_, i) => ({ content: `f${i}`, category: "general" }));
    const err = await save(sql, P, [], facts).catch((e) => e);
    assert(
      err instanceof Error && /Invalid memory update/.test(err.message),
      `expected refusal, got ${err}`,
    );
  });

  await test("concurrent extractions replacing the same note both finish consistently", async () => {
    await reset();
    const old = await note(P, "Trains at 6 AM");
    const a = await sql.reserve();
    const b = await sql.reserve();
    try {
      await a`begin`;
      await save(a, P, [old], [{ content: "Trains after 7 PM", category: "general" }]);
      const second = start(save(b, P, [old], [{ content: "Trains at 9 PM", category: "general" }]));
      await waitForLockWait();
      await a`commit`;
      equal((await second)[0].r, "ok", "second save");
      equal(await notes(P), ["general:Trains after 7 PM", "general:Trains at 9 PM"], "notes");
    } finally {
      await a`rollback`.catch(() => {});
      a.release();
      await b`rollback`.catch(() => {});
      b.release();
    }
  });

  console.log("health consent");
  await test("health notes need consent; general notes in the same save are kept", async () => {
    await reset(false);
    await save(
      sql,
      P,
      [],
      [
        { content: "Sore left knee", category: "health" },
        { content: "Trains after 7 PM", category: "general" },
      ],
    );
    equal(await notes(P), ["general:Trains after 7 PM"], "only the general note");
  });

  await test("extraction first, revocation second: revocation removes the health note", async () => {
    await reset(true);
    const extraction = await sql.reserve();
    const revocation = await sql.reserve();
    try {
      await extraction`begin`;
      await save(
        extraction,
        P,
        [],
        [
          { content: "Sore left knee", category: "health" },
          { content: "Trains after 7 PM", category: "general" },
        ],
      );
      const revoke = start(revocation`select public.set_health_consent(${P}::uuid, false)`);
      await waitForLockWait();
      await extraction`commit`;
      await revoke;
      equal(await notes(P), ["general:Trains after 7 PM"], "health note gone, general kept");
    } finally {
      await extraction`rollback`.catch(() => {});
      extraction.release();
      await revocation`rollback`.catch(() => {});
      revocation.release();
    }
  });

  await test("revocation first, extraction second: the extraction cannot recreate it", async () => {
    await reset(true);
    await note(P, "Old shoulder injury", "health");
    const revocation = await sql.reserve();
    const extraction = await sql.reserve();
    try {
      await revocation`begin`;
      await revocation`select public.set_health_consent(${P}::uuid, false)`;
      const write = start(
        save(
          extraction,
          P,
          [],
          [
            { content: "Sore left knee", category: "health" },
            { content: "Trains after 7 PM", category: "general" },
          ],
        ),
      );
      await waitForLockWait();
      await revocation`commit`;
      equal((await write)[0].r, "ok", "save");
      equal(await notes(P), ["general:Trains after 7 PM"], "no health notes at all");
    } finally {
      await revocation`rollback`.catch(() => {});
      revocation.release();
      await extraction`rollback`.catch(() => {});
      extraction.release();
    }
  });

  await test("a direct insert also needs consent, and an update to health is refused", async () => {
    await reset(false);
    await sql`insert into public.memories (profile_id, content, category) values (${P}, 'Knee pain', 'health')`;
    equal(await notes(P), [], "insert skipped");
    const id = await note(P, "Trains after 7 PM");
    const err = await sql`update public.memories set category = 'health' where id = ${id}`.catch(
      (e) => e,
    );
    assert(
      err instanceof Error && /requires consent/.test(err.message),
      `expected refusal, got ${err}`,
    );
  });

  await test("revocation affects only the caller's profile", async () => {
    await reset(true);
    await note(P, "Knee pain", "health");
    await note(P, "Trains after 7 PM");
    await note(Q, "Back pain", "health");
    const [row] = await sql`select public.set_health_consent(${P}::uuid, false) as r`;
    equal(row.r, true, "result");
    equal(await notes(P), ["general:Trains after 7 PM"], "caller");
    equal(await notes(Q), ["health:Back pain"], "other profile untouched");
    const [gone] = await sql`select public.set_health_consent(${GONE}::uuid, false) as r`;
    equal(gone.r, false, "missing profile");
  });

  console.log("access");
  await test("only service_role may call the functions", async () => {
    const rows = await sql`
      select r.rolname, has_function_privilege(r.rolname, 'public.save_memories(uuid,bigint[],jsonb)', 'execute') as save,
             has_function_privilege(r.rolname, 'public.set_health_consent(uuid,boolean)', 'execute') as consent
      from pg_roles r where r.rolname in ('anon', 'authenticated', 'service_role') order by r.rolname`;
    equal(
      rows.map((r: { rolname: string; save: boolean; consent: boolean }) => [
        r.rolname,
        r.save,
        r.consent,
      ]),
      [
        ["anon", false, false],
        ["authenticated", false, false],
        ["service_role", true, true],
      ],
      "privileges",
    );
  });
} finally {
  await sql.close();
  spawnSync(exe("pg_ctl"), ["-D", dir, "-m", "fast", "-w", "stop"], { stdio: "ignore" });
  rmSync(dir, { recursive: true, force: true });
}

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
