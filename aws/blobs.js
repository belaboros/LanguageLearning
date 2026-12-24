// Saved JSON objects, with a version tag so two simultaneous changes can't overwrite each other.
// The same interface is backed by S3 on AWS and by memory in tests.

/** Someone else changed the object first. */
export class Conflict extends Error {}

const ATTEMPTS = 15;
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Read an object, change it and save it. If someone else saved in between, start again from
 * their version, so `change` can run more than once.
 * @param change (value or null) => { save?, result }, where `save` is the new value, if any
 */
export async function update(blobs, key, change) {
  for (let attempt = 1; ; attempt++) {
    const current = await blobs.get(key);
    const { save, result } = await change(current?.value ?? null);
    if (save === undefined) return result;
    try {
      await blobs.put(key, save, { ifTag: current?.tag ?? null });
      return result;
    } catch (error) {
      if (!(error instanceof Conflict) || attempt === ATTEMPTS) throw error;
      await pause(Math.random() * Math.min(400, 20 * 2 ** attempt));
    }
  }
}

export class MemoryBlobs {
  objects = new Map();
  #tag = 0;

  async get(key) {
    const found = this.objects.get(key);
    return found ? { value: JSON.parse(found.body), tag: found.tag } : null;
  }

  /** @param ifTag save only over this version; null means only if there is none yet */
  async put(key, value, { ifTag } = {}) {
    if (ifTag !== undefined && ifTag !== (this.objects.get(key)?.tag ?? null)) throw new Conflict(key);
    this.objects.set(key, { body: JSON.stringify(value), tag: ++this.#tag });
  }

  async delete(key) {
    this.objects.delete(key);
  }
}

export class S3Blobs {
  /** @param sdk the module @aws-sdk/client-s3 */
  constructor(sdk, client, bucket) {
    this.sdk = sdk;
    this.client = client;
    this.bucket = bucket;
  }

  async get(key) {
    try {
      const found = await this.client.send(new this.sdk.GetObjectCommand({ Bucket: this.bucket, Key: key }));
      return { value: JSON.parse(await found.Body.transformToString()), tag: found.ETag };
    } catch (error) {
      if (error.name === 'NoSuchKey') return null;
      throw error;
    }
  }

  async put(key, value, { ifTag } = {}) {
    const condition = ifTag === undefined ? {} : ifTag === null ? { IfNoneMatch: '*' } : { IfMatch: ifTag };
    try {
      await this.client.send(
        new this.sdk.PutObjectCommand({ Bucket: this.bucket, Key: key, Body: JSON.stringify(value), ContentType: 'application/json', ...condition }),
      );
    } catch (error) {
      // 412: changed since we read it. 409: someone is saving right now. 404: deleted since we read it.
      if (ifTag !== undefined && [404, 409, 412].includes(error.$metadata?.httpStatusCode) && error.name !== 'NoSuchBucket') throw new Conflict(key);
      throw error;
    }
  }

  async delete(key) {
    await this.client.send(new this.sdk.DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }
}
