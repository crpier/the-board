// A single Blood plan describes every positional parameter. Extra bindings
// are fine; missing values must not silently become NULL or prototype fields.
export function bindD1(db, { sql, slots }, bindings) {
  const params = slots.map((key) => {
    if (!Object.hasOwn(bindings, key) || bindings[key] === undefined) throw Error(`Missing ${key}`);

    return bindings[key];
  });

  return db.prepare(sql).bind(...params);
}

// Own the stream until the response takes it. Include policy evaluation in
// this scope so even a malformed plan cannot strand a live R2 body.
export async function r2Response(object, decide) {
  let transferred = false;

  try {
    const delivery = await decide();
    const response = new globalThis.Response(delivery.body ? object.body : null, delivery);
    transferred = delivery.body;

    return response;
  } finally {
    if (!transferred) await object.body?.cancel?.();
  }
}
