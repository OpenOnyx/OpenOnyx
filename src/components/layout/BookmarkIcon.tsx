import React from "react";
import { BookOpen, Bookmark, Compass, Flag, Folder, Hash, Heart, Lightbulb, ListChecks, Search, type LucideIcon } from "lucide-react";
import type { BookmarkTarget } from "../../types";

export const bookmarkIcons = { Flag, Compass, Heart, Lightbulb, Book: BookOpen, Tasks: ListChecks };

export function BookmarkIcon({ target, icon }: { target: BookmarkTarget; icon?: string }) {
  const custom: LucideIcon | undefined = icon && Object.prototype.hasOwnProperty.call(bookmarkIcons, icon)
    ? bookmarkIcons[icon as keyof typeof bookmarkIcons] : undefined;
  const Icon = custom ?? (target.kind === "folder" ? Folder : target.kind === "search" ? Search : target.heading ? Hash : Bookmark);
  return <Icon size={16} strokeWidth={1.65} aria-hidden />;
}
