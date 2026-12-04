// Confirmation emails.
//   MAIL_MODE=memory  keep them in `outbox` (tests)
//   MAIL_MODE=log     print the link (local development)
//   otherwise         send with Resend (RESEND_API_KEY, MAIL_FROM)
export const outbox = [];

export async function sendConfirmation(to, link) {
  const mode = process.env.MAIL_MODE;
  if (mode === "memory") {
    outbox.push({ to, link });
    return;
  }
  if (mode === "log") {
    console.log(`[mail] confirmation for ${to}: ${link}`);
    return;
  }
  const key = process.env.RESEND_API_KEY;
  const from = process.env.MAIL_FROM;
  if (!key || !from) throw new Error("RESEND_API_KEY and MAIL_FROM must be set");
  const text =
    "Welcome to Drivewood Link.\n\n" +
    "Open this link to confirm your email address:\n" + link + "\n\n" +
    "The link works for 24 hours. If you did not create an account, ignore this email.";
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from, to: [to], subject: "Confirm your Drivewood Link account", text }),
    signal: AbortSignal.timeout(10000),
  });
  if (!r.ok) throw new Error(`mail provider answered ${r.status}`);
}
