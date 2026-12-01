// Adds (or restores) the President as the sponsorship system's first admin.
// Run once after the migration is applied:
//   SUPABASE_DB_URL='postgresql://...' deno run --no-config -A scripts/sponsorship-seed-admin.ts president@aucegypt.edu "Full Name"
// Get the URL from Supabase: Project Settings -> Database -> Connection string (URI).
import postgres from "npm:postgres@3.4.7";

const [emailArg, ...nameParts] = Deno.args;
const email = String(emailArg ?? "").trim().toLowerCase();
if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
  console.error('Usage: deno run --no-config -A scripts/sponsorship-seed-admin.ts <email> ["Full Name"]');
  Deno.exit(1);
}
const url = Deno.env.get("SUPABASE_DB_URL");
if (!url) {
  console.error("Set SUPABASE_DB_URL to the project's database connection string.");
  Deno.exit(1);
}
const sql = postgres(url, { prepare: false, max: 1 });
try {
  await sql`
    insert into sp_users (email, name, role, active) values (${email}, ${nameParts.join(" ")}, 'admin', true)
    on conflict (email) do update set role = 'admin', active = true,
      name = case when excluded.name = '' then sp_users.name else excluded.name end`;
  console.log(`${email} is now the sponsorship admin. Sign in to the portal with that Google account.`);
} finally {
  await sql.end();
}
