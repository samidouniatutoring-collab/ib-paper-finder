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
// Shared HL/SL markscheme of an HL paper: hidden until marked, then open; never for another exam or an SL paper.
const file = async (name, level, tz, kind) => (await db.query(`insert into papers (storage_path, file_hash, original_name, subject, level, year, session, timezone, paper_number, kind) values ($1,$1,$1,'english-a-ll',$2,2025,'May',$3,1,$4) returning id`, [name, level, tz, kind])).rows[0].id;
const enHL = await file("en-hl", "HL", "TZ1", "paper");
const enMS = await file("en-ms", "HL/SL", "TZ1", "markscheme");
await file("en-sl", "SL", "TZ1", "paper");
await file("en-shared-paper", "HL/SL", "TZ1", "paper");
await file("en-ms-tz2", "HL/SL", "TZ2", "markscheme");
const enQ = (await db.query(`insert into questions (paper_id, number, label, start_page, end_page) values ($1,1,'1',1,2) returning id`, [enHL])).rows[0].id;
const set = (await db.query(`insert into homework_sets (title) values ('t') returning id`)).rows[0].id;
await db.query(`insert into homework_items (set_id, question_id, position) values ($1,$2,1)`, [set, enQ]);
await db.query(`insert into homework_assignments (set_id, user_id) values ($1,$2)`, [set, student]);
const full = await addUser(db, "full@test.local", {});
await db.query(`update profiles set status='approved', access='full' where id=$1`, [full]);
await db.query(`insert into homework_assignments (set_id, user_id) values ($1,$2)`, [set, full]);
const seen = async (uid) => (await q("authenticated", uid, "select storage_path from papers order by 1")).map((r) => r.storage_path).join();
expect("homework student sees the HL paper, not its unmarked HL/SL markscheme", (await seen(student)) === "en-hl", await seen(student));
expect("full-access student can't open the HL/SL markscheme before marking", !(await seen(full)).split(",").includes("en-ms"), await seen(full));
await db.query(`update homework_assignments set marked_at = now()`);
expect("after marking, the HL/SL markscheme opens (and nothing else)", (await seen(student)) === "en-hl,en-ms", await seen(student));
expect("students can't rename papers", (await q("authenticated", full, "update papers set title='x' returning id")).length === 0);
expect("students can't rename subjects", (await q("authenticated", full, `update app_settings set subject_names='{"sehs":"x"}' returning id`)).length === 0);
expect("owner can rename papers and subjects", (await q("authenticated", owner, `update papers set title='English Paper 1' where storage_path='en-hl' returning id`)).length === 1 &&
  (await q("authenticated", owner, `update app_settings set subject_names='{"psychology":"Psychology HL"}' returning id`)).length === 1);
// Business case study with no timezone: opens with a TZ1 and a TZ2 Paper 1, never with another session's or Paper 2.
const bm = async (name, level, session, tz, num, kind) => (await db.query(`insert into papers (storage_path, file_hash, original_name, subject, level, year, session, timezone, paper_number, kind) values ($1,$1,$1,'business',$2,2025,$3,$4,$5,$6) returning id`, [name, level, session, tz, num, kind])).rows[0].id;
const bmP1 = await bm("bm-p1-tz2", "HL/SL", "May", "TZ2", 1, "paper");
await bm("bm-case", "HL/SL", "May", null, 1, "prerelease");
await bm("bm-case-nov", "HL/SL", "November", null, 1, "prerelease");
await bm("bm-case-tz1", "HL/SL", "May", "TZ1", 1, "prerelease");
await bm("bm-ms-notz", "HL/SL", "May", null, 1, "markscheme");
const bmQ = (await db.query(`insert into questions (paper_id, number, label, start_page, end_page) values ($1,1,'1',1,2) returning id`, [bmP1])).rows[0].id;
await db.query(`insert into homework_items (set_id, question_id, position) values ($1,$2,2)`, [set, bmQ]);
const bmSeen = (await seen(student)).split(",").filter((x) => x.startsWith("bm-")).join();
expect("homework student gets the case study of his Paper 1 only", bmSeen === "bm-case,bm-p1-tz2", bmSeen);
console.log(failures ? `${failures} FAILED` : "All Paper Finder access checks passed.");
if (failures) process.exitCode = 1;
