// GENERATED from the SDK adapter conformance kit (src/testing/conformance.ts, b903cb1) by scripts/export-conformance.mjs.
// Do not edit here: change the kit in the SDK and export it again.
// src/adapter.ts
var STUDY_CONTEXT_KEYS = ["studyInstanceUid", "accessionNumber", "modality", "description", "bodyPart"];

// src/launch.ts
var PHI_KEYS = /* @__PURE__ */ new Set([
  "name",
  "patientname",
  "patientsname",
  "patientid",
  "patientsid",
  "otherpatientids",
  "mrn",
  "medicalrecordnumber",
  "birthdate",
  "birthday",
  "patientbirthdate",
  "patientsbirthdate",
  "dateofbirth",
  "dob",
  "ssn",
  "socialsecuritynumber",
  "firstname",
  "lastname",
  "givenname",
  "familyname",
  "fullname",
  "middlename",
  "maidenname",
  "surname",
  "forename",
  "patientaddress",
  "patientsaddress",
  "address",
  "phone",
  "phonenumber",
  "telephone",
  "email",
  "00100010",
  "00100020",
  "00100030",
  "00101000"
]);
var PHI_WORDS = /* @__PURE__ */ new Set(["mrn", "dob", "birth", "birthday", "birthdate", "pid", "ssn"]);
var PERSON_NAME_WORDS = /* @__PURE__ */ new Set([
  "patient",
  "patients",
  "person",
  "persons",
  "first",
  "last",
  "given",
  "family",
  "full",
  "middle",
  "maiden",
  "legal",
  "sur",
  "fore",
  "nick"
]);
var normalizeKey = (key) => key.toLowerCase().replace(/[^a-z0-9]/g, "");
function keyWords(key) {
  return key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2").toLowerCase().split(/[^a-z0-9]+/).filter((word) => word.length > 0);
}
function isPhiKey(key) {
  const normalized = normalizeKey(key);
  if (PHI_KEYS.has(normalized) || normalized.startsWith("patient")) return true;
  const words = keyWords(key);
  if (words[0] === "person" || words[0] === "persons") return true;
  return words.some((word, i) => PHI_WORDS.has(word) || word === "name" && i > 0 && PERSON_NAME_WORDS.has(words[i - 1]));
}
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function findPhiKeys(value, path = "", depth = 0) {
  if (depth > 8) return [];
  if (Array.isArray(value)) return value.flatMap((entry, i) => findPhiKeys(entry, path + "[" + i + "]", depth + 1));
  if (!isRecord(value)) return [];
  return Object.keys(value).flatMap((key) => {
    const here = path ? path + "." + key : key;
    return isPhiKey(key) ? [here] : findPhiKeys(value[key], here, depth + 1);
  });
}
var UID = /^[0-9]+(\.[0-9]+)*$/;
var ID = /^[A-Za-z0-9._:-]{1,128}$/;
var ACCESSION = /^[A-Za-z0-9._\/-]{1,64}$/;
var isUid = (value) => value.length <= 64 && UID.test(value);
function field(raw, key, ok) {
  const value = raw[key];
  if (value === void 0 || value === null || value === "") return { ok: true };
  if (typeof value !== "string") return { ok: false };
  const trimmed = value.trim();
  return ok(trimmed) ? { ok: true, value: trimmed } : { ok: false };
}
function parseStudy(raw) {
  const uid = field(raw, "studyInstanceUid", isUid);
  if (!uid.ok) return { kind: "invalid", field: "studyInstanceUid" };
  const accession = field(raw, "accessionNumber", (value) => ACCESSION.test(value));
  if (!accession.ok) return { kind: "invalid", field: "accessionNumber" };
  if (uid.value === void 0) {
    return accession.value === void 0 ? { kind: "empty" } : { kind: "study", study: { accessionNumber: accession.value } };
  }
  const study = { studyInstanceUid: uid.value };
  if (accession.value !== void 0) study.accessionNumber = accession.value;
  for (const key of STUDY_CONTEXT_KEYS) {
    if (key === "studyInstanceUid" || key === "accessionNumber") continue;
    const extra = field(raw, key, (value) => value.length <= 128);
    if (!extra.ok) return { kind: "invalid", field: key };
    if (extra.value !== void 0) study[key] = extra.value;
  }
  return { kind: "study", study };
}
var CONTEXT_KEYS = /* @__PURE__ */ new Set(["study", "templateId", "reportId"]);
var STUDY_KEYS = new Set(STUDY_CONTEXT_KEYS);
function findDroppedKeys(raw) {
  if (!isRecord(raw)) return [];
  const dropped = Object.keys(raw).filter((key) => !CONTEXT_KEYS.has(key));
  if (isRecord(raw.study)) dropped.push(...Object.keys(raw.study).filter((key) => !STUDY_KEYS.has(key)).map((key) => "study." + key));
  return dropped;
}
function parseLaunchContext(raw) {
  const phi = findPhiKeys(raw);
  if (phi.length > 0) return { kind: "rejected", reason: "phi", keys: phi };
  if (!isRecord(raw)) return { kind: "invalid", field: "context" };
  if (raw.study === null || raw.study === void 0) return { kind: "empty", droppedKeys: findDroppedKeys(raw) };
  if (!isRecord(raw.study)) return { kind: "invalid", field: "study" };
  const droppedKeys = findDroppedKeys(raw);
  const study = parseStudy(raw.study);
  if (study.kind === "empty") return { kind: "empty", droppedKeys };
  if (study.kind !== "study") return study;
  const templateId = field(raw, "templateId", (value) => ID.test(value));
  if (!templateId.ok) return { kind: "invalid", field: "templateId" };
  const reportId = field(raw, "reportId", (value) => ID.test(value));
  if (!reportId.ok) return { kind: "invalid", field: "reportId" };
  return {
    kind: "context",
    context: {
      study: study.study,
      ...templateId.value !== void 0 ? { templateId: templateId.value } : {},
      ...reportId.value !== void 0 ? { reportId: reportId.value } : {}
    },
    droppedKeys
  };
}

// src/testing/conformance.ts
var OPTIONAL_METHODS = [
  ["focusMeasurement", "focusMeasurement"],
  ["captureImage", "captureImage"],
  ["keyImages", "addKeyImage"],
  ["launchContext", "getLaunchContext"]
];
function launchContextCheck(adapter) {
  const name = "launch context is valid and has identifiers only";
  if (!adapter.getLaunchContext) return null;
  let launch;
  try {
    launch = adapter.getLaunchContext();
  } catch {
    return { name, status: "fail", detail: "getLaunchContext threw; return null when there is none" };
  }
  if (launch === null) return { name, status: "skip", detail: "opened without a launch context" };
  const parsed = parseLaunchContext(launch);
  if (parsed.kind === "rejected") return { name, status: "fail", detail: "patient data keys: " + parsed.keys.join(", ") };
  if (parsed.kind !== "context") return { name, status: "fail", detail: parsed.kind === "invalid" ? "bad " + parsed.field : "no study named" };
  const study = parsed.context.study;
  const rawStudy = typeof launch === "object" && launch !== null && "study" in launch && typeof launch.study === "object" && launch.study !== null ? Object.keys(launch.study) : [];
  if (parsed.droppedKeys.length > 0) return { name, status: "fail", detail: "unexpected keys: " + parsed.droppedKeys.join(", ") };
  return Object.keys(study).length === rawStudy.length ? { name, status: "pass" } : { name, status: "fail", detail: "some study values are empty or not strings" };
}
var flush = () => new Promise((resolve) => setTimeout(resolve, 0));
async function subscriptionCheck(name, subscribe, change) {
  let calls = 0;
  const unsubscribe = subscribe(() => {
    calls += 1;
  });
  if (typeof unsubscribe !== "function") return { name, status: "fail", detail: "subscribe did not return an unsubscribe function" };
  if (!change) {
    unsubscribe();
    return { name, status: "skip", detail: "no driver to make the viewer change" };
  }
  await change();
  await flush();
  if (calls === 0) {
    unsubscribe();
    return { name, status: "fail", detail: "the callback was not called after a change" };
  }
  const before = calls;
  unsubscribe();
  await change();
  await flush();
  return calls === before ? { name, status: "pass" } : { name, status: "fail", detail: "the callback was still called after unsubscribe" };
}
async function runAdapterConformance(adapter, driver = {}) {
  const checks = [];
  const caps = adapter.capabilities;
  for (const [capability, method] of OPTIONAL_METHODS) {
    const present = typeof adapter[method] === "function";
    checks.push(
      present === caps[capability] ? { name: "capability " + capability + " matches " + method, status: "pass" } : { name: "capability " + capability + " matches " + method, status: "fail", detail: capability + " is " + caps[capability] + " but " + method + (present ? " exists" : " is missing") }
    );
  }
  let study;
  try {
    study = await adapter.getStudyContext();
    checks.push({ name: "getStudyContext resolves", status: "pass" });
  } catch {
    checks.push({ name: "getStudyContext resolves", status: "fail", detail: "it rejected; resolve null when no study is open" });
  }
  if (study && typeof study === "object") {
    const extra = Object.keys(study).filter((key) => !STUDY_CONTEXT_KEYS.includes(key));
    checks.push(
      extra.length === 0 ? { name: "study context has identifiers only", status: "pass" } : { name: "study context has identifiers only", status: "fail", detail: "unexpected keys: " + extra.join(", ") }
    );
  } else {
    checks.push({ name: "study context has identifiers only", status: "skip", detail: "no study open" });
  }
  const first = await adapter.listMeasurements();
  const second = await adapter.listMeasurements();
  if (!caps.measurements) {
    checks.push(first.length === 0 ? { name: "no measurements without the capability", status: "pass" } : { name: "no measurements without the capability", status: "fail", detail: "measurements is false but some were listed" });
  } else {
    const ids = first.map((m) => m.id);
    const unique = new Set(ids).size === ids.length && ids.every((id) => typeof id === "string" && id !== "");
    const stable = ids.join("|") === second.map((m) => m.id).join("|");
    checks.push(unique && stable ? { name: "measurement ids are unique and stable", status: "pass" } : { name: "measurement ids are unique and stable", status: "fail", detail: unique ? "ids changed between two reads" : "ids are empty or repeated" });
  }
  checks.push(await subscriptionCheck("study subscription stops after unsubscribe", (cb) => adapter.subscribeStudy(cb), driver.changeStudy));
  checks.push(await subscriptionCheck("current image subscription stops after unsubscribe", (cb) => adapter.subscribeCurrentImage(cb), driver.changeCurrentImage));
  if (caps.measurements) {
    checks.push(await subscriptionCheck("measurement subscription stops after unsubscribe", (cb) => adapter.subscribeMeasurements(cb), driver.changeMeasurements));
  }
  if (adapter.focusMeasurement) {
    try {
      adapter.focusMeasurement("conformance-unknown-id");
      checks.push({ name: "focusMeasurement ignores an unknown id", status: "pass" });
    } catch {
      checks.push({ name: "focusMeasurement ignores an unknown id", status: "fail", detail: "it threw" });
    }
  }
  const launch = launchContextCheck(adapter);
  if (launch) checks.push(launch);
  return { adapterId: adapter.id, passed: checks.every((check) => check.status !== "fail"), checks };
}
function mockAdapterDriver(mock) {
  let n = 0;
  return {
    changeStudy: () => mock.setStudy({ studyInstanceUid: "1.2.3." + ++n }),
    changeCurrentImage: () => mock.setCurrentImage({ studyInstanceUid: "1.2.3", seriesInstanceUid: "1.2.3.4", sopInstanceUid: "1.2.3.4." + ++n }),
    changeMeasurements: async () => mock.setMeasurements([...await mock.listMeasurements()])
  };
}
export {
  mockAdapterDriver,
  runAdapterConformance
};
