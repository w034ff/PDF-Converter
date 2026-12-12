import { useEffect, useRef } from "react";
import { CloseIcon, LockIcon } from "../../components";
import {
  formatIpcError,
  formatMessage,
  getTranslations,
  pluralize,
} from "../../i18n";
import { isJobActive, useAppState, type OrganizePdfEntry } from "../../state";
import { OrganizeDot } from "./OrganizeDot";
import "./organize.css";

export interface OrganizePdfChipsProps {
  onRemove: (pdf: OrganizePdfEntry) => void;
  /**
   * Opens the password dialog for a PDF that waits for one, given the button
   * pressed so the focus can go back to it.
   */
  onEnterPassword: (pdf: OrganizePdfEntry, button: HTMLElement) => void;
}

/**
 * The PDFs of the list, one chip each, in one row that scrolls sideways
 * (organize §4). A chip has the color of its PDF, the name, a key if the PDF
 * needed a password, and the number of pages the PDF has (not the number left
 * in the grid). A PDF that waits for its password is yellow with the button
 * to enter it, and one that cannot be read is red with the reason as its title.
 * Those two come first, in the order they were added: they are not saved until
 * dealt with, and at the end of the row they would be out of view.
 *
 * Adding PDFs scrolls the row to where the new chips are: to the start when
 * one of them is not saved, otherwise to the end.
 */
export function OrganizePdfChips({
  onRemove,
  onEnterPassword,
}: OrganizePdfChipsProps) {
  const { organize, job, language } = useAppState();
  const t = getTranslations(language.language).organize;
  const locked = isJobActive(job);
  const chips = [
    ...organize.pdfs.filter((pdf) => pdf.error !== null),
    ...organize.pdfs.filter((pdf) => pdf.error === null),
  ];
  const listRef = useRef<HTMLDivElement>(null);
  const shownIdsRef = useRef(new Set(organize.pdfs.map((pdf) => pdf.id)));

  useEffect(() => {
    const shown = shownIdsRef.current;
    const added = organize.pdfs.filter((pdf) => !shown.has(pdf.id));
    shownIdsRef.current = new Set(organize.pdfs.map((pdf) => pdf.id));
    const row = listRef.current;
    if (added.length === 0 || row === null) {
      return;
    }
    row.scrollLeft = added.some((pdf) => pdf.error !== null)
      ? 0
      : row.scrollWidth;
  }, [organize.pdfs]);

  return (
    <div
      ref={listRef}
      role="list"
      aria-label={t.pdfListAria}
      className="organize-chips"
      // Most mice have no sideways wheel, and the row has nowhere else to go.
      onWheel={(event) => {
        event.currentTarget.scrollLeft += event.deltaY;
      }}
    >
      {chips.map((pdf) => {
        const waiting = pdf.error?.code === "PasswordProtected";
        const broken = pdf.error !== null && !waiting;
        return (
          <div
            key={pdf.id}
            role="listitem"
            className={`organize-chip${waiting ? " is-waiting" : ""}${broken ? " is-broken" : ""}`}
            title={
              broken && pdf.error !== null
                ? formatIpcError(pdf.error, language.language)
                : undefined
            }
          >
            <OrganizeDot colorIndex={pdf.colorIndex} />
            <span className="organize-chip-name">{pdf.name}</span>
            {pdf.encrypted && (
              <span
                role="img"
                aria-label={t.chip.passwordProtected}
                className="organize-chip-lock"
              >
                <LockIcon size={12} />
              </span>
            )}
            {waiting ? (
              <button
                type="button"
                className="organize-chip-password"
                disabled={locked}
                onClick={(event) => onEnterPassword(pdf, event.currentTarget)}
              >
                {t.chip.enterPassword}
              </button>
            ) : broken ? (
              <span className="organize-chip-error">
                <span aria-hidden="true">✕ </span>
                {t.chip.unreadable}
              </span>
            ) : (
              <span className="mono">
                {pluralize(
                  pdf.pageCount,
                  t.chip.pagesSingle,
                  t.chip.pagesMultiple,
                )}
              </span>
            )}
            <button
              type="button"
              className="organize-chip-remove"
              aria-label={formatMessage(t.chip.removeAria, { name: pdf.name })}
              disabled={locked}
              onClick={() => onRemove(pdf)}
            >
              <CloseIcon size={12} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
