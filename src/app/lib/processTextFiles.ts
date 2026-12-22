import { contentBytes, prepareText } from "@/app/lib/output";
import type useFileUpload from "@/app/hooks/useFileUpload";
import { describeExport, downloadFile } from "@/app/utils";
import { AUTO_ZIP_COUNT, buildBatchZip, exceedsZipPartLimit, reserveZipName, shouldZip, ZIP_MAX_ESTIMATED_BYTES, type ZipEntry } from "./buildBatchZip";

export { AUTO_ZIP_COUNT };

export type BatchProgress = { current: number; total: number; fileName: string };
export type BatchReport = {
  details: string[];
  exported: number;
  failed: number;
  zipFailed?: boolean;
  retry?: (separately?: boolean) => Promise<BatchReport | undefined>;
};

type Output = ZipEntry<string | Blob> & { index: number };
type Save = { entries: Output[]; archive?: string };

type BatchOptions = Pick<ReturnType<typeof useFileUpload>, "fileList" | "readFile"> & {
  processText: (input: string) => string | null | Promise<string | null>;
  isMounted: () => boolean;
  onProgress: (progress: BatchProgress) => void;
  t: (key: string, values?: Record<string, string>) => string;
  processError: string;
  zipPreferred: boolean;
  archiveName: string;
};

export async function processTextFiles({ fileList, readFile, processText, isMounted, onProgress, t, processError, zipPreferred, archiveName }: BatchOptions) {
  const details: string[] = [];
  let exported = 0;
  let failed = 0;
  let pending: Save[] = [];

  // Keep only failed writes for retry. Processing failures and empty results stay in the report.
  const save = async ({ entries, archive }: Save) => {
    if (!isMounted()) return;
    const name = archive ?? entries[0].name;
    try {
      const data = archive ? await buildBatchZip(entries) : entries[0].content;
      if (!isMounted()) return;
      const saved = await downloadFile(data, name);
      const detail = saved.dir ? describeExport(t, saved) : t("browserDownloadRequested", { fileName: saved.fileName });
      for (const entry of entries) {
        details[entry.index] = archive || entry.name !== saved.fileName ? entry.name + " · " + detail : detail;
      }
      exported += entries.length;
    } catch {
      pending.push({ entries, archive });
      for (const entry of entries) {
        details[entry.index] = (archive ? entry.name + " · " : "") + t("exportFailed", { fileName: name });
      }
    }
  };

  const saveIndividually = async (entries: Output[]) => {
    for (const entry of entries) {
      if (!isMounted()) return;
      await save({ entries: [entry] });
    }
  };

  const report = (): BatchReport | undefined => {
    if (!isMounted()) return;
    const result: BatchReport = { details: [...details], exported, failed };
    if (pending.length) {
      result.failed += pending.reduce((sum, job) => sum + job.entries.length, 0);
      result.zipFailed = pending.some((job) => job.archive);
      result.retry = async (separately) => {
        const jobs = pending;
        pending = [];
        for (const job of jobs) {
          if (separately) await saveIndividually(job.entries);
          else await save(job);
        }
        return report();
      };
    }
    return result;
  };

  let part: Output[] = [];
  let bytes = 0;
  let outputs = 0;
  let partNumber = 0;
  const flush = async () => {
    if (part.length > 1 && shouldZip(outputs, zipPreferred)) {
      const used = new Set<string>();
      for (const entry of part) entry.name = reserveZipName(entry.name, used);
      partNumber++;
      const archive = partNumber === 1 ? archiveName : archiveName.replace(/\.zip$/, `.${partNumber}.zip`);
      await save({ entries: part, archive });
    } else {
      await saveIndividually(part);
    }
    part = [];
    bytes = 0;
  };

  const items = fileList.flatMap(({ localFile, encoding }) => localFile ? [{ file: localFile, encoding }] : []);
  for (const [index, { file, encoding }] of items.entries()) {
    if (!isMounted()) return;
    onProgress({ current: index + 1, total: items.length, fileName: file.name });
    const input = await new Promise<string | null>((resolve) => readFile(file, resolve, () => resolve(null), encoding));
    if (!isMounted()) return;
    if (input === null) {
      failed++;
      details[index] = file.name + " · " + t("fileReadFailed");
      continue;
    }
    let output: string | null;
    try {
      output = await processText(input);
    } catch (error) {
      console.error("Text processing failed:", error);
      output = null;
    }
    if (!isMounted()) return;
    if (output === null) {
      failed++;
      details[index] = file.name + " · " + processError;
    } else if (!output) {
      details[index] = file.name + " · " + t("emptyResult");
    } else {
      outputs++;
      const content = await prepareText(output);
      if (!isMounted()) return;
      const entry = { index, name: file.name, content };
      if (!zipPreferred && items.length < AUTO_ZIP_COUNT) {
        await save({ entries: [entry] });
        continue;
      }
      const size = contentBytes(content);
      if (exceedsZipPartLimit(part.length, bytes + size, ZIP_MAX_ESTIMATED_BYTES)) await flush();
      if (size > ZIP_MAX_ESTIMATED_BYTES) {
        await save({ entries: [entry] });
      } else {
        part.push(entry);
        bytes += size;
      }
    }
  }
  await flush();
  return report();
}
