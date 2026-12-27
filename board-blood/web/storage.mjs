// Match the existing origin's object stores. All related writes commit together.
const inbox = { database: "the-board-share-inbox-v1", name: "entries", keyPath: "id" };
const drafts = { database: "the-board-upload-drafts-v1", name: "drafts" };

async function transaction({ database, name, keyPath }, mode, run) {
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
      let result;
      let reason;
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(reason || tx.error || Error("Local storage failed."));

      // Plan synchronously inside the request's active transaction. A thrown
      // put/add (even after another write was queued) must roll back both stores.
      function execute(action) {
        try {
          result = action();
        } catch (error) {
          reason = error;
          tx.abort();
        }
      }

      function read(request, apply) {
        request.onsuccess = () => execute(() => apply(request.result));
      }

      execute(() => run(tx.objectStore(name), tx.objectStore("files"), read));
    });
  } finally {
    db.close();
  }
}

function snapshot(value) {
  return JSON.stringify(value) ?? "";
}

export function storagePlan(board, ...args) {
  const raw = board(...args);

  if (!raw.startsWith("{")) throw Error(raw);

  return JSON.parse(raw);
}

export function receive(files, board) {
  const metadata = files.map((file) => ({
    id: crypto.randomUUID(),
    name: file.name,
    ...blobInfo(file),
  }));

  return transaction(inbox, "readwrite", (records, blobs, read) => {
    read(records.getAll(), (rows) => {
      const plan = storagePlan(
        board,
        "receive",
        snapshot(rows),
        crypto.randomUUID(),
        Date.now(),
        snapshot(metadata),
      );

      for (const [index, entry] of plan.entries.entries()) {
        records.add(entry);
        blobs.add(files[index], entry.id);
      }

      return plan.destination;
    });
  });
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
  const entry = await transaction(inbox, "readonly", (records) => records.get(id));

  return board.plan("pending-share", mode, receiptId, snapshot(entry.result), marked(id));
}

function blobInfo(value) {
  return value instanceof Blob ? { type: value.type, size: value.size } : null;
}

// Queue reads before the metadata transaction completes. The returned
// requests belong to this exact snapshot even after another tab deletes it.
export async function pendingShares(board, mode, receiptId, active) {
  const { plan, entries, bodies } = await transaction(inbox, "readonly", (records, blobs, read) => {
    read(records.getAll(), (rows) => {
      const markers = rows.filter(({ id }) => marked(id)).map(({ id }) => id);

      const plan = storagePlan(
        board,
        "inbox",
        mode,
        receiptId,
        snapshot(rows),
        snapshot(active),
        snapshot(markers),
      );

      const entries = plan.load.map((index) => rows[index]);

      return { plan, entries, bodies: entries.map(({ id }) => blobs.get(id)) };
    });
  });

  const facts = entries.map(({ type, size }, index) => ({
    type,
    size,
    blob: blobInfo(bodies[index].result),
  }));

  const available = board.plan("stored-blobs", snapshot(facts));

  const received = entries.map(({ id, name, type }, index) => ({
    id,
    name,
    file: available[index] ? new File([bodies[index].result], name, { type }) : null,
  }));

  return { plan, received };
}

export async function forgetShare(id) {
  await transaction(inbox, "readwrite", (records, blobs) => {
    records.delete(id);
    blobs.delete(id);
  });
  accepted.delete(id);

  durable((store) => store.removeItem(prefix + id));
}

export async function readDraft(board, owner) {
  const [meta, body] = await transaction(drafts, "readonly", (records, blobs) => [
    records.get(owner),
    blobs.get(owner),
  ]);

  const blob = body.result;
  const info = blob === undefined ? null : (blobInfo(blob) ?? {});
  const saved = storagePlan(board, "draft-snapshot", snapshot(meta.result), snapshot(info));

  if (saved.file) saved.file = new File([blob], saved.file.name, saved.file);

  return saved;
}

export function writeDraft(board, owner, revision, metadata, file, previousFile) {
  const info = file
    ? { ...blobInfo(file), name: file.name, lastModified: file.lastModified }
    : null;

  return transaction(drafts, "readwrite", (records, blobs, read) => {
    read(records.get(owner), (current) => {
      const edit = {
        expected: revision,
        current: current?.revision,
        revision: crypto.randomUUID(),
        metadata,
        file: info,
        unchanged: file === previousFile,
      };

      const { action, record } = storagePlan(board, "draft-write", snapshot(edit));
      records.put(record, owner);

      if (action === "delete") blobs.delete(owner);

      if (action === "put") blobs.put(file, owner);

      return record.revision;
    });
  });
}
