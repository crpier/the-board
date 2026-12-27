// Match the existing origin's object stores. All related writes commit together.
async function transaction(draft, mode, run) {
  const name = draft ? "drafts" : "entries";

  const db = await new Promise((resolve, reject) => {
    let blocked = false;

    const request = indexedDB.open(
      draft ? "the-board-upload-drafts-v1" : "the-board-share-inbox-v1",
      1,
    );

    request.onupgradeneeded = () => {
      request.result.createObjectStore(name, draft ? undefined : { keyPath: "id" });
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

      const complete = (value) => {
        result = value;
      };

      const abort = (message) => {
        reason = Error(message);
        tx.abort();
      };

      run(tx.objectStore(name), tx.objectStore("files"), complete, abort);
    });
  } finally {
    db.close();
  }
}

function snapshot(rows) {
  return JSON.stringify(rows.map((row) => ({ order: 0, batchId: "", ...row })));
}

export async function receive(files, board) {
  const metadata = JSON.stringify(
    files.map((file) => ({
      id: crypto.randomUUID(),
      name: file.name,
      type: file.type,
      size: file.size,
    })),
  );

  return transaction(false, "readwrite", (records, blobs, done, abort) => {
    const existing = records.getAll();
    existing.onsuccess = () => {
      const plan = board(
        "receive",
        snapshot(existing.result),
        crypto.randomUUID(),
        String(Date.now()),
        metadata,
      );

      if (!plan.startsWith("{")) return abort(plan);
      const { entries, destination } = JSON.parse(plan);

      for (const [index, entry] of entries.entries()) {
        if (!entry.batchId) delete entry.batchId;
        records.add(entry);
        blobs.add(files[index], entry.id);
      }

      done(destination);
    };
  });
}

// Bridge server acceptance and local deletion across accounts, reloads and
// tabs, including receipts left behind by the original phone receiver.
const accepted = new Set();
const prefix = "board:accepted-share:";

function marked(id) {
  if (accepted.has(id)) return true;

  try {
    return localStorage.getItem(prefix + id) === "1";
  } catch {
    return false;
  }
}

export function markAccepted(id) {
  accepted.add(id);

  try {
    localStorage.setItem(prefix + id, "1");
  } catch {
    // This document still remembers acceptance when storage is denied.
  }
}

function inReceipt(entry, mode, receiptId) {
  if (mode === "shared") return entry.batchId === receiptId;

  return mode === "share" && !entry.batchId && entry.id === receiptId;
}

// Check each phone row immediately before sending, not just at review time.
export async function stillPending(id, mode, receiptId) {
  const entry = await transaction(false, "readonly", (records, blobs, done) => {
    const request = records.get(id);
    request.onsuccess = () => done(request.result);
  });

  return entry && inReceipt(entry, mode, receiptId) && !marked(id);
}

// Read the selected blobs before the metadata transaction completes.
// Another tab can remove a group, but cannot change it between these reads.
export function pendingShares(board, mode, receiptId, active, liveReceipts) {
  return transaction(false, "readonly", (records, blobs, done, abort) => {
    const request = records.getAll();
    request.onsuccess = () => {
      const rows = request.result;

      const inspect = (list) =>
        board("inbox", mode, receiptId, snapshot(list), JSON.stringify(active));

      // Validate membership before filtering: never mask ambiguous positions.
      let decision = inspect(rows);

      if (!decision.startsWith("{")) return abort(decision);
      const cleanup = [];

      const shares = rows.filter((entry) => {
        if (mode !== "manual" && !inReceipt(entry, mode, receiptId)) return true;

        if (liveReceipts.has(entry.id) || !marked(entry.id)) return true;
        cleanup.push(entry.id);

        return false;
      });

      if (cleanup.length) decision = inspect(shares);

      if (!decision.startsWith("{")) return abort(decision);
      const plan = JSON.parse(decision);
      const received = [];

      for (const index of plan.load) {
        const entry = shares[index];
        const body = blobs.get(entry.id);
        body.onsuccess = () => {
          const blob = body.result instanceof Blob ? body.result : null;

          const check = board(
            "stored-blob",
            entry.type,
            String(entry.size),
            blob?.type ?? "",
            String(blob?.size ?? ""),
          );

          // A known row with a missing or mismatched body remains removable
          // by its exact ID. Never hand those bytes to the preview or sender.
          const file = check === "ok" ? new File([blob], entry.name, { type: entry.type }) : null;
          received.push({ id: entry.id, name: entry.name, file });
        };
      }

      done({ plan, received, cleanup });
    };
  });
}

export async function forgetShare(id) {
  await transaction(false, "readwrite", (records, blobs) => {
    records.delete(id);
    blobs.delete(id);
  });
  accepted.delete(id);

  try {
    localStorage.removeItem(prefix + id);
  } catch {
    // The corresponding inbox record no longer exists.
  }
}

export async function readDraft(board, owner) {
  const [record, blob] = await transaction(true, "readonly", (records, blobs, done) => {
    const meta = records.get(owner);
    const body = blobs.get(owner);
    body.onsuccess = () => done([meta.result, body.result]);
  });

  if (record === undefined && blob === undefined) return { revision: null, file: null };

  const check = board(
    "draft-snapshot",
    JSON.stringify(record) ?? "",
    JSON.stringify(record?.file) ?? "",
    blob instanceof Blob ? blob.type : "",
    blob === undefined ? "" : blob instanceof Blob ? String(blob.size) : "invalid",
  );

  if (check !== "ok") throw Error(check);
  const file = record.file ? new File([blob], record.file.name, record.file) : null;

  return { metadata: record.metadata, revision: record.revision, file };
}

export function writeDraft(board, owner, revision, metadata, file, previousFile) {
  return transaction(true, "readwrite", (records, blobs, done, abort) => {
    const current = records.get(owner);
    current.onsuccess = () => {
      const info = file
        ? { name: file.name, size: file.size, type: file.type, lastModified: file.lastModified }
        : null;

      const decision = board(
        "draft-write",
        revision ?? "",
        current.result?.revision ?? "",
        crypto.randomUUID(),
        JSON.stringify(metadata),
        JSON.stringify(info),
        String(file === previousFile),
      );

      if (!decision.startsWith("{")) return abort(decision);
      const { action, record } = JSON.parse(decision);
      records.put(record, owner);

      if (action === "delete") blobs.delete(owner);

      if (action === "put") blobs.put(file, owner);
      done(record.revision);
    };
  });
}
