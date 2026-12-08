// Runs once when the server starts: the setup code (first run) is in the log right away,
// not only after someone opens the page.
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return
  const { prepareAuth } = await import("@/lib/server/auth")
  // A damaged auth.json is reported here and again on every request (which fail closed).
  await prepareAuth().catch(() => {})
}
