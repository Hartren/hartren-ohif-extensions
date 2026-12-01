import React, { useEffect, useId, useRef, useState } from "react";
import "./AssistantHelp.css";

/** Agreed user-facing help copy for the Assistant "?" popover. */
export const ASSISTANT_HELP_INTRO = "You can tell the Assistant, by voice or text:";
export const ASSISTANT_HELP_COMMANDS = [
  "Generate the report",
  "Add the image",
  "Change something already recorded, for example “update the impression to…”",
  "Give a style instruction, for example “bold the findings” or “make the impression in mm”"
] as const;
export const ASSISTANT_HELP_NOTE = "Style instructions guide Generate and do not appear on the report. You can also just dictate findings, clinical information, and the rest — they’re recorded as you speak. To use an existing report, paste its text in the chat.";

export default function AssistantHelp() {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const popoverId = useId();

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div className="htrn-assistant-help" ref={rootRef}>
      <button
        type="button"
        className="htrn-assistant-help-btn"
        aria-label="Assistant help"
        aria-expanded={open}
        aria-controls={open ? popoverId : undefined}
        aria-haspopup="dialog"
        title="Help"
        onClick={() => setOpen((value) => !value)}
      >
        ?
      </button>
      {open ? (
        <div
          id={popoverId}
          className="htrn-assistant-help-popover"
          role="dialog"
          aria-label="Assistant help"
        >
          <p>{ASSISTANT_HELP_INTRO}</p>
          <ul>
            {ASSISTANT_HELP_COMMANDS.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
          <p>{ASSISTANT_HELP_NOTE}</p>
        </div>
      ) : null}
    </div>
  );
}
