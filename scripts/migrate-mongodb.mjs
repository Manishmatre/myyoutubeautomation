import "dotenv/config";
import { MongoClient } from "mongodb";

const sourceUri = process.env.SOURCE_MONGODB_URI;
const targetUri = process.env.MONGODB_URI || process.env.MONGO_URI;
if (!sourceUri || !targetUri) throw new Error("Set SOURCE_MONGODB_URI and MONGODB_URI in .env before running this migration.");
if (sourceUri === targetUri) throw new Error("Source and target MongoDB URIs must be different.");

// The previously deployed app shared the arioFinance database with other
// Arionex services. Copy only this app's vms_* collections into its new DB.
const sourceDbName = process.env.SOURCE_MONGODB_DATABASE || new URL(sourceUri).pathname.replace(/^\//, "").split("?")[0];
const targetDbName = process.env.MONGODB_DATABASE || new URL(targetUri).pathname.replace(/^\//, "").split("?")[0];
if (!sourceDbName || !targetDbName) throw new Error("Both MongoDB database names must be set.");
if (sourceDbName === targetDbName && new URL(sourceUri).hostname === new URL(targetUri).hostname) {
  throw new Error("Source and target databases resolve to the same cluster and database.");
}
function rebrandDocument(document) {
  const replace = (value) => value
    .replace(/ViralMotionStudio/g, "MyYTStudio")
    .replace(/Viral Motion Studio/g, "MyYTStudio")
    .replace(/VIRALMOTION STUDIO/g, "MY YT STUDIO")
    .replace(/viralmotionstudio\.toolio\.tech/gi, "myytstudio.arionextech.in")
    .replace(/VIRALMOTIONSTUDIO\.TOOLIO\.TECH/gi, "MYYTSTUDIO.ARIONEXTECH.IN");
  const visit = (value, key = "") => {
    if (Array.isArray(value)) return value.map((item) => visit(item, key));
    if (value && typeof value === "object") {
      for (const [childKey, child] of Object.entries(value)) {
        if (typeof child === "string" && !/path$/i.test(childKey)) value[childKey] = replace(child);
        else if (child && typeof child === "object") value[childKey] = visit(child, childKey);
      }
    }
    return value;
  };
  return visit(document);
}
const sourceClient = new MongoClient(sourceUri, { serverSelectionTimeoutMS: 15000 });
const targetClient = new MongoClient(targetUri, { serverSelectionTimeoutMS: 15000 });

try {
  await sourceClient.connect();
  await targetClient.connect();
  const source = sourceClient.db(sourceDbName);
  const target = targetClient.db(targetDbName);
  const collections = (await source.listCollections({}, { nameOnly: true }).toArray())
    .filter(({ name }) => name.startsWith("vms_") && !name.startsWith("system."));
  if (collections.length === 0) {
    throw new Error(`No vms_* collections found in source database '${sourceDbName}'. Check SOURCE_MONGODB_DATABASE.`);
  }
  console.log(`Copying ${collections.length} MyYTStudio collections from ${sourceDbName} to ${targetDbName}; other application collections are excluded. Existing destination records are upserted, never deleted.`);
  for (const { name } of collections) {
    const sourceCollection = source.collection(name);
    const targetCollection = target.collection(name);
    let pending = [];
    let copied = 0;
    for await (const document of sourceCollection.find({}).batchSize(500)) {
      pending.push({ replaceOne: { filter: { _id: document._id }, replacement: rebrandDocument(document), upsert: true } });
      if (pending.length === 500) {
        await targetCollection.bulkWrite(pending, { ordered: false });
        copied += pending.length;
        pending = [];
      }
    }
    if (pending.length) {
      await targetCollection.bulkWrite(pending, { ordered: false });
      copied += pending.length;
    }
    console.log(`${name}: ${copied} records copied`);
  }
  await target.command({ ping: 1 });
  console.log("MyYTStudio MongoDB copy finished and destination ping succeeded.");
} finally {
  await Promise.allSettled([sourceClient.close(), targetClient.close()]);
}
