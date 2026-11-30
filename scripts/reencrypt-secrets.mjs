// Re-encrypts every value encrypted with CALENDSO_ENCRYPTION_KEY under a new key.
// Used for the Railway -> Vercel move (docs/railway-to-vercel.md): run it against the
// copied database only, never against the source, so a failure leaves the original intact.
//
// Usage: DATABASE_URL=... OLD_KEY=... NEW_KEY=... node scripts/reencrypt-secrets.mjs [--apply]
// Without --apply it only checks that every value decrypts with OLD_KEY.
import crypto from "node:crypto";
import pg from "pg";

const ALGORITHM = "aes256";

function decrypt(text, key) {
  const [ivHex, ...rest] = text.split(":");
  const decipher = crypto.createDecipheriv(ALGORITHM, Buffer.from(key, "latin1"), Buffer.from(ivHex, "hex"));
  return decipher.update(rest.join(":"), "hex", "utf8") + decipher.final("utf8");
}

function encrypt(text, key) {
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv(ALGORITHM, Buffer.from(key, "latin1"), iv);
  return `${iv.toString("hex")}:${cipher.update(text, "utf8", "hex")}${cipher.final("hex")}`;
}

const TARGETS = [
  { table: "users", id: "id", column: "twoFactorSecret" },
  { table: "users", id: "id", column: "backupCodes" },
  { table: "Credential", id: "id", column: "encryptedKey" },
  { table: "Deployment", id: "id", column: "signatureTokenEncrypted" },
];

const { DATABASE_URL, OLD_KEY, NEW_KEY } = process.env;
const apply = process.argv.includes("--apply");
if (!DATABASE_URL || !OLD_KEY || !NEW_KEY) throw new Error("DATABASE_URL, OLD_KEY and NEW_KEY are required");
if (Buffer.from(NEW_KEY, "latin1").length !== 32) throw new Error("NEW_KEY must be 32 bytes for aes256");
if (OLD_KEY === NEW_KEY) throw new Error("NEW_KEY must differ from OLD_KEY");

const client = new pg.Client({ connectionString: DATABASE_URL });
await client.connect();
try {
  await client.query("BEGIN");
  for (const { table, id, column } of TARGETS) {
    const { rows } = await client.query(
      `SELECT "${id}" AS id, "${column}" AS value FROM "${table}" WHERE "${column}" IS NOT NULL FOR UPDATE`
    );
    for (const row of rows) {
      const plain = decrypt(row.value, OLD_KEY);
      const next = encrypt(plain, NEW_KEY);
      if (decrypt(next, NEW_KEY) !== plain) throw new Error(`Round trip failed for ${table}.${column} id ${row.id}`);
      if (apply) await client.query(`UPDATE "${table}" SET "${column}" = $1 WHERE "${id}" = $2`, [next, row.id]);
    }
    console.log(`${table}.${column}: ${rows.length} value(s) ${apply ? "re-encrypted" : "decrypt OK"}`);
  }
  await client.query(apply ? "COMMIT" : "ROLLBACK");
} catch (error) {
  await client.query("ROLLBACK");
  throw error;
} finally {
  await client.end();
}
