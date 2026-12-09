import { decrypt } from "./crypto.js";
import { validateRecord } from "./model.js";
import { validateDeletion, validateRouting } from "./deletion.js";

export async function readEnvelope(sync, envelope) {
  const record = await decrypt(sync.key, sync.config.id, "record", envelope);

  if (record.id !== envelope.id)
    throw Error("Encrypted record identity mismatch.");

  if (record.deleted === true) validateDeletion(record);
  else validateRecord(record);

  validateRouting(envelope, record);
  return record;
}

export async function migrateRoutes(sync) {
  for (;;) {
    const page = await sync.request("routes");
    if (!Array.isArray(page.entries) || page.entries.length > 25)
      throw Error("Invalid routing migration page.");
    if (!page.entries.length) return;

    const entries = [];
    for (const envelope of page.entries) {
      const record = await readEnvelope(sync, envelope);
      entries.push({ id: record.id, note: record.note });
    }

    await sync.request("routes", "POST", { entries });
  }
}
