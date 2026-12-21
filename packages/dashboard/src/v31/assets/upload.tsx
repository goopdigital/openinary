"use client";

/**
 * Upload files (H23): drop or browse, one request per file so each has its
 * own progress, three at a time. The queue lives with the Assets page, so
 * closing the dialog does not stop it.
 */
import { DEFAULT_ACCEPT, formatFileSize, invalidateStorage, useFileUpload, useOpeninary, validateFile } from "@openinary/ui";
import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";

import { Modal } from "../overlays";
import { Badge, Btn, cx, FileName, I, Meter } from "../primitives";

export interface UploadItem {
  id: string;
  file: File;
  folder: string;
  baseUrl: string;
  status: "wait" | "up" | "done" | "fail";
  progress: number;
  error?: string;
  preview?: string;
}

const ACCEPTED = "JPG, PNG, WebP, AVIF, GIF, HEIC, PSD, MP4, MOV or WebM";
const ACCEPT_ATTR = [...new Set(Object.values(DEFAULT_ACCEPT).flat())].join(",");

function rejectReason(file: File) {
  if (!validateFile(file, DEFAULT_ACCEPT, Number.POSITIVE_INFINITY)) return null;
  const ext = file.name.includes(".") ? file.name.split(".").pop()!.toUpperCase() : "This file type";
  return `${ext} isn’t accepted. Use ${ACCEPTED}.`;
}

export function useUploads() {
  const { apiBaseUrl, uploadTransport, readOnly } = useOpeninary();
  const qc = useQueryClient();
  const queue = useFileUpload({
    authMode: "session",
    baseUrl: apiBaseUrl,
    directoryPathField: "folder",
    transport: uploadTransport,
    onFileSuccess: () => void invalidateStorage(qc),
  });
  const items = queue.files.map((f): UploadItem => ({
    id: f.id,
    file: f.file,
    baseUrl: f.destination?.baseUrl ?? apiBaseUrl,
    folder: f.destination?.folder ?? "",
    status: f.status === "success" ? "done" :
      f.status === "error" || f.status === "aborted" ? "fail" :
      f.status === "uploading" || f.status === "processing" ? "up" : "wait",
    progress: f.status === "success" ? 100 : Math.min(99, f.progress),
    error: f.status === "aborted" ? "Cancelled" : f.error,
    preview: f.previewUrl,
  }));
  const add = (files: File[], folder: string) => {
    if (readOnly) return;
    queue.addFiles(files, files.some((file) => !!file.webkitRelativePath), { baseUrl: apiBaseUrl, folder });
    void queue.upload();
  };
  const retry = (item: UploadItem) => {
    if (!readOnly && item.baseUrl === apiBaseUrl) void queue.retry(item.id);
  };
  const clearFinished = () => {
    for (const item of items) {
      if (item.status === "done" || item.status === "fail") queue.removeFile(item.id);
    }
  };
  const active = items.filter((u) => u.status === "wait" || u.status === "up").length;
  return {
    items, active, add, retry, clearFinished, apiBaseUrl,
    remove: queue.removeFile, cancel: queue.abort, cancelAll: queue.clear,
  };
}
export type Uploads = ReturnType<typeof useUploads>;

function Dest({ folder }: { folder: string }) {
  return (
    <span className="dest">
      To
      <span className="dk">
        <I n="folder" s="xs" />
        All assets
      </span>
      {folder.split("/").filter(Boolean).map((p, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: path segments are positional
        <span key={i} style={{ display: "contents" }}>
          <span className="f">/</span>
          <span className="trunc" style={{ maxWidth: 200 }}>
            {p}
          </span>
        </span>
      ))}
    </span>
  );
}

function Row({ u, uploads }: { u: UploadItem; uploads: Uploads }) {
  const video = u.file.type.startsWith("video/");
  return (
    <div className="urow">
      {u.preview ? (
        <img className="thumb" src={u.preview} alt="" />
      ) : (
        <span className="ficon">
          <I n={video ? "film" : "file"} s="s" />
        </span>
      )}
      <div style={{ flex: 1, minWidth: 0 }}>
        <FileName name={u.file.webkitRelativePath || u.file.name} />
        <div style={{ fontSize: 12 }}>
          {u.status === "fail" ? (
            <span style={{ color: "var(--red)" }}>{u.error}</span>
          ) : u.status === "up" ? (
            <span style={{ display: "block", marginTop: 5 }}>
              <Meter p={u.progress} color="var(--acc)" />
            </span>
          ) : (
            <span className="f">{formatFileSize(u.file.size)}</span>
          )}
        </div>
      </div>
      {u.status === "done" ? (
        <Badge sq="var(--green)">Uploaded</Badge>
      ) : u.status === "fail" ? (
        <>
          {u.baseUrl === uploads.apiBaseUrl && !rejectReason(u.file) && (
            <Btn v="sm ghost" onClick={() => uploads.retry(u)}>Retry</Btn>
          )}
          <Btn v="sm ghost" onClick={() => uploads.remove(u.id)}>Remove</Btn>
        </>
      ) : (
        <>
          <span className="f num" style={{ fontSize: 12 }}>{u.status === "wait" ? "Waiting" : `${u.progress}%`}</span>
          <Btn v="sm ghost" onClick={() => uploads.cancel(u.id)}>Cancel</Btn>
        </>
      )}
    </div>
  );
}

export function UploadModal({
  open,
  onOpenChange,
  folder,
  uploads,
  onView,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Where new files go: the folder open in Assets. */
  folder: string;
  uploads: Uploads;
  /** "View in Assets": show the folder the last batch went to. */
  onView: (folder: string) => void;
}) {
  const directory = useRef<HTMLInputElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const { items, active } = uploads;
  const done = items.filter((u) => u.status === "done").length;
  const failed = items.filter((u) => u.status === "fail");
  const step = !items.length ? "empty" : active ? "uploading" : "done";
  const left = items
    .filter((u) => u.status === "wait" || u.status === "up")
    .reduce((s, u) => s + u.file.size * (1 - u.progress / 100), 0);
  const dest = items.length ? items[items.length - 1].folder : folder;

  const pick = (files: FileList | null) => {
    if (files?.length) uploads.add([...files], folder);
  };
  const drop = (small?: boolean) => (
    <button
      type="button"
      className={cx("drop", small && "small", over && "as-over")}
      onClick={() => input.current?.click()}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        pick(e.dataTransfer.files);
      }}
    >
      <I n="upload" s={small ? "s" : "l"} />
      <span>
        {small ? (
          <b>Add more files</b>
        ) : (
          <>
            <b>
              Drop files here or <u>browse</u>
            </b>
            <span className="f">Images and videos</span>
          </>
        )}
      </span>
    </button>
  );
  const close = () => {
    if (step === "done") uploads.clearFinished();
    onOpenChange(false);
  };
  const list = (
    <div className="ulist">
      {[...failed, ...items.filter((u) => u.status !== "fail")].map((u) => (
        <Row key={u.id} u={u} uploads={uploads} />
      ))}
    </div>
  );

  const title =
    step === "empty"
      ? "Upload files"
      : step === "uploading"
        ? `Uploading ${items.length} file${items.length === 1 ? "" : "s"}`
        : failed.length
          ? `${done} of ${items.length} files uploaded`
          : `${done} file${done === 1 ? "" : "s"} uploaded`;

  return (
    <Modal
      open={open}
      onOpenChange={(o) => (o ? onOpenChange(true) : close())}
      title={title}
      width={500}
      desc={
        step === "uploading" ? (
          <span className="dest">
            <Dest folder={dest} />
            <span className="f">·</span>
            {done} of {items.length} done
            <span className="f">·</span>
            {formatFileSize(Math.round(left))} left
          </span>
        ) : (
          <Dest folder={dest} />
        )
      }
      foot={
        step === "empty" ? (
          <>
            <Btn onClick={close}>Cancel</Btn>
            <Btn v="pri" onClick={() => input.current?.click()}>
              Upload
            </Btn>
          </>
        ) : step === "uploading" ? (
          <>
            <span className="f" style={{ fontSize: 12, marginRight: "auto" }}>
              Uploads continue if you close this window.
            </span>
            <Btn onClick={uploads.cancelAll}>Cancel all</Btn>
            <Btn onClick={() => onOpenChange(false)}>Hide</Btn>
          </>
        ) : (
          <>
            <Btn style={{ marginRight: "auto" }} onClick={uploads.clearFinished}>
              Upload more
            </Btn>
            <Btn onClick={close}>Close</Btn>
            <Btn
              v="pri"
              onClick={() => {
                close();
                onView(dest);
              }}
            >
              View in Assets
            </Btn>
          </>
        )
      }
    >
      <input
        ref={input}
        type="file"
        multiple
        hidden
        accept={ACCEPT_ATTR}
        onChange={(e) => {
          pick(e.target.files);
          e.target.value = "";
        }}
      />
      {step === "empty" ? (
        <>
          {drop()}
          <input
            type="file"
            hidden
            multiple
            ref={directory}
            {...{ webkitdirectory: "" }}
            onChange={(e) => {
              pick(e.target.files);
              e.target.value = "";
            }}
          />
          <Btn icon="folder" onClick={() => directory.current?.click()}>Select folder</Btn>
        </>
      ) : step === "uploading" ? (
        <>
          {drop(true)}
          {list}
        </>
      ) : (
        <>
          {failed.length > 0 && (
            <div className="callout" style={{ alignItems: "center", borderColor: "var(--red-line)", background: "var(--red-soft)", margin: 0 }}>
              <I n="alert" className="as-red" />
              <div style={{ fontSize: 12 }}>
                <b style={{ color: "var(--red)" }}>
                  {failed.length === 1 ? "1 file couldn’t be uploaded" : `${failed.length} files couldn’t be uploaded`}
                </b>
              </div>
            </div>
          )}
          {list}
        </>
      )}
    </Modal>
  );
}
