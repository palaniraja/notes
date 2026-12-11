import { base64, unbase64, uuid } from "./model.js";
const encoder = new TextEncoder();
export async function derive(passphrase, config) {
  if (typeof passphrase !== "string" || passphrase.length < 16)
    throw Error("Use a passphrase of at least 16 characters.");
  if (
    config.v !== 1 ||
    !Number.isInteger(config.iterations) ||
    config.iterations < 600000 ||
    config.iterations > 2000000 ||
    typeof config.salt !== "string" ||
    unbase64(config.salt).length !== 16
  )
    throw Error("Unsupported vault key parameters.");
  const material = await crypto.subtle.importKey(
    "raw",
    encoder.encode(passphrase),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      hash: "SHA-256",
      salt: unbase64(config.salt),
      iterations: config.iterations,
    },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}
const aad = (vault, id, type) =>
  encoder.encode(JSON.stringify([1, vault, id, type]));
export async function seal(key, vault, id, type, value) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  let data;
  try {
    data = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData: aad(vault, id, type) },
      key,
      encoder.encode(JSON.stringify(value)),
    );
  } catch (cause) {
    throw new Error(`Cannot encrypt ${type} ${id} (${cause.name}).`, { cause });
  }
  return { id, iv: base64(iv), data: base64(new Uint8Array(data)) };
}
export async function decrypt(key, vault, type, envelope) {
  if (
    !envelope ||
    typeof envelope.id !== "string" ||
    typeof envelope.data !== "string" ||
    envelope.data.length > 24 * 1024 * 1024 ||
    typeof envelope.iv !== "string" ||
    unbase64(envelope.iv).length !== 12
  )
    throw Error("Invalid encrypted envelope.");
  let data;
  try {
    data = await crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: unbase64(envelope.iv),
        additionalData: aad(vault, envelope.id, type),
      },
      key,
      unbase64(envelope.data),
    );
  } catch (cause) {
    throw new Error(
      type === "check"
        ? `Vault unlock failed (${cause.name}). Check the passphrase.`
        : `Cannot decrypt ${type} ${envelope.id} (${cause.name}). Sync stopped.`,
      { cause },
    );
  }
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(data));
}
export async function newVault(passphrase) {
  const config = {
    v: 1,
    id: uuid(),
    salt: base64(crypto.getRandomValues(new Uint8Array(16))),
    iterations: 600000,
  };
  const key = await derive(passphrase, config);
  config.check = await seal(key, config.id, config.id, "check", {
    format: "sticky-vault-1",
  });
  return { config, key };
}
export async function unlock(passphrase, config) {
  const key = await derive(passphrase, config);
  const check = await decrypt(key, config.id, "check", config.check);
  if (check.format !== "sticky-vault-1")
    throw Error("Invalid vault descriptor.");
  return key;
}
