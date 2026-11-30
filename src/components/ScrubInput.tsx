import { useState, useEffect, useRef } from "react";

interface ScrubInputProps {
  label: string;
  labelColor: string;
  value: number;
  step?: number;
  fineStep?: number;
  min?: number;
  onChange: (nextValue: number, commitHistory: boolean) => void;
}

export function ScrubInput({
  label,
  labelColor,
  value,
  step = 0.05,
  fineStep = 0.01,
  min,
  onChange,
}: ScrubInputProps) {
  const [text, setText] = useState(String(value));
  const [isEditing, setIsEditing] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isEditing) {
      setText(String(value));
    }
  }, [value, isEditing]);

  const clampAndRound = (num: number) => {
    const clamped = min !== undefined ? Math.max(min, num) : num;
    return Math.round(clamped * 1000) / 1000;
  };

  const commitText = () => {
    setIsEditing(false);
    const parsed = parseFloat(text);
    if (Number.isFinite(parsed)) {
      const finalVal = clampAndRound(parsed);
      setText(String(finalVal));
      onChange(finalVal, true);
    } else {
      setText(String(value));
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || isEditing) return;
    e.preventDefault();

    const startX = e.clientX;
    const startVal = value;
    let hasDragged = false;
    let latestVal = startVal;

    const onWindowMove = (moveEvent: PointerEvent) => {
      const dx = moveEvent.clientX - startX;
      if (!hasDragged && Math.abs(dx) < 3) return;
      hasDragged = true;

      const activeStep = moveEvent.shiftKey ? fineStep : step;
      // Every 4px of mouse movement increments 1 step
      const deltaSteps = Math.round(dx / 4);
      latestVal = clampAndRound(startVal + deltaSteps * activeStep);
      setText(String(latestVal));
      onChange(latestVal, false);
    };

    const onWindowUp = () => {
      window.removeEventListener("pointermove", onWindowMove);
      window.removeEventListener("pointerup", onWindowUp);

      if (hasDragged) {
        onChange(latestVal, true);
      } else {
        setIsEditing(true);
        requestAnimationFrame(() => {
          inputRef.current?.focus();
          inputRef.current?.select();
        });
      }
    };

    window.addEventListener("pointermove", onWindowMove);
    window.addEventListener("pointerup", onWindowUp);
  };

  return (
    <div
      onPointerDown={handlePointerDown}
      title="Drag left/right to adjust (hold Shift for fine step) or click to type"
      className="flex items-center bg-zinc-900 border border-zinc-800 hover:border-zinc-700 rounded-xs px-1.5 py-1 cursor-ew-resize"
    >
      <span className={`text-[10px] font-mono mr-1 shrink-0 ${labelColor}`}>
        {label}
      </span>
      <input
        ref={inputRef}
        type="text"
        readOnly={!isEditing}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={commitText}
        onKeyDown={(e) => {
          if (e.key === "Enter") commitText();
          if (e.key === "Escape") {
            setIsEditing(false);
            setText(String(value));
          }
        }}
        className={`w-full bg-transparent text-xs font-mono text-zinc-200 outline-none ${
          isEditing ? "cursor-text" : "cursor-ew-resize pointer-events-none"
        }`}
      />
    </div>
  );
}
