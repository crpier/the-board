import { bindCommands } from "../platform/effects.mjs";

async function transaction(board, operation, payload, files = []) {
  const { database, name, keyPath, mode, commands } = board.message("local-open", operation);

  const db = await new Promise((resolve, reject) => {
    let blocked = false;
    const request = indexedDB.open(database, 1);

    request.onupgradeneeded = () => {
      request.result.createObjectStore(name, { keyPath });
      request.result.createObjectStore("files");
    };

    request.onerror = () => reject(request.error);
    request.onblocked = () => {
      blocked = true;
      reject(Error("Close other Board windows and retry."));
    };

    request.onsuccess = () => {
      if (blocked) return request.result.close();
      request.result.onversionchange = () => request.result.close();
      resolve(request.result);
    };
  });

  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction([name, "files"], mode);
      const records = tx.objectStore(name);
      const blobs = tx.objectStore("files");
      const bodies = [];
      let record, plan, reason;
      tx.oncomplete = () => resolve({ record, plan, bodies });
      tx.onabort = () => reject(reason || tx.error || Error("Local storage failed."));

      const issue = bindCommands({
        Get: ({ key }) => {
          record = records.get(key);
        },
        Scan: ({ markers }) =>
          read(records.getAll(), (rows) => {
            const entries = rows.map(({ id, batchId, order, name, type, size, receivedAt }) => ({
              id,
              batchId,
              order,
              name,
              type,
              size,
              receivedAt,
            }));

            const scan = { payload, rows: entries, now: Date.now() };

            if (markers) scan.markers = rows.filter(({ id }) => marked(id)).map(({ id }) => id);

            return storagePlan(board.page, JSON.stringify({ [operation]: scan }));
          }),
        Revision: ({ key }) =>
          read(records.get(key), (row) => {
            return draftPlan(
              board.message("draft-write", {
                owner: key,
                edit: payload,
                current: row?.revision ?? null,
              }),
            );
          }),
        ReadFile: ({ key, index }) => bodies.push({ index, request: blobs.get(key) }),
        Insert({ entry, index }) {
          records.add(entry);
          blobs.add(files[index], entry.id);
        },
        Put: ({ key, record }) => records.put(record, key),
        PutFile: ({ key, index }) => blobs.put(files[index], key),
        Delete: ({ key }) => records.delete(key),
        DeleteFile: ({ key }) => blobs.delete(key),
      });

      function read(request, resume) {
        record = request;
        request.onsuccess = () => execute(resume);
      }

      // Resume synchronously while IndexedDB still permits requests. Even a
      // synchronous File clone failure must abort earlier metadata writes.
      function execute(resume) {
        try {
          if (resume) plan = resume(record.result);

          for (const command of plan?.commands ?? commands) issue(command);
        } catch (error) {
          reason = error;
          tx.abort();
        }
      }

      execute();
    });
  } finally {
    db.close();
  }
}

function draftPlan(plan) {
  if (plan.error) throw Error(plan.error);

  return plan;
}

export function storagePlan(board, ...args) {
  const raw = board(...args);

  if (!raw.startsWith("{") && !raw.startsWith("[")) throw Error(raw);

  return JSON.parse(raw);
}

export async function receive(files, board) {
  const batch = crypto.randomUUID();

  const metadata = files.map((file) =>
    file instanceof File ? { id: crypto.randomUUID(), name: file.name, ...blobInfo(file) } : null,
  );

  const { plan } = await transaction(board, "Receive", { batch, files: metadata }, files);

  return plan.response;
}

// Bridge server acceptance and local deletion across accounts, reloads and
// tabs, including receipts left behind by the original phone receiver.
const accepted = new Set();
const prefix = "board:accepted-share:";

function durable(operation) {
  try {
    return operation(localStorage);
  } catch {
    // This document still remembers acceptance when storage is denied.
    return false;
  }
}

function marked(id) {
  return accepted.has(id) || durable((store) => store.getItem(prefix + id) === "1");
}

export function markAccepted(id) {
  accepted.add(id);
  durable((store) => store.setItem(prefix + id, "1"));
}

// Check each phone row immediately before sending, not just at review time.
export async function stillPending(board, id, mode, receiptId) {
  const { record } = await transaction(board, { Verify: { id } });

  const row = record.result;
  const key = row ? { id: row.id, batchId: row.batchId } : null;

  return board.message("pending-share", { mode, receiptId, key, marked: marked(id) });
}

function blobInfo(value) {
  return value instanceof Blob ? { type: value.type, size: value.size } : null;
}

// Queue reads before the metadata transaction completes. The returned
// requests belong to this exact snapshot even after another tab deletes it.
export async function pendingShares(board, mode, receiptId, active) {
  const { plan, record, bodies } = await transaction(board, "Review", { mode, receiptId, active });
  const entries = bodies.map(({ index }) => record.result[index]);

  const facts = entries.map(({ type, size }, index) => ({
    type,
    size,
    blob: blobInfo(bodies[index].request.result),
  }));

  const available = storagePlan(board.page, JSON.stringify({ Bodies: { bodies: facts } }));

  const received = entries.map(({ id, name, type }, index) => ({
    id,
    name,
    file: available[index] ? new File([bodies[index].request.result], name, { type }) : null,
  }));

  return { plan, received };
}

export async function forgetShare(board, id) {
  await transaction(board, { Forget: { id } });
  accepted.delete(id);

  durable((store) => store.removeItem(prefix + id));
}

export async function readDraft(board, owner) {
  const { record, bodies } = await transaction(board, { Restore: { owner } });
  const blob = bodies[0].request.result;
  const info = blob === undefined ? null : (blobInfo(blob) ?? {});
  // Only an absent store key means a new draft. Preserve a damaged row or
  // missing file field as distinct from an explicit deletion (file: null).
  const row = record.result;
  const { revision, metadata, file } = row ?? {};

  const projected =
    row === undefined
      ? null
      : {
          revision,
          metadata: metadata && {
            title: metadata.title,
            tagsText: metadata.tagsText,
            visibility: metadata.visibility,
          },
          file: file && {
            name: file.name,
            type: file.type,
            size: file.size,
            lastModified: file.lastModified,
          },
        };

  const saved = draftPlan(board.message("draft-snapshot", { record: projected, blob: info }));

  if (saved.file) saved.file = new File([blob], saved.file.name, saved.file);

  return saved;
}

export async function writeDraft(board, owner, revision, metadata, file, previousFile) {
  const info = file
    ? { ...blobInfo(file), name: file.name, lastModified: file.lastModified }
    : null;

  const edit = {
    expected: revision,
    revision: crypto.randomUUID(),
    metadata,
    file: info,
    unchanged: file === previousFile,
  };

  const { plan } = await transaction(board, { Save: { owner } }, edit, [file]);

  return plan.revision;
}
