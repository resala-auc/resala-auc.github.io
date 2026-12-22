// People at a company (the sponsor database). Typed by the team in the portal
// and returned only to members and up. Never read by anything Claude can call
// (lib/store.ts, lib/mcp.ts, lib/sheet.ts), like the old contact fields.
import { type Caller, requireRole } from "./auth.ts";
import type { Row, Sql, Tx } from "./db.ts";
import { z } from "./deps.ts";
import { InputError, normalizeDomain } from "./text.ts";

export const PersonInput = z.object({
  id: z.string().uuid().optional(),
  domain: z.string().trim().max(120).optional(),
  name: z.string().trim().max(200).default(""),
  role: z.string().trim().max(120).default(""),
  email: z.string().trim().max(200).default(""),
  phone: z.string().trim().max(60).default(""),
  notes: z.string().trim().max(2000).default(""),
  is_main: z.boolean().optional(),
  // Pick this person as the contact for one company on one event.
  prospect_id: z.string().uuid().optional(),
});
export type PersonInput = z.infer<typeof PersonInput>;

/** People at a company, main contact first. */
export async function peopleAt(sql: Sql | Tx, companyId: string): Promise<Row[]> {
  return await sql`
    select id, name, role, email, phone, notes, is_main, added_by, created_at, updated_at
    from sp_people where company_id = ${companyId} and removed_at is null
    order by is_main desc, created_at`;
}

/** Adds or changes a person. Members and up. The first person at a company is its main contact. */
export async function savePerson(sql: Sql, caller: Caller, input: PersonInput) {
  requireRole(caller, "member", "add or change people");
  if (input.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email)) throw new InputError("That email doesn't look right.");
  if (!input.name && !input.email && !input.phone) throw new InputError("Give a name, an email or a phone number.");

  return await sql.begin(async (tx: Tx) => {
    let companyId: string;
    let id = input.id;
    if (id) {
      const [person] = await tx`select company_id from sp_people where id = ${id} and removed_at is null for update`;
      if (!person) throw new InputError("That person isn't on the list any more. Reload the page.");
      companyId = person.company_id;
    } else {
      if (!input.domain) throw new InputError("Which company is this person at?");
      const [company] = await tx`select id from sp_companies where domain = ${normalizeDomain(input.domain)}`;
      if (!company) throw new InputError("That company is not in the library.");
      companyId = company.id;
    }

    const [{ has_main: hasMain }] = await tx`
      select exists(select 1 from sp_people where company_id = ${companyId} and is_main and removed_at is null
                    and id is distinct from ${id ?? null}) as has_main`;
    const main = input.is_main ?? (id ? undefined : !hasMain);
    if (main) await tx`update sp_people set is_main = false where company_id = ${companyId} and is_main and id is distinct from ${id ?? null}`;

    if (id) {
      await tx`
        update sp_people set name = ${input.name}, role = ${input.role}, email = ${input.email}, phone = ${input.phone},
               notes = ${input.notes}, is_main = coalesce(${main ?? null}, is_main), updated_at = now()
        where id = ${id}`;
    } else {
      [{ id }] = await tx`
        insert into sp_people (company_id, name, role, email, phone, notes, is_main, added_by)
        values (${companyId}, ${input.name}, ${input.role}, ${input.email}, ${input.phone}, ${input.notes}, ${main ?? false}, ${caller.email})
        returning id`;
    }

    if (input.prospect_id) await pickPerson(tx, input.prospect_id, id!);
    return { saved: true, id };
  });
}

/** Sets the person the team talks to for one company on one event (null = nobody). */
export async function pickPerson(tx: Tx, prospectId: string, personId: string | null) {
  const [p] = await tx`select company_id from sp_prospects where id = ${prospectId}`;
  if (!p) throw new InputError("That prospect does not exist.");
  if (personId) {
    const [person] = await tx`select company_id from sp_people where id = ${personId} and removed_at is null`;
    if (!person || person.company_id !== p.company_id) throw new InputError("That person doesn't work at this company.");
  }
  await tx`update sp_prospects set person_id = ${personId}, updated_at = now() where id = ${prospectId}`;
}

/** Takes a person off the list (Heads and up). Kept, so Undo can put them back. */
export async function removePerson(sql: Sql, caller: Caller, id: string) {
  requireRole(caller, "head", "remove people");
  const [row] = await sql`
    update sp_people set removed_at = now(), removed_by = ${caller.email}, is_main = false
    where id = ${id} and removed_at is null returning id`;
  if (!row) throw new InputError("That person was already removed.");
  return { removed: true };
}

/** Undo of a removal. */
export async function restorePerson(sql: Sql, caller: Caller, id: string) {
  requireRole(caller, "head", "put people back");
  return await sql.begin(async (tx: Tx) => {
    const [person] = await tx`select company_id, removed_at from sp_people where id = ${id} for update`;
    if (!person?.removed_at) throw new InputError("That person is already on the list.");
    const [{ has_main: hasMain }] = await tx`
      select exists(select 1 from sp_people where company_id = ${person.company_id} and is_main and removed_at is null) as has_main`;
    await tx`update sp_people set removed_at = null, removed_by = null, is_main = ${!hasMain}, updated_at = now() where id = ${id}`;
    return { restored: true };
  });
}
