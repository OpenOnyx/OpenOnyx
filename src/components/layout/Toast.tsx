import React, { useEffect, useState } from "react";
import { CircleAlert, CircleCheck, Info, X } from "lucide-react";

export type Notification = { message: string; type: "info" | "success" | "error" };

interface ToastProps {
  notification: Notification;
  onDismiss: (notification: Notification) => void;
}

export function Toast({ notification, onDismiss }: ToastProps) {
  const { message, type } = notification;
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [exiting, setExiting] = useState<Notification | null>(null);
  const Icon = type === "success" ? CircleCheck : type === "error" ? CircleAlert : Info;

  useEffect(() => {
    if (hovered || focused) return;
    const duration = type === "error" ? 6000 : 3000;
    const exit = window.setTimeout(() => setExiting(notification), duration - 180);
    const remove = window.setTimeout(() => onDismiss(notification), duration);
    return () => {
      window.clearTimeout(exit);
      window.clearTimeout(remove);
    };
  }, [notification, onDismiss, type, hovered, focused]);

  return (
    <div
      className={"studio-toast motion-toast" + (exiting === notification ? " is-exiting" : "")}
      data-kind={type}
      onMouseEnter={() => { setExiting(null); setHovered(true); }}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => { setExiting(null); setFocused(true); }}
      onBlur={() => setFocused(false)}
    >
      <Icon size={17} strokeWidth={1.8} aria-hidden />
      <span role={type === "error" ? "alert" : "status"}>{message}</span>
      <button
        type="button"
        aria-label="Dismiss notification"
        onMouseDown={event => event.preventDefault()}
        onClick={() => onDismiss(notification)}
      >
        <X size={15} aria-hidden />
      </button>
    </div>
  );
}
