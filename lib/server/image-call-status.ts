type Snapshot = {
  stage: "submitted" | "generated" | "failed" | "unknown";
  b64?: string;
  mimeType?: string;
  imageUrl?: string;
  at: number;
};

// The request UUID acts as a short-lived capability. Retain only bounded results on this instance.
const jobs = new Map<string, Snapshot>();
const TTL = 20 * 60 * 1000;
const MAX_ITEMS = 120;
const MAX_IMAGE_BYTES = 12 * 1024 * 1024;

export function validImageRequestId(value: string | null): value is string {
  return !!value && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value);
}

export function readImageCallStatus(id: string) {
  const job = jobs.get(id);
  if (job && Date.now() - job.at > TTL) { jobs.delete(id); return undefined; }
  return job;
}

export function writeImageCallStatus(id: string, job: Omit<Snapshot, "at">) {
  jobs.delete(id);
  jobs.set(id, { ...job, at: Date.now() });
  let bytes = 0;
  for (const [key, snapshot] of [...jobs].reverse()) {
    if (Date.now() - snapshot.at > TTL || jobs.size > MAX_ITEMS && key !== id) { jobs.delete(key); continue; }
    if (snapshot.b64 && bytes + snapshot.b64.length > MAX_IMAGE_BYTES) delete snapshot.b64;
    bytes += snapshot.b64?.length ?? 0;
  }
}
