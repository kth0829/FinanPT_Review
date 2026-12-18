import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";

const accounts = "auth_export/accounts.json";
const shard = "firestore_export/all_namespaces/all_kinds/";
const metadata = shard + "all_namespaces_all_kinds.export_metadata";
const output = shard + "output-0";
const read = (dir, file) => fs.readFileSync(path.join(dir, file));

function stableUsers(dir) {
  const {users, ...settings} = JSON.parse(read(dir, accounts));
  const byUid = new Map();
  for (const user of users) {
    if (typeof user.localId !== "string" || !user.localId || byUid.has(user.localId)) {
      throw new Error("인증 계정 식별자를 확인할 수 없습니다.");
    }
    // Firebase Auth batchCreate regenerates these two fields from the same
    // uploadTime, even when importing the original hash and salt.
    const {passwordUpdatedAt, validSince, lastRefreshAt, lastLoginAt, ...identity} = user;
    if (lastRefreshAt != null && !Number.isFinite(Date.parse(lastRefreshAt)) ||
        lastLoginAt != null && !/^\d+$/.test(lastLoginAt)) {
      throw new Error("인증 활동 시각이 올바르지 않습니다.");
    }
    if (!user.passwordHash || !Number.isSafeInteger(passwordUpdatedAt) ||
        validSince !== String(Math.floor(passwordUpdatedAt / 1000))) {
      // Preserve independent revocation times and unknown account formats.
      identity.passwordUpdatedAt = passwordUpdatedAt;
      identity.validSince = validSince;
    }
    byUid.set(user.localId, identity);
  }
  return {settings, byUid};
}

// Firestore Emulator 1.22.0, single all-kinds export. Match the entire
// protobuf except the start/end timestamp varints (fields 2 and 3).
function knownMetadata(dir) {
  const bytes = read(dir, metadata);
  const prefix = Buffer.from("\x0a\x24\x0a\x10firestore_export\x10");
  const suffix = Buffer.from("\x12\x0c\x0a\x00\x12\x08output-0");
  if (bytes.length !== prefix.length + 17 + suffix.length ||
      !bytes.subarray(0, prefix.length).equals(prefix) ||
      bytes[prefix.length + 8] !== 0x18 ||
      !bytes.subarray(prefix.length + 17).equals(suffix)) return false;
  function micros(start) {
    let value = 0n;
    for (let i = 0; i < 8; i++) {
      const byte = bytes[start + i];
      if ((byte >= 128) !== (i < 7)) return -1n;
      value |= BigInt(byte & 127) << BigInt(7 * i);
    }
    return value;
  }
  const from = micros(prefix.length);
  const to = micros(prefix.length + 9);
  return from > 0n && to >= from;
}

// Compare a multiset of complete LevelDB log records including their CRC,
// length, type and serialized key/value. Never sort fields or coerce numbers.
// Unknown framing and fragmented records require isolated manual comparison.
function recordHashes(dir) {
  const bytes = read(dir, output);
  const hashes = [];
  let offset = 0;
  while (offset < bytes.length) {
    const left = 32768 - offset % 32768;
    if (left < 7 && offset + left < bytes.length && bytes.subarray(offset, offset + left).every(b => b === 0)) {
      offset += left;
      continue;
    }
    if (offset + 7 > bytes.length || bytes[offset + 6] !== 1) {
      throw new Error("지원하지 않는 Firestore 레코드 형식입니다.");
    }
    const length = bytes.readUInt16LE(offset + 4);
    const end = offset + 7 + length;
    if (!length || length + 7 > left || end > bytes.length) {
      throw new Error("Firestore 레코드의 길이를 확인할 수 없습니다.");
    }
    hashes.push(createHash("sha256").update(bytes.subarray(offset, end)).digest("hex"));
    offset = end;
  }
  if (!hashes.length) throw new Error("비교할 Firestore 레코드가 없습니다.");
  return hashes.sort();
}

// Both file inventories must have passed their own SHA-256 seal verification.
export function compareVerifiedExports(live, saved, liveFiles, savedFiles) {
  const changed = [...new Set([...Object.keys(liveFiles), ...Object.keys(savedFiles)])]
    .filter(key => liveFiles[key] !== savedFiles[key]);
  if (!changed.length) return;
  if (changed.some(key => ![accounts, metadata, output].includes(key) || !liveFiles[key] || !savedFiles[key])) {
    throw new Error("파일 구성, 설정 또는 Storage 내용이 다릅니다.");
  }
  if (changed.includes(accounts) && !isDeepStrictEqual(stableUsers(live), stableUsers(saved))) {
    throw new Error("인증 계정 또는 보안 정보가 다릅니다.");
  }
  if (changed.includes(metadata) || changed.includes(output)) {
    const meta = JSON.parse(read(live, "firebase-export-metadata.json"));
    if (meta.firestore.version !== "1.22.0" || !liveFiles[output] ||
        !knownMetadata(live) || !knownMetadata(saved)) {
      throw new Error("Firestore 내보내기 형식을 안전하게 대조할 수 없습니다.");
    }
    if (!isDeepStrictEqual(recordHashes(live), recordHashes(saved))) {
      throw new Error("Firestore 문서 레코드가 다릅니다.");
    }
  }
}
