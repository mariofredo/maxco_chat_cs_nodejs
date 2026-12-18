import { test } from "node:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import assert from "node:assert/strict";
import {
  FileUploadError,
  MAX_UPLOAD_BYTES,
  safeFileName,
  sanitizeDisplayFileName,
  validateUpload,
  writeChatFile,
} from "../../src/utils/chatFileStorage.js";

const b64 = (n: number) => Buffer.alloc(n, 1).toString("base64");

test("limit is 50 MiB", () => {
  assert.equal(MAX_UPLOAD_BYTES, 52428800);
});

test("accepts allowed types in any case", () => {
  for (const name of ["a.jpg", "b.JPEG", "PHOTO.JPG", "c.png", "d.webp", "e.mp4", "f.MOV", "receipt.pdf", "form.docx", "FORM.DOCX"]) {
    assert.equal(validateUpload(name, b64(3)).data.length, 3, name);
  }
});

test("rejects other types", () => {
  for (const name of ["x.exe", "README", "x.png.exe", "x.", "old.doc", "x.docm"]) {
    assert.throws(
      () => validateUpload(name, b64(3)),
      (e: unknown) => e instanceof FileUploadError && e.reason === "file_type_not_allowed",
      name,
    );
  }
});

test("exactly the limit passes, one byte more is too large", () => {
  assert.equal(validateUpload("a.png", b64(10), 10).data.length, 10);
  assert.throws(
    () => validateUpload("a.png", b64(11), 10),
    (e: unknown) => e instanceof FileUploadError && e.reason === "file_too_large" && e.maxBytes === 10,
  );
});

test("line-wrapped base64 is measured on the real file", () => {
  const wrapped = (n: number, eol: string) =>
    (b64(n).match(/.{1,76}/g) ?? []).join(eol);
  assert.equal(validateUpload("a.png", wrapped(9800, "\r\n"), 10000).data.length, 9800);
  assert.equal(validateUpload("a.png", wrapped(10000, "\n"), 10000).data.length, 10000);
  assert.equal(validateUpload("a.png", b64(10) + "\n", 10).data.length, 10);
});

test("a payload far above the limit is refused before decoding", () => {
  assert.throws(
    () => validateUpload("a.png", "A".repeat(10_000), 1000),
    (e: unknown) => e instanceof FileUploadError && e.reason === "file_too_large",
  );
});

test("error messages are the agreed text", () => {
  assert.throws(() => validateUpload("a.png", b64(11), 10), { message: "File is larger than 50 MB" });
  assert.throws(() => validateUpload("a.exe", b64(1)), {
    message: "File type not allowed (allowed: jpg, jpeg, png, webp, mp4, mov, pdf, docx)",
  });
});

test("safe name keeps the name without its path", () => {
  assert.equal(validateUpload("../../etc/x.png", b64(1)).safeName, "x.png");
});

test("safeFileName strips paths and odd characters", () => {
  assert.equal(safeFileName("../../etc/x.png"), "x.png");
  assert.equal(safeFileName("..\\a.png"), "a.png");
  assert.equal(safeFileName("my photo (1).jpg"), "my_photo__1_.jpg");
  assert.equal(safeFileName("/"), "file");
});

// A stored name longer than the file system allows (255 bytes) fails the write
// with ENAMETOOLONG; the timestamp prefix also takes room, so names stop at 120.
test("safeFileName cuts a long name to 120 characters and keeps the extension", () => {
  const name = safeFileName("a".repeat(300) + ".png");
  assert.equal(name.length, 120);
  assert.ok(name.endsWith(".png"));
});

test("safeFileName cuts a long name without an extension to 120 characters", () => {
  assert.equal(safeFileName("a".repeat(300)).length, 120);
});

test("safeFileName keeps at most 10 characters of a very long extension", () => {
  assert.equal(safeFileName("a." + "b".repeat(200)), "a.bbbbbbbbb");
  assert.equal(safeFileName("report.pdf"), "report.pdf");
});

test("a 300-character .png name is accepted and stored under a 120-character name", () => {
  const { safeName } = validateUpload("a".repeat(300) + ".png", b64(3));
  assert.equal(safeName.length, 120);
  assert.ok(safeName.endsWith(".png"));
});

test("sanitizeDisplayFileName strips bidi override characters", () => {
  assert.equal(sanitizeDisplayFileName("receipt_\u202Efdp.exe.pdf", "x.pdf"), "receipt_fdp.exe.pdf");
  assert.equal(sanitizeDisplayFileName("a\u2066b\u2069c\u200Ed\u200Fe\u061Cf.png", "x.png"), "abcdef.png");
});

test("sanitizeDisplayFileName strips control characters but keeps ordinary Unicode", () => {
  assert.equal(sanitizeDisplayFileName("a\u0000b\nc\u007Fd\u0085.pdf", "x.pdf"), "abcd.pdf");
  assert.equal(sanitizeDisplayFileName("résumé 日本 \u{1F4C4}.pdf", "x.pdf"), "résumé 日本 \u{1F4C4}.pdf");
});

test("sanitizeDisplayFileName falls back when nothing is left", () => {
  assert.equal(sanitizeDisplayFileName("\u202E\u202E", "safe.pdf"), "safe.pdf");
  assert.equal(sanitizeDisplayFileName(undefined, "safe.pdf"), "safe.pdf");
});

function tempUploadDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "maxco-upload-"));
}

test("writeChatFile stores the display name without bidi characters", async () => {
  const dir = tempUploadDir();
  try {
    const out = await writeChatFile("receipt.pdf", Buffer.from("x"), "rec\u202Eeipt.pdf", dir);
    assert.equal(out.metadata.fileName, "receipt.pdf");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("writeChatFile keeps the <timestamp>_<name> shape for a lone upload", async (t) => {
  const dir = tempUploadDir();
  t.mock.method(Date, "now", () => 1700000000000);
  try {
    const out = await writeChatFile("image.jpg", Buffer.from("one"), "image.jpg", dir);
    assert.equal(path.basename(out.contentUrl), "1700000000000_image.jpg");
    assert.equal(fs.readFileSync(out.contentUrl, "utf8"), "one");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("two uploads of the same name in the same millisecond do not overwrite each other", async (t) => {
  const dir = tempUploadDir();
  t.mock.method(Date, "now", () => 1700000000000);
  try {
    const first = await writeChatFile("image.jpg", Buffer.from("first"), "image.jpg", dir);
    const second = await writeChatFile("image.jpg", Buffer.from("second"), "image.jpg", dir);
    assert.notEqual(first.contentUrl, second.contentUrl);
    assert.equal(fs.readFileSync(first.contentUrl, "utf8"), "first");
    assert.equal(fs.readFileSync(second.contentUrl, "utf8"), "second");
    assert.equal(path.basename(second.contentUrl), "1700000000000_1_image.jpg");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("five concurrent uploads of the same name in the same millisecond all survive", async (t) => {
  const dir = tempUploadDir();
  t.mock.method(Date, "now", () => 1700000000000);
  try {
    const outs = await Promise.all(
      [0, 1, 2, 3, 4].map((i) => writeChatFile("image.jpg", Buffer.from("n" + i), "image.jpg", dir)),
    );
    assert.equal(new Set(outs.map((o) => o.contentUrl)).size, 5);
    const bodies = outs.map((o) => fs.readFileSync(o.contentUrl, "utf8")).sort();
    assert.deepEqual(bodies, ["n0", "n1", "n2", "n3", "n4"]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
