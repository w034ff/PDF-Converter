import type { ErrorCode, IpcError } from "../ipc";
import type { Language } from "./types";

export const ERROR_MESSAGES_JA: Record<ErrorCode, string> = {
  UnsupportedFormat: "対応していない形式です",
  DecodeFailed:
    "画像を読み込めませんでした。ファイルが壊れている可能性があります",
  PdfOpenFailed:
    "PDFを読み込めませんでした。ファイルが壊れている可能性があります",
  PasswordProtected: "パスワードで保護されています",
  TooLarge: "画像が大きすぎます（上限 {detail}ピクセル）",
  TooManyPages: "ページ数が多すぎます（上限 {detail}ページ）",
  RenderTooLarge:
    "この解像度では大きすぎて画像にできません。解像度を下げてください",
  WorkerCrashed:
    "処理中に問題が起きました。ファイルが壊れている可能性があります",
  WorkerTimeout: "処理に時間がかかりすぎたため中止しました",
  ReadFailed: "ファイルの読み込みに失敗しました",
  WriteFailed: "ファイルの書き込みに失敗しました",
  InvalidPageRange: "ページ範囲の指定が正しくありません（{detail}）",
  ConversionRunning: "変換中は操作できません",
  UnknownHandle: "ファイルの参照が無効になりました。もう一度追加してください",
  InvalidParams: "無効な設定です",
  OutputDirMissing:
    "保存先フォルダが見つかりません。フォルダを選び直してください",
  OutputDirNotWritable: "保存先フォルダに書き込めません",
  CmykNotAllowedInPdfA: "PDF/AではCMYKの画像を使えません",
  LayoutUnavailable:
    "自動検出を利用できないため候補を表示できません。切り出し範囲は手動で指定できます",
  OutputTooLarge:
    "出力サイズが上限を超えています（{detail}）。分割して保存してください",
  MergeTooLarge:
    "結合するPDFが大きすぎます（推定サイズ / このPCの上限：{detail}）。「1枚ずつ別PDF」で保存するか、画像を減らしてください",
};

export const ERROR_MESSAGES_EN: Record<ErrorCode, string> = {
  UnsupportedFormat: "Unsupported file format",
  DecodeFailed: "Couldn't read the image. The file may be damaged.",
  PdfOpenFailed: "Couldn't read the PDF. The file may be damaged.",
  PasswordProtected: "This PDF is password-protected",
  TooLarge: "Image is too large (limit: {detail} pixels)",
  TooManyPages: "Too many pages (limit: {detail} pages)",
  RenderTooLarge: "Too large at this resolution. Choose a lower resolution.",
  WorkerCrashed:
    "Something went wrong during processing. The file may be damaged.",
  WorkerTimeout: "Processing took too long and was stopped",
  ReadFailed: "Failed to read file",
  WriteFailed: "Failed to write file",
  InvalidPageRange: "Invalid page range ({detail})",
  ConversionRunning: "Not available during conversion",
  UnknownHandle: "Please add the file again",
  InvalidParams: "Invalid settings",
  OutputDirMissing: "The output folder can't be found. Choose a folder again.",
  OutputDirNotWritable: "Can't write to the output folder",
  CmykNotAllowedInPdfA: "CMYK images can't be used in PDF/A",
  LayoutUnavailable:
    "Can't show suggestions (layout analysis is unavailable). You can still select areas by hand.",
  OutputTooLarge:
    "The output size exceeds the limit ({detail}). Split it before saving.",
  MergeTooLarge:
    'The merged PDF is too large (estimate / limit on this PC: {detail}). Save with "Each image" or use fewer images.',
};

/**
 * Returns the localized error message for an ErrorCode, replacing `{detail}`
 * with the provided detail string if present (design §6.6).
 */
export function formatErrorMessage(
  code: ErrorCode,
  detail: string | null | undefined,
  lang: Language,
): string {
  const table = lang === "ja" ? ERROR_MESSAGES_JA : ERROR_MESSAGES_EN;
  const template = table[code];
  if (!template) {
    return "";
  }
  if (
    detail !== null &&
    detail !== undefined &&
    template.includes("{detail}")
  ) {
    return template.replaceAll("{detail}", detail);
  }
  return template;
}

/** `formatErrorMessage` for an error that came back from IPC. */
export function formatIpcError(error: IpcError, lang: Language): string {
  return formatErrorMessage(error.code, error.detail, lang);
}
