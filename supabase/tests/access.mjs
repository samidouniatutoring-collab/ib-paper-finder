import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { readFileSync } from "node:fs";
// Paper Finder access checks: anon, new sign-ups and homework-only students must not see papers.
// From the repo root:  npm i --no-save @electric-sql/pglite@0.6 && node supabase/tests/access.mjs
async function as(db, role, userId, fn) {
  await db.exec("begin");
  try {
    await db.exec(`set local role ${role}`);
    await db.query(`select set_config('request.jwt.claim.sub', $1, true)`, [userId ?? ""]);
    const out = await fn();
    await db.exec("commit");
    return out;
  } catch (e) { await db.exec("rollback"); throw e; }
}
async function addUser(db, email, meta = {}) {
  return (await db.query(`insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id`, [email, JSON.stringify(meta)])).rows[0].id;
}
const db = new PGlite({ extensions: { pgcrypto } });
await db.exec(readFileSync(new URL("./prelude.sql", import.meta.url), "utf8"));
const schema = readFileSync(new URL("../schema.sql", import.meta.url), "utf8");
await db.exec(schema); await db.exec(schema); // re-run safe
const owner = await addUser(db, "samidouniatutoring@gmail.com", { full_name: "Sami" });
const stranger = await addUser(db, "stranger@test.local", {});
const student = await addUser(db, "student@test.local", {});
await db.query(`update profiles set status='approved', access='homework' where id=$1`, [student]);
const p = (await db.query(`insert into papers (storage_path, file_hash, original_name, subject, level, year, session, timezone, paper_number, kind) values ('bm/2025/p1.pdf','h1','p1.pdf','Business','HL',2025,'May','TZ1',1,'paper') returning id`)).rows[0].id;
await db.query(`insert into storage.objects (bucket_id, name) values ('papers', 'bm/2025/p1.pdf')`);
let failures = 0;
const expect = (l, ok, x = "") => { console.log((ok ? "PASS " : "FAIL ") + l + (ok ? "" : " " + x)); if (!ok) failures++; };
const q = async (role, uid, sql) => { try { return (await as(db, role, uid, () => db.query(sql))).rows; } catch (e) { return { error: e.message }; } };
const none = (r) => r.error || r.length === 0;
expect("owner promoted automatically", (await db.query(`select role,status from profiles where id=$1`, [owner])).rows[0].role === "owner");
expect("anon can't list papers", none(await q("anon", null, "select * from papers")));
expect("anon can't read paper files", none(await q("anon", null, "select * from storage.objects")));
expect("new sign-up (not approved) sees no papers", none(await q("authenticated", stranger, "select * from papers")));
expect("new sign-up can't read paper files", none(await q("authenticated", stranger, "select * from storage.objects where bucket_id='papers'")));
expect("new sign-up can't approve himself", (await q("authenticated", stranger, "update profiles set status='approved', access='full' where id=auth.uid() returning id")).length === 0 &&
  (await db.query(`select status from profiles where id=$1`, [stranger])).rows[0].status === "pending");
expect("approved homework-only student sees no paper without homework", none(await q("authenticated", student, "select * from papers")));
expect("student can't upload papers", !!(await q("authenticated", student, "insert into storage.objects (bucket_id,name) values ('papers','x.pdf') returning id")).error);
expect("bucket is private", (await db.query(`select public from storage.buckets where id='papers'`)).rows[0].public === false);
expect("owner sees the paper", (await q("authenticated", owner, "select id from papers")).length === 1);
console.log(failures ? `${failures} FAILED` : "All Paper Finder access checks passed.");
if (failures) process.exitCode = 1;
