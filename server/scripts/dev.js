// Local server: node scripts/dev.js  (uses ./local.db, prints confirmation links)
// Point Link at it with DRIVEWOOD_API=http://<this computer's address>:8787
import http from "node:http";
import crypto from "node:crypto";

process.env.TURSO_DATABASE_URL ||= "file:local.db";
process.env.MAIL_MODE ||= "log";
process.env.JWT_SECRET ||= crypto.randomBytes(32).toString("hex");
const port = Number(process.env.PORT || 8787);
process.env.PUBLIC_URL ||= `http://localhost:${port}`;

const { handle } = await import("../src/app.js");
http.createServer(handle).listen(port, () => {
  console.log(`drivewood-api on http://localhost:${port} (database ${process.env.TURSO_DATABASE_URL})`);
});
