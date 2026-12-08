// Container entrypoint: honours PUID/PGID (default 1000:1000), gives the data folder to that user,
// then permanently drops root before the dashboard starts. If the container was started with a
// non-root user (compose `user:`), it just starts the dashboard.
"use strict";
const fs = require("node:fs");
const path = require("node:path");

function die(msg) {
  console.error(`[specula] ${msg}`);
  process.exit(1);
}

// Symbolic links are changed themselves (lchown) and never followed, so a link in the data folder
// can't hand a file outside it to the runtime user.
function chownTree(dir, uid, gid) {
  fs.lchownSync(dir, uid, gid);
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) chownTree(p, uid, gid);
    else fs.lchownSync(p, uid, gid);
  }
}

// true if anything in the tree belongs to someone else (stops at the first such entry)
function foreign(dir, uid, gid) {
  const st = fs.lstatSync(dir);
  if (st.uid !== uid || st.gid !== gid) return true;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory() ? foreign(p, uid, gid) : fs.lstatSync(p).uid !== uid) return true;
  }
  return false;
}

if (typeof process.getuid === "function" && process.getuid() === 0) {
  const id = (name) => {
    const raw = (process.env[name] || "").trim() || "1000";
    if (!/^\d{1,9}$/.test(raw)) die(`${name} must be a number, got "${raw}".`);
    return Number(raw);
  };
  const uid = id("PUID"),
    gid = id("PGID");
  if (uid === 0 || gid === 0) die("PUID/PGID 0 (root) is not allowed. Use a normal user id such as 1000.");

  const dir = path.resolve(process.env.DATA_DIR || "/data");
  // never the root folder or a system path: it gets chown -R
  if (/^\/(bin|boot|dev|etc|lib|lib64|proc|root|run|sbin|sys|usr|var|app|tmp)?(\/|$)/.test(dir))
    die(`DATA_DIR must be a dedicated folder such as /data, got "${dir}".`);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  // Only touch ownership when it's off, so a big data folder doesn't slow every start.
  if (foreign(dir, uid, gid)) {
    console.log(`[specula] Setting ownership of ${dir} to ${uid}:${gid}`);
    chownTree(dir, uid, gid);
  }
  // Secrets and the password hash are for the dashboard's user only.
  fs.chmodSync(dir, 0o700);

  process.setgroups([]);
  process.setgid(gid);
  process.setuid(uid);
  try {
    process.setuid(0);
    die("could not drop root privileges");
  } catch (e) {
    if (e.code !== "EPERM") throw e;
  }
  console.log(`[specula] Running as ${process.getuid()}:${process.getgid()}`);
}

require("./server.js");
